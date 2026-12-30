import {snbCakeTotal} from './cakePricing';
import { supabase } from '@/lib/supabase';
import type { Branch } from './types';

export type CakeDispatchSource = {
  id: string;
  branch: Branch;
  order_no: string;
  source_order_id?: string | null;
  cake_kg: string | null;
  prepared_quantity: number | null;
  flavor: string | null;
  cream_type?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
};

type AdvanceLine = {
  barcode?: number;
  itemName: string;
  quantity: number;
  unit: 'pcs' | 'kg';
  price: number;
  lineTotal: number;
};

type AdvancePayload = {
  id: string;
  branch: Branch;
  orderNo: string;
  items?: AdvanceLine[];
  cakeKg?: string;
  cakeTypeId?: string;
  baseRate?:number;
  designType?:import('./cakePricing').CakeDesignType;
  drawingCharge?:number; photoCharge?:number; topperCharge?:number; toyCharges?:number;
  originalCakeKg?: string;
  orderValue: number;
  originalOrderValue?: number;
  advanceAmount?: number;
  balanceAmount?: number;
  storeStatus?: string;
  storeAcceptedBy?: string;
  storeStatusHistory?: Array<{ status: string; by: string; at: string }>;
};

const quantity = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const cakeIncomingDispatchId = (cakeOrderId: string) => `cake-master:${cakeOrderId}`;

export async function ensureCakeDispatchIncoming(order: CakeDispatchSource, actor: string) {
  const dispatchedQty = order.prepared_quantity ?? quantity(order.cake_kg);
  if (!order.order_no || dispatchedQty <= 0) {
    throw new Error('Cake dispatch requires an order number and a prepared quantity greater than zero.');
  }

  if (!order.source_order_id?.trim()) {
    throw new Error(`Cake order ${order.order_no} is missing its source order ID and cannot be dispatched safely.`);
  }

  const { data: operationRow, error: operationError } = await supabase
    .from('branch_operation_records')
    .select('record_id,payload,status')
    .eq('branch', order.branch)
    .eq('record_type', 'advance_order')
    .eq('record_id', order.source_order_id)
    .eq('record_no', order.order_no)
    .maybeSingle();

  if (operationError) throw new Error(`Advance order lookup failed: ${operationError.message}`);
  const advance = operationRow?.payload as AdvancePayload | undefined;
  const firstLine = advance?.items?.[0];
  if (!advance || !operationRow?.record_id || !firstLine?.itemName?.trim()) {
    throw new Error(`Advance order ${order.order_no} could not be matched to its exact cake item.`);
  }

  const now = new Date().toISOString();
  const dispatchId = cakeIncomingDispatchId(order.id);
  const catalogBarcode = firstLine.barcode; // findCakeType() has no barcode field — name-match fallback covers this downstream
  const { data: existingIncoming, error: incomingLookupError } = await supabase
    .from('branch_incoming')
    .select('id')
    .eq('dispatch_id', dispatchId)
    .limit(1)
    .maybeSingle();
  if (incomingLookupError) throw new Error(`Incoming stock lookup failed: ${incomingLookupError.message}`);

  if (!existingIncoming) {
    // BUG FIX (2026-09-16): "This need to show the ADV number SNB-ADV-337...
    // but it is showing the Cake/26-27/40" — every cake reaching this
    // function is advance-order-linked (source_order_id is required above,
    // and order.order_no is validated against that exact advance order's
    // own record_no just above), so order.order_no IS the real SNB-ADV-N /
    // VRSNB-ADV-N number — this insert just never carried it over onto the
    // branch_incoming row, unlike every other dispatch path in this app.
    const { error: incomingError } = await supabase.from('branch_incoming').insert({
      dispatch_id: dispatchId,
      branch: order.branch,
      item_name: firstLine.itemName,
      item_barcode: catalogBarcode ?? null,
      quantity: dispatchedQty,
      unit: firstLine.unit || 'kg',
      received_at: order.updated_at || now,
      dispatched_by: actor,
      confirmed: false,
      advance_order_no: order.order_no,
    });
    if (incomingError && incomingError.code !== '23505') {
      throw new Error(`Incoming stock could not be created: ${incomingError.message}`);
    }
  }

  // BUG FIX (audit 2026-09-02): this function reads a snapshot of the advance order's
  // payload and unconditionally writes the WHOLE object back, including `status:
  // 'dispatched'` on the row itself — with no check for whether the order has since moved
  // to a terminal state. This function is called both from the manual "Dispatch" click AND
  // a recurring background recovery poll (branchStore.ts's syncIncomingFromDispatches), so
  // a delayed/retried run after the order has already been billed (updateAdvanceStatus ->
  // 'Paid In Full', same branch_operation_records row) would silently revert it back to
  // "dispatched" with a recomputed balanceAmount, discarding the real finalized state.
  // Skip the payload/status overwrite entirely once the order is in a terminal business
  // state — the branch_incoming row (this function's actual recovery purpose) is already
  // handled above regardless.
  if (operationRow.status === 'Paid In Full' || operationRow.status === 'Cancelled') {
    return { dispatchedQty, dispatchId };
  }

  // Stale-resubmit guard, mirroring the same check already used by this codebase's other
  // (unused) copy of this sync, syncAdvanceCakeDispatch in branchOpsStore.ts: if this order
  // was already synced once (originalCakeKg snapshot exists) and the incoming dispatched
  // quantity matches what's already recorded, this is a redundant re-run — skip the
  // recompute/rewrite instead of unconditionally overwriting a settled value.
  if (advance.originalCakeKg !== undefined && String(dispatchedQty) === advance.cakeKg) {
    return { dispatchedQty, dispatchId };
  }

  const placedQty = quantity(advance.originalCakeKg) || quantity(firstLine.quantity) || quantity(advance.cakeKg);
  const placedValue = quantity(advance.originalOrderValue) || quantity(firstLine.lineTotal) || quantity(advance.orderValue);
  const rate = quantity(firstLine.price) || (placedQty > 0 ? placedValue / placedQty : 0);
  const orderValue = snbCakeTotal(advance,dispatchedQty) ?? Math.round(rate * dispatchedQty * 100) / 100;
  const history = advance.storeStatusHistory || [];
  const nextPayload: AdvancePayload = {
    ...advance,
    originalCakeKg: advance.originalCakeKg ?? String(placedQty),
    originalOrderValue: advance.originalOrderValue ?? placedValue,
    cakeKg: String(dispatchedQty),
    items: (advance.items || []).map((line, index) => index === 0
      ? { ...line, barcode: line.barcode ?? catalogBarcode, quantity: dispatchedQty, lineTotal: orderValue }
      : line),
    orderValue,
    balanceAmount: Math.round((orderValue - quantity(advance.advanceAmount)) * 100) / 100,
    storeStatus: 'dispatched',
    storeAcceptedBy: actor,
    storeStatusHistory: history.at(-1)?.status === 'dispatched'
      ? history
      : [...history, { status: 'dispatched', by: actor, at: now }],
  };

  const { error: syncError } = await supabase
    .from('branch_operation_records')
    .update({ payload: nextPayload, amount: orderValue, status: 'dispatched', actor, updated_at: now })
    .eq('branch', order.branch)
    .eq('record_type', 'advance_order')
    .eq('record_id', operationRow.record_id);
  if (syncError) throw new Error(`Advance order dispatch sync failed: ${syncError.message}`);

  return { dispatchedQty, dispatchId };
}
