import type {CashierPayment} from '@/lib/cashierSalesReport';
import { snbReportSources } from "@/lib/snbReportSources";
import { loadSnbCanonicalHistory } from "@/lib/snbCanonicalHistory";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { BranchBillRecord, ReturnRecord } from "@/branch/branchOpsStore";

export type SnbCounterCalculatedRow = {
  counter_session_id: string;
  business_date: string;
  cashier_user_id: string | null;
  cashier_username: string | null;
  opening_cash: number | string | null;
  bill_count: number | string | null;
  gross_sales: number | string | null;
  /** Σ bill.total — post discount/promo/wallet/round-off; matches the Dashboard Overview's "Gross Sales". */
  billed_total: number | string | null;
  discounts: number | string | null;
  cash_sales: number | string | null;
  upi_sales: number | string | null;
  card_sales: number | string | null;
  credit_sales: number | string | null;
  credit_collected: number | string | null;
  credit_cash_collected: number | string | null;
  credit_upi_collected: number | string | null;
  credit_card_collected: number | string | null;
  credit_bank_collected: number | string | null;
  advance_collected: number | string | null;
  advance_cash_collected: number | string | null;
  returns: number | string | null;
  cash_refunds: number | string | null;
  net_sales: number | string | null;
  expected_cash_before_outflows: number | string | null;
};

export type SnbCounterSessionRow = {
  id: string;
  branch?: string;
  business_date: string;
  cashier_user_id: string | null;
  cashier_username: string | null;
  cashier_display_name: string | null;
  opening_cash: number | string | null;
  opened_at: string;
  status: string;
  gross_sales: number | string | null;
  discounts: number | string | null;
  returns: number | string | null;
  net_sales: number | string | null;
  cash_sales: number | string | null;
  upi_sales: number | string | null;
  card_sales: number | string | null;
  credit_sales: number | string | null;
  credit_collected: number | string | null;
  advance_collected: number | string | null;
  refunds: number | string | null;
  expenses: number | string | null;
  supplier_payments: number | string | null;
  bank_deposits: number | string | null;
  expected_cash: number | string | null;
  counted_cash: number | string | null;
  difference: number | string | null;
  bill_count: number | string | null;
  notes: string | null;
  closed_at: string | null;
  closed_by_username: string | null;
  credit_cash_collected: number | string | null;
  credit_upi_collected: number | string | null;
  credit_card_collected: number | string | null;
  credit_bank_collected: number | string | null;
  advance_cash_collected: number | string | null;
  advance_upi_collected: number | string | null;
  advance_card_collected: number | string | null;
  cash_refunds: number | string | null;
  opening_denominations: Record<string, number | string> | null;
  closing_denominations: Record<string, number | string> | null;
};

export type SnbDailyCounterSummaryRow = {
  business_date: string;
  closed_counter_count: number | string | null;
  open_counter_count: number | string | null;
  gross_sales: number | string | null;
  discounts: number | string | null;
  returns: number | string | null;
  net_sales: number | string | null;
  cash_sales: number | string | null;
  upi_sales: number | string | null;
  card_sales: number | string | null;
  credit_sales: number | string | null;
  credit_collected: number | string | null;
  advance_collected: number | string | null;
  expected_cash: number | string | null;
  counted_cash: number | string | null;
  difference: number | string | null;
};

export type SnbCashierBillRow = {
  id: string;
  bill_no: string;
  created_at: string;
  cashier_user_id: string | null;
  cashier_username: string | null;
  counter_session_id: string | null;
  total: number | string | null;
  discount: number | string | null;
  balance: number | string | null;
  status: string | null;
};

export type SnbSalespersonBillRow = {
  bill_id: string;
  bill_no: string;
  created_at: string;
  business_date: string;
  salesperson: string | null;
  subtotal: number | string | null;
  discount: number | string | null;
  total: number | string | null;
  balance: number | string | null;
  status: string | null;
  cashier_username: string | null;
  counter_session_id: string | null;
};

export type SnbItemSalesRow = {
  business_date: string;
  item_name: string;
  unit: string | null;
  quantity_sold: number | string | null;
  gross_sales: number | string | null;
  item_discount: number | string | null;
  tax: number | string | null;
  net_item_sales: number | string | null;
  bill_count: number | string | null;
};

export type SnbCategorySalesRow = {
  business_date: string;
  category: string;
  quantity_sold: number | string | null;
  gross_sales: number | string | null;
  item_discount: number | string | null;
  net_item_sales: number | string | null;
  bill_count: number | string | null;
};

export type SnbDiscountBillRow = {
  bill_id: string;
  bill_no: string;
  business_date: string;
  bill_datetime: string;
  cashier: string | null;
  salesperson: string | null;
  customer_name: string | null;
  subtotal: number | string | null;
  discount: number | string | null;
  discount_percent: number | string | null;
  tax: number | string | null;
  round_off: number | string | null;
  total: number | string | null;
  effective_discount_percent: number | string | null;
};

export type SnbSupplierOutstandingRow = {
  purchase_invoice_id: string;
  supplier_name: string;
  invoice_number: string;
  invoice_date: string | null;
  total_amount: number | string | null;
  paid_amount: number | string | null;
  balance_amount: number | string | null;
  return_amount?: number | string | null;
  payment_method: string | null;
  sync_status: string | null;
  created_at: string;
  updated_at: string;
};

export type SnbPurchaseInvoiceRow = {
  id: string;
  supplier_name: string;
  invoice_number: string;
  invoice_date: string;
  total_amount: number | string;
  paid_amount: number | string;
  balance_amount: number | string;
  return_amount?: number | string | null;
  payment_method: string | null;
  sync_status: string;
  synced_at: string | null;
  synced_by: string | null;
  remarks: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  revision_number?: number | string | null;
  revision_pending?: boolean | null;
  last_edit_reason?: string | null;
  last_edited_by?: string | null;
  last_edited_at?: string | null;
  last_resynced_by?: string | null;
  last_resynced_at?: string | null;
};

export type SnbSupplierPaymentRow = {
  id: string;
  purchase_invoice_id: string | null;
  supplier_name: string;
  payment_date: string;
  amount: number | string;
  payment_method: string;
  reference_no: string | null;
  remarks: string | null;
  paid_by: string | null;
  paid_by_user_id: string | null;
  counter_session_id: string | null;
  payment_batch_id: string | null;
  batch_total: number | string | null;
  allocation_order: number | string | null;
  created_at: string;
};

export type SnbPurchaseReturnRow = {
  id: string;
  return_no: string;
  purchase_invoice_id: string;
  supplier_name: string;
  invoice_number: string;
  return_date: string;
  reason_type: string;
  settlement_type: string;
  credit_note_no: string | null;
  reference_no: string | null;
  remarks: string;
  total_amount: number | string;
  entered_by: string;
  status: string;
  created_at: string;
};

export type SnbPurchaseReturnItemRow = {
  id: string;
  purchase_return_id: string;
  purchase_invoice_item_id: string;
  item_name: string;
  quantity: number | string;
  unit: string;
  rate: number | string;
  tax: number | string;
  discount: number | string;
  line_total: number | string;
  item_reason: string;
  batch_no: string | null;
  expiry_date: string | null;
  stock_before: number | string;
  stock_after: number | string;
  created_at: string;
};

type ReportState = {
  counterTotals: SnbCounterCalculatedRow[];
  counterSessions: SnbCounterSessionRow[];
  dailySummary: SnbDailyCounterSummaryRow[];
  cashierBills: SnbCashierBillRow[];
  salespersonBills: SnbSalespersonBillRow[];
  itemSales: SnbItemSalesRow[];
  categorySales: SnbCategorySalesRow[];
  discountBills: SnbDiscountBillRow[];
  supplierOutstanding: SnbSupplierOutstandingRow[];
  purchaseInvoices: SnbPurchaseInvoiceRow[];
  supplierPayments: SnbSupplierPaymentRow[];
  purchaseReturns: SnbPurchaseReturnRow[];
  purchaseReturnItems: SnbPurchaseReturnItemRow[];
  bookings?: import('@/lib/snbCanonicalHistory').AdvanceBooking[];
  cashierPayments: CashierPayment[];
  operationBills: BranchBillRecord[];
  operationReturns: ReturnRecord[];
};

type SnbPurchaseWorkflowSnapshot = {
  purchaseInvoices: SnbPurchaseInvoiceRow[];
  supplierOutstanding: SnbSupplierOutstandingRow[];
  supplierPayments: SnbSupplierPaymentRow[];
  purchaseReturns: SnbPurchaseReturnRow[];
  purchaseReturnItems: SnbPurchaseReturnItemRow[];
};

const EMPTY: ReportState = {
  counterTotals: [],
  counterSessions: [],
  dailySummary: [],
  cashierBills: [],
  salespersonBills: [],
  itemSales: [],
  categorySales: [],
  discountBills: [],
  supplierOutstanding: [],
  purchaseInvoices: [],
  supplierPayments: [],
  purchaseReturns: [],
  purchaseReturnItems: [],
  cashierPayments: [],
  operationBills: [],
  operationReturns: [],
};

type SnbOperationHistory = {
  bookings?: import('@/lib/snbCanonicalHistory').AdvanceBooking[];
  cashierPayments: CashierPayment[];
  operationBills: BranchBillRecord[];
  operationReturns: ReturnRecord[];
};

const fetchSnbOperationHistory = loadSnbCanonicalHistory;

async function fetchPaged(
  table: string,
  options: {
    dateColumn?: string;
    fromDate?: string;
    toDate?: string;
    orderColumn?: string;
    branchColumn?: string;
    // BUG FIX: this used to hardcode the filter value to "SNB" regardless of
    // what the caller passed — harmless today because the only caller
    // (useSnbCashSummary) always happened to be invoked with branch="SNB",
    // but the hook's own signature promises branch-scoping it didn't
    // actually deliver, which would have silently leaked SNB cash/session
    // data the moment this hook (or fetchPaged with branchColumn) was ever
    // reused for VRSNB/Hosur. Callers must now pass branchValue explicitly
    // whenever they pass branchColumn.
    branchValue?: string;
    columns?: string;
    maxRows?: number;
  } = {},
) {
  const pageSize = 1000;
  const maxRows = options.maxRows ?? 30000;
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; from < maxRows; from += pageSize) {
    let query = supabase.from(table).select(options.columns ?? "*");
    if (options.branchColumn) query = query.eq(options.branchColumn, options.branchValue ?? "SNB");
    if (options.dateColumn && options.fromDate) query = query.gte(options.dateColumn, options.fromDate);
    if (options.dateColumn && options.toDate) query = query.lte(options.dateColumn, options.toDate);
    if (options.orderColumn) query = query.order(options.orderColumn, { ascending: false });
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    const page = (data ?? []) as unknown as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

function rowsFromPayload<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

// PERF FIX (2026-09-27): snb_item_wise_sales_report / snb_category_wise_sales_report
// joined branch_bill_items unfiltered on every call (a full scan of the
// whole table regardless of the requested range, since the view had no
// way to push the caller's date filter onto that side of the join). These
// two ranged RPCs filter both sides explicitly -- see the migration
// comment on snb_item_wise_sales_report_ranged for the full root cause.
async function fetchRangedRpc<T>(fnName: string, fromDate: string, toDate: string): Promise<T[]> {
  const { data, error } = await supabase.rpc(fnName, { p_from_date: fromDate, p_to_date: toDate });
  if (error) throw new Error(`${fnName}: ${error.message}`);
  return (data ?? []) as T[];
}

async function fetchSnbPurchaseWorkflowSnapshot(
  fromDate: string,
  toDate: string,
): Promise<SnbPurchaseWorkflowSnapshot> {
  const { data, error } = await supabase.rpc("get_snb_purchase_workflow_data", {
    p_from_date: fromDate,
    p_to_date: toDate,
  });
  if (error) throw new Error(`get_snb_purchase_workflow_data: ${error.message}`);
  const payload = (data ?? {}) as Record<string, unknown>;
  return {
    purchaseInvoices: rowsFromPayload<SnbPurchaseInvoiceRow>(payload.purchaseInvoices),
    supplierOutstanding: rowsFromPayload<SnbSupplierOutstandingRow>(payload.supplierOutstanding),
    supplierPayments: rowsFromPayload<SnbSupplierPaymentRow>(payload.supplierPayments),
    purchaseReturns: rowsFromPayload<SnbPurchaseReturnRow>(payload.purchaseReturns),
    purchaseReturnItems: rowsFromPayload<SnbPurchaseReturnItemRow>(payload.purchaseReturnItems),
  };
}

function mergeRows<T>(
  groups: T[][],
  keyFor: (row: T) => string,
): T[] {
  const merged = new Map<string, T>();
  groups.flat().forEach((row, index) => {
    const key = keyFor(row) || `row:${index}`;
    merged.set(key, row);
  });
  return Array.from(merged.values());
}

function isMissingOptionalWorkflowRpc(message: string) {
  return /get_snb_purchase_workflow_data|could not find the function|schema cache|does not exist/i.test(message);
}

function isValidReportDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

export function asNumber(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

const sourceNames = ['Counter totals','Counter sessions','Daily summary','Cashier bills','Salesperson bills','Item sales','Category sales','Discount bills','Supplier outstanding','Purchase invoices','Supplier payments','Purchase returns','Return items','Purchase workflow','Branch sales history'];

export function useSnbAdminReports(fromDate: string, toDate: string, tab = "reports") {
  const [data, setData] = useState<ReportState>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const savedResults = useRef<PromiseSettledResult<any>[]>([]);
  const [failedSources, setFailedSources] = useState<{id:string;error:string}[]>([]);

  const load = useCallback(async (onlyIndex?:number) => {
    const requestId = ++requestIdRef.current;
    if (!isValidReportDate(fromDate) || !isValidReportDate(toDate) || fromDate > toDate) {
      setData(EMPTY);
      setLoading(false);
      setError("Select a valid From Date and To Date.");
      setRefreshedAt(new Date().toISOString());
      return;
    }

    setLoading(true);
    setError("");
    if(onlyIndex===undefined){setData(EMPTY);setFailedSources([]);savedResults.current=[];}
    const range = { fromDate, toDate };
    const tasks = [
      () => fetchPaged("snb_counter_calculated_totals", { ...range, dateColumn: "business_date", orderColumn: "business_date", columns: "counter_session_id,business_date,cashier_user_id,cashier_username,opening_cash,bill_count,gross_sales,billed_total,discounts,cash_sales,upi_sales,card_sales,credit_sales,credit_collected,credit_cash_collected,credit_upi_collected,credit_card_collected,credit_bank_collected,advance_collected,advance_cash_collected,returns,cash_refunds,net_sales,expected_cash_before_outflows" }),
      () => fetchPaged("branch_counter_sessions", { ...range, dateColumn: "business_date", orderColumn: "opened_at", branchColumn: "branch", columns: "id,branch,business_date,cashier_user_id,cashier_username,cashier_display_name,opening_cash,opened_at,status,gross_sales,discounts,returns,net_sales,cash_sales,upi_sales,card_sales,credit_sales,credit_collected,advance_collected,refunds,expenses,supplier_payments,bank_deposits,expected_cash,counted_cash,difference,bill_count,notes,closed_at,closed_by_username,credit_cash_collected,credit_upi_collected,credit_card_collected,credit_bank_collected,advance_cash_collected,advance_upi_collected,advance_card_collected,cash_refunds,opening_denominations,closing_denominations" }),
      () => fetchPaged("snb_daily_counter_summary", { ...range, dateColumn: "business_date", orderColumn: "business_date", columns: "business_date,closed_counter_count,open_counter_count,gross_sales,discounts,returns,net_sales,cash_sales,upi_sales,card_sales,credit_sales,credit_collected,advance_collected,expected_cash,counted_cash,difference" }),
      () => fetchPaged("snb_cashier_bill_report", { ...range, dateColumn: "created_at", orderColumn: "created_at", columns: "id,bill_no,created_at,cashier_user_id,cashier_username,counter_session_id,total,discount,balance,status" }),
      () => fetchPaged("snb_salesperson_bill_report", { ...range, dateColumn: "business_date", orderColumn: "created_at", columns: "bill_id,bill_no,created_at,business_date,salesperson,subtotal,discount,total,balance,status,cashier_username,counter_session_id" }),
      () => fetchRangedRpc<SnbItemSalesRow>("snb_item_wise_sales_report_ranged", fromDate, toDate),
      () => fetchRangedRpc<SnbCategorySalesRow>("snb_category_wise_sales_report_ranged", fromDate, toDate),
      () => fetchPaged("snb_bill_discount_report", { ...range, dateColumn: "business_date", orderColumn: "bill_datetime", columns: "bill_id,bill_no,business_date,bill_datetime,cashier,salesperson,customer_name,subtotal,discount,discount_percent,tax,round_off,total,effective_discount_percent" }),
      // EGRESS FIX: these two are deliberately NOT scoped to the selected date
      // range — an invoice from months ago that's still unpaid must keep
      // showing up as outstanding even when the admin is only looking at
      // "today". They previously had no bound at all though (up to 30,000
      // rows paginated, unconditionally, every refresh); capped instead so a
      // growing multi-year history can't balloon this call indefinitely.
      () => fetchPaged("snb_supplier_outstanding_report", { orderColumn: "created_at", columns: "purchase_invoice_id,supplier_name,invoice_number,invoice_date,total_amount,paid_amount,balance_amount,payment_method,sync_status,created_at,updated_at", maxRows: 4000 }),
      () => fetchPaged("snb_purchase_invoices", { orderColumn: "created_at", columns: "id,supplier_name,invoice_number,invoice_date,total_amount,paid_amount,balance_amount,return_amount,payment_method,sync_status,synced_at,synced_by,remarks,created_by,created_at,updated_at,revision_number,revision_pending,last_edit_reason", maxRows: 4000 }),
      () => fetchPaged("snb_supplier_payments", { ...range, dateColumn: "payment_date", orderColumn: "payment_date", columns: "id,purchase_invoice_id,supplier_name,payment_date,amount,payment_method,reference_no,remarks,paid_by,paid_by_user_id,counter_session_id,payment_batch_id,batch_total,allocation_order,created_at" }),
      () => fetchPaged("snb_purchase_returns", { ...range, dateColumn: "return_date", orderColumn: "created_at", columns: "id,return_no,purchase_invoice_id,supplier_name,invoice_number,return_date,reason_type,settlement_type,credit_note_no,reference_no,remarks,total_amount,entered_by,status,created_at" }),
      () => fetchPaged("snb_purchase_return_items", { orderColumn: "created_at", columns: "id,purchase_return_id,purchase_invoice_item_id,item_name,quantity,unit,rate,tax,discount,line_total,item_reason,batch_no,expiry_date,stock_before,stock_after,created_at" }),
      () => fetchSnbPurchaseWorkflowSnapshot(fromDate, toDate),
      () => fetchSnbOperationHistory(fromDate, toDate, tab === 'cashier-report' || tab === 'history'),
    ];
    const results: PromiseSettledResult<any>[] = onlyIndex===undefined ? tasks.map(() => ({ status: "fulfilled", value: [] })) : [...savedResults.current];
    if(onlyIndex===undefined)results[14] = { status: 'fulfilled', value: { operationBills: [], operationReturns: [], cashierPayments: [] } };
    for (const index of onlyIndex===undefined?snbReportSources(tab):[onlyIndex]) {
      if (requestId !== requestIdRef.current) return;
      try { results[index] = { status: "fulfilled", value: await tasks[index]() }; }
      catch (reason) { results[index] = { status: "rejected", reason }; }
    }

    // A slower request for an earlier date range must not replace the latest report.
    if (requestId !== requestIdRef.current) return;
    savedResults.current=results;
    setFailedSources(results.flatMap((r,index)=>r.status==='rejected'?[{id:sourceNames[index],error:r.reason instanceof Error?r.reason.message:String(r.reason)}]:[]));

    const workflowResult = results[13];
    const operationHistoryResult = results.slice(14, 15)[0];
    const workflow = workflowResult.status === "fulfilled"
      ? workflowResult.value as SnbPurchaseWorkflowSnapshot
      : null;
    const errors = results
      .slice(0, 13)
      .flatMap((result, index) => {
        if (result.status !== "rejected") return [];
        if (workflow && index >= 8 && index <= 12) return [];
        if (index === 8 && results[9].status === "fulfilled") return [];
        return [result.reason instanceof Error ? result.reason.message : String(result.reason)];
      });
    const rows = (index: number) => results[index].status === "fulfilled" ? results[index].value : [];
    if (workflowResult.status === "rejected") {
      const workflowError = workflowResult.reason instanceof Error
        ? workflowResult.reason.message
        : String(workflowResult.reason);
      const directPurchaseSourcesFailed = results[8].status === "rejected" || results[9].status === "rejected";
      if ((snbReportSources(tab).includes(13) || directPurchaseSourcesFailed) && !isMissingOptionalWorkflowRpc(workflowError)) errors.push(workflowError);
    }
    if (operationHistoryResult.status === 'rejected') {
      errors.push(operationHistoryResult.reason instanceof Error
        ? operationHistoryResult.reason.message
        : String(operationHistoryResult.reason));
    }
    const operationHistory: SnbOperationHistory = operationHistoryResult.status === 'fulfilled'
      ? operationHistoryResult.value as SnbOperationHistory
      : { operationBills: [], operationReturns: [], cashierPayments: [] };

    const purchaseInvoices = mergeRows<SnbPurchaseInvoiceRow>([
      rows(9) as SnbPurchaseInvoiceRow[],
      workflow?.purchaseInvoices ?? [],
    ], (row) => String(row.id || `${row.supplier_name}|${row.invoice_number}`));
    const derivedOutstanding = purchaseInvoices.map((invoice) => ({
      purchase_invoice_id: invoice.id,
      supplier_name: invoice.supplier_name,
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      total_amount: invoice.total_amount,
      paid_amount: invoice.paid_amount,
      balance_amount: invoice.balance_amount,
      return_amount: invoice.return_amount,
      payment_method: invoice.payment_method,
      sync_status: invoice.sync_status,
      created_at: invoice.created_at,
      updated_at: invoice.updated_at,
    } satisfies SnbSupplierOutstandingRow));
    const supplierOutstanding = mergeRows<SnbSupplierOutstandingRow>([
      derivedOutstanding,
      rows(8) as SnbSupplierOutstandingRow[],
      workflow?.supplierOutstanding ?? [],
    ], (row) => String(row.purchase_invoice_id || `${row.supplier_name}|${row.invoice_number}`));
    const supplierPayments = mergeRows<SnbSupplierPaymentRow>([
      rows(10) as SnbSupplierPaymentRow[],
      workflow?.supplierPayments ?? [],
    ], (row) => String(row.id || `${row.payment_batch_id}|${row.purchase_invoice_id}|${row.payment_date}`));
    const purchaseReturns = mergeRows<SnbPurchaseReturnRow>([
      rows(11) as SnbPurchaseReturnRow[],
      workflow?.purchaseReturns ?? [],
    ], (row) => String(row.id || row.return_no));
    const purchaseReturnItems = mergeRows<SnbPurchaseReturnItemRow>([
      rows(12) as SnbPurchaseReturnItemRow[],
      workflow?.purchaseReturnItems ?? [],
    ], (row) => String(row.id || `${row.purchase_return_id}|${row.purchase_invoice_item_id}`));

    setData({
      counterTotals: rows(0) as SnbCounterCalculatedRow[],
      counterSessions: rows(1) as SnbCounterSessionRow[],
      dailySummary: rows(2) as SnbDailyCounterSummaryRow[],
      cashierBills: rows(3) as SnbCashierBillRow[],
      salespersonBills: rows(4) as SnbSalespersonBillRow[],
      itemSales: rows(5) as SnbItemSalesRow[],
      categorySales: rows(6) as SnbCategorySalesRow[],
      discountBills: rows(7) as SnbDiscountBillRow[],
      supplierOutstanding,
      purchaseInvoices,
      supplierPayments,
      purchaseReturns,
      purchaseReturnItems,
      bookings: operationHistory.bookings || [],
      cashierPayments: operationHistory.cashierPayments || [],
      operationBills: operationHistory.operationBills,
      operationReturns: operationHistory.operationReturns,
    });
    setError(errors.join(" | "));
    setRefreshedAt(new Date().toISOString());
    setLoading(false);
  }, [fromDate, toDate, tab]);
  const refresh=useCallback(()=>load(),[load]);
  const retrySource=useCallback((id:string)=>{const index=sourceNames.indexOf(id);if(Number.isInteger(index)&&index>=0&&index<15&&savedResults.current[index]?.status==='rejected')void load(index);},[load]);

  useEffect(() => {
    void refresh();
    return()=>{++requestIdRef.current;};
  }, [refresh]);

  const hasDatabaseReports = useMemo(
    () => Object.values(data).some((rows) => rows.length > 0),
    [data],
  );

  return { ...data, loading, error, refreshedAt, refresh, retrySource, failedSources, hasDatabaseReports };
}

// ─── Lightweight, all-time cash summary (Bank Deposits / Current Cash tabs) ────
// Deliberately queries only the two small tables these tabs actually need
// (one row per counter session, one row per supplier payment) instead of the
// full 15-table admin report set. The full useSnbAdminReports() hook fetches
// large per-bill / per-item tables which, when queried across the entire
// history with no date bound, can hit the database statement timeout.
export type SnbCashSummaryRow = {
  business_date: string;
  branch?: string | null;
  cash_sales: number | string | null;
  upi_sales: number | string | null;
  card_sales: number | string | null;
  gross_sales: number | string | null;
  net_sales: number | string | null;
  credit_collected: number | string | null;
  advance_collected: number | string | null;
  expenses: number | string | null;
  supplier_payments: number | string | null;
};

export function useSnbCashSummary(branch: string) {
  const [counterSessions, setCounterSessions] = useState<SnbCashSummaryRow[]>([]);
  const [supplierPayments, setSupplierPayments] = useState<SnbSupplierPaymentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const refresh = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError("");
    // EGRESS FIX: these two intentionally stay all-time (a cash/bank position
    // is a cumulative running total, so bounding it by date would silently
    // understate the balance) — but they're now capped so a multi-year
    // history can't turn into an unbounded, ever-growing download.
    const results = await Promise.allSettled([
      fetchPaged("branch_counter_sessions", {
        branchColumn: "branch",
        branchValue: branch,
        orderColumn: "business_date",
        columns: "business_date,branch,cash_sales,upi_sales,card_sales,gross_sales,net_sales,credit_collected,advance_collected,expenses,supplier_payments",
        maxRows: 5000,
      }),
      fetchPaged("snb_supplier_payments", {
        orderColumn: "payment_date",
        maxRows: 5000,
        columns: "id,supplier_name,payment_date,amount,payment_method",
      }),
    ]);
    if (requestId !== requestIdRef.current) return;

    const errors: string[] = [];
    if (results[0].status === "fulfilled") setCounterSessions(results[0].value as SnbCashSummaryRow[]);
    else errors.push(results[0].reason instanceof Error ? results[0].reason.message : String(results[0].reason));

    if (results[1].status === "fulfilled") setSupplierPayments(results[1].value as SnbSupplierPaymentRow[]);
    else errors.push(results[1].reason instanceof Error ? results[1].reason.message : String(results[1].reason));

    setError(errors.join(" | "));
    setRefreshedAt(new Date().toISOString());
    setLoading(false);
  }, [branch]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { counterSessions, supplierPayments, loading, error, refreshedAt, refresh };
}
