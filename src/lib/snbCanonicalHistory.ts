import {separateCancellations,billKey} from './billCancellations';
import type {CashierPayment} from './cashierSalesReport';
import { supabase } from './supabase';
import { fetchVerifiedAdminRows } from './adminReportPaging';
import { fetchAdminRows } from './adminReportData';
import { reportBounds } from '@/branch/reports/reportSources';
import type { BranchBillRecord, ReturnRecord } from '@/branch/branchOpsStore';
export type AdvanceBooking={order:string;date:string;cashier:string;value:number;advance:number;mode:string;status:string;finalBill:string};

export async function loadSnbCanonicalHistory(from: string, to: string, includeCashierPayments = false) {
  const bounds = reportBounds(from, to);
  const headers = await fetchVerifiedAdminRows('branch_headers', bounds.from, bounds.until, { branch: 'SNB' });
  if (headers.error) throw new Error(headers.error.message);
  const items = new Map<string, any[]>();
  const payments = new Map<string, Record<string, number>>();
  const ids = headers.data.map(h => String(h.id));
  for (let start = 0; start < ids.length; start += 200) {
    const billIds = ids.slice(start, start + 200);
    const lines = await fetchVerifiedAdminRows('branch_items', bounds.from, bounds.until, { billIds });
    if (lines.error) throw new Error(lines.error.message);
    lines.data.forEach(i => {
      const list = items.get(i.bill_id) || [];
      list.push({ id: i.id, itemName: i.item_name, quantity: Number(i.quantity), unit: i.unit,
        price: Number(i.unit_price), discount: Number(i.discount || 0), tax: Number(i.tax || 0), lineTotal: Number(i.line_total) });
      items.set(i.bill_id, list);
    });
    const paid = await fetchAdminRows<any>(() => supabase.from('branch_sale_payments')
      .select('id,bill_id,payment_mode,amount').in('bill_id', billIds)
      .in('payment_purpose', ['bill_collection','credit_upfront','advance_balance']));
    if (paid.error) throw new Error(paid.error.message);
    paid.data.forEach(p => {
      const row = payments.get(p.bill_id) || {};
      row[p.payment_mode] = (row[p.payment_mode] || 0) + Number(p.amount);
      payments.set(p.bill_id, row);
    });
  }
  const refunds = await fetchAdminRows<any>(() => supabase.from('branch_return_records').select('*')
    .eq('branch', 'SNB').gte('created_at', bounds.from).lt('created_at', bounds.until));
  if (refunds.error) throw new Error(refunds.error.message);
  const receipts=new Map(refunds.data.map(r=>[r.id,r]));
  const credits=headers.data.filter(h=>h.bill_type==='credit'||h.bill_type==='advance_final').map(h=>h.bill_no);
  for(let start=0;start<credits.length;start+=150){
    const linked=await fetchAdminRows<any>(()=>supabase.from('branch_return_records').select('*')
      .eq('branch','SNB').in('bill_no',credits.slice(start,start+150)).ilike('return_no','%-CREDIT-CANCEL-%'));
    if(linked.error)throw new Error(linked.error.message);
    linked.data.forEach(r=>receipts.set(r.id,r));
  }
  const {entries,returns}=separateCancellations(headers.data.map(h=>({...h,branch:'SNB'})),[...receipts.values()]);
  const active=headers.data.filter(h=>h.bill_type!=='return' && !/returned|cancel|void|deleted/i.test(h.status) && !entries.has(billKey('SNB',h.bill_no)));
  const tags=new Map<string,string>();
  for(const h of active){
    const tag=/^(SNB-ADV-\d+)/i.exec(String(h.notes||''))?.[1];
    if(tag)tags.set(tag,h.id);
  }
  const orderNos=[...tags.keys()];
  for(let start=0;start<orderNos.length;start+=150){
    const deposits=await fetchAdminRows<any>(()=>supabase.from('branch_sale_payments')
      .select('id,bill_no,payment_mode,amount').eq('branch','SNB').eq('payment_purpose','advance_paid')
      .in('bill_no',orderNos.slice(start,start+150)));
    if(deposits.error)throw new Error(deposits.error.message);
    for(const p of deposits.data){
      const id=tags.get(p.bill_no)!;
      const split=payments.get(id)||{};
      split[p.payment_mode]=(split[p.payment_mode]||0)+Number(p.amount);
      payments.set(id,split);
    }
  }
  const bookings:AdvanceBooking[]=[];
  const cancelledOrders=new Set<string>();
  if(includeCashierPayments){
    const orders=await fetchAdminRows<any>(()=>supabase.from('branch_operation_records')
      .select('id,record_no,created_at,actor,status,orderNo:payload->>orderNo,createdBy:payload->>createdBy,orderValue:payload->>orderValue,advanceAmount:payload->>advanceAmount,paymentMode:payload->>paymentMode,finalBill:payload->>finalInvoiceBillNo')
      .eq('branch','SNB').eq('record_type','advance_order').gte('created_at',bounds.from).lt('created_at',bounds.until));
    if(orders.error)throw new Error(orders.error.message);
    for(const o of orders.data){
      const order=o.orderNo||o.record_no;
      if(/cancel|void|deleted/i.test(o.status)){cancelledOrders.add(order);continue;}
      bookings.push({order,date:o.created_at,cashier:o.createdBy||o.actor||'-',value:Number(o.orderValue||0),
        advance:Number(o.advanceAmount||0),mode:o.paymentMode||'-',status:o.status,finalBill:o.finalBill||''});
    }
  }
  const finalCredits=new Set<string>();
  const finalNos=active.filter(h=>h.bill_type==='advance_final'||/^SNB-ADV-/i.test(h.notes||'')).map(h=>h.bill_no);
  for(let start=0;start<finalNos.length;start+=150){
    const linked=await fetchAdminRows<any>(()=>supabase.from('branch_credit_sales').select('id,bill_no,cancelled_at')
      .eq('branch','SNB').in('bill_no',finalNos.slice(start,start+150)));
    if(linked.error)throw new Error(linked.error.message);
    linked.data.filter(c=>!c.cancelled_at).forEach(c=>finalCredits.add(c.bill_no));
  }
  const cashierPayments = includeCashierPayments
    ? await fetchVerifiedAdminRows<CashierPayment>('snb_cashier_payments', bounds.from, bounds.until, {branch: 'SNB'})
    : {data: [] as CashierPayment[], error: null};
  if (cashierPayments.error) throw new Error(cashierPayments.error.message);
  if (includeCashierPayments) {
    // A bill created while its items/payments were loading must not leave a
    // receipt in the cashier summary without its matching sales invoice.
    const checked = await supabase.rpc('admin_sales_report_page_v1', {
      p_source: 'branch_headers', p_from: bounds.from, p_until: bounds.until,
      p_branch: 'SNB', p_verify: true,
    });
    if (checked.error) throw new Error(checked.error.message);
    const expectedTotal = headers.data.reduce((sum, h) => sum + Number(h.total || 0), 0);
    if (!checked.data || Number(checked.data.count) !== headers.data.length ||
        !Number.isFinite(Number(checked.data.total)) || Math.abs(Number(checked.data.total) - expectedTotal) > 0.005) {
      throw new Error('Sales changed while cashier details were loading. Reload before exporting.');
    }
  }
  const cancelledIds=new Set(headers.data.filter(h=>entries.has(billKey('SNB',h.bill_no))).map(h=>h.id));
  return {
    bookings,
    cashierPayments: cashierPayments.data.filter(p=>!cancelledOrders.has(p.bill_no||"") && p.payment_purpose!=='credit_settlement' && !entries.has(billKey('SNB',p.bill_no)) && (!p.bill_id || !cancelledIds.has(p.bill_id))),
    operationBills: active.map(h => {
      const paid = payments.get(h.id) || {};
      const modes = Object.keys(paid).filter(k => paid[k] > 0);
      if (!(items.get(h.id) || []).length && Number(h.total) !== 0) throw new Error(`Missing item breakdown for ${h.bill_no}. Reconcile before exporting.`);
      return { id: h.id, sourceBillId: h.id, branch: 'SNB', billNo: h.bill_no, invoiceNo: Number(h.invoice_no),
        subtotal: Number(h.subtotal), discount: Number(h.discount), tax: Number(h.tax), roundOff: Number(h.round_off),
        total: Number(h.total), tendered: Number(h.tendered), balance: Number(h.balance),
        paymentMode: h.bill_type === 'credit' || finalCredits.has(h.bill_no) ? 'credit' : modes.length === 1 ? modes[0] : 'split', split: paid,
        salesperson: h.salesperson, biller: h.cashier_username || h.biller, cashierUserId: h.cashier_user_id, counterSessionId: h.counter_session_id, source: h.bill_type === 'advance_final' || /^SNB-ADV-/i.test(h.notes||'') ? 'advance-final' : 'counter', createdAt: h.created_at, status: h.status,
        items: items.get(h.id) || [] } as BranchBillRecord;
    }),
    operationReturns: returns.filter(r=>!String(r.return_no).includes('-ADV-REF-')).map(r => ({ id: r.id, branch: 'SNB', returnNo: r.return_no,
      originalBillNo: r.bill_no, items: r.items || [], total: Number(r.amount), refundAmount:r.refund_amount==null?(r.payment_mode==='credit_adjustment'?0:Number(r.amount)):Number(r.refund_amount),creditAdjusted:r.credit_adjusted==null?undefined:Number(r.credit_adjusted),
      returnedBy: r.cashier_username || r.returned_by, cashierUserId: r.cashier_user_id, counterSessionId: r.counter_session_id, returnPayMode: r.payment_mode, reason: r.reason, createdAt: r.created_at } as ReturnRecord)),
  };
}
