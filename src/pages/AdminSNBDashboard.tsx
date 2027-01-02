import {partyKey} from '@/lib/creditParty';
import {buildCashierSalesRows,billLabel,paymentHistory} from '@/lib/cashierSalesReport';
import { ReportSourceFailures } from '@/components/ReportSourceFailures';
import { AdminReportDateRange, AdminSummaryCard } from '@/components/admin/AdminReportControls';
import { allocateReportItems } from "@/lib/reportItemAllocation";
// src/pages/AdminSNBDashboard.tsx
// SNB Admin Dashboard – manager control center for sales, returns, stock, purchase, balance, salesperson, closure and reports.
import {
  Fragment,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useRef,
  type ElementType,
  type ReactNode,
} from "react";
import { useSearchParams } from "react-router-dom";
import { jsPDF } from "jspdf";
import { cn, roundQty, sanitizeDecimalInput } from "@/lib/utils";
import { useBranchLedger } from "@/hooks/useBranchLedger";
import { asNumber, useSnbAdminReports, useSnbCashSummary } from "@/hooks/useSnbAdminReports";
import { supabase, fetchAllRows } from "@/lib/supabase";
import { useAuthStore } from "@/stores/authStore";
import { useBranchStore, type BranchDataScope } from "@/branch/branchStore";
import AdvanceClosingReportTab from "@/components/admin/AdvanceClosingReportTab";
import DailySalesTab from "@/components/admin/DailySalesTab";
import { EditCreditPaymentModeModal } from "@/components/admin/AdminCreditTab";
import BranchUpiClosureReport from "@/components/admin/BranchUpiClosureReport";
import SnbCreditBillActions from "@/components/admin/SnbCreditBillActions";
import SnbCreditPaymentBatch from "@/components/admin/SnbCreditPaymentBatch";
import {
  money,
  useBranchOpsStore,
  type BranchBillRecord,
  type PurchaseRecord,
  type QuotationRecord,
  type SalespersonProfile,
  type StockCountPostingIssue,
} from "@/branch/branchOpsStore";
import { useBranchCatalogStore } from "@/stores/branchCatalogStore";
import { printAccountingVoucher, printCounterBill, printHtml } from "@/branch/printUtils";
import { downloadExcel, downloadExcelWorkbook } from "@/lib/excelDownload";
import { useNotificationStore } from "@/bakery/notificationStore";
import {
  fetchStockCountClaims,
  releaseStockCountClaim,
  subscribeStockCountClaims,
  stockCountBusinessDate,
  fetchStockAuditGroups,
  createStockAuditGroup,
  deactivateStockAuditGroup,
  assignItemsToStockAuditGroup,
  fetchStockCountGroupAssignment,
  type StockCountGroupClaim,
  type StockAuditGroup,
  type StockGroup,
} from "@/bakery/stockCountClaims";
import type { Branch } from "@/branch/types";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  AlertTriangle,
  Banknote,
  ArrowUpDown,
  Eye,
  BarChart3,
  Bell,
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  Database,
  Download,
  FileSpreadsheet,
  Filter,
  History,
  IndianRupee,
  Landmark,
  LayoutDashboard,

  MessageSquareWarning,
  Package,
  PackageCheck,
  Pencil,
  Plus,
  Printer,
  Receipt,
  RefreshCcw,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingCart,
  Smartphone,
  Store,
  Trash2,
  Truck,
  UserRound,
  WalletCards,
  X,
} from "lucide-react";

const BRANCH: Branch = "SNB";

// FEATURE (2026-08-22): "this issue should not occur again" — the root
// cause of missing supplier names was that the purchase invoice/order
// forms accept a typed supplier name without requiring it to match the
// formal Suppliers list, so real suppliers used on real invoices were
// never actually added there. This keeps the two in sync going forward:
// called right before an invoice/order save, it checks the name
// (trimmed, case-insensitive — matching how the historical backfill
// consolidated case variants like "VRSNB Foods LLP" / "vrsnb foods llp")
// against the existing list for this branch, and only creates a new
// supplier record if nothing matches. Mobile uses the same
// clearly-labeled placeholder as the backfill, since invoices don't carry
// a supplier phone number — an admin can fill in the real one later from
// the Suppliers tab, same as with the backfilled entries.
function ensureSupplierExists(
  supplierName: string,
  suppliers: { branch: Branch; name: string }[],
  addSupplier: ReturnType<typeof useBranchOpsStore.getState>["addSupplier"],
  userName: string,
) {
  const trimmed = supplierName.trim();
  if (!trimmed) return;
  const alreadyExists = suppliers.some(
    (s) => s.branch === BRANCH && s.name.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  if (alreadyExists) return;
  addSupplier({
    branch: BRANCH,
    name: trimmed,
    mobile: "NEEDS PHONE NUMBER",
    address: "",
    gstNumber: "",
    itemsProvided: "",
    notes: "Auto-added from a purchase invoice/order — mobile number needs to be added.",
    createdBy: userName,
  });
}

type TabId =
  | "overview"
  | "sales"
  | "stock"
  | "stock-synced"
  | "update-stock"
  | "suppliers"
  | "expenses"
  | "complaints"
  | "waste"
  | "quotations"
  | "credit"
  | "invoices"
  | "purchase-returns"
  | "payments"
  | "bank"
  | "current-cash"
  | "salespersons"
  | "salesperson-report"
  | "cashier-report"
  | "cashier-closure"
  | "closure"
  | "reports"
  | "audit-stock"
  | "history"
  | "advance-closing"
  | "daily-sales"
  | "notifications";

const TABS: Array<{
  id: TabId;
  label: string;
  icon: ElementType;
  adminOnly?: boolean;
}> = [
  { id: "overview", label: "Dashboard Overview", icon: LayoutDashboard },
  { id: "sales", label: "Sales & Returns", icon: Receipt },
  { id: "stock", label: "Low Stock / Stock", icon: Package },
  { id: "stock-synced", label: "Stock Synced", icon: PackageCheck, adminOnly: true },
  { id: "update-stock", label: "Update Stock", icon: Pencil, adminOnly: true },
  { id: "suppliers", label: "Suppliers", icon: Truck, adminOnly: true },
  { id: "expenses", label: "Expenses", icon: Banknote, adminOnly: true },
  { id: "complaints", label: "Complaints", icon: MessageSquareWarning, adminOnly: true },
  { id: "waste", label: "Waste Logs", icon: Trash2, adminOnly: true },
  { id: "quotations", label: "Quotations", icon: FileSpreadsheet, adminOnly: true },
  { id: "credit", label: "Credit", icon: WalletCards, adminOnly: true },
  {
    id: "invoices",
    label: "Purchase Invoices",
    icon: ShoppingCart,
    adminOnly: true,
  },
  {
    id: "purchase-returns",
    label: "Purchase Returns",
    icon: RotateCcw,
    adminOnly: true,
  },
  {
    id: "payments",
    label: "Supplier Payments",
    icon: WalletCards,
    adminOnly: true,
  },
  { id: "bank", label: "Bank Deposits", icon: Landmark, adminOnly: true },
  { id: "current-cash", label: "Current Cash", icon: IndianRupee, adminOnly: true },
  {
    id: "salespersons",
    label: "Salesperson Management",
    icon: UserRound,
    adminOnly: true,
  },
  {
    id: "salesperson-report",
    label: "Salesperson Report",
    icon: BarChart3,
    adminOnly: true,
  },
  {
    id: "cashier-report",
    label: "Cashier Report",
    icon: BarChart3,
    adminOnly: true,
  },
  {
    id: "cashier-closure",
    label: "Cashier Closed",
    icon: CalendarClock,
    adminOnly: true,
  },
  {
    id: "closure",
    label: "Daily Closure Report",
    icon: CalendarClock,
    adminOnly: true,
  },
  {
    id: "reports",
    label: "Branch Reports",
    icon: FileSpreadsheet,
    adminOnly: true,
  },
  {
    id: "audit-stock",
    label: "Stock Audit",
    icon: PackageCheck,
    adminOnly: true,
  },
  { id: "history", label: "History", icon: History, adminOnly: true },
  {
    id: "advance-closing",
    label: "Advance Order Closing Report",
    icon: FileSpreadsheet,
    adminOnly: true,
  },
  {
    id: "daily-sales",
    label: "Daily Sales",
    icon: BarChart3,
    adminOnly: true,
  },
  {
    id: "notifications",
    label: "Notifications & Alerts",
    icon: Bell,
    adminOnly: true,
  },
];

function dateInput(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function startOfDay(value: string) {
  const d = value ? new Date(`${value}T00:00:00`) : new Date(0);
  d.setHours(0, 0, 0, 0);
  return d;
}

function endOfDay(value: string) {
  const d = value
    ? new Date(`${value}T23:59:59`)
    : new Date("2999-12-31T23:59:59");
  d.setHours(23, 59, 59, 999);
  return d;
}

function inRange(iso: string, fromDate: string, toDate: string) {
  const time = new Date(iso).getTime();
  return (
    time >= startOfDay(fromDate).getTime() && time <= endOfDay(toDate).getTime()
  );
}

function localDateKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function useSNBCatalog() {
  const catalogue = useBranchCatalogStore((state) => state.items.SNB);
  return useMemo(() => catalogue.filter((item) => item.active), [catalogue]);
}

function normal(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Same round-off convention as branch sales billing: 2-decimal money rounding,
// and whole-rupee rounding for the final payable total.
const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const roundWholeRupee = (value: number) => Math.round(Math.max(0, value));

function isSyncedPurchaseStatus(value: unknown) {
  const status = normal(String(value ?? ""));
  return status.includes("synced")
    && !status.includes("not synced")
    && !status.includes("unsynced");
}

function purchaseUnitFromCatalog(uom?: string): NonNullable<PurchaseRecord["unit"]> {
  return uom === "Kgs" ? "kg" : "nos";
}

function dedupeStockRows<T extends { itemName: string; quantity?: number; minThreshold?: number; updatedAt?: string; lastUpdatedAt?: string }>(rows: T[]) {
  const map = new Map<string, T>();
  [...rows].sort((a, b) => Number(new Date(a.updatedAt || a.lastUpdatedAt || 0)) - Number(new Date(b.updatedAt || b.lastUpdatedAt || 0))).forEach((row) => {
    const key = normal(row.itemName);
    // Duplicate rows for the same item are a data sync artifact, not separate
    // stock batches — keep the latest record instead of summing quantities
    // (summing was doubling stock numbers whenever an item appeared twice).
    map.set(key, row);
  });
  return Array.from(map.values()).sort((a, b) => a.itemName.localeCompare(b.itemName));
}

function csvDownload(
  filename: string,
  rows: Array<Record<string, string | number | boolean | null | undefined>>,
) {
  const base = filename.replace(/\.(csv|xlsx?|xls)$/i, "");
  const title = base.replace(/[_-]+/g, " ").trim() || "SNB Report";
  downloadExcel(`${base}.xls`, title, rows);
}

// Manual-refresh helper for tabs whose list is populated purely from
// useBranchOpsStore's persisted snapshot (suppliers, expenses, quotations,
// stock audit reports, bank deposits, notifications) with no dedicated
// per-entity live fetch of their own. persist.rehydrate() re-runs the same
// Supabase hydration query the store used on first load, so it's the real
// "force a fresh re-fetch" action available for these views.
function useOpsStoreRefresh() {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      await useBranchOpsStore.persist.rehydrate();
    } finally {
      setRefreshing(false);
    }
  };
  return { refreshing, refresh };
}

function amountForLegacyPayment(
  method: string | null,
  mode: "cash" | "upi" | "card" | "credit",
) {
  const m = (method || "").toLowerCase();
  if (mode === "cash") return m === "cash" || m.includes("cash");
  if (mode === "upi") return m === "upi" || m.includes("upi");
  if (mode === "card") return m === "card" || m.includes("card");
  return m === "credit";
}

function Kpi({
  label,
  value,
  sub,
  icon,
  tone = "slate",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon: ReactNode;
  tone?: "slate" | "green" | "amber" | "red" | "blue" | "purple";
}) {
  return <AdminSummaryCard label={label} value={value} sub={sub} icon={icon} tone={tone} />;
}

function Panel({
  title,
  icon,
  action,
  children,
  className,
}: {
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-[1.75rem] border border-slate-200 bg-white shadow-sm",
        className,
      )}
    >
      <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          {icon && (
            <div className="flex size-9 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 ring-1 ring-amber-100">
              {icon}
            </div>
          )}
          <h2 className="text-base font-black text-slate-950">{title}</h2>
        </div>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="space-y-1 text-xs font-black uppercase tracking-wide text-slate-500">
      <span>{label}</span>
      {children}
      {hint && <span className="block text-[10px] font-semibold normal-case tracking-normal text-slate-400">{hint}</span>}
    </label>
  );
}

const inputCls =
  "w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 outline-none transition focus:border-amber-400 focus:ring-4 focus:ring-amber-100";
const btnCls =
  "inline-flex items-center justify-center gap-2 rounded-2xl px-4 py-2 text-sm font-black transition active:scale-[0.98]";

function StatusBadge({
  children,
  tone = "slate",
}: {
  children: ReactNode;
  tone?: "green" | "amber" | "red" | "blue" | "purple" | "slate";
}) {
  const cls = {
    green: "bg-emerald-100 text-emerald-700",
    amber: "bg-amber-100 text-amber-800",
    red: "bg-red-100 text-red-700",
    blue: "bg-blue-100 text-blue-700",
    purple: "bg-purple-100 text-purple-700",
    slate: "bg-slate-100 text-slate-700",
  }[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wide",
        cls,
      )}
    >
      {children}
    </span>
  );
}

function PaymentSplitCard({
  label,
  value,
  icon,
  tone,
}: {
  label: string;
  value: number;
  icon: ReactNode;
  tone: "green" | "blue" | "purple" | "amber";
}) {
  const cls = {
    green: "bg-emerald-50 text-emerald-700 ring-emerald-100",
    blue: "bg-blue-50 text-blue-700 ring-blue-100",
    purple: "bg-purple-50 text-purple-700 ring-purple-100",
    amber: "bg-amber-50 text-amber-700 ring-amber-100",
  }[tone];
  return (
    <div className={cn("rounded-3xl p-4 ring-1", cls)}>
      <div className="flex items-center justify-between text-xs font-black uppercase tracking-wide opacity-80">
        {label}
        {icon}
      </div>
      <p className="mt-2 text-xl font-black tabular-nums">{money(value)}</p>
    </div>
  );
}

export default function AdminSNBDashboard() {
  const { currentUser } = useAuthStore();
  const catalogItems = useSNBCatalog();
  const { loadCatalog, subscribe } = useBranchCatalogStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const { stock, sales, creditSales: dbCreditSales, creditPayments: dbCreditPayments, fetchBranchData, fetchCreditPayments } = useBranchStore();
  const {
    bills,
    returns,
    purchases,
    purchasePayments,
    cashMovements,
    bankDeposits,
    notifications,
    expenses,
    refreshSalespeople,
  } = useBranchOpsStore();

  const today = dateInput();
  const requestedTab = searchParams.get("tab") as TabId | null;
  const initialTab = requestedTab && TABS.some((item) => item.id === requestedTab) ? requestedTab : "overview";
  const [tab, setTab] = useState<TabId>(initialTab);
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [lowStockOpen, setLowStockOpen] = useState(true);
  const [lowSearch, setLowSearch] = useState("");
  const [notice, setNotice] = useState("");
  const adminLedger = useBranchLedger(fromDate, toDate, [BRANCH], !['cashier-closure','closure'].includes(tab));
  const dbReports = useSnbAdminReports(fromDate, toDate, tab);

  const userName =
    currentUser?.username || currentUser?.displayName || "SNB Admin";
  const role = currentUser?.role || "";
  const canManage = ["admin_snb", "admin", "owner"].includes(role);
  const selectTab = (next: TabId) => {
    setTab(next);
    setSearchParams(next === "overview" ? {} : { tab: next });
  };

  useEffect(() => {
    const nextTab = requestedTab && TABS.some((item) => item.id === requestedTab) ? requestedTab : "overview";
    setTab((current) => current === nextTab ? current : nextTab);
  }, [requestedTab]);

  // DURABLE FIX (2026-08-12): fetch the salesperson roster once here, at the
  // dashboard root, instead of relying on the Salesperson Management tab's
  // own on-mount refresh — that only runs if an admin happens to open that
  // specific tab. Doing it at the root guarantees every screen that reads
  // `salespeople` (management, reports, dropdowns, present or future) always
  // sees the true current roster, not a stale persisted snapshot. See the
  // matching fix + longer explanation in BranchDashboard.tsx.
  useEffect(() => {
    void refreshSalespeople(BRANCH);
  }, [refreshSalespeople]);

  useEffect(() => {
    void loadCatalog('SNB');
    return subscribe('SNB');
  }, [loadCatalog, subscribe]);

  useEffect(() => {
    void fetchBranchData(BRANCH, false, ['stock', 'sales', 'credit']);
    fetchCreditPayments(BRANCH);
  }, [fetchBranchData, fetchCreditPayments]);

  const branchStock = useMemo(() => {
    const catalogueNames = new Set(catalogItems.map((item) => normal(item.name)));
    return dedupeStockRows(stock[BRANCH] || []).filter((item) =>
      catalogueNames.has(normal(item.itemName)),
    );
  }, [stock, catalogItems]);
  const branchSalesRows = useMemo(() => sales[BRANCH] || [], [sales]);
  const branchBills = useMemo(
    () => dbReports.refreshedAt
      ? dbReports.operationBills
      : bills.filter(
        (b) => b.branch === BRANCH && inRange(b.createdAt, fromDate, toDate),
      ),
    [bills, dbReports.operationBills, dbReports.refreshedAt, fromDate, toDate],
  );
  const branchReturns = useMemo(
    () => dbReports.refreshedAt
      ? dbReports.operationReturns
      : returns.filter(
        (r) => r.branch === BRANCH && inRange(r.createdAt, fromDate, toDate),
      ),
    [returns, dbReports.operationReturns, dbReports.refreshedAt, fromDate, toDate],
  );
  const billedBillNos = useMemo(
    () =>
      new Set(branchBills.map((b) => b.billNo)),
    [branchBills],
  );
  const legacySalesRows = useMemo(
    () => {
      if (dbReports.loading || dbReports.refreshedAt) return [];
      return branchSalesRows.filter(
        (s) =>
          inRange(s.soldAt, fromDate, toDate) &&
          (!s.billNo || !billedBillNos.has(s.billNo)),
      );
    },
    [branchSalesRows, dbReports.loading, dbReports.refreshedAt, fromDate, toDate, billedBillNos],
  );

  const grossFromBills = branchBills.reduce((sum, bill) => sum + bill.total, 0);
  const grossFromLegacy = legacySalesRows.reduce(
    (sum, row) => sum + (row.unitPrice ?? 0) * row.quantitySold,
    0,
  );
  const rawGrossSales = grossFromBills + grossFromLegacy;
  const returnAmount = branchReturns.reduce((sum, ret) => sum + ret.total, 0);
  const rawNetSales = Math.max(0, rawGrossSales - returnAmount);
  const rawBillsCount =
    branchBills.length +
    new Set(legacySalesRows.map((s) => s.billNo || s.id)).size;
  const rawAvgBillValue = rawBillsCount > 0 ? rawNetSales / rawBillsCount : 0;

  const cashSales =
    branchBills.reduce(
      (sum, b) =>
        sum +
        (b.paymentMode === "cash"
          ? b.total
          : b.paymentMode === "split"
            ? (b.split?.cash ?? 0)
            : 0),
      0,
    ) +
    legacySalesRows
      .filter((s) => amountForLegacyPayment(s.paymentMethod, "cash"))
      .reduce((sum, s) => sum + (s.unitPrice ?? 0) * s.quantitySold, 0);
  const upiSales =
    branchBills.reduce(
      (sum, b) =>
        sum +
        (b.paymentMode === "upi"
          ? b.total
          : b.paymentMode === "split"
            ? (b.split?.upi ?? 0)
            : 0),
      0,
    ) +
    legacySalesRows
      .filter((s) => amountForLegacyPayment(s.paymentMethod, "upi"))
      .reduce((sum, s) => sum + (s.unitPrice ?? 0) * s.quantitySold, 0);
  const cardSales =
    branchBills.reduce(
      (sum, b) =>
        sum +
        (b.paymentMode === "card"
          ? b.total
          : b.paymentMode === "split"
            ? (b.split?.card ?? 0)
            : 0),
      0,
    ) +
    legacySalesRows
      .filter((s) => amountForLegacyPayment(s.paymentMethod, "card"))
      .reduce((sum, s) => sum + (s.unitPrice ?? 0) * s.quantitySold, 0);
  const creditBillAmount =
    branchBills
      .filter((b) => b.paymentMode === "credit")
      .reduce((sum, b) => sum + b.total, 0) +
    legacySalesRows
      .filter((s) => amountForLegacyPayment(s.paymentMethod, "credit"))
      .reduce((sum, s) => sum + (s.unitPrice ?? 0) * s.quantitySold, 0);
  const ledgerRows = adminLedger.closureRows.filter((row) => row.branch === BRANCH);
  const hasLedgerRows = ledgerRows.length > 0;
  // BUG FIX (audit 2026-09-02): this subtracted advance_collected +
  // advance_balance_collected from sales_total, so it disagreed with this same row's
  // own cash/upi/card/credit breakdown just below (finalCashSales/finalUpiSales/
  // finalCardSales/finalCreditBillAmount, none of which are similarly adjusted) —
  // the exact "headline total vs. its own breakdown" bug already fixed elsewhere this
  // session in OwnerDashboard.tsx and AdminDashboard.tsx's closureRows (see the matching
  // comment there), but this file — the one those fixes were modeled on — still had its
  // own original copy of the bug. sales_total is the real, confirmed-correct total
  // (matches branch_bill_headers exactly); use it directly so the headline always equals
  // the sum of its own breakdown.
  const ledgerGrossSales = ledgerRows.reduce(
    (sum, row) => sum + Math.max(0, adminLedger.toNumber(row.sales_total)),
    0,
  );
  const ledgerCashSales = ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.cash_total), 0);
  const ledgerUpiSales = ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.upi_total), 0);
  const ledgerCardSales = ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.card_total), 0);
  const ledgerCreditBillAmount = ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.credit_billed), 0);
  const ledgerAdvanceCollected = ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.advance_collected), 0);
  const ledgerAdvanceBalanceCollected = ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.advance_balance_collected), 0);
  const ledgerBillsCount = ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.bill_count), 0);
  const grossSales = hasLedgerRows ? ledgerGrossSales : rawGrossSales;
  const netSales = Math.max(0, grossSales - returnAmount);
  const billsCount = hasLedgerRows ? ledgerBillsCount : rawBillsCount;
  const avgBillValue = billsCount > 0 ? grossSales / billsCount : rawAvgBillValue;
  const finalCashSales = hasLedgerRows ? ledgerCashSales : cashSales;
  const finalUpiSales = hasLedgerRows ? ledgerUpiSales : upiSales;
  const finalCardSales = hasLedgerRows ? ledgerCardSales : cardSales;
  const finalCreditBillAmount = hasLedgerRows ? ledgerCreditBillAmount : creditBillAmount;
  const advanceCollectionsFallback = cashMovements
    .filter(
      (m) =>
        m.branch === BRANCH &&
        inRange(m.dateTime, fromDate, toDate) &&
        m.direction === "in" &&
        /advance/i.test(m.purpose || ""),
    )
    .reduce((sum, m) => sum + m.amount, 0);
  const advanceCollected = hasLedgerRows ? ledgerAdvanceCollected : advanceCollectionsFallback;
  const advanceBalanceCollected = hasLedgerRows ? ledgerAdvanceBalanceCollected : 0;
  const expenseAmount = expenses
    .filter((e) => e.branch === BRANCH && inRange(`${e.expenseDate}T12:00:00`, fromDate, toDate))
    .reduce((sum, e) => sum + e.amount, 0);
  const transparentGrossSales = hasLedgerRows ? ledgerGrossSales : rawGrossSales;
  const salesBreakdown = {
    billSales: transparentGrossSales,
    advanceCollected,
    advanceBalanceCollected,
    creditBilled: finalCreditBillAmount,
    creditCollected: 0,
    returns: returnAmount,
    expenses: expenseAmount,
    netSales,
    totalCollections:
      finalCashSales +
      finalUpiSales +
      finalCardSales +
      (hasLedgerRows ? 0 : advanceCollected + advanceBalanceCollected),
  };

  const lowStockRows = useMemo(() => {
    const query = lowSearch.trim().toLowerCase();
    return branchStock
      .filter((item) => item.quantity <= (item.minThreshold ?? 10))
      .filter((item) => !query || item.itemName.toLowerCase().includes(query))
      .sort(
        (a, b) =>
          a.quantity -
          (a.minThreshold ?? 10) -
          (b.quantity - (b.minThreshold ?? 10)),
      );
  }, [branchStock, lowSearch]);

  const movementRows = useMemo(
    () => cashMovements.filter((m) => m.branch === BRANCH),
    [cashMovements],
  );
  const movementInRange = useMemo(
    () => movementRows.filter((m) => inRange(m.dateTime, fromDate, toDate)),
    [movementRows, fromDate, toDate],
  );
  const balanceByMode = (mode: "cash" | "upi" | "card" | "bank") =>
    movementInRange
      .filter((m) => m.paymentMode === mode)
      .reduce(
        (sum, m) => sum + (m.direction === "in" ? m.amount : -m.amount),
        0,
      );
  // Money deposited to the owner's bank account has left the branch's
  // control entirely — it is NOT cash the admin still holds. This total is
  // for record-keeping only and must never be added back into "available"
  // funds at the branch.
  // Bank balance is the total actually deposited. Do not combine it with
  // the matching cash-movement outflow, otherwise Bank Transfer deposits
  // cancel themselves and show an incorrect zero/negative balance.
  const bankBalance = bankDeposits
    .filter((d) => d.branch === BRANCH && inRange(d.createdAt, fromDate, toDate))
    .reduce((sum, d) => sum + d.amount, 0);
  const cashBalance = balanceByMode("cash");
  const upiBalance = balanceByMode("upi");
  const cardBalance = balanceByMode("card");

  const pendingCredit = (dbCreditSales[BRANCH] || []).filter((c) => c.status !== "settled").reduce((sum, c) => sum + c.creditAmount, 0);
  const creditPaymentsInRange = (dbCreditPayments[BRANCH] || []).filter((p) => inRange(p.createdAt, fromDate, toDate));
  const clearedCredit = creditPaymentsInRange.reduce((sum, p) => sum + p.amount, 0);
  salesBreakdown.creditCollected = clearedCredit;
  if (!hasLedgerRows) salesBreakdown.totalCollections += clearedCredit;
  const localPurchasePaymentsInRange = purchasePayments.filter(
    (p) => p.branch === BRANCH && inRange(p.createdAt, fromDate, toDate),
  );
  const databasePurchasePaymentsInRange = dbReports.supplierPayments.filter((payment) =>
    inRange(payment.payment_date, fromDate, toDate),
  );
  const useDatabasePurchasePayments = dbReports.refreshedAt !== null && !dbReports.error.includes("snb_supplier_payments");
  const purchasePaid = useDatabasePurchasePayments
    ? databasePurchasePaymentsInRange.reduce((sum, payment) => sum + asNumber(payment.amount), 0)
    : localPurchasePaymentsInRange.reduce((sum, payment) => sum + payment.amount, 0);
  const purchaseCashPaid = useDatabasePurchasePayments
    ? databasePurchasePaymentsInRange
        .filter((payment) => payment.payment_method === "cash")
        .reduce((sum, payment) => sum + asNumber(payment.amount), 0)
    : localPurchasePaymentsInRange
        .filter((payment) => payment.mode === "cash")
        .reduce((sum, payment) => sum + payment.amount, 0);
  const depositsInRange = bankDeposits.filter(
    (d) => d.branch === BRANCH && inRange(d.createdAt, fromDate, toDate),
  );
  const depositAmount = depositsInRange.reduce((sum, d) => sum + d.amount, 0);

  const chartData = useMemo(() => {
    const start = startOfDay(fromDate);
    const end = endOfDay(toDate);
    const days: Array<{
      key: string;
      date: string;
      grossSales: number;
      returnAmount: number;
      netSales: number;
    }> = [];
    const cursor = new Date(start);
    while (cursor.getTime() <= end.getTime() && days.length < 45) {
      const key = dateInput(cursor);
      days.push({
        key,
        date: cursor.toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
        }),
        grossSales: 0,
        returnAmount: 0,
        netSales: 0,
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    const byKey = new Map(days.map((d) => [d.key, d]));
    branchBills.forEach((b) => {
      const row = byKey.get(localDateKey(b.createdAt));
      if (row) row.grossSales += b.total;
    });
    legacySalesRows.forEach((s) => {
      const row = byKey.get(localDateKey(s.soldAt));
      if (row) row.grossSales += (s.unitPrice ?? 0) * s.quantitySold;
    });
    branchReturns.forEach((r) => {
      const row = byKey.get(localDateKey(r.createdAt));
      if (row) row.returnAmount += r.total;
    });
    days.forEach((d) => {
      d.netSales = Math.max(0, d.grossSales - d.returnAmount);
    });
    return days;
  }, [fromDate, toDate, branchBills, legacySalesRows, branchReturns]);

  const topItems = useMemo(() => {
    const map = new Map<
      string,
      { gross: number; qty: number; returns: number; net: number }
    >();
    branchBills.forEach((bill) =>
      bill.items.forEach((item) => {
        const row = map.get(item.itemName) ?? {
          gross: 0,
          qty: 0,
          returns: 0,
          net: 0,
        };
        row.gross += item.lineTotal;
        row.qty += item.quantity;
        map.set(item.itemName, row);
      }),
    );
    legacySalesRows.forEach((sale) => {
      const row = map.get(sale.itemName) ?? {
        gross: 0,
        qty: 0,
        returns: 0,
        net: 0,
      };
      row.gross += (sale.unitPrice ?? 0) * sale.quantitySold;
      row.qty += sale.quantitySold;
      map.set(sale.itemName, row);
    });
    branchReturns.forEach((ret) =>
      ret.items.forEach((item) => {
        const row = map.get(item.itemName) ?? {
          gross: 0,
          qty: 0,
          returns: 0,
          net: 0,
        };
        row.returns += item.lineTotal;
        map.set(item.itemName, row);
      }),
    );
    return [...map.entries()]
      .map(([name, value]) => ({
        name: name.length > 24 ? `${name.slice(0, 24)}…` : name,
        ...value,
        net: Math.max(0, value.gross - value.returns),
      }))
      .sort((a, b) => b.net - a.net)
      .slice(0, 10);
  }, [branchBills, legacySalesRows, branchReturns]);

  const salespersonRows = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        grossSales: number;
        returns: number;
        netSales: number;
        bills: number;
        cash: number;
        upi: number;
        card: number;
        credit: number;
      }
    >();
    branchBills.forEach((bill) => {
      const row = map.get(bill.salesperson) ?? {
        name: bill.salesperson,
        grossSales: 0,
        returns: 0,
        netSales: 0,
        bills: 0,
        cash: 0,
        upi: 0,
        card: 0,
        credit: 0,
      };
      row.grossSales += bill.total;
      row.bills += 1;
      row.cash +=
        bill.paymentMode === "cash"
          ? bill.total
          : bill.paymentMode === "split"
            ? (bill.split?.cash ?? 0)
            : 0;
      row.upi +=
        bill.paymentMode === "upi"
          ? bill.total
          : bill.paymentMode === "split"
            ? (bill.split?.upi ?? 0)
            : 0;
      row.card +=
        bill.paymentMode === "card"
          ? bill.total
          : bill.paymentMode === "split"
            ? (bill.split?.card ?? 0)
            : 0;
      row.credit += bill.paymentMode === "credit" ? bill.total : 0;
      map.set(bill.salesperson, row);
    });
    legacySalesRows.forEach((sale) => {
      const row = map.get(sale.soldBy) ?? {
        name: sale.soldBy,
        grossSales: 0,
        returns: 0,
        netSales: 0,
        bills: 0,
        cash: 0,
        upi: 0,
        card: 0,
        credit: 0,
      };
      const line = (sale.unitPrice ?? 0) * sale.quantitySold;
      row.grossSales += line;
      row.bills += 1;
      if (amountForLegacyPayment(sale.paymentMethod, "cash")) row.cash += line;
      if (amountForLegacyPayment(sale.paymentMethod, "upi")) row.upi += line;
      if (amountForLegacyPayment(sale.paymentMethod, "card")) row.card += line;
      if (amountForLegacyPayment(sale.paymentMethod, "credit")) row.credit += line;
      map.set(sale.soldBy, row);
    });
    branchReturns.forEach((ret) => {
      const original = bills.find(
        (b) => b.billNo === ret.originalBillNo && b.branch === BRANCH,
      );
      const person = original?.salesperson || ret.returnedBy;
      const row = map.get(person) ?? {
        name: person,
        grossSales: 0,
        returns: 0,
        netSales: 0,
        bills: 0,
        cash: 0,
        upi: 0,
        card: 0,
        credit: 0,
      };
      row.returns += ret.total;
      map.set(person, row);
    });
    return [...map.values()]
      .map((row) => ({
        ...row,
        netSales: Math.max(0, row.grossSales - row.returns),
        avgBillValue:
          row.bills > 0
            ? Math.max(0, row.grossSales - row.returns) / row.bills
            : 0,
      }))
      .sort((a, b) => b.netSales - a.netSales);
  }, [branchBills, legacySalesRows, branchReturns, bills]);

  const scopedTabs = TABS.filter((item) => !item.adminOnly || canManage);
  const unreadNotifications = notifications.filter(
    (n) => n.branch === BRANCH && n.status === "Unread",
  ).length;
  const pendingSync = purchases.filter(
    (p) =>
      p.branch === BRANCH && !(p.syncedToStock || p.syncStatus === "Synced"),
  ).length;

  const commonProps = {
    fromDate,
    toDate,
    setFromDate,
    setToDate,
    canManage,
    userName,
    branchStock,
    grossSales,
    returnAmount,
    netSales,
    billsCount,
    avgBillValue,
    cashSales: finalCashSales,
    upiSales: finalUpiSales,
    cardSales: finalCardSales,
    creditBillAmount: finalCreditBillAmount,
    lowStockRows,
    branchBills,
    branchReturns,
    legacySalesRows,
    topItems,
    chartData,
    salespersonRows,
    cashBalance,
    upiBalance,
    cardBalance,
    bankBalance,
    pendingCredit,
    clearedCredit,
    creditPaymentsInRange,
    purchasePaid,
    purchaseCashPaid,
    expenseAmount,
    advanceCollected,
    advanceBalanceCollected,
    salesBreakdown,
    depositAmount,
    movementInRange,
    notice,
    setNotice,
    dbReports,
  };

  if (!canManage) {
    return (
      <div className="p-4">
        <Panel
          title="Access restricted"
          icon={<ShieldCheck className="size-4" />}
        >
          <p className="font-semibold text-slate-600">
            SNB Admin Dashboard is restricted to SNB Admin, Admin, and Owner
            roles.
          </p>
        </Panel>
      </div>
    );
  }

  return (
    <main className="min-w-0 space-y-4 px-4 py-5 sm:px-6 xl:px-8">
      {!["stock", "update-stock", "suppliers", "quotations", "salespersons", "bank", "current-cash", "daily-sales"].includes(tab) && (
        <DateFilters
          fromDate={fromDate}
          toDate={toDate}
          setFromDate={setFromDate}
          setToDate={setToDate}
        />
      )}
      {dbReports.error && !["stock", "update-stock", "suppliers", "quotations", "salespersons", "bank", "current-cash", "daily-sales"].includes(tab) && (
        <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900 ring-1 ring-amber-100">
          Some live report data could not load. No browser-stored historical data will be substituted.
          <ReportSourceFailures failures={dbReports.failedSources} busy={dbReports.loading} onRetry={dbReports.retrySource} />
        </div>
      )}
      {notice && (
        <div className="flex items-center justify-between rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-black text-emerald-700 ring-1 ring-emerald-100">
          <span>{notice}</span>
          <button onClick={() => setNotice("")}>
            <X className="size-4" />
          </button>
        </div>
      )}
      {/* BUG FIX (2026-09-08): "data should be accurate" — adminLedger
          (useBranchLedger) already sets a real error when its fetch fails
          (even after its own internal retry), but no caller ever read it —
          confirmed live on Owner Dashboard's Sales tab this exact hook
          silently fell back to a drastically understated figure with no
          indication anything was wrong. Surfacing it here too. */}
      <ReportSourceFailures failures={adminLedger.failedSources} busy={adminLedger.loading} onRetry={adminLedger.retrySource} />
      {adminLedger.error && !adminLedger.failedSources.length && <p role="alert" className="text-red-700">{adminLedger.error}</p>}

      {tab === "overview" && <OverviewTab {...commonProps} />}
      {tab === "sales" && <SalesReturnsTab {...commonProps} />}
      {tab === "stock" && (
        <StockTab
          lowStockOpen={lowStockOpen}
          setLowStockOpen={setLowStockOpen}
          lowSearch={lowSearch}
          setLowSearch={setLowSearch}
          fetchBranchData={fetchBranchData}
          {...commonProps}
        />
      )}
      {tab === "stock-synced" && <StockSyncedTab fromDate={fromDate} toDate={toDate} />}
      {tab === "update-stock" && (
        <UpdateStockTab
          userName={userName}
          branchStock={branchStock}
          catalogItems={catalogItems}
          fetchBranchData={fetchBranchData}
          setNotice={setNotice}
        />
      )}
      {tab === "suppliers" && <SuppliersTab userName={userName} />}
      {tab === "expenses" && <ExpensesTab {...commonProps} />}
      {tab === "complaints" && <ComplaintsTab userName={userName} />}
      {tab === "waste" && <WasteLogsTab userName={userName} role={role} />}
      {tab === "quotations" && <QuotationsTab userName={userName} />}
      {tab === "credit" && <CreditTab userName={userName} fromDate={fromDate} toDate={toDate} />}
      {tab === "invoices" && (
        <PurchaseInvoicesTab
          userName={userName}
          fetchBranchData={fetchBranchData}
          setNotice={setNotice}
          dbReports={dbReports}
        />
      )}
      {tab === "purchase-returns" && (
        <PurchaseReturnsTab
          userName={userName}
          branchStock={branchStock}
          fetchBranchData={fetchBranchData}
          dbReports={dbReports}
          setNotice={setNotice}
        />
      )}
      {tab === "payments" && <SupplierPaymentsTab userName={userName} dbReports={dbReports} setNotice={setNotice} />}
      {tab === "bank" && <BankDepositsTab userName={userName} />}
      {tab === "current-cash" && <CurrentCashTab userName={userName} />}
      {tab === "salespersons" && (
        <SalespersonManagementTab userName={userName} />
      )}
      {tab === "salesperson-report" && (
        <SalespersonReportTab {...commonProps} />
      )}
      {tab === "cashier-report" && <CashierReportTab {...commonProps} />}
      {tab === "cashier-closure" && <CashierClosureTab {...commonProps} />}
      {tab === "closure" && (
        <DailyClosureTab {...commonProps} />
      )}
      {tab === "reports" && <ReportsTab {...commonProps} />}
      {tab === "audit-stock" && (
        <StockAuditTab
          userName={userName}
          branchStock={branchStock}
          fetchBranchData={fetchBranchData}
          setNotice={setNotice}
        />
      )}
      {tab === "history" && <HistoryTab {...commonProps} />}
      {tab === "advance-closing" && <AdvanceClosingReportTab fromDate={fromDate} toDate={toDate} />}
      {tab === "daily-sales" && <DailySalesTab />}
      {tab === "notifications" && <NotificationsTab userName={userName} />}
    </main>
  );
}

function HeroPill({
  label,
  value,
  tone = "slate",
}: {
  label: string;
  value: string;
  tone?: "slate" | "red" | "green" | "blue";
}) {
  const cls =
    tone === "red"
      ? "text-red-200"
      : tone === "green"
        ? "text-emerald-200"
        : tone === "blue"
          ? "text-blue-200"
          : "text-white";
  return (
    <div className="rounded-3xl bg-white/10 p-4 ring-1 ring-white/10">
      <p className="text-[10px] font-black uppercase tracking-wide text-white/50">
        {label}
      </p>
      <p className={cn("mt-1 text-xl font-black tabular-nums", cls)}>{value}</p>
    </div>
  );
}

function DateFilters(props: { fromDate: string; toDate: string; setFromDate: (value: string) => void; setToDate: (value: string) => void }) {
  return <AdminReportDateRange {...props}  />;
}

function printOverview(props: any, branchLabel: string) {
  const rows = [
    ["Date Range", `${props.fromDate} to ${props.toDate}`],
    ["Bills", props.billsCount],
    ["Gross Sales", money(props.grossSales)],
    ["Return Amount", money(props.returnAmount)],
    ["Net Sales", money(props.netSales)],
    ["Average Bill", money(props.avgBillValue)],
    ["—", "—"],
    ["Regular Bill Sales", money(props.salesBreakdown.billSales)],
    ["Advance Collected", money(props.salesBreakdown.advanceCollected)],
    ["Advance Balance Collected", money(props.salesBreakdown.advanceBalanceCollected)],
    ["Credit Billed", money(props.salesBreakdown.creditBilled)],
    ["Credit Collected", money(props.salesBreakdown.creditCollected)],
    ["Expenses", money(props.expenseAmount)],
    ["—", "—"],
    ["Cash Collected", money(props.cashSales)],
    ["UPI Collected", money(props.upiSales)],
    ["Card Collected", money(props.cardSales)],
    ["Credit Billed", money(props.creditBillAmount)],
    ["—", "—"],
    ["Cash Available", money(props.cashBalance)],
    ["UPI Available", money(props.upiBalance)],
    ["Card Available", money(props.cardBalance)],
    ["Deposited to Owner (Not Available)", money(props.bankBalance)],
  ];
  const body = `<div class="stamp">BRANCH OVERVIEW REPORT</div><h2 class="c">${branchLabel}</h2><div class="c" style="margin-bottom:8px">Generated by ${props.userName} on ${new Date().toLocaleString("en-IN")}</div>${rows
    .map(([label, value]) =>
      label === "—"
        ? `<div class="dash"></div>`
        : `<div class="row"><span>${label}</span><b>${value}</b></div>`,
    )
    .join("")}`;
  printHtml(`${branchLabel} Overview Report`, body);
}

function OverviewTab(props: any) {
  const db = props.dbReports as ReturnType<typeof useSnbAdminReports>;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-end gap-2">
        <button
          disabled={db.loading}
          className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-50")}
          onClick={() => void db.refresh()}
        >
          <RefreshCcw className={cn("size-4", db.loading && "animate-spin")} /> Refresh
        </button>
        <button
          onClick={() => printOverview(props, "SNB")}
          className={cn(btnCls, "bg-slate-950 text-white")}
        >
          <Printer className="size-4" />
          Print Overview
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Gross Sales"
          value={money(props.grossSales)}
          sub="Before returns"
          icon={<IndianRupee className="size-5" />}
          tone="amber"
        />
        <Kpi
          label="Return Amount"
          value={money(props.returnAmount)}
          sub="Deducted from sales"
          icon={<RotateCcw className="size-5" />}
          tone="red"
        />
        <Kpi
          label="Net Sales"
          value={money(props.netSales)}
          sub="Gross Sales - Total Returns"
          icon={<IndianRupee className="size-5" />}
          tone="green"
        />
        <Kpi
          label="Average Bill"
          value={money(props.avgBillValue)}
          sub={`${props.billsCount} bill entries`}
          icon={<Receipt className="size-5" />}
          tone="blue"
        />
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(340px,0.6fr)]">
        <Panel
          title="Gross / Returns / Net Sales Trend"
          icon={<Activity className="size-4" />}
        >
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={props.chartData}>
                <defs>
                  <linearGradient id="netSalesFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10B981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10B981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v) => `₹${Number(v / 1000).toFixed(0)}k`}
                />
                <Tooltip
                  formatter={(v: number, name: string) => [
                    money(Number(v)),
                    name === "grossSales"
                      ? "Gross Sales"
                      : name === "returnAmount"
                        ? "Return Amount"
                        : "Net Sales",
                  ]}
                />
                <Area
                  type="monotone"
                  dataKey="grossSales"
                  stroke="#C5973E"
                  fill="transparent"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="returnAmount"
                  stroke="#EF4444"
                  fill="transparent"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="netSales"
                  stroke="#10B981"
                  fill="url(#netSalesFill)"
                  strokeWidth={3}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Collections by Payment Mode" icon={<CreditCard className="size-4" />}>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
            <PaymentSplitCard
              label="Cash Collected"
              value={props.cashSales}
              icon={<Banknote className="size-4" />}
              tone="green"
            />
            <PaymentSplitCard
              label="UPI Collected"
              value={props.upiSales}
              icon={<Smartphone className="size-4" />}
              tone="blue"
            />
            <PaymentSplitCard
              label="Card Collected"
              value={props.cardSales}
              icon={<CreditCard className="size-4" />}
              tone="purple"
            />
            <PaymentSplitCard
              label="Credit Billed"
              value={props.creditBillAmount}
              icon={<WalletCards className="size-4" />}
              tone="amber"
            />
          </div>
        </Panel>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel
          title="Top Items by Net Sales"
          icon={<PackageCheck className="size-4" />}
        >
          <div className="h-[320px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={props.topItems} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis
                  type="number"
                  tickFormatter={(v) => `₹${Number(v / 1000).toFixed(0)}k`}
                  tick={{ fontSize: 11 }}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={130}
                  tick={{ fontSize: 11 }}
                />
                <Tooltip formatter={(v: number) => money(Number(v))} />
                <Bar dataKey="net" fill="#C5973E" radius={[0, 8, 8, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel
          title="Balance Snapshot"
          icon={<WalletCards className="size-4" />}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Kpi
              label="Cash Available"
              value={money(props.cashBalance)}
              icon={<Banknote className="size-5" />}
              tone="green"
            />
            <Kpi
              label="UPI Available"
              value={money(props.upiBalance)}
              icon={<Smartphone className="size-5" />}
              tone="blue"
            />
            <Kpi
              label="Card Available"
              value={money(props.cardBalance)}
              icon={<CreditCard className="size-5" />}
              tone="purple"
            />
            <Kpi
              label="Deposited to Owner (Not Available)"
              value={money(props.bankBalance)}
              icon={<Landmark className="size-5" />}
              tone="slate"
            />
          </div>
        </Panel>
      </div>
    </div>
  );
}

function RupeeBreakdown({ breakdown }: { breakdown: any }) {
  const rows = [
    ["Regular bill sales", breakdown.billSales],
    ["Advance amount collected", breakdown.advanceCollected],
    ["Advance balance collected", breakdown.advanceBalanceCollected],
    ["Credit billed", breakdown.creditBilled],
    ["Credit collected", breakdown.creditCollected],
    ["Returns deducted", -breakdown.returns],
    ["Expenses deducted", -breakdown.expenses],
    ["Net sales shown", breakdown.netSales],
  ];
  return (
    <Panel title="Rupee Source Breakdown" icon={<IndianRupee className="size-4" />}>
      <div className="grid gap-2 md:grid-cols-4">
        {rows.map(([label, value]) => (
          <div key={String(label)} className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-100">
            <p className="text-[10px] font-black uppercase text-slate-500">{label}</p>
            <p className={cn("mt-1 text-lg font-black tabular-nums", Number(value) < 0 ? "text-red-600" : "text-slate-950")}>
              {money(Number(value))}
            </p>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function buildSalesRows(props: any) {
  return [
    ...props.branchBills.map((b: any) => ({
      type: "Sale",
      no: b.billNo,
      date: b.createdAt,
      customer: b.creditCustomerName || "-",
      person: b.salesperson,
      cashier: b.biller || "-",
      gross: b.total,
      returns: 0,
      net: b.total,
      payment: b.paymentMode,
      items: b.items || [],
    })),
    ...props.legacySalesRows.map((s: any) => ({
      type: "Sale",
      no: s.billNo || s.id,
      date: s.soldAt,
      customer: "-",
      person: s.soldBy,
      cashier: s.soldBy || "-",
      gross: (s.unitPrice ?? 0) * s.quantitySold,
      returns: 0,
      net: (s.unitPrice ?? 0) * s.quantitySold,
      payment: s.paymentMethod || "-",
      items: [{ itemName: s.itemName, quantity: s.quantitySold, unit: s.unit || "", price: s.unitPrice ?? 0, discount: 0, tax: 0, lineTotal: (s.unitPrice ?? 0) * s.quantitySold }],
    })),
    ...props.branchReturns.map((r: any) => ({
      type: "Return",
      no: r.returnNo,
      date: r.createdAt,
      customer: r.originalBillNo,
      person: r.returnedBy,
      cashier: r.returnedBy || "-",
      gross: 0,
      returns: r.total,
      net: -r.total,
      payment: "refund",
      items: r.items || [],
    })),
    ...(props.movementInRange || [])
      .filter((m: any) => m.direction === "in" && /advance/i.test(m.purpose || ""))
      .map((m: any) => ({
        type: "Advance",
        no: m.referenceNumber || "-",
        date: m.dateTime,
        customer: m.remarks || "-",
        person: m.enteredBy,
        cashier: m.enteredBy || "-",
        gross: m.amount,
        returns: 0,
        net: m.amount,
        payment: m.paymentMode,
        items: [],
      })),
    ...(props.creditPaymentsInRange || []).map((p: any) => ({
      type: "Credit Collected",
      no: p.billNo,
      date: p.createdAt,
      customer: p.remarks || "-",
      person: p.collectedBy,
      cashier: p.collectedBy || "-",
      gross: p.amount,
      returns: 0,
      net: p.amount,
      payment: p.paymentMode,
      items: [],
    })),

  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

function SalesReturnsTab(props: any) {
  const db = props.dbReports as ReturnType<typeof useSnbAdminReports>;
  const salesRows = buildSalesRows(props);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <Kpi
          label="Gross Sales"
          value={money(props.grossSales)}
          icon={<Receipt className="size-5" />}
          tone="amber"
        />
        <Kpi
          label="Return Amount"
          value={money(props.returnAmount)}
          icon={<RotateCcw className="size-5" />}
          tone="red"
        />
        <Kpi
          label="Net Sales"
          value={money(props.netSales)}
          icon={<IndianRupee className="size-5" />}
          tone="green"
        />
        <Kpi
          label="Advance Collected"
          value={money(props.salesBreakdown.advanceCollected + props.salesBreakdown.advanceBalanceCollected)}
          icon={<WalletCards className="size-5" />}
          tone="blue"
        />
        <Kpi
          label="Credit Collected"
          value={money(props.salesBreakdown.creditCollected)}
          icon={<CreditCard className="size-5" />}
          tone="purple"
        />
      </div>
      <RupeeBreakdown breakdown={props.salesBreakdown} />
      <Panel
        title="Sales and Returns Log"
        icon={<History className="size-4" />}
        action={
          <div className="flex flex-wrap gap-2">
          <button
            disabled={db.loading}
            className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-50")}
            onClick={() => void db.refresh()}
          >
            <RefreshCcw className={cn("size-4", db.loading && "animate-spin")} /> Refresh
          </button>
          <button
            className={cn(btnCls, "bg-slate-950 text-white")}
            onClick={() =>
              csvDownload(
                `SNB_Sales_Returns_${props.fromDate}_to_${props.toDate}.xls`,
                salesRows.map((r) => ({
                  Type: r.type,
                  Number: r.no,
                  Date: fmtDateTime(r.date),
                  Salesperson: r.person,
                  Cashier: r.cashier,
                  GrossSales: r.gross,
                  ReturnAmount: r.returns,
                  NetSales: r.net,
                  Payment: r.payment,
                })),
              )
            }
          >
            <Download className="size-4" />
            Export
          </button>
          </div>
        }
      >
        <DataTable
          headers={[
            "Type",
            "No",
            "Date",
            "Salesperson",
            "Cashier",
            "Gross Sales",
            "Return Amount",
            "Net Sales",
            "Payment",
          ]}
          rows={salesRows.map((r) => [
            <StatusBadge
              key="t"
              tone={
                r.type === "Return"
                  ? "red"
                  : r.type === "Advance"
                    ? "blue"
                    : r.type === "Credit Collected"
                      ? "amber"
                      : "green"
              }
            >
              {r.type}
            </StatusBadge>,
            r.no,
            fmtDateTime(r.date),
            r.person,
            r.cashier,
            money(r.gross),
            money(r.returns),
            <span
              key="n"
              className={cn(
                "font-black",
                r.net < 0 ? "text-red-600" : "text-emerald-700",
              )}
            >
              {money(r.net)}
            </span>,
            String(r.payment).toUpperCase(),
          ])}
          empty="No sales or return records for selected date range."
        />
      </Panel>
    </div>
  );
}

type StockDisputeRow = {
  id: string;
  item_name: string;
  item_barcode: number | null;
  unit: string;
  system_quantity: number;
  claimed_quantity: number;
  context: string;
  reason: string;
  status: string;
  raised_by: string | null;
  created_at: string;
};

function StockDisputeResolveModal({
  dispute,
  onClose,
  onResolved,
}: {
  dispute: StockDisputeRow;
  onClose: () => void;
  onResolved: (message: string) => void;
}) {
  const currentUser = useAuthStore((state) => state.currentUser);
  const [correctedQuantity, setCorrectedQuantity] = useState(String(dispute.claimed_quantity));
  const [notes, setNotes] = useState("");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setError("");
    const qty = Number(correctedQuantity);
    if (correctedQuantity === "" || Number.isNaN(qty) || qty < 0) return setError("Enter a valid corrected quantity.");
    if (!password) return setError("Enter your password to confirm this correction.");
    setSaving(true);
    const { data, error: resolveError } = await supabase.rpc("resolve_branch_stock_dispute_secure", {
      p_branch: "SNB",
      p_dispute_id: dispute.id,
      p_corrected_quantity: qty,
      p_resolution_notes: notes.trim() || null,
      p_password: password,
    });
    setSaving(false);
    if (resolveError) return setError(resolveError.message);
    if (data && (data as any).ok === false) return setError((data as any).error || "Could not resolve dispute.");
    onResolved(`Dispute for ${dispute.item_name} resolved — stock corrected to ${qty} ${dispute.unit}.`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
        <h3 className="text-sm font-black">Resolve Stock Dispute — {dispute.item_name}</h3>
        <p className="mt-1 text-xs font-semibold text-slate-500">
          System showed {dispute.system_quantity} {dispute.unit}, {dispute.context === "Trans Out" ? "Transfer Out" : dispute.context} claimed {dispute.claimed_quantity} {dispute.unit}.
        </p>
        <p className="mt-1 text-xs font-bold text-slate-700">Reason: {dispute.reason}</p>
        <div className="mt-3 space-y-3">
          <label className="block text-xs font-black text-slate-600">
            Corrected Quantity ({dispute.unit})
            <input type="number" min="0" step="0.001" className={cn(inputCls, "mt-1")} value={correctedQuantity} onChange={(event) => setCorrectedQuantity(event.target.value)} />
          </label>
          <label className="block text-xs font-black text-slate-600">
            Resolution Notes (optional)
            <textarea className={cn(inputCls, "mt-1 min-h-16")} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </label>
          <label className="block text-xs font-black text-slate-600">
            Your Password
            <input type="password" className={cn(inputCls, "mt-1")} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
          </label>
          {error && <p className="text-xs font-black text-red-600">{error}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")}>Cancel</button>
          <button type="button" onClick={() => void submit()} disabled={saving} className={cn(btnCls, "bg-slate-950 text-white disabled:opacity-50")}>
            {saving ? "Saving..." : `Confirm as ${currentUser?.displayName || currentUser?.username || "Admin"}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function StockDisputesPanel() {
  const [rows, setRows] = useState<StockDisputeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [resolving, setResolving] = useState<StockDisputeRow | null>(null);
  const [notice, setNotice] = useState("");

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("branch_stock_disputes")
      .select("id,item_name,item_barcode,unit,system_quantity,claimed_quantity,context,reason,status,raised_by,created_at")
      .eq("branch", "SNB")
      .eq("status", "pending")
      .order("created_at", { ascending: false });
    setLoading(false);
    if (!error) setRows((data || []) as StockDisputeRow[]);
  };
  useEffect(() => { void load(); }, []);

  if (!loading && rows.length === 0 && !notice) return null;

  return (
    <Panel
      title="Stock Disputes"
      icon={<AlertTriangle className="size-4" />}
      action={
        <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void load()}>
          <ArrowUpDown className="size-4" />
          Refresh
        </button>
      }
    >
      {notice && <p className="mb-3 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-black text-emerald-700">{notice}</p>}
      <DataTable
        headers={["Item", "System Qty", "Claimed Qty", "Context", "Reason", "Raised By", "Raised At", "Action"]}
        rows={rows.map((row) => [
          row.item_name,
          `${row.system_quantity} ${row.unit}`,
          <span key="c" className="font-black text-red-600">{row.claimed_quantity} {row.unit}</span>,
          row.context === "Trans Out" ? "Transfer Out" : row.context,
          row.reason,
          row.raised_by || "-",
          fmtDateTime(row.created_at),
          <button key="resolve" className={cn(btnCls, "bg-slate-950 text-white")} onClick={() => setResolving(row)}>
            Resolve
          </button>,
        ])}
        empty="No pending stock disputes."
      />
      {resolving && (
        <StockDisputeResolveModal
          dispute={resolving}
          onClose={() => setResolving(null)}
          onResolved={(message) => {
            setResolving(null);
            setNotice(message);
            void load();
          }}
        />
      )}
    </Panel>
  );
}

function StockTab(props: any) {
  const catalogItems = useSNBCatalog();
  const [stockRefreshing, setStockRefreshing] = useState(false);
  const refreshStock = async () => {
    setStockRefreshing(true);
    try {
      await props.fetchBranchData(BRANCH, true, ['stock']); // manual refresh: bypass the throttle
    } finally {
      setStockRefreshing(false);
    }
  };
  const [stockSearch, setStockSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [status, setStatus] = useState("All");
  const [unit, setUnit] = useState("All");
  const [minQty, setMinQty] = useState("");
  const [maxQty, setMaxQty] = useState("");
  const categories = useMemo(() => Array.from(new Set(catalogItems.map((item) => item.category || "Uncategorized"))).sort(), [catalogItems]);
  const units = useMemo(() => Array.from(new Set<string>(props.branchStock.map((item: any) => item.unit || catalogItems.find((catalog) => normal(catalog.name) === normal(item.itemName))?.uom || "pcs"))).sort(), [props.branchStock, catalogItems]);
  const enrichedRows = useMemo(() => {
    const query = stockSearch.trim().toLowerCase();
    return props.branchStock
      .map((item: any) => {
        const catalog = catalogItems.find((candidate) => normal(candidate.name) === normal(item.itemName));
        const current = Number(item.quantity || 0);
        const minimum = Number(item.minThreshold ?? 10);
        const shortage = Math.max(0, minimum - current);
        const rowStatus = current <= 0 ? "Out of Stock" : current <= minimum * 0.5 ? "Critical" : current <= minimum ? "Low" : "OK";
        const rowUnit = item.unit || catalog?.uom || "pcs";
        const price = Number(item.price ?? catalog?.price ?? 0);
        return {
          ...item,
          category: catalog?.category || "Uncategorized",
          unit: rowUnit,
          price,
          stockValue: Math.max(0, current) * price,
          current,
          minimum,
          shortage,
          status: rowStatus,
          reorder: shortage > 0 ? Math.max(shortage, minimum) : 0,
          lastChange: item.lastUpdatedAt || item.updatedAt || "",
        };
      })
      .filter((item: any) => !query || item.itemName.toLowerCase().includes(query) || String(item.itemBarcode || "").includes(query))
      .filter((item: any) => category === "All" || item.category === category)
      .filter((item: any) => status === "All" || item.status === status)
      .filter((item: any) => unit === "All" || item.unit === unit)
      .filter((item: any) => minQty === "" || item.current >= Number(minQty))
      .filter((item: any) => maxQty === "" || item.current <= Number(maxQty))
      .sort((a: any, b: any) => a.status.localeCompare(b.status) || a.itemName.localeCompare(b.itemName));
  }, [props.branchStock, catalogItems, stockSearch, category, status, unit, minQty, maxQty]);
  const stockValue = enrichedRows.reduce((sum: number, item: any) => sum + item.stockValue, 0);
  return (
    <div className="space-y-4">
      <StockDisputesPanel />
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi
          label="Total Stock Items"
          value={enrichedRows.length}
          icon={<Package className="size-5" />}
        />
        <Kpi
          label="Low Stock Alerts"
          value={enrichedRows.filter((item: any) => item.status !== "OK").length}
          icon={<AlertTriangle className="size-5" />}
          tone={enrichedRows.some((item: any) => item.status !== "OK") ? "red" : "green"}
        />
        <Kpi
          label="Stock Value"
          value={money(stockValue)}
          icon={<Database className="size-5" />}
          tone="blue"
        />
      </div>
      <Panel
        title="Stock Register"
        icon={<Package className="size-4" />}
        action={
          <div className="flex flex-wrap gap-2">
          <button
            className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")}
            onClick={() => void refreshStock()}
            disabled={stockRefreshing}
          >
            <RefreshCcw className={cn("size-4", stockRefreshing && "animate-spin")} /> Refresh
          </button>
          <button
            className={cn(btnCls, "bg-slate-950 text-white")}
            onClick={() =>
              csvDownload(
                `SNB_Stock_${dateInput()}.xls`,
                enrichedRows.map((item: any) => ({
                  Item: item.itemName,
                  Category: item.category,
                  Barcode: item.itemBarcode || "-",
                  SystemStock: item.current,
                  Minimum: item.minimum,
                  Shortage: item.shortage,
                  Unit: item.unit,
                  Value: item.stockValue,
                  Status: item.status,
                  ReorderSuggestion: item.reorder,
                  LastChange: item.lastChange ? fmtDateTime(item.lastChange) : "-",
                })),
              )
            }
          >
            <Download className="size-4" />
            Export
          </button>
          </div>
        }
      >
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1.4fr)_repeat(5,minmax(120px,1fr))]">
          <div className="flex items-center gap-2 rounded-2xl border border-slate-200 px-3 py-2">
            <Search className="size-4 text-slate-400" />
            <input value={stockSearch} onChange={(event) => setStockSearch(event.target.value)} placeholder="Search item or barcode" className="w-full bg-transparent text-sm font-black outline-none" />
          </div>
          <select className={inputCls} value={category} onChange={(event) => setCategory(event.target.value)}>
            <option>All</option>
            {categories.map((value) => <option key={value}>{value}</option>)}
          </select>
          <select className={inputCls} value={status} onChange={(event) => setStatus(event.target.value)}>
            {["All", "OK", "Low", "Critical", "Out of Stock"].map((value) => <option key={value}>{value}</option>)}
          </select>
          <select className={inputCls} value={unit} onChange={(event) => setUnit(event.target.value)}>
            <option>All</option>
            {units.map((value: string) => <option key={value}>{value}</option>)}
          </select>
          <input className={inputCls} type="number" min="0" placeholder="Min qty" value={minQty} onChange={(event) => setMinQty(event.target.value)} />
          <input className={inputCls} type="number" min="0" placeholder="Max qty" value={maxQty} onChange={(event) => setMaxQty(event.target.value)} />
        </div>
        <div className="mt-3">
          <DataTable
            headers={["Item", "Category", "Barcode", "Current", "Minimum", "Shortage", "Unit", "Value", "Status", "Reorder Suggestion", "Last Change"]}
            rows={enrichedRows.map((item: any) => [
              item.itemName,
              item.category,
              item.itemBarcode || "-",
              <span key="q" className="font-black tabular-nums">{item.current}</span>,
              item.minimum,
              item.shortage ? <span key="s" className="font-black text-red-600">{roundQty(item.shortage)}</span> : "-",
              item.unit,
              money(item.stockValue),
              <StatusBadge key="status" tone={item.status === "OK" ? "green" : item.status === "Low" ? "amber" : "red"}>{item.status}</StatusBadge>,
              item.reorder ? `${item.reorder} ${item.unit}` : "-",
              item.lastChange ? fmtDateTime(item.lastChange) : "-",
            ])}
            empty="No stock items match the selected filters."
          />
        </div>
      </Panel>
      <Panel
        title="Low Stock Alerts"
        icon={<AlertTriangle className="size-4" />}
        action={
          <button
            className={cn(
              btnCls,
              "bg-white text-slate-700 ring-1 ring-slate-200",
            )}
            onClick={() => props.setLowStockOpen((v: boolean) => !v)}
          >
            <ChevronDown
              className={cn(
                "size-4 transition",
                !props.lowStockOpen && "-rotate-90",
              )}
            />
            Dropdown
          </button>
        }
      >
        <div className="mb-3 flex items-center gap-2 rounded-2xl border border-slate-200 px-3 py-2">
          <Search className="size-4 text-slate-400" />
          <input
            value={props.lowSearch}
            onChange={(e) => props.setLowSearch(e.target.value)}
            placeholder="Search low stock item"
            className="w-full bg-transparent text-sm font-semibold outline-none"
          />
        </div>
        {props.lowStockOpen && (
          <DataTable
            headers={[
              "Item Name",
              "Current Stock",
              "Minimum Stock",
              "Unit",
              "Category",
              "Branch",
            ]}
            rows={props.lowStockRows.map((s: any) => [
              s.itemName,
              <span key="q" className="font-black text-red-600">
                {s.quantity}
              </span>,
              s.minThreshold ?? 10,
              s.unit ?? "-",
              catalogItems.find((i) => i.name === s.itemName)?.category ?? "-",
              BRANCH,
            ])}
            empty="No low stock items found."
          />
        )}
      </Panel>
    </div>
  );
}

function UpdateStockTab({
  userName,
  branchStock,
  catalogItems,
  fetchBranchData,
  setNotice,
}: {
  userName: string;
  branchStock: any[];
  catalogItems: Array<{ name: string; barcode?: number; category?: string; uom?: string }>;
  fetchBranchData: (branch: Branch, force?: boolean, scopes?: BranchDataScope[]) => Promise<void>;
  setNotice: (message: string) => void;
}) {
  const [selectedItem, setSelectedItem] = useState(catalogItems[0]?.name || "");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const selectedCatalog = catalogItems.find((item) => item.name === selectedItem);
  const current = branchStock.find((row) => normal(row.itemName) === normal(selectedItem));

  useEffect(() => {
    if (!selectedItem && catalogItems[0]?.name) setSelectedItem(catalogItems[0].name);
  }, [catalogItems, selectedItem]);

  const save = async () => {
    const nextQty = Number(quantity);
    setError("");
    if (!selectedItem) return setError("Select an item.");
    if (!Number.isFinite(nextQty) || nextQty < 0) return setError("Enter a valid stock quantity of zero or more.");
    if (reason.trim().length < 3) return setError("Enter a clear reason for the stock adjustment.");
    if (!password) return setError("Enter your login password to authorize this stock update.");
    // AUDIT FIX (2026-09-02): pcs-unit items must stay whole numbers —
    // unlike the Stock Audit tab (which already has this guard), this input
    // had no unit-aware Number.isInteger check, so a pcs item could be set
    // to a fractional stock quantity.
    const unit = current?.unit || selectedCatalog?.uom || "";
    const isPcs = /pcs|nos/i.test(unit);
    if (isPcs && !Number.isInteger(nextQty)) return setError(`${selectedItem} is tracked in pieces — enter a whole number.`);
    if (!window.confirm(`Set ${selectedItem} stock from ${current?.quantity ?? 0} to ${nextQty}?`)) return;

    setSaving(true);
    const { data, error: rpcError } = await supabase.rpc("admin_update_snb_stock_secure", {
      p_item_barcode: selectedCatalog?.barcode ?? current?.itemBarcode ?? null,
      p_item_name: selectedItem,
      p_new_quantity: isPcs ? Math.round(nextQty) : Math.round(nextQty * 1000) / 1000,
      p_password: password,
      p_reason: reason.trim(),
    });
    setSaving(false);
    setPassword("");
    if (rpcError) {
      setError(/password|credential|secret/i.test(rpcError.message)
        ? "Authorization failed. Check your login password and try again."
        : `Stock update failed: ${rpcError.message}`);
      return;
    }
    await fetchBranchData(BRANCH, false, ['stock']); // EGRESS FIX: manual stock correction only touches stock
    setQuantity("");
    setReason("");
    setNotice(`${selectedItem} stock updated securely by ${userName}.`);
    if (data && typeof data === "object" && "warning" in (data as Record<string, unknown>)) {
      setError(String((data as Record<string, unknown>).warning || ""));
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[430px_minmax(0,1fr)]">
      <Panel title="Secure Stock Update" icon={<ShieldCheck className="size-4" />}>
        <div className="space-y-3">
          <div className="rounded-2xl bg-amber-50 p-3 text-sm font-bold text-amber-900 ring-1 ring-amber-100">
            Every adjustment is password-authorized and written to the stock audit trail. Use this only for verified physical corrections.
          </div>
          <Field label="Item">
            <select
              className={inputCls}
              value={selectedItem}
              onChange={(e) => {
                setSelectedItem(e.target.value);
                setQuantity("");
                setError("");
              }}
            >
              {catalogItems.map((item) => <option key={`${item.barcode ?? item.name}-${item.name}`} value={item.name}>{item.name}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
              <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">Current Stock</p>
              <p className="mt-1 text-2xl font-black">{current?.quantity ?? 0} <span className="text-sm text-slate-500">{current?.unit || selectedCatalog?.uom || ""}</span></p>
            </div>
            <Field label="New Quantity">
              <input type="number" min="0" step="0.001" className={inputCls} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </Field>
          </div>
          <Field label="Reason for Adjustment">
            <textarea className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Physical count correction, damaged stock correction, opening balance correction..." />
          </Field>
          <Field label="Admin Login Password">
            <input type="password" autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {error && <p className="rounded-2xl bg-red-50 p-3 text-sm font-black text-red-700 ring-1 ring-red-100">{error}</p>}
          <button disabled={saving} onClick={save} className={cn(btnCls, "w-full bg-slate-950 text-white disabled:cursor-not-allowed disabled:opacity-60")}>
            {saving ? <RefreshCcw className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
            {saving ? "Updating..." : "Authorize & Update Stock"}
          </button>
        </div>
      </Panel>
      <Panel
        title="Current SNB Stock"
        icon={<Package className="size-4" />}
        action={<button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void fetchBranchData(BRANCH, false, ['stock'])}><RefreshCcw className="size-4" /> Refresh</button>}
      >
        <DataTable
          headers={["Item", "Category", "Barcode", "Quantity", "Unit", "Minimum", "Action"]}
          rows={branchStock.map((row) => {
            const item = catalogItems.find((candidate) => normal(candidate.name) === normal(row.itemName));
            return [
              row.itemName,
              item?.category || "-",
              item?.barcode ?? row.itemBarcode ?? "-",
              row.quantity,
              row.unit || item?.uom || "-",
              row.minThreshold ?? 0,
              <button key="select" className={cn(btnCls, "bg-blue-50 text-blue-700")} onClick={() => { setSelectedItem(row.itemName); setQuantity(String(row.quantity)); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Select</button>,
            ];
          })}
          empty="No stock records found."
        />
      </Panel>
    </div>
  );
}

function SuppliersTab({ userName }: { userName: string }) {
  const { suppliers, addSupplier, updateSupplier, removeSupplier } = useBranchOpsStore();
  const { refreshing: suppliersRefreshing, refresh: refreshSuppliers } = useOpsStoreRefresh();
  const [form, setForm] = useState({
    name: "",
    address: "",
    mobile: "",
    gstNumber: "",
    itemsProvided: "",
    notes: "",
  });
  const [editingId, setEditingId] = useState("");
  // BUG FIX (2026-09-26): same "unable to see few [records] I added" class
  // fixed for Salesperson/Cashier Management — addSupplier's write is now
  // retry-hardened but can still fail; surface it instead of a false "saved".
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const rows = suppliers.filter((s) => s.branch === BRANCH);
  const reset = () => { setEditingId(""); setForm({ name: "", address: "", mobile: "", gstNumber: "", itemsProvided: "", notes: "" }); };
  const save = async () => {
    if (!form.name.trim() || !form.mobile.trim()) return;
    setSaveError(null);
    if (editingId) {
      updateSupplier(editingId, { ...form, createdBy: userName }, userName);
      reset();
      return;
    }
    setSaving(true);
    const ok = await addSupplier({ branch: BRANCH, ...form, createdBy: userName });
    setSaving(false);
    if (!ok) {
      setSaveError(`"${form.name}" was not saved — the server didn't confirm the write after retrying. Please try Save again.`);
      return;
    }
    reset();
  };
  return (
    <div className="grid gap-4 xl:grid-cols-[430px_minmax(0,1fr)]">
      <Panel title={editingId ? "Edit Supplier" : "Add Supplier"} icon={<Truck className="size-4" />}>
        <div className="space-y-3">
          <Field label="Supplier Name *"><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mobile *"><input className={inputCls} value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} /></Field>
            <Field label="GST"><input className={inputCls} value={form.gstNumber} onChange={(e) => setForm({ ...form, gstNumber: e.target.value })} /></Field>
          </div>
          <Field label="Address"><textarea className={inputCls} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
          <Field label="Items They Provide"><input className={inputCls} value={form.itemsProvided} onChange={(e) => setForm({ ...form, itemsProvided: e.target.value })} /></Field>
          <Field label="Main Details / Notes"><textarea className={inputCls} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          {saveError && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">{saveError}</div>}
          <div className="flex gap-2"><button onClick={() => void save()} disabled={saving} className={cn(btnCls, "flex-1 bg-slate-950 text-white disabled:opacity-60")}><Plus className="size-4" /> {saving ? "Saving…" : editingId ? "Update Supplier" : "Save Supplier"}</button>{editingId && <button onClick={reset} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")}>Cancel</button>}</div>
        </div>
      </Panel>
      <Panel
        title="Supplier List"
        icon={<BookOpenCheck className="size-4" />}
        action={
          <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void refreshSuppliers()} disabled={suppliersRefreshing}>
            <RefreshCcw className={cn("size-4", suppliersRefreshing && "animate-spin")} /> Refresh
          </button>
        }
      >
        <DataTable
          headers={["Name", "Mobile", "GST", "Items", "Address", "Notes", "Added", "Actions"]}
          rows={rows.map((supplier) => [supplier.name, supplier.mobile, supplier.gstNumber || "-", supplier.itemsProvided || "-", supplier.address || "-", supplier.notes || "-", fmtDateTime(supplier.createdAt), <div key={supplier.id} className="flex gap-2"><button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => { setEditingId(supplier.id); setForm({ name: supplier.name, address: supplier.address, mobile: supplier.mobile, gstNumber: supplier.gstNumber, itemsProvided: supplier.itemsProvided, notes: supplier.notes }); }}>Edit</button><button data-delete-confirmation="Are you sure you want to delete or remove this item? Choose Cancel to keep it." className={cn(btnCls, "bg-red-50 text-red-700 ring-1 ring-red-200")} onClick={() => { if (window.confirm(`Delete ${supplier.name}?`)) removeSupplier(supplier.id, userName); }}>Delete</button></div>])}
          empty="No suppliers added."
        />
      </Panel>
    </div>
  );
}

// Shared "verify my password, then run this edit" gate used by the Expenses and
// Bank Deposit History tabs below — both are locally-mirrored operational logs
// (not secure-RPC-backed billing tables), so the password check itself is what
// gates the edit rather than a per-entity RPC.
function PasswordConfirmEditModal({
  title,
  children,
  onCancel,
  onConfirm,
}: {
  title: string;
  children: ReactNode;
  onCancel: () => void;
  onConfirm: (password: string) => Promise<string | null>;
}) {
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    if (!password) { setError("Enter your login password to confirm this edit."); return; }
    setSaving(true);
    setError("");
    const result = await onConfirm(password);
    setSaving(false);
    if (result) setError(result);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-black text-slate-900">{title}</h3>
          <button onClick={onCancel}><X className="size-4 text-slate-400" /></button>
        </div>
        <div className="space-y-2.5">
          {children}
          <Field label="Your Login Password">
            <input type="password" autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" className={inputCls} value={password} onChange={(e) => { setPassword(e.target.value); setError(""); }} />
          </Field>
          {error && <p className="text-xs font-bold text-red-600">{error}</p>}
          <div className="flex gap-2 pt-1">
            <button onClick={onCancel} className={cn(btnCls, "flex-1 bg-white text-slate-700 ring-1 ring-slate-200")}>Cancel</button>
            <button onClick={submit} disabled={saving} className={cn(btnCls, "flex-1 bg-slate-950 text-white disabled:opacity-50")}>{saving ? "Saving…" : "Confirm & Save"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ExpensesTab({ userName, expenseAmount, cashBalance }: any) {
  const { expenses, addExpense, updateExpense } = useBranchOpsStore();
  const { currentUser } = useAuthStore();
  const { refreshing: expensesRefreshing, refresh: refreshExpenses } = useOpsStoreRefresh();
  const [form, setForm] = useState({
    expenseDate: dateInput(),
    category: "",
    description: "",
    amount: "",
    mode: "cash",
  });
  const rows = expenses.filter((e) => e.branch === BRANCH);
  const [editingExpense, setEditingExpense] = useState<(typeof rows)[number] | null>(null);
  const [editForm, setEditForm] = useState({ category: "", description: "", amount: "", mode: "cash" });
  const printExpense = (expense: (typeof rows)[number]) => {
    printAccountingVoucher({
      voucherType: "Expense Voucher",
      voucherNo: expense.id,
      voucherDate: fmtDate(expense.expenseDate),
      createdAt: expense.createdAt,
      debitAccount: `Expense - ${expense.category}`,
      creditAccount: `${expense.mode.toUpperCase()} Account`,
      amount: expense.amount,
      paymentMode: expense.mode,
      narration: expense.description,
      reference: expense.id,
      createdBy: expense.enteredBy,
    });
  };
  const [saveError,setSaveError]=useState('');
  const [savingExpense,setSavingExpense]=useState(false);
  const expenseSaveRef=useRef(false);
  const save = async () => {
    const amount = Number(form.amount);
    // AUDIT FIX (2026-09-02): `!amount` let a negative expense through.
    if (!form.category.trim() || !form.description.trim() || !Number.isFinite(amount) || !(amount > 0)) return;
    if(expenseSaveRef.current)return;
    expenseSaveRef.current=true;setSavingExpense(true);setSaveError('');
    try {
      await addExpense({branch:BRANCH,expenseDate:form.expenseDate,category:form.category,description:form.description,amount,mode:form.mode as any,enteredBy:userName});
      setForm({...form,category:'',description:'',amount:''});
    }catch(failure){setSaveError(failure instanceof Error?failure.message:'Could not save expense.');}
    finally{expenseSaveRef.current=false;setSavingExpense(false);}

  };
  const openEdit = (expense: (typeof rows)[number]) => {
    setEditingExpense(expense);
    // BUG FIX (2026-08-09): older/legacy expense rows can have a missing
    // category or description (e.g. imported data or rows saved before a
    // field was required). Without these fallbacks, editForm.category or
    // .description was `undefined`, and confirmEdit's `.trim()` call on it
    // threw an uncaught TypeError inside this async handler - surfacing to
    // the user as an unhandled-rejection "error" banner every time they
    // tried to edit that expense, with no way to proceed.
    setEditForm({ category: expense.category || "", description: expense.description || "", amount: String(expense.amount ?? ""), mode: expense.mode || "cash" });
  };
  const confirmEdit = async (password: string): Promise<string | null> => {
    if (!editingExpense) return "No expense selected.";
    const amount = Number(editForm.amount);
    if (!editForm.category.trim() || !editForm.description.trim() || !amount || amount <= 0) return "Enter a valid category, details, and amount.";
    if (!currentUser?.id) return "Your session is missing a user id — please re-login.";
    const { data: verified, error: verifyError } = await supabase.rpc("verify_staff_password", { p_user_id: currentUser.id, p_password: password });
    if (verifyError) return `Could not verify password: ${verifyError.message}`;
    if (!verified) return "Incorrect password.";
    try{await updateExpense(editingExpense.id,{category:editForm.category.trim(),description:editForm.description.trim(),amount,mode:editForm.mode as any},userName);}
    catch(failure){return failure instanceof Error?failure.message:'Expense change could not be saved.';}
    setEditingExpense(null);
    return null;
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Kpi label="Expenses In Range" value={money(expenseAmount)} icon={<Banknote className="size-5" />} tone="red" />
        <Kpi label="Cash After Expenses" value={money(cashBalance)} icon={<WalletCards className="size-5" />} tone="green" />
      </div>
      <div className="grid gap-4 xl:grid-cols-[430px_minmax(0,1fr)]">
        <Panel title="Add Expense" icon={<Banknote className="size-4" />}>
          {saveError&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{saveError}</p>}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date"><input type="date" className={inputCls} value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} /></Field>
              <Field label="Amount"><input type="number" className={inputCls} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
            </div>
            <Field label="Category"><input className={inputCls} placeholder="Tea, flowers, cleaning..." value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></Field>
            <Field label="Details"><textarea className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
            <Field label="Mode">
              <select className={inputCls} value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
                <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank</option>
              </select>
            </Field>
            <button disabled={savingExpense} onClick={()=>void save()} className={cn(btnCls, "w-full bg-slate-950 text-white")}>Save Expense</button>
          </div>
        </Panel>
        <Panel title="Expense History" icon={<History className="size-4" />} action={<div className="flex flex-wrap gap-2"><button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void refreshExpenses()} disabled={expensesRefreshing}><RefreshCcw className={cn("size-4", expensesRefreshing && "animate-spin")} /> Refresh</button><button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => csvDownload("SNB_Expenses.xls", rows.map((e) => ({ Date: e.expenseDate, Category: e.category, Details: e.description, Amount: e.amount, Mode: e.mode, EnteredBy: e.enteredBy })))}><Download className="size-4" /> Excel</button></div>}>
          <DataTable headers={["Date", "Category", "Details", "Amount", "Mode", "Entered By", "Action"]} rows={rows.map((e) => [fmtDate(e.expenseDate), e.category, e.description, money(e.amount), e.mode.toUpperCase(), e.enteredBy, <div key={e.id} className="flex gap-2"><button className={cn(btnCls, "bg-slate-100 px-3 py-1.5 text-slate-700")} onClick={() => printExpense(e)}><Printer className="size-4" /> Print</button><button className={cn(btnCls, "bg-amber-50 px-3 py-1.5 text-amber-700 ring-1 ring-amber-200")} onClick={() => openEdit(e)}><Pencil className="size-3.5" /> Edit</button></div>])} empty="No expenses added." />
        </Panel>
      </div>

      {editingExpense && (
        <PasswordConfirmEditModal title={`Edit Expense — ${editingExpense.category}`} onCancel={() => setEditingExpense(null)} onConfirm={confirmEdit}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount"><input type="number" className={inputCls} value={editForm.amount} onChange={(e) => setEditForm({ ...editForm, amount: e.target.value })} /></Field>
            <Field label="Mode">
              <select className={inputCls} value={editForm.mode} onChange={(e) => setEditForm({ ...editForm, mode: e.target.value })}>
                <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank</option>
              </select>
            </Field>
          </div>
          <Field label="Category"><input className={inputCls} value={editForm.category} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })} /></Field>
          <Field label="Details"><textarea className={inputCls} value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} /></Field>
        </PasswordConfirmEditModal>
      )}
    </div>
  );
}

type StockSyncedRow = {
  id: string;
  source: "Purchase" | "SNB Incoming";
  syncedAt: string;
  reference: string;
  itemName: string;
  quantity: number;
  unit: string;
  oldQuantity: number | null;
  newQuantity: number | null;
  syncedBy: string;
  status: string;
  details: string;
};

function StockSyncedTab({ fromDate, toDate }: { fromDate: string; toDate: string }) {
  const catalogItems = useSNBCatalog();
  const [rows, setRows] = useState<StockSyncedRow[]>([]);
  const [source, setSource] = useState<"all" | "purchase" | "incoming">("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError("");
      const fromIso = startOfDay(fromDate).toISOString();
      const toIso = endOfDay(toDate).toISOString();
      const pageSize = 1000;
      const adjustments: any[] = [];
      const incoming: any[] = [];

      try {
        for (let from = 0; from < 30_000; from += pageSize) {
          const { data, error: queryError } = await supabase
            .from("branch_stock_adjustments")
            .select("id,item_name,old_quantity,new_quantity,delta,reason,adjusted_by,reference_id,notes,adjusted_at")
            .eq("branch", BRANCH)
            .in("reason", ["Purchase Invoice Stock Sync", "Purchase Invoice Re-sync"])
            .gte("adjusted_at", fromIso)
            .lte("adjusted_at", toIso)
            .order("adjusted_at", { ascending: false })
            .range(from, from + pageSize - 1);
          if (queryError) throw new Error(`Purchase stock sync history: ${queryError.message}`);
          adjustments.push(...(data || []));
          if ((data || []).length < pageSize) break;
        }

        for (let from = 0; from < 30_000; from += pageSize) {
          const { data, error: queryError } = await supabase
            .from("branch_incoming")
            .select("id,dispatch_id,item_barcode,item_name,quantity,unit,received_at,dispatched_by,confirmed,disputed")
            .eq("branch", BRANCH)
            .eq("confirmed", true)
            .gte("received_at", fromIso)
            .lte("received_at", toIso)
            .order("received_at", { ascending: false })
            .range(from, from + pageSize - 1);
          if (queryError) throw new Error(`SNB incoming sync history: ${queryError.message}`);
          incoming.push(...(data || []));
          if ((data || []).length < pageSize) break;
        }

        if (cancelled) return;
        const unitByName = new Map(catalogItems.map((item) => [normal(item.name), item.uom === "Kgs" ? "kg" : "pcs"]));
        const purchaseRows: StockSyncedRow[] = adjustments.map((row) => ({
          id: `purchase:${row.id}`,
          source: "Purchase",
          syncedAt: String(row.adjusted_at || ""),
          reference: String(row.reference_id || "-"),
          itemName: String(row.item_name || "-"),
          quantity: asNumber(row.delta),
          unit: unitByName.get(normal(String(row.item_name || ""))) || "",
          oldQuantity: row.old_quantity == null ? null : asNumber(row.old_quantity),
          newQuantity: row.new_quantity == null ? null : asNumber(row.new_quantity),
          syncedBy: String(row.adjusted_by || "-"),
          status: String(row.reason || "").includes("Re-sync") ? "Re-synced" : "Synced",
          details: String(row.notes || row.reason || "Purchase invoice stock sync"),
        }));
        const incomingRows: StockSyncedRow[] = incoming.map((row) => ({
          id: `incoming:${row.id}`,
          source: "SNB Incoming",
          syncedAt: String(row.received_at || ""),
          reference: String(row.dispatch_id || row.id || "-"),
          itemName: String(row.item_name || "-"),
          quantity: asNumber(row.quantity),
          unit: String(row.unit || unitByName.get(normal(String(row.item_name || ""))) || ""),
          oldQuantity: null,
          newQuantity: null,
          syncedBy: String(row.dispatched_by || "-"),
          status: row.disputed ? "Confirmed after dispute" : "Confirmed",
          details: `Confirmed incoming stock${row.item_barcode ? ` · Barcode ${row.item_barcode}` : ""}`,
        }));
        setRows([...purchaseRows, ...incomingRows].sort((a, b) => new Date(b.syncedAt).getTime() - new Date(a.syncedAt).getTime()));
      } catch (loadError) {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Unable to load stock sync history.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [catalogItems, fromDate, refreshKey, toDate]);

  const filteredRows = useMemo(() => {
    const query = normal(search);
    return rows.filter((row) => {
      if (source === "purchase" && row.source !== "Purchase") return false;
      if (source === "incoming" && row.source !== "SNB Incoming") return false;
      return !query || normal(`${row.reference} ${row.itemName} ${row.syncedBy} ${row.details} ${row.status}`).includes(query);
    });
  }, [rows, search, source]);
  const purchaseCount = rows.filter((row) => row.source === "Purchase").length;
  const incomingCount = rows.filter((row) => row.source === "SNB Incoming").length;
  const uniqueItems = new Set(rows.map((row) => normal(row.itemName))).size;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Sync Records" value={rows.length} icon={<Database className="size-5" />} tone="blue" />
        <Kpi label="Purchase Sync" value={purchaseCount} icon={<ShoppingCart className="size-5" />} tone="green" />
        <Kpi label="SNB Incoming" value={incomingCount} icon={<PackageCheck className="size-5" />} tone="amber" />
        <Kpi label="Items Covered" value={uniqueItems} icon={<Package className="size-5" />} tone="purple" />
      </div>

      <Panel
        title="Stock Synced Register"
        icon={<PackageCheck className="size-4" />}
        action={<div className="flex flex-wrap gap-2"><button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => setRefreshKey((value) => value + 1)} disabled={loading}><RefreshCcw className={cn("size-4", loading && "animate-spin")} /> Refresh</button><button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => csvDownload("SNB_Stock_Synced.xls", filteredRows.map((row) => ({ DateTime: row.syncedAt, Source: row.source, Reference: row.reference, Item: row.itemName, SyncedQuantity: row.quantity, Unit: row.unit, Before: row.oldQuantity, After: row.newQuantity, SyncedBy: row.syncedBy, Status: row.status, Details: row.details })))}><Download className="size-4" /> Excel</button></div>}
      >
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="inline-flex rounded-2xl bg-slate-100 p-1">
            {([['all', 'All'], ['purchase', 'Purchase'], ['incoming', 'SNB Incoming']] as const).map(([value, label]) => <button key={value} onClick={() => setSource(value)} className={cn("rounded-xl px-4 py-2 text-xs font-black", source === value ? "bg-slate-950 text-white shadow" : "text-slate-600")}>{label}</button>)}
          </div>
          <div className="relative w-full lg:max-w-sm"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><input className={cn(inputCls, "pl-9")} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search reference, item or user" /></div>
        </div>
        {error && <div className="mb-4 rounded-2xl bg-red-50 p-3 text-sm font-black text-red-700 ring-1 ring-red-100">{error}</div>}
        <DataTable
          headers={["Date & Time", "Source", "Reference", "Item", "Synced Qty", "Before", "After", "Synced / Sent By", "Status", "Details"]}
          rows={filteredRows.map((row) => [fmtDateTime(row.syncedAt), <StatusBadge key="source" tone={row.source === "Purchase" ? "green" : "blue"}>{row.source}</StatusBadge>, row.reference, row.itemName, <span key="qty" className={cn("font-black tabular-nums", row.quantity < 0 ? "text-red-600" : "text-emerald-700")}>{row.quantity > 0 ? "+" : ""}{row.quantity} {row.unit}</span>, row.oldQuantity == null ? "-" : row.oldQuantity, row.newQuantity == null ? "-" : row.newQuantity, row.syncedBy, row.status, row.details])}
          empty={loading ? "Loading stock sync history..." : "No stock sync records found for the selected date range."}
        />
      </Panel>
    </div>
  );
}

function ComplaintsTab({ userName }: { userName: string }) {
  const [form, setForm] = useState({ complaintArea: "SNB", title: "", details: "" });
  const [rows, setRows] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    const { data, error: loadError } = await supabase
      .from("branch_complaint_tickets")
      .select("ticket_no, created_at, complaint_area, subject, description, created_by_username, status")
      .eq("branch", BRANCH)
      .order("created_at", { ascending: false });
    setLoading(false);
    if (loadError) {
      setError(loadError.message);
      return;
    }
    setRows(data || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    if (!form.title.trim() || !form.details.trim()) return;
    setSaving(true);
    setError("");
    try {
      const { error: rpcError } = await supabase.rpc("create_branch_complaint_ticket", {
        p_branch: BRANCH,
        p_complaint_area: form.complaintArea,
        p_category: "General",
        p_subject: form.title.trim(),
        p_description: form.details.trim(),
        p_priority: "Medium",
      });
      if (rpcError) {
        const missingRpc = /create_branch_complaint_ticket|could not find the function|function .* does not exist/i.test(rpcError.message);
        if (!missingRpc) throw rpcError;
        const { error: insertError } = await supabase.from("branch_complaint_tickets").insert({
          ticket_no: "",
          branch: BRANCH,
          complaint_area: form.complaintArea,
          category: "General",
          subject: form.title.trim(),
          description: form.details.trim(),
          priority: "Medium",
          status: "Open",
          created_by_username: userName,
        });
        if (insertError) throw insertError;
      }
      setForm({ ...form, title: "", details: "" });
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to submit complaint");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[430px_minmax(0,1fr)]">
      <Panel title="Raise Complaint" icon={<MessageSquareWarning className="size-4" />}>
        <div className="space-y-3">
          <Field label="Complaint Area">
            <select className={inputCls} value={form.complaintArea} onChange={(e) => setForm({ ...form, complaintArea: e.target.value })}>
              {["Cafe", "VRSNB", "Store", "Packing", "Baker", "SNB", "Hosur"].map((area) => <option key={area}>{area}</option>)}
            </select>
          </Field>
          <Field label="Title"><input className={inputCls} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="Details"><textarea className={inputCls} value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} /></Field>
          {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-700 ring-1 ring-red-200">{error}</p>}
          <button disabled={saving} onClick={save} className={cn(btnCls, "w-full bg-slate-950 text-white disabled:opacity-50")}>
            {saving ? "Submitting..." : "Submit Complaint"}
          </button>
        </div>
      </Panel>
      <Panel
        title="Complaint Ticket Register"
        icon={<Bell className="size-4" />}
        action={
          <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void load()} disabled={loading}>
            <RefreshCcw className={cn("size-4", loading && "animate-spin")} /> Refresh
          </button>
        }
      >
        <p className="mb-3 rounded-xl bg-blue-50 px-3 py-2 text-xs font-bold text-blue-800 ring-1 ring-blue-200">
          SNB Admin can raise tickets and add branch details. Review, resolution and closure are restricted to Owner and Main Admin.
        </p>
        <DataTable
          headers={["Ticket", "Date", "Area", "Subject", "Details", "Raised By", "Status"]}
          rows={rows.map((c) => [
            c.ticket_no,
            fmtDateTime(c.created_at),
            c.complaint_area,
            c.subject,
            c.description,
            c.created_by_username,
            <StatusBadge key="s" tone={c.status === "Resolved" || c.status === "Closed" ? "green" : c.status === "Under Review" || c.status === "In Progress" ? "blue" : "amber"}>{c.status}</StatusBadge>,
          ])}
          empty="No complaint tickets raised."
        />
      </Panel>
    </div>
  );
}

function printWasteLog(entry: any, branchLabel: string) {
  const rows = [
    ["Type", entry.logType],
    ["Item", entry.itemName],
    ["Quantity", `${entry.quantity} ${entry.unit}`],
    ["Reason", entry.reason],
    ["Verified By", entry.verifiedBy],
    ["Logged By", entry.createdBy],
  ];
  const checklistHtml = entry.checklist.length
    ? `<div class="dash"></div><div class="b">Checklist Confirmed</div>${entry.checklist
        .map((c: string) => `<div class="row"><span>&#10003; ${c}</span></div>`)
        .join("")}`
    : "";
  const body = `<div class="stamp">WASTE LOG — ${String(entry.logType).toUpperCase()}</div><h2 class="c">${branchLabel}</h2>${rows
    .map(([label, value]) => `<div class="row"><span>${label}</span><b>${value}</b></div>`)
    .join("")}${checklistHtml}<div class="dash"></div><div class="c">Stock updated automatically · Printed ${new Date().toLocaleString("en-IN")}</div>`;
  printHtml(`${branchLabel} Waste Log - ${entry.itemName}`, body);
}

export function printWasteLogBatch(entries: Array<{ itemName: string; quantity: number; unit: string }>, logType: string, reason: string, verifiedBy: string, createdBy: string, checklist: string[], branchLabel: string) {
  const itemRows = entries
    .map((entry) => `<div class="row"><span>${entry.itemName}</span><b>${entry.quantity} ${entry.unit}</b></div>`)
    .join("");
  const rows = [
    ["Reason", reason],
    ["Verified By", verifiedBy],
    ["Logged By", createdBy],
  ];
  const checklistHtml = checklist.length
    ? `<div class="dash"></div><div class="b">Checklist Confirmed</div>${checklist
        .map((c: string) => `<div class="row"><span>&#10003; ${c}</span></div>`)
        .join("")}`
    : "";
  const body = `<div class="stamp">WASTE LOG — ${String(logType).toUpperCase()} (${entries.length} ITEMS)</div><h2 class="c">${branchLabel}</h2><div class="dash"></div><div class="b">Items</div>${itemRows}<div class="dash"></div>${rows
    .map(([label, value]) => `<div class="row"><span>${label}</span><b>${value}</b></div>`)
    .join("")}${checklistHtml}<div class="dash"></div><div class="c">Stock updated automatically · Printed ${new Date().toLocaleString("en-IN")}</div>`;
  printHtml(`${branchLabel} Waste Log - ${entries.length} items`, body);
}

type SnbWasteHistoryRow = {
  id: string;
  logType: string;
  itemName: string;
  quantity: number;
  unit: string;
  reason: string;
  verifiedBy: string;
  createdBy: string;
  createdAt: string;
  checklist: string[];
  status: "Active" | "Cancelled";
  editReason: string;
  editedBy: string;
  cancellationReason: string;
  cancelledBy: string;
};

function WasteLogsTab({ userName, role }: { userName: string; role: string }) {
  const catalogItems = useSNBCatalog();
  const { addWasteLog } = useBranchOpsStore();
  const { stock } = useBranchStore();
  const [subTab, setSubTab] = useState<"Dump" | "Damage" | "Trans Out">("Dump");
  const [lineDraft, setLineDraft] = useState({ itemName: catalogItems[0]?.name || "", quantity: "", unit: "pcs" });
  const [lines, setLines] = useState<Array<{ lineId: string; itemName: string; quantity: string; unit: string }>>([]);
  const [meta, setMeta] = useState({ reason: "", verifiedBy: "", checklist: [] as string[] });
  // FEATURE (2026-09-08): "when SNB/VRSNB Admin transfer out, they should
  // have an option to select Planner or others — Planner should see it in
  // Transfer In and confirming should add it to Planner's stock." Only
  // meaningful for Trans Out.
  const [destination, setDestination] = useState<"planner" | "others">("others");
  // Waste logs are shared across SNB Order, SNB Admin, and Owner via the
  // `branch_waste_logs` Supabase table (written by record_branch_waste_batch_secure).
  // The previous version read only from the local branchOpsStore, so entries
  // made from SNB Order never showed here and vice-versa across devices.
  const [rows, setRows] = useState<SnbWasteHistoryRow[]>([]);
  const [rowsLoading, setRowsLoading] = useState(true);
  const [manageRow, setManageRow] = useState<SnbWasteHistoryRow | null>(null);
  const [manageMode, setManageMode] = useState<"edit" | "cancel">("edit");
  const [manageForm, setManageForm] = useState({ quantity: "", reason: "", verifiedBy: "", actionReason: "", password: "" });
  const [manageError, setManageError] = useState("");
  const [managing, setManaging] = useState(false);
  const canManageWaste = ["admin_snb", "admin", "owner"].includes(role);
  const loadRows = async () => {
    setRowsLoading(true);
    // BUG FIX (2026-09-16): the AUDIT FIX below correctly diagnosed the
    // 1000-row cap but "fixed" it by raising `.limit()` to 3000, which
    // doesn't work — PostgREST's cap isn't overridable by a bigger client
    // limit (see fetchAllRows's comment in lib/supabase.ts). Paginated.
    const { data, error: loadError } = await fetchAllRows<any>("branch_waste_logs", (q) => q
      .select("id,log_type,item_name,quantity,unit,reason,verified_by,created_by_username,created_at,checklist,status,edit_reason,edited_by_username,cancellation_reason,cancelled_by_username")
      .eq("branch", BRANCH)
      .order("created_at", { ascending: false }));
    setRowsLoading(false);
    if (!loadError && data) {
      setRows(
        data.map((d: any) => ({
          id: d.id,
          logType: d.log_type === "Trans Out" ? "Trans Out" : d.log_type,
          itemName: d.item_name,
          quantity: Number(d.quantity || 0),
          unit: d.unit,
          reason: d.reason || "",
          verifiedBy: d.verified_by || "",
          createdBy: d.created_by_username || "",
          createdAt: d.created_at,
          checklist: Array.isArray(d.checklist) ? d.checklist : [],
          status: d.status === "Cancelled" ? "Cancelled" : "Active",
          editReason: d.edit_reason || "",
          editedBy: d.edited_by_username || "",
          cancellationReason: d.cancellation_reason || "",
          cancelledBy: d.cancelled_by_username || "",
        })),
      );
    }
  };
  useEffect(() => { void loadRows(); }, []);
  const transferOutChecklist = [
    "Verify standard quantity in box or Kgs or Pcs before transfer",
    "Cross-check all box or Kgs or Pcs before transfer-out and sync",
    "Sync the data in the Transfer-Out module",
    "Manual verification by 2 employees against transfer-out list",
    "Intimate factory and bill for extra products if received quantity exceeds list",
    "Sync store computer after goods received",
    "Perform Transfer In in the Billmaxo system",
    "Store In-Charge final acknowledgement collected",
  ];
  const checklistOptions = subTab === "Trans Out"
    ? transferOutChecklist
    : ["Item counted", "Reason checked", "Verified by responsible person", "Stock adjustment required"];
  const [validationError, setValidationError] = useState("");
  const [saving, setSaving] = useState(false);

  // Reset the queued list whenever the subtab changes so a Dump list doesn't bleed into Damage, etc.
  useEffect(() => { setLines([]); setValidationError(""); setDestination("others"); }, [subTab]);
  useEffect(() => {
    if (lineDraft.itemName) {
      const correctUnit = stockRowFor(lineDraft.itemName)?.unit;
      if (correctUnit && correctUnit !== lineDraft.unit) setLineDraft((current) => ({ ...current, unit: correctUnit }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineDraft.itemName, stock]);

  const stockRowFor = (itemName: string) => {
    const catalogItem = catalogItems.find((item) => normal(item.name) === normal(itemName));
    return (stock[BRANCH] || []).find((stockItem) =>
      catalogItem?.barcode != null && stockItem.itemBarcode != null
        ? stockItem.itemBarcode === catalogItem.barcode
        : normal(stockItem.itemName) === normal(itemName),
    );
  };
  // Waste logs don't store a price (branch_waste_logs has no price column),
  // so the item value is priced live from the branch's own item price list -
  // matches what "priced from the branch" means for this feature.
  const priceForItem = (itemName: string) => Number(catalogItems.find((item) => normal(item.name) === normal(itemName))?.price || 0);
  const draftCurrentQty = Number(stockRowFor(lineDraft.itemName)?.quantity || 0);
  const queuedForDraftItem = lines.filter((line) => normal(line.itemName) === normal(lineDraft.itemName)).reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  const draftRemaining = Math.max(0, draftCurrentQty - queuedForDraftItem);

  const addLine = () => {
    setValidationError("");
    const qty = Number(lineDraft.quantity);
    if (!lineDraft.itemName || !Number.isFinite(qty) || qty <= 0) {
      setValidationError("Enter a valid quantity greater than zero.");
      return;
    }
    if (qty > draftRemaining) {
      setValidationError(`Cannot queue ${qty} ${lineDraft.unit} for ${lineDraft.itemName}; only ${draftRemaining} available (after items already added).`);
      return;
    }
    setLines((current) => [...current, { lineId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, itemName: lineDraft.itemName, quantity: lineDraft.quantity, unit: lineDraft.unit }]);
    setLineDraft((current) => ({ ...current, quantity: "" }));
  };
  const removeLine = (lineId: string) => setLines((current) => current.filter((line) => line.lineId !== lineId));

  const openManage = (row: SnbWasteHistoryRow, mode: "edit" | "cancel") => {
    setManageRow(row);
    setManageMode(mode);
    setManageError("");
    setManageForm({ quantity: String(row.quantity), reason: row.reason, verifiedBy: row.verifiedBy, actionReason: "", password: "" });
  };

  const submitManage = async () => {
    if (!manageRow) return;
    setManageError("");
    if (!manageForm.actionReason.trim() || !manageForm.password) {
      setManageError(`${manageMode === "edit" ? "Edit" : "Cancellation"} reason and password are required.`);
      return;
    }
    const quantity = Number(manageForm.quantity);
    if (manageMode === "edit" && (!Number.isFinite(quantity) || quantity <= 0 || !manageForm.reason.trim() || !manageForm.verifiedBy.trim())) {
      setManageError("Quantity, reason, and verified by must be valid.");
      return;
    }
    setManaging(true);
    try {
      const { error } = manageMode === "edit"
        ? await supabase.rpc("edit_snb_waste_log_secure", {
            p_log_id: manageRow.id,
            p_quantity: quantity,
            p_reason: manageForm.reason.trim(),
            p_verified_by: manageForm.verifiedBy.trim(),
            p_edit_reason: manageForm.actionReason.trim(),
            p_password: manageForm.password,
          })
        : await supabase.rpc("cancel_snb_waste_log_secure", {
            p_log_id: manageRow.id,
            p_reason: manageForm.actionReason.trim(),
            p_password: manageForm.password,
          });
      if (error) throw error;
      setManageRow(null);
      await Promise.all([loadRows(), useBranchStore.getState().fetchBranchData(BRANCH, false, ['stock'])]); // EGRESS FIX: waste-log edit/cancel only touches stock
    } catch (error) {
      setManageError(error instanceof Error ? error.message : "Unable to update this stock movement.");
    } finally {
      setManaging(false);
    }
  };

  const save = async () => {
    setValidationError("");
    if (lines.length === 0) {
      setValidationError("Add at least one item to the list before saving.");
      return;
    }
    if (!meta.reason.trim() || !meta.verifiedBy.trim()) {
      setValidationError("Reason and Verified By are mandatory.");
      return;
    }
    if (checklistOptions.some((item) => !meta.checklist.includes(item))) {
      setValidationError("Complete every checklist item before saving.");
      return;
    }
    setSaving(true);
    try {
      const { error: rpcError } = await supabase.rpc("record_branch_waste_batch_secure", {
        p_branch: BRANCH,
        p_log_type: subTab,
        p_items: lines.map((line) => {
          const catalogItem = catalogItems.find((item) => normal(item.name) === normal(line.itemName));
          const currentRow = stockRowFor(line.itemName);
          return {
            itemBarcode: catalogItem?.barcode ?? null,
            itemName: currentRow?.itemName || line.itemName,
            quantity: Number(line.quantity),
            unit: line.unit,
          };
        }),
        p_reason: meta.reason.trim(),
        p_verified_by: meta.verifiedBy.trim(),
        p_checklist: meta.checklist,
        p_destination: subTab === "Trans Out" ? destination : null,
      });
      if (rpcError) {
        const missingRpc = /record_branch_waste_batch_secure|could not find the function|function .* does not exist/i.test(rpcError.message);
        if (missingRpc) {
          throw new Error("Stock movement service is temporarily unavailable. Refresh the dashboard and retry.");
        }
        throw rpcError;
      }
      for (const line of lines) {
        addWasteLog({ branch: BRANCH, logType: subTab, itemName: line.itemName, quantity: Number(line.quantity), unit: line.unit, reason: meta.reason, verifiedBy: meta.verifiedBy, checklist: meta.checklist, createdBy: userName });
      }
      // Notify Owner - Admin posted this themselves so no need to notify Admin too.
      void useNotificationStore.getState().pushStockMovement({
        branch: BRANCH,
        logType: subTab,
        items: lines.map((line) => ({ itemName: line.itemName, quantity: Number(line.quantity), unit: line.unit })),
        totalValue: lines.reduce((sum, line) => sum + priceForItem(line.itemName) * Number(line.quantity || 0), 0),
        reason: meta.reason.trim(),
        postedBy: userName,
        recipientRoles: ["owner"],
      });
      printWasteLogBatch(
        lines.map((line) => ({ itemName: line.itemName, quantity: Number(line.quantity), unit: line.unit })),
        subTab,
        meta.reason,
        meta.verifiedBy,
        userName,
        meta.checklist,
        "SNB",
      );
      setLines([]);
      setMeta({ reason: "", verifiedBy: "", checklist: [] });
      await loadRows();
    } catch (saveError) {
      setValidationError(saveError instanceof Error ? saveError.message : "Unable to save waste log");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(["Dump", "Damage", "Trans Out"] as const).map((name) => <button key={name} onClick={() => setSubTab(name)} className={cn(btnCls, subTab === name ? "bg-orange-500 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200")}>{name}</button>)}
      </div>
      <div className="grid gap-4 xl:grid-cols-[430px_minmax(0,1fr)]">
        <Panel title={`${subTab} Entry`} icon={<Trash2 className="size-4" />}>
          <div className="space-y-3">
            <Field label="Item" hint={`In stock: ${draftRemaining} ${lineDraft.unit}`}><select className={inputCls} value={lineDraft.itemName} onChange={(e) => { const unit = stockRowFor(e.target.value)?.unit || "pcs"; setLineDraft({ ...lineDraft, itemName: e.target.value, unit }); }}>{catalogItems.map((i) => <option key={i.name}>{i.name}</option>)}</select></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Quantity"><input type="number" className={inputCls} value={lineDraft.quantity} onChange={(e) => setLineDraft({ ...lineDraft, quantity: e.target.value })} /></Field>
              <Field label="Unit"><input className={cn(inputCls, "bg-slate-100 text-slate-500")} value={lineDraft.unit} readOnly disabled title="Unit is fixed to the item's live stock unit" /></Field>
            </div>
            <button type="button" onClick={addLine} className={cn(btnCls, "w-full bg-amber-500 text-white")}><Plus className="size-4" /> Add item to list</button>

            {lines.length > 0 && (
              <div className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-100">
                <p className="mb-2 text-[10px] font-black uppercase tracking-wide text-slate-500">{lines.length} item{lines.length > 1 ? "s" : ""} queued for this {subTab === "Trans Out" ? "transfer out" : subTab.toLowerCase()}</p>
                <div className="space-y-1.5">
                  {lines.map((line) => (
                    <div key={line.lineId} className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-slate-200">
                      <div className="text-sm font-bold"><span className="font-black">{line.itemName}</span> · {line.quantity} {line.unit} · @{Math.round(priceForItem(line.itemName))}</div>
                      <div className="flex items-center gap-2"><span className="text-sm font-black text-slate-700">₹{Math.round(priceForItem(line.itemName) * Number(line.quantity || 0))}</span><button data-delete-confirmation="Are you sure you want to delete or remove this item? Choose Cancel to keep it." type="button" onClick={() => removeLine(line.lineId)} className="grid size-7 place-items-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"><X className="size-3.5" /></button></div>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-sm font-black text-slate-900"><span>Total Value</span><span>₹{Math.round(lines.reduce((sum, line) => sum + priceForItem(line.itemName) * Number(line.quantity || 0), 0))}</span></div>
              </div>
            )}

            {subTab === "Trans Out" && (
              <Field label="Transferring To">
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setDestination("planner")} className={cn("h-10 rounded-xl text-xs font-black transition", destination === "planner" ? "bg-orange-500 text-white shadow" : "bg-slate-100 text-slate-600")}>Planner</button>
                  <button type="button" onClick={() => setDestination("others")} className={cn("h-10 rounded-xl text-xs font-black transition", destination === "others" ? "bg-orange-500 text-white shadow" : "bg-slate-100 text-slate-600")}>Others</button>
                </div>
                {destination === "planner" && <p className="mt-1 text-[10px] font-bold text-emerald-700">Planner will see this in their Transfer In tab and confirm receipt there.</p>}
              </Field>
            )}
            <Field label="Reason"><textarea className={inputCls} value={meta.reason} onChange={(e) => setMeta({ ...meta, reason: e.target.value })} /></Field>
            <Field label="Verified By"><input className={inputCls} value={meta.verifiedBy} onChange={(e) => setMeta({ ...meta, verifiedBy: e.target.value })} /></Field>
            <div className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-100">
              {checklistOptions.map((item) => (
                <label key={item} className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-700">
                  <input type="checkbox" checked={meta.checklist.includes(item)} onChange={(e) => setMeta((f) => ({ ...f, checklist: e.target.checked ? [...f.checklist, item] : f.checklist.filter((x) => x !== item) }))} />
                  {item}
                </label>
              ))}
            </div>
            {validationError && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-700 ring-1 ring-red-200">{validationError}</p>}
            <button onClick={save} disabled={saving || lines.length === 0} className={cn(btnCls, "w-full bg-slate-950 text-white disabled:cursor-not-allowed disabled:opacity-50")}>{saving ? "Saving…" : `Save Waste Log (${lines.length} item${lines.length === 1 ? "" : "s"})`}</button>
          </div>
        </Panel>
        <Panel title="Waste Log History" icon={<History className="size-4" />} action={<div className="flex items-center gap-2"><button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void loadRows()}><RefreshCcw className={cn("size-4", rowsLoading && "animate-spin")} /> Refresh</button><button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => csvDownload("SNB_Waste_Logs.xls", rows.map((w) => ({ Date: w.createdAt, Type: w.logType, Item: w.itemName, Quantity: w.quantity, Unit: w.unit, Price: Math.round(priceForItem(w.itemName)), Total: Math.round(priceForItem(w.itemName) * w.quantity), Reason: w.reason, VerifiedBy: w.verifiedBy })))}><Download className="size-4" /> Excel</button></div>}>
          <DataTable headers={["Date", "Type", "Item", "Qty", "Price", "Total", "Reason", "Verified By", "Status", "Actions"]} rows={rows.map((w) => [
            fmtDateTime(w.createdAt),
            w.logType,
            w.itemName,
            `${w.quantity} ${w.unit}`,
            `₹${Math.round(priceForItem(w.itemName))}`,
            `₹${Math.round(priceForItem(w.itemName) * w.quantity)}`,
            w.reason,
            w.verifiedBy,
            <StatusBadge tone={w.status === "Cancelled" ? "red" : "green"}>{w.status}</StatusBadge>,
            canManageWaste && w.status !== "Cancelled" ? (
              <div className="flex gap-1.5">
                <button type="button" title="Edit stock movement" onClick={() => openManage(w, "edit")} className="grid size-8 place-items-center rounded-xl bg-amber-50 text-amber-700 ring-1 ring-amber-200"><Pencil className="size-3.5" /></button>
                <button type="button" title="Cancel and restore stock" onClick={() => openManage(w, "cancel")} className="grid size-8 place-items-center rounded-xl bg-red-50 text-red-700 ring-1 ring-red-200"><X className="size-3.5" /></button>
              </div>
            ) : "-",
          ])} empty="No waste logs saved." />
        </Panel>
      </div>
      {manageRow && (
        <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/55 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !managing) setManageRow(null); }}>
          <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl ring-1 ring-slate-200">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div><p className="text-lg font-black text-slate-950">{manageMode === "edit" ? "Edit stock movement" : "Cancel and restore stock"}</p><p className="text-sm font-semibold text-slate-500">{manageRow.itemName} · {manageRow.logType}</p></div>
              <button type="button" disabled={managing} onClick={() => setManageRow(null)} className="grid size-9 place-items-center rounded-xl bg-slate-100 text-slate-600"><X className="size-4" /></button>
            </div>
            <div className="space-y-3">
              {manageMode === "edit" && <>
                <Field label={`Quantity (${manageRow.unit})`}><input type="number" min="0.001" step="0.001" className={inputCls} value={manageForm.quantity} onChange={(event) => setManageForm({ ...manageForm, quantity: event.target.value })} /></Field>
                <Field label="Stock movement reason"><textarea className={inputCls} value={manageForm.reason} onChange={(event) => setManageForm({ ...manageForm, reason: event.target.value })} /></Field>
                <Field label="Verified by"><input className={inputCls} value={manageForm.verifiedBy} onChange={(event) => setManageForm({ ...manageForm, verifiedBy: event.target.value })} /></Field>
              </>}
              {manageMode === "cancel" && <p className="rounded-2xl bg-emerald-50 p-3 text-sm font-bold text-emerald-800 ring-1 ring-emerald-200">Cancelling restores {manageRow.quantity} {manageRow.unit} to SNB stock and keeps this row in history.</p>}
              <Field label={manageMode === "edit" ? "Reason for editing" : "Reason for cancellation"}><textarea className={inputCls} value={manageForm.actionReason} onChange={(event) => setManageForm({ ...manageForm, actionReason: event.target.value })} /></Field>
              <Field label="Your password"><input type="password" autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" className={inputCls} value={manageForm.password} onChange={(event) => setManageForm({ ...manageForm, password: event.target.value })} /></Field>
              {manageError && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-700 ring-1 ring-red-200">{manageError}</p>}
              <div className="grid grid-cols-2 gap-2 pt-1"><button type="button" disabled={managing} onClick={() => setManageRow(null)} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")}>Keep record</button><button type="button" disabled={managing} onClick={() => void submitManage()} className={cn(btnCls, manageMode === "cancel" ? "bg-red-600 text-white" : "bg-slate-950 text-white")}>{managing ? "Saving..." : manageMode === "cancel" ? "Cancel & restore" : "Save changes"}</button></div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Quotation PDF (SNB) ────────────────────────────────────────────────────
const SNB_QUOTE_BUSINESS = {
  name: "SRI NANJUNDESHWARA BAKERY",
  lines: ["404, Bagalur Main Road, Berigai Bus Stand, Berigai, Shoolagiri Taluk", "Krishnagiri, Tamil Nadu, Hosur-635105", "Phone: 9942266779, 9095445444"],
  gstin: "33AMTPR1760M1ZE",
};
const SNB_QUOTE_BANK_DETAILS: Array<[string, string]> = [
  ["Account No", "120032512285"],
  ["Account Name", "VRSNB FOODS LLP"],
  ["Bank Name", "Canara Bank"],
  ["Branch Name", "Hosur"],
  ["IFSC CODE", "CNRB0004385"],
];
const SNB_QUOTE_TERMS: Array<[string, string]> = [
  ["Price", "Door delivery"],
  ["Delivery mode", "Delivery at place (DAP) Against order Confirmation"],
  ["payment Terms", "50% Advance balance 50% before Dispatch"],
  ["Freight", "Free at door delivery"],
  ["GST", "Extra"],
];

// jsPDF's built-in Helvetica font has no glyph for the ₹ symbol — drawing money(value)
// (which is prefixed with ₹) directly with align:"right" throws off the text's measured
// width, so the digits land misaligned from the label/edge they're meant to line up with.
// Use a plain "Rs." prefix inside the PDF only; the on-screen ₹ formatting is unaffected.
// AUDIT FIX (2026-09-05): "the payment should be round off there should not
// be any decimal points".
function pdfMoney(value: number) {
  return `Rs. ${Math.round(value).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

function buildQuotationPdf(quote: QuotationRecord) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  const marginX = 15;
  const pageWidth = 210;
  const contentWidth = pageWidth - marginX * 2;
  let y = 16;

  // Header
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text(SNB_QUOTE_BUSINESS.name, pageWidth / 2, y, { align: "center" });
  y += 5.5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  SNB_QUOTE_BUSINESS.lines.forEach((line) => {
    doc.text(line, pageWidth / 2, y, { align: "center" });
    y += 4;
  });
  doc.text(`GSTIN: ${SNB_QUOTE_BUSINESS.gstin}`, pageWidth / 2, y, { align: "center" });
  y += 5;
  doc.setDrawColor(20);
  doc.setLineWidth(0.4);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 6;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("QUOTATION", pageWidth / 2, y, { align: "center" });
  y += 8;

  // Quote meta + customer details
  doc.setFontSize(9.5);
  const metaLeftX = marginX;
  const metaRightX = pageWidth / 2 + 5;
  const metaStartY = y;
  const kv = (x: number, yy: number, label: string, value: string) => {
    doc.setFont("helvetica", "bold");
    doc.text(`${label}:`, x, yy);
    doc.setFont("helvetica", "normal");
    doc.text(value || "-", x + 32, yy);
  };
  kv(metaLeftX, y, "Quotation No", quote.quoteNo);
  kv(metaRightX, y, "Date", new Date(quote.createdAt).toLocaleDateString("en-GB"));
  y += 5.5;
  kv(metaLeftX, y, "Customer", quote.customerName);
  kv(metaRightX, y, "Mobile", quote.mobile || "-");
  y += 5.5;
  kv(metaLeftX, y, "Company", quote.companyName || "-");
  kv(metaRightX, y, "GST No", quote.gstNumber || "-");
  y += 5.5;
  kv(metaLeftX, y, "Salesperson", quote.salesperson);
  kv(metaRightX, y, "Status", quote.status);
  y = Math.max(y, metaStartY) + 6;

  // Items table
  const cols = [
    { label: "No", width: 10, align: "left" as const },
    { label: "Item", width: 75, align: "left" as const },
    { label: "Qty", width: 22, align: "right" as const },
    { label: "Rate", width: 30, align: "right" as const },
    { label: "Amount", width: contentWidth - (10 + 75 + 22 + 30), align: "right" as const },
  ];
  const drawRow = (cells: string[], rowY: number, bold: boolean, rowHeight: number) => {
    let cx = marginX;
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(9);
    cols.forEach((col, i) => {
      doc.rect(cx, rowY, col.width, rowHeight);
      const textX = col.align === "right" ? cx + col.width - 2 : cx + 2;
      doc.text(cells[i], textX, rowY + rowHeight - 2.6, { align: col.align, maxWidth: col.width - 3 });
      cx += col.width;
    });
  };
  drawRow(["No", "Item", "Qty", "Rate", "Amount"], y, true, 7);
  y += 7;
  quote.items.forEach((item, index) => {
    const nameLines = doc.splitTextToSize(item.itemName, cols[1].width - 4) as string[];
    const rowHeight = Math.max(6.5, nameLines.length * 4 + 2);
    let cx = marginX;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    cols.forEach((col, i) => {
      doc.rect(cx, y, col.width, rowHeight);
      cx += col.width;
    });
    doc.text(String(index + 1), marginX + 2, y + 4.4);
    doc.text(nameLines, marginX + cols[0].width + 2, y + 4.4);
    doc.text(`${item.quantity} ${item.unit}`, marginX + cols[0].width + cols[1].width + cols[2].width - 2, y + 4.4, { align: "right" });
    doc.text(String(Math.round(item.price)), marginX + cols[0].width + cols[1].width + cols[2].width + cols[3].width - 2, y + 4.4, { align: "right" });
    doc.text(String(Math.round(item.lineTotal)), pageWidth - marginX - 2, y + 4.4, { align: "right" });
    y += rowHeight;
  });
  y += 3;

  // Charges summary (right aligned)
  const summaryLabelX = pageWidth - marginX - 60;
  const summaryValueX = pageWidth - marginX;
  const summaryLine = (label: string, value: number, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(bold ? 10.5 : 9);
    doc.text(label, summaryLabelX, y);
    doc.text(pdfMoney(value), summaryValueX, y, { align: "right" });
    y += bold ? 6 : 5;
  };
  summaryLine("Subtotal", quote.subtotal ?? quote.items.reduce((s, i) => s + i.lineTotal, 0));
  if (quote.deliveryCharges) summaryLine("Delivery Charges", quote.deliveryCharges);
  if (quote.packingCharges) summaryLine("Packing Charges", quote.packingCharges);
  if (quote.extraCharges) summaryLine("Extra Charges", quote.extraCharges);
  if (quote.discount) summaryLine("Discount", -quote.discount);
  doc.setDrawColor(20);
  doc.line(summaryLabelX, y - 1, summaryValueX, y - 1);
  y += 2;
  summaryLine("Total", quote.total, true);
  y += 4;

  // Bank Details + Terms & Conditions (bordered 2-col key/value tables, side note: shown one below the other for A4 readability)
  const drawKvTable = (title: string, rows: Array<[string, string]>, startY: number) => {
    const labelW = 45;
    const valueW = contentWidth - labelW;
    let ty = startY;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setFillColor(230, 230, 230);
    doc.rect(marginX, ty, contentWidth, 7, "FD");
    doc.text(title, marginX + 3, ty + 4.8);
    ty += 7;
    doc.setFontSize(9);
    rows.forEach(([label, value]) => {
      const valueLines = doc.splitTextToSize(value, valueW - 5) as string[];
      const rowHeight = Math.max(7, valueLines.length * 4 + 2.5);
      doc.setFont("helvetica", "bold");
      doc.rect(marginX, ty, labelW, rowHeight);
      doc.text(label, marginX + 2, ty + 4.8);
      doc.setFont("helvetica", "normal");
      doc.rect(marginX + labelW, ty, valueW, rowHeight);
      doc.text(valueLines, marginX + labelW + 2.5, ty + 4.8);
      ty += rowHeight;
    });
    return ty;
  };

  if (y > 230) { doc.addPage(); y = 16; }
  y = drawKvTable("Bank Details", SNB_QUOTE_BANK_DETAILS, y) + 6;
  if (y > 230) { doc.addPage(); y = 16; }
  y = drawKvTable("Terms & conditions", SNB_QUOTE_TERMS, y) + 10;

  if (y > 260) { doc.addPage(); y = 16; }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`For ${SNB_QUOTE_BUSINESS.name}`, pageWidth - marginX, y, { align: "right" });
  y += 14;
  doc.text("Authorized Signatory", pageWidth - marginX, y, { align: "right" });

  return doc;
}

function downloadQuotationPdf(quote: QuotationRecord) {
  const doc = buildQuotationPdf(quote);
  doc.save(`${quote.quoteNo}.pdf`);
}

function QuotationsTab({ userName }: { userName: string }) {
  const catalogItems = useSNBCatalog();
  const { quotations, addQuotation, updateQuotationStatus } = useBranchOpsStore();
  const { refreshing: quotationsRefreshing, refresh: refreshQuotations } = useOpsStoreRefresh();
  const [mode, setMode] = useState<"list" | "custom">("list");
  const [form, setForm] = useState({ customerName: "", companyName: "", mobile: "", gstNumber: "", itemName: catalogItems[0]?.name || "", customName: "", qty: "1", unit: "pcs" as "pcs" | "kg", rate: "", deliveryCharges: "0", packingCharges: "0", extraCharges: "0", discount: "0" });
  const [lines, setLines] = useState<any[]>([]);
  const rows = quotations.filter((q) => q.branch === BRANCH);
  // In list mode, default the unit field from the catalog item's own UOM whenever
  // the selected item changes — the admin can still override it before adding.
  useEffect(() => {
    if (mode !== "list") return;
    const item = catalogItems.find((i) => i.name === form.itemName);
    if (item) setForm((f) => ({ ...f, unit: item.uom === "Kgs" ? "kg" : "pcs" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, form.itemName]);
  const addLine = () => {
    const qty = Number(form.qty);
    const item = catalogItems.find((i) => i.name === form.itemName);
    const name = mode === "custom" ? form.customName.trim() : form.itemName;
    const rate = mode === "custom" ? Number(form.rate) : Number(item?.price || form.rate);
    // BUG FIX (audit item #16): this was a truthy check (`!qty || !rate`),
    // not a sign check — a negative Qty or Rate (e.g. -5) passed straight
    // through into lineTotal: qty * rate, silently reducing the quotation
    // subtotal. Same bug class as #12/#13 on other screens.
    if (!name || !(qty > 0) || !(rate > 0)) return;
    setLines((current) => [...current, { itemName: name, quantity: qty, unit: form.unit, price: rate, tax: 0, discount: 0, lineTotal: qty * rate }]);
    setForm({ ...form, customName: "", qty: "1", rate: "" });
  };
  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  // BUG FIX (audit item #16): Delivery/Packing/Extra/Discount fed straight
  // into total with only the final total floored at 0 — each field itself
  // could be negative (e.g. a negative "Discount" would INCREASE the
  // total instead of reducing it). Clamp each individually, matching the
  // pattern already used correctly in Planner's Walk-in Billing.
  const clampedDelivery = Math.max(0, Number(form.deliveryCharges) || 0);
  const clampedPacking = Math.max(0, Number(form.packingCharges) || 0);
  const clampedExtra = Math.max(0, Number(form.extraCharges) || 0);
  const clampedDiscount = Math.max(0, Number(form.discount) || 0);
  const total = Math.max(0, subtotal + clampedDelivery + clampedPacking + clampedExtra - clampedDiscount);
  const save = () => {
    if (!form.customerName.trim() || !form.mobile.trim() || lines.length === 0) return;
    const saved = addQuotation({ branch: BRANCH, customerName: form.customerName, companyName: form.companyName, mobile: form.mobile, gstNumber: form.gstNumber, items: lines, customItems: lines.filter((l) => !catalogItems.some((i) => i.name === l.itemName)), subtotal, deliveryCharges: clampedDelivery, packingCharges: clampedPacking, extraCharges: clampedExtra, discount: clampedDiscount, total, salesperson: userName });
    setLines([]);
    setForm({ ...form, customerName: "", companyName: "", mobile: "", gstNumber: "", deliveryCharges: "0", packingCharges: "0", extraCharges: "0", discount: "0" });
    downloadQuotationPdf(saved);
  };
  return (
    <div className="grid gap-4 xl:grid-cols-[460px_minmax(0,1fr)]">
      <Panel title="Create Quotation" icon={<FileSpreadsheet className="size-4" />}>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Customer / Company"><input className={inputCls} value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} /></Field>
            <Field label="Mobile"><input className={inputCls} value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Company Name"><input className={inputCls} value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} /></Field>
            <Field label="GST Number"><input className={inputCls} value={form.gstNumber} onChange={(e) => setForm({ ...form, gstNumber: e.target.value })} /></Field>
          </div>
          <div className="flex gap-2">{(["list", "custom"] as const).map((x) => <button key={x} onClick={() => setMode(x)} className={cn(btnCls, mode === x ? "bg-orange-500 text-white" : "bg-slate-100 text-slate-700")}>{x === "list" ? "Item List" : "Custom Item"}</button>)}</div>
          {mode === "list" ? <Field label="Item"><select className={inputCls} value={form.itemName} onChange={(e) => setForm({ ...form, itemName: e.target.value })}>{catalogItems.map((i) => <option key={i.name}>{i.name}</option>)}</select></Field> : <Field label="Custom Item"><input className={inputCls} value={form.customName} onChange={(e) => setForm({ ...form, customName: e.target.value })} /></Field>}
          <div className="grid grid-cols-3 gap-3">
            <Field label="Qty"><input type="number" className={inputCls} value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} /></Field>
            <Field label="Unit"><select className={inputCls} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value as "pcs" | "kg" })}><option value="pcs">pcs</option><option value="kg">kg</option></select></Field>
            <Field label="Rate"><input type="number" className={inputCls} value={form.rate} placeholder={mode === "list" ? "Auto from item" : ""} onChange={(e) => setForm({ ...form, rate: e.target.value })} /></Field>
          </div>
          <button onClick={addLine} className={cn(btnCls, "w-full bg-white text-slate-700 ring-1 ring-slate-200")}><Plus className="size-4" /> Add Item</button>
          {lines.map((line, i) => <div key={`${line.itemName}-${i}`} className="flex items-center justify-between rounded-xl bg-slate-50 p-2 text-sm font-bold"><span>{line.itemName} - {line.quantity} {line.unit} x {money(line.price)}</span><button onClick={() => setLines((current) => current.filter((_, idx) => idx !== i))} className="text-red-600"><X className="size-4" /></button></div>)}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Delivery"><input type="number" className={inputCls} value={form.deliveryCharges} onChange={(e) => setForm({ ...form, deliveryCharges: e.target.value })} /></Field>
            <Field label="Packing"><input type="number" className={inputCls} value={form.packingCharges} onChange={(e) => setForm({ ...form, packingCharges: e.target.value })} /></Field>
            <Field label="Extra"><input type="number" className={inputCls} value={form.extraCharges} onChange={(e) => setForm({ ...form, extraCharges: e.target.value })} /></Field>
            <Field label="Discount"><input type="number" className={inputCls} value={form.discount} onChange={(e) => setForm({ ...form, discount: e.target.value })} /></Field>
          </div>
          <div className="rounded-2xl bg-emerald-50 p-3 font-black text-emerald-700">Quotation Total: {money(total)}</div>
          <button onClick={save} className={cn(btnCls, "w-full bg-slate-950 text-white")}><Download className="size-4" /> Save Quotation &amp; Download PDF</button>
        </div>
      </Panel>
      <Panel
        title="Quotation History"
        icon={<History className="size-4" />}
        action={
          <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void refreshQuotations()} disabled={quotationsRefreshing}>
            <RefreshCcw className={cn("size-4", quotationsRefreshing && "animate-spin")} /> Refresh
          </button>
        }
      >
        <DataTable headers={["No", "Customer", "Mobile", "GST", "Items", "Charges", "Discount", "Total", "Status", "Action"]} rows={rows.map((q) => [q.quoteNo, q.customerName, q.mobile || "-", q.gstNumber || "-", q.items.length, money((q.deliveryCharges || 0) + (q.packingCharges || 0) + (q.extraCharges || 0)), money(q.discount || 0), money(q.total), q.status, <div key="a" className="flex flex-wrap gap-2"><button className={cn(btnCls, "bg-slate-100 text-slate-700")} onClick={() => downloadQuotationPdf(q)}><Download className="size-4" /> PDF</button><button className={cn(btnCls, "bg-emerald-50 text-emerald-700")} onClick={() => updateQuotationStatus(q.id, "Converted", userName)}>Convert</button><button className={cn(btnCls, "bg-red-50 text-red-600")} onClick={() => updateQuotationStatus(q.id, "Cancelled", userName)}>Cancel</button></div>])} empty="No quotations saved." />
      </Panel>
    </div>
  );
}


function CreditTab({ userName, fromDate, toDate }: { userName: string; fromDate: string; toDate: string }) {
  const { creditSales, creditPayments, applyCreditDiscount, fetchCreditSales, fetchCreditPayments } = useBranchStore();
  const bills = useBranchOpsStore((state) => state.bills);
  const credits = creditSales[BRANCH] || [];
  const payments = creditPayments[BRANCH] || [];
  const [party, setParty] = useState('');
  const [reportMode, setReportMode] = useState('all');
  const [creditSearch, setCreditSearch] = useState('');
  const [creditStatus, setCreditStatus] = useState<'all' | 'pending' | 'settled' | 'cancelled'>('all');
  const matchesCredit = (credit: (typeof credits)[number]) => {
    const status = credit.cancelledAt ? 'cancelled' : credit.creditAmount > 0 ? 'pending' : credit.status;
    return (!party || partyKey(credit) === party)
      && (creditStatus === 'all' || creditStatus === status)
      && [credit.customerName, credit.billNo].some(value =>
        (value ?? '').toLowerCase().includes(creditSearch.trim().toLowerCase()));
  };
  const parties = new Map(credits.map(credit => [partyKey(credit),
    credit.customerName?.trim() || 'Unnamed · '+credit.billNo]));
  const creditsById = new Map(credits.map(credit => [credit.id, credit]));
  const creditSettledDate = (credit: (typeof credits)[number] | undefined) =>
    credit?.status === 'settled' ? credit.settledAt : null;
  const paymentsInRange = payments.filter(payment => {
    const credit = creditsById.get(payment.creditSaleId);
    return inRange(payment.createdAt, fromDate, toDate) &&
      (credit ? matchesCredit(credit) : !party && !creditSearch.trim() && creditStatus === 'all');
  });
  useEffect(() => {
    void fetchCreditSales(BRANCH);
    void fetchCreditPayments(BRANCH);
  }, [fetchCreditSales, fetchCreditPayments]);
  const [discountEvents, setDiscountEvents] = useState<{id: string; credit_id: string; recorded_at: string; amount: number; reason: string | null}[]>([]);
  const [reportError, setReportError] = useState('');
  const [reportRefresh, setReportRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    setDiscountEvents([]);
    setReportError('');
    void supabase.rpc('snb_credit_discount_report_v1', { p_from: fromDate, p_to: toDate }).then(({ data, error }) => {
      if (!active) return;
      if (error) setReportError('Credit discount history could not load. Refresh to retry.');
      else setDiscountEvents(data ?? []);
    });
    return () => { active = false; };
  }, [fromDate, toDate, reportRefresh]);

  const pending = credits.filter((credit) => !credit.cancelledAt && credit.status !== "settled" && credit.creditAmount > 0 && (!party || partyKey(credit) === party));
  const [creditRefreshing, setCreditRefreshing] = useState(false);
  const refreshCredit = async () => {
    setCreditRefreshing(true);
    try {
      await Promise.all([fetchCreditSales(BRANCH), fetchCreditPayments(BRANCH)]);
      setReportRefresh(value => value + 1);
    } finally {
      setCreditRefreshing(false);
    }
  };
  const [discountParty, setDiscountParty] = useState("");
  const discountQuery = discountParty.trim().replace(/\s+/g, " ").toLowerCase();
  const discountBills = discountQuery
    ? pending.filter(credit => credit.customerName?.trim() && partyKey(credit).includes(discountQuery))
    : pending;
  const discountNames = new Map(pending.filter(credit => credit.customerName?.trim())
    .map(credit => [partyKey(credit), credit.customerName.trim()] as const));
  const [selectedId, setSelectedId] = useState("");
  const selected = discountBills.find((credit) => credit.id === selectedId);
  const [creditSortField, setCreditSortField] = useState<
    "billNo" | "createdAt" | "settledAt" | "customerName" | "customerPhone" | "subtotal" | "amountPaid" | "creditAmount" | "dueDate" | "status"
  >("createdAt");
  const [creditSortDir, setCreditSortDir] = useState<"asc" | "desc">("desc");
  const sortedCredits = useMemo(() => {
    const dir = creditSortDir === "asc" ? 1 : -1;
    return credits.filter(matchesCredit).sort((a, b) => {
      const av = creditSortField === 'status' && a.cancelledAt ? 'cancelled' : a[creditSortField];
      const bv = creditSortField === 'status' && b.cancelledAt ? 'cancelled' : b[creditSortField];
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
      return String(av ?? "").localeCompare(String(bv ?? "")) * dir;
    });
  }, [credits, party, creditSearch, creditStatus, creditSortField, creditSortDir]);
  const partyTotals = new Map<string, { party: string; bills: number; cancelled: number; balance: number }>();
  for (const credit of sortedCredits) {
    const key = partyKey(credit);
    const total = partyTotals.get(key) ?? { party: parties.get(key) ?? credit.customerName, bills: 0, cancelled: 0, balance: 0 };
    total.bills++;
    if (credit.cancelledAt) total.cancelled++;
    else total.balance += credit.creditAmount;
    partyTotals.set(key, total);
  }
  const partyRows = [...partyTotals.entries()].sort(([, a], [, b]) => a.party.localeCompare(b.party));
  const toggleCreditSort = (field: typeof creditSortField) => {
    if (creditSortField === field) setCreditSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setCreditSortField(field); setCreditSortDir("asc"); }
  };
  const creditSortArrow = (field: typeof creditSortField) =>
    creditSortField === field ? (creditSortDir === "asc" ? " ▲" : " ▼") : "";

  const [discountAmount, setDiscountAmount] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [applyingDiscount, setApplyingDiscount] = useState(false);
  const [discountMessage, setDiscountMessage] = useState("");
  const [detailId, setDetailId] = useState("");
  const [printError, setPrintError] = useState("");
  const [editingPayment, setEditingPayment] = useState<(typeof payments)[number] | null>(null);
  const [returningPayment, setReturningPayment] = useState<(typeof payments)[number] | null>(null);
  const [paymentReturnReason, setPaymentReturnReason] = useState("");
  const [paymentReturnMessage, setPaymentReturnMessage] = useState("");
  const [returning, setReturning] = useState(false);
  const returningRef = useRef(false);
  const returnedPayments = new Set(payments.flatMap(payment => payment.reversalOf ? [payment.reversalOf] : []));
  const returnPayment = async () => {
    if (!returningPayment || !paymentReturnReason.trim() || returningRef.current) return;
    returningRef.current = true;
    setReturning(true);
    setPaymentReturnMessage("");
    try {
      const { error } = await supabase.rpc('return_snb_credit_payment_v1', {
        p_payment_id: returningPayment.id, p_reason: paymentReturnReason.trim(),
        p_expected_amount: returningPayment.amount, p_expected_mode: returningPayment.paymentMode,
      });
      if (error) throw Error(error.message);
      setReturningPayment(null);
      setCorrectionMessage('Credit bill payment returned. The balance is due again.');
      await refreshCredit();
    } catch (error) {
      setPaymentReturnMessage(error instanceof Error ? error.message : 'Could not return the payment.');
    } finally {
      returningRef.current = false;
      setReturning(false);
    }
  };
  const [correctionMessage, setCorrectionMessage] = useState("");
  const detailCredit = credits.find((credit) => credit.id === detailId) || null;
  const [detailLedger, setDetailLedger] = useState<{
    subtotal: number;
    discount: number;
    tax: number;
    roundOff: number;
    total: number;
  } | null>(null);
  const creditItemsTotal = detailCredit
    ? detailCredit.items.reduce((sum, item) => sum + Number(item.lineTotal || 0), 0)
    : 0;
  const detailItemSubtotal = detailLedger?.subtotal ?? creditItemsTotal;
  const detailBillDiscount = detailCredit
    ? detailLedger?.discount ?? Math.max(0, Number((creditItemsTotal - detailCredit.subtotal).toFixed(2)))
    : 0;
  const detailTax = detailLedger?.tax ?? 0;
  const detailRoundOff = detailLedger?.roundOff ?? 0;
  const detailBillTotal = detailLedger?.total ?? detailCredit?.subtotal ?? 0;
  const detailBillNo = detailCredit?.billNo;
  const detailCreditSubtotal = detailCredit?.subtotal ?? 0;

  useEffect(() => {
    let active = true;
    setDetailLedger(null);
    if (!detailBillNo) return () => { active = false; };

    void supabase
      .from("branch_bill_headers")
      .select("subtotal,discount,tax,round_off,total")
      .eq("branch", BRANCH)
      .eq("bill_no", detailBillNo)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (!active || !data) return;
        setDetailLedger({
          subtotal: Number(data.subtotal ?? 0),
          discount: Number(data.discount ?? 0),
          tax: Number(data.tax ?? 0),
          roundOff: Number(data.round_off ?? 0),
          total: Number(data.total ?? detailCreditSubtotal),
        });
      });

    return () => { active = false; };
  }, [detailBillNo, detailCreditSubtotal]);

  const duplicateCreditBill = async (credit: (typeof credits)[number]) => {
    setPrintError("");
    const existing = bills.find((bill) => bill.branch === BRANCH && bill.billNo === credit.billNo);
    const itemSubtotal = credit.items.reduce((sum, item) => sum + Number(item.lineTotal || 0), 0);
    const inferredBillDiscount = Math.max(0, Number((itemSubtotal - credit.subtotal).toFixed(2)));
    const fallback: BranchBillRecord = {
      id: credit.id, branch: BRANCH, billNo: credit.billNo,
      invoiceNo: Number(credit.billNo.split("-").pop()) || 0,
      items: credit.items.map((item) => ({ barcode: item.barcode, itemName: item.itemName, quantity: item.quantity, unit: item.sellUnit, price: item.price, tax: 0, discount: 0, lineTotal: item.lineTotal })),
      subtotal: itemSubtotal, discount: inferredBillDiscount, tax: 0, total: credit.subtotal,
      tendered: credit.amountPaid, balance: credit.creditAmount, paymentMode: "credit",
      salesperson: credit.soldBy, biller: credit.soldBy, createdAt: credit.createdAt,
      printCount: 1, status: "Duplicate Bill", creditCustomerName: credit.customerName,
      creditCustomerMobile: credit.customerPhone || "", creditDueDate: credit.dueDate || undefined,
      creditRemarks: credit.notes || undefined,
    };
    const printable = existing
      ? {
          ...existing,
          tendered: credit.amountPaid,
          balance: credit.creditAmount,
          creditCustomerName: credit.customerName,
          creditCustomerMobile: credit.customerPhone || "",
          creditDueDate: credit.dueDate || undefined,
          creditRemarks: credit.notes || undefined,
        }
      : fallback;
    try { await printCounterBill(printable, true); }
    catch (error) { setPrintError(error instanceof Error ? error.message : "Duplicate bill could not be printed."); }
  };

  useEffect(() => {
    if (selectedId && !selected) {
      setDiscountReason("");
      setSelectedId("");
      setDiscountAmount("");
    }
  }, [selected, selectedId]);

  const applyDiscount = async () => {
    const value = Number(discountAmount);
    setDiscountMessage("");
    if (!selected) return setDiscountMessage("Select a pending credit bill.");
    if (!Number.isFinite(value) || value <= 0) return setDiscountMessage("Enter a valid discount amount.");
    if (value > selected.creditAmount + 0.001) return setDiscountMessage(`Discount cannot exceed ${money(selected.creditAmount)}.`);
    setApplyingDiscount(true);
    const error = await applyCreditDiscount(BRANCH, selected.id, value, discountReason.trim() || undefined, userName);
    setApplyingDiscount(false);
    if (error) return setDiscountMessage(error);
    await Promise.all([fetchCreditSales(BRANCH), fetchCreditPayments(BRANCH)]); // EGRESS FIX: credit discount only touches credit sales
    setDiscountMessage(`Discount of ${money(value)} applied to ${selected.billNo}.`);
    setSelectedId("");
    setReportRefresh(value => value + 1);
    setDiscountAmount("");
    setDiscountReason("");
  };

  const settlementRows = [
    ...paymentsInRange.map(payment => ({ creditId: payment.creditSaleId, date: payment.createdAt, bill: payment.billNo,
      mode: payment.paymentMode, amount: payment.amount, remarks: payment.remarks || '', returned: Boolean(payment.reversalOf) })),
    ...discountEvents.map(event => ({ creditId: event.credit_id, date: event.recorded_at,
      bill: creditsById.get(event.credit_id)?.billNo ?? '-', mode: 'discount', amount: Number(event.amount), remarks: event.reason || '', returned: false })),
  ].flatMap(row => {
    const credit = creditsById.get(row.creditId);
    if (credit ? !matchesCredit(credit) : party || creditSearch.trim() || creditStatus !== 'all') return [];
    if (reportMode !== 'all' && (reportMode === 'returned' ? !row.returned : row.mode !== reportMode)) return [];
    return [{ ...row, party: credit?.customerName ?? '-', billDate: credit?.createdAt, settledDate: creditSettledDate(credit),
      status: credit?.cancelledAt ? 'cancelled' : credit?.status ?? '' }];
  }).sort((a, b) => b.date.localeCompare(a.date));


  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi label="Open Credit" value={money(pending.reduce((sum, credit) => sum + credit.creditAmount, 0))} icon={<WalletCards className="size-5" />} tone="red" />
        <Kpi label="Collected (Selected Dates)" value={money(paymentsInRange.reduce((sum, payment) => sum + payment.amount, 0))} icon={<CheckCircle2 className="size-5" />} tone="green" />
        <Kpi label="Credit Bills" value={credits.length} icon={<Receipt className="size-5" />} tone="amber" />
      </div>
      <SnbCreditPaymentBatch credits={credits} onSaved={refreshCredit} />
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border bg-white p-3">
        <Field label="Search credit customer">
          <input className={inputCls} placeholder="Search party name or bill number" value={creditSearch}
            onChange={event => { setCreditSearch(event.target.value); setDetailId(""); }} />
        </Field>
        <Field label="Credit status">
          <select className={inputCls} value={creditStatus} onChange={event => { setCreditStatus(event.target.value as typeof creditStatus); setDetailId(""); }}>
            <option value="all">All statuses</option><option value="pending">Pending and partially paid</option>
            <option value="settled">Settled</option><option value="cancelled">Cancelled</option>
          </select>
        </Field>
        <p className="pb-2 text-xs font-bold text-slate-600">{sortedCredits.length} of {credits.length} bills</p>
      </div>
      <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <Panel title="Give Credit Discount" icon={<WalletCards className="size-4" />}>
          <div className="space-y-3">
            <Field label="Find Party">
              <input type="search" aria-label="Find Party for credit discount" className={inputCls}
                placeholder="Search party name" list="discount-party-names" autoComplete="off"
                disabled={applyingDiscount} value={discountParty}
                onChange={event => {
                  setDiscountParty(event.target.value);
                  setSelectedId("");
                  setDiscountAmount("");
                  setDiscountReason("");
                  setDiscountMessage("");
                }} />
              <datalist id="discount-party-names">
                {[...discountNames].sort((a,b) => a[1].localeCompare(b[1])).map(([key,name]) =>
                  <option key={key} value={name} />)}
              </datalist>
            </Field>
            <Field label="Pending Credit Bill">
              <select
                className={inputCls}
                aria-label="Pending Credit Bill"
                disabled={applyingDiscount || !discountBills.length}
                value={selectedId}
                onChange={(e) => {
                  setDiscountReason("");
                  const credit = discountBills.find((row) => row.id === e.target.value);
                  setSelectedId(e.target.value);
                  setDiscountAmount(credit ? String(credit.creditAmount) : "");
                  setDiscountMessage("");
                }}
              >
                <option value="">{discountBills.length ? "Select bill" : "No matching pending bills"}</option>
                {discountBills.map((credit) => (
                  <option key={credit.id} value={credit.id}>
                    {credit.billNo} · {credit.customerName} · Due {money(credit.creditAmount)}
                  </option>
                ))}
              </select>
            </Field>
            {selected && (
              <div className="rounded-2xl bg-amber-50 p-3 text-sm font-bold text-slate-700 ring-1 ring-amber-200">
                <div className="flex justify-between gap-3"><span>Customer</span><b>{selected.customerName}</b></div>
                <div className="mt-1 flex justify-between gap-3"><span>Balance</span><b className="text-red-600">{money(selected.creditAmount)}</b></div>
              </div>
            )}
            <Field label="Discount Amount">
              <input type="number" min="0.01" max={selected?.creditAmount || undefined} step="0.01" className={inputCls} value={discountAmount} onChange={(e) => { setDiscountAmount(e.target.value); setDiscountMessage(""); }} />
            </Field>
            <Field label="Reason (optional)">
              <input className={inputCls} value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} placeholder="e.g. loyal customer, minor complaint" />
            </Field>
            {discountMessage && <p className={cn("rounded-2xl p-3 text-sm font-black ring-1", discountMessage.startsWith("Discount of") ? "bg-emerald-50 text-emerald-700 ring-emerald-100" : "bg-red-50 text-red-700 ring-red-100")}>{discountMessage}</p>}
            <button disabled={applyingDiscount || !selected} onClick={applyDiscount} className={cn(btnCls, "w-full bg-amber-600 text-white disabled:cursor-not-allowed disabled:opacity-50")}>
              {applyingDiscount ? <RefreshCcw className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
              {applyingDiscount ? "Saving…" : "Apply Discount"}
            </button>
            <p className="text-[11px] text-slate-500">This writes off the balance directly — it is not counted as cash/UPI/card collected.</p>
          </div>
        </Panel>
        <Panel title="SNB Branch Credit Register" icon={<WalletCards className="size-4" />} action={<div className="flex flex-wrap gap-2"><button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void refreshCredit()} disabled={creditRefreshing}><RefreshCcw className={cn("size-4", creditRefreshing && "animate-spin")} /> Refresh</button><button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => csvDownload("SNB_Credit_Register.xls", sortedCredits.map((credit) => ({ Bill: credit.billNo, BillDate: fmtDateTime(credit.createdAt), SettledDate: creditSettledDate(credit) ? fmtDateTime(creditSettledDate(credit)!) : "", CancelledDate: credit.cancelledAt ? fmtDateTime(credit.cancelledAt) : "", CreditDiscount: credit.discountAmount ?? 0, Customer: credit.customerName, Mobile: credit.customerPhone || "-", Total: credit.subtotal, Paid: credit.amountPaid, Balance: credit.creditAmount, Due: credit.dueDate || "-", Status: credit.cancelledAt ? "cancelled" : credit.status, CancellationReason: credit.cancellationReason ?? "" })))}><Download className="size-4" /> Excel</button></div>}>
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <Field label="Credit party"><select className={inputCls} value={party} onChange={event => { setParty(event.target.value); setDetailId(''); }}>
              <option value="">All parties</option>
              {[...parties].sort((a,b) => a[1].localeCompare(b[1])).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select></Field>
            <button type="button" className={btnCls} disabled={!partyRows.length}
              onClick={() => csvDownload("SNB_Credit_Party_Summary.xls", partyRows.map(([, row]) => ({
                Party: row.party, Bills: row.bills, Cancelled: row.cancelled, Outstanding: row.balance,
              })))}><Download className="size-4" /> Party Summary Excel</button>
            {party && <p className="pb-2 text-sm font-bold">{sortedCredits.length} bills · Outstanding {money(sortedCredits.reduce((sum, credit) => sum + credit.creditAmount, 0))}</p>}
          </div>
          {!party && partyRows.length > 0 && (
            <details className="mb-3 rounded-xl border px-3 py-2 text-sm">
              <summary className="cursor-pointer font-bold">Party balances</summary>
              <ul className="mt-2 max-h-56 divide-y overflow-auto">
                {partyRows.map(([key, row]) => (
                  <li key={key}>
                    <button type="button" className="flex w-full justify-between gap-3 py-2 text-left hover:text-blue-700"
                      onClick={() => { setParty(key); setDetailId(""); }}>
                      <span>{row.party} · {row.bills} bills</span><b>{money(row.balance)}</b>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="grid min-h-[420px] gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,.65fr)]">
            <div className="overflow-auto rounded-2xl border border-slate-200">
              <table className="w-full min-w-[720px] text-left text-xs"><thead className="sticky top-0 bg-slate-950 text-white"><tr>{([["Bill","billNo"],["Bill Date","createdAt"],["Settled Date","settledAt"],["Customer","customerName"],["Mobile","customerPhone"],["Total","subtotal"],["Paid","amountPaid"],["Balance","creditAmount"],["Due","dueDate"],["Status","status"]] as const).map(([label, field]) => <th key={label} onClick={() => toggleCreditSort(field)} className="cursor-pointer select-none px-3 py-2.5 font-black uppercase tracking-wide hover:bg-slate-800">{label}{creditSortArrow(field)}</th>)}</tr></thead><tbody>{sortedCredits.map((credit) => <tr key={credit.id} onClick={() => setDetailId(credit.id)} className={cn("cursor-pointer border-t border-slate-100 hover:bg-amber-50", detailId === credit.id && "bg-amber-100")}><td className="px-3 py-2.5 font-black text-blue-700 underline">{credit.billNo}</td><td className="px-3 py-2.5 whitespace-nowrap">{fmtDateTime(credit.createdAt)}</td><td className="px-3 py-2.5 whitespace-nowrap">{creditSettledDate(credit) ? fmtDateTime(creditSettledDate(credit)!) : "—"}</td><td className="px-3 py-2.5 font-bold">{credit.customerName}</td><td className="px-3 py-2.5">{credit.customerPhone || "-"}</td><td className="px-3 py-2.5 font-bold">{money(credit.subtotal)}</td><td className="px-3 py-2.5">{money(credit.amountPaid)}</td><td className="px-3 py-2.5 font-black text-red-600">{money(credit.creditAmount)}</td><td className="px-3 py-2.5">{credit.dueDate || "-"}</td><td className="px-3 py-2.5"><StatusBadge tone={credit.cancelledAt ? "red" : credit.status === "settled" ? "green" : credit.status === "partial" ? "amber" : "red"}>{credit.cancelledAt ? "Cancelled" : credit.status}</StatusBadge></td></tr>)}</tbody></table>
              {credits.length === 0 && <p className="p-8 text-center text-sm font-bold text-slate-500">No SNB credit sales found.</p>}
            </div>
            <aside className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              {!detailCredit ? <div className="grid h-full min-h-64 place-items-center text-center"><div><Receipt className="mx-auto size-8 text-slate-300"/><p className="mt-2 text-sm font-bold text-slate-500">Select a bill to see its details.</p></div></div> : <div className="space-y-3"><div><p className="text-xs font-black uppercase tracking-wide text-slate-400">Credit Bill</p><h4 className="text-lg font-black text-slate-950">{detailCredit.billNo}</h4><p className="text-sm font-bold text-slate-600">{detailCredit.customerName} · {detailCredit.customerPhone || "No mobile"}</p></div><dl className="grid gap-1 text-xs"><div>Created {fmtDateTime(detailCredit.createdAt)}</div><div>Settled {creditSettledDate(detailCredit) ? fmtDateTime(creditSettledDate(detailCredit)!) : "—"}</div>{detailCredit.cancelledAt && <div className="text-red-700">Cancelled {fmtDateTime(detailCredit.cancelledAt)} · {detailCredit.cancellationReason}</div>}</dl><SnbCreditBillActions key={detailCredit.id} credit={detailCredit} onSaved={async () => { await refreshCredit(); setParty(""); }} /><div className="space-y-2">{detailCredit.items.map((item, index) => <div key={`${item.itemName}-${index}`} className="rounded-xl bg-white p-3 ring-1 ring-slate-200"><div className="flex justify-between gap-2"><span className="font-black">{item.itemName}</span><span className="font-black">{money(item.lineTotal)}</span></div><p className="text-xs font-bold text-slate-500">{item.quantity} {item.sellUnit} × {money(item.price)}</p></div>)}</div><div className="rounded-xl bg-white p-3 text-sm font-bold ring-1 ring-slate-200"><div className="flex justify-between"><span>Item Subtotal</span><b>{money(detailItemSubtotal)}</b></div>{detailBillDiscount > 0 && <div className="mt-1 flex justify-between text-amber-700"><span>Bill Discount</span><b>- {money(detailBillDiscount)}</b></div>}{detailTax > 0 && <div className="mt-1 flex justify-between"><span>Tax</span><b>+ {money(detailTax)}</b></div>}{Math.abs(detailRoundOff) > 0.001 && <div className="mt-1 flex justify-between"><span>Round-Off</span><b>{detailRoundOff > 0 ? "+ " : "- "}{money(Math.abs(detailRoundOff))}</b></div>}<div className="mt-1 flex justify-between border-t pt-1"><span>Bill Total</span><b>{money(detailBillTotal)}</b></div><div className="mt-1 flex justify-between"><span>Paid</span><b className="text-emerald-700">{money(detailCredit.amountPaid)}</b></div>{Number(detailCredit.discountAmount || 0) > 0 && <div className="mt-1 flex justify-between text-amber-700"><span>Credit Discount</span><b>- {money(Number(detailCredit.discountAmount || 0))}</b></div>}<div className="mt-1 flex justify-between border-t pt-1"><span>Pending</span><b className="text-red-700">{money(detailCredit.creditAmount)}</b></div></div><button type="button" onClick={() => void duplicateCreditBill(detailCredit)} className={cn(btnCls,"w-full bg-slate-950 text-white")}><Printer className="size-4"/>Print Duplicate Bill</button>{printError && <p className="rounded-xl bg-red-50 p-2 text-xs font-bold text-red-700">{printError}</p>}</div>}
            </aside>
          </div>
        </Panel>
      </div>
      <Panel title="Credit Settlement Report" icon={<History className="size-4" />} action={<button disabled={Boolean(reportError) && ['all', 'discount'].includes(reportMode)} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => csvDownload("SNB_Credit_Settlements.xls", settlementRows.map(row => ({ ActivityDate: fmtDateTime(row.date), Party: row.party, Bill: row.bill, BillDate: row.billDate ? fmtDateTime(row.billDate) : "", SettledDate: row.settledDate ? fmtDateTime(row.settledDate) : "", BillStatus: row.status, Activity: row.returned ? "Payment returned" : row.mode === 'discount' ? "Discount" : "Collection", Mode: row.mode, Collected: row.mode === 'discount' || row.returned ? 0 : row.amount, Returned: row.returned ? -row.amount : 0, Discount: row.mode === 'discount' ? row.amount : 0, Remarks: row.remarks })))}><Download className="size-4" /> Excel</button>}>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Field label="Settlement mode"><select className={inputCls} value={reportMode} onChange={event => setReportMode(event.target.value)}>
            <option value="all">All activity</option><option value="cash">Cash</option><option value="discount">Discount</option><option value="returned">Payment returned</option>
            <option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank</option><option value="mixed">Mixed</option>
          </select></Field>
          <p className="pb-2 text-sm font-bold">Net collections {money(settlementRows.filter(row => row.mode !== 'discount').reduce((sum,row) => sum + row.amount,0))} · Discounts {money(settlementRows.filter(row => row.mode === 'discount').reduce((sum,row) => sum + row.amount,0))}</p>
        </div>
        {reportError && <p role="alert" className="mb-3 text-sm text-red-700">{reportError}</p>}
        <DataTable headers={["Activity date", "Party", "Bill", "Bill Date", "Settled Date", "Status", "Mode", "Collected", "Returned", "Discount", "Remarks"]}
          rows={settlementRows.map(row => [fmtDateTime(row.date), row.party, row.bill, row.billDate ? fmtDateTime(row.billDate) : "-", row.settledDate ? fmtDateTime(row.settledDate) : "-", row.returned ? "Payment returned" : row.status, row.mode.toUpperCase(),
            row.mode === 'discount' ? "—" : money(row.amount), row.mode === 'discount' ? money(row.amount) : "—", row.remarks])}
          empty="No settlements match the selected dates, party and mode." />
      </Panel>

      <Panel title="Credit Collection History" icon={<History className="size-4" />} action={<button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => csvDownload("SNB_Credit_Collections.xls", paymentsInRange.map((payment) => ({ PaymentDate: fmtDateTime(payment.createdAt), Party: creditsById.get(payment.creditSaleId)?.customerName ?? "-", Bill: payment.billNo, BillDate: creditsById.get(payment.creditSaleId)?.createdAt ?? "", SettledDate: creditSettledDate(creditsById.get(payment.creditSaleId)) ?? "", Amount: payment.amount, Activity: payment.reversalOf ? "Payment returned" : "Collection", Mode: payment.paymentMode, Reference: payment.reference || "-", CollectedBy: payment.collectedBy, Remarks: payment.remarks || "-" })))}><Download className="size-4" /> Excel</button>}>
        {correctionMessage && <p className="mb-3 rounded-2xl bg-emerald-50 p-3 text-sm font-black text-emerald-700 ring-1 ring-emerald-100">{correctionMessage}</p>}
        <DataTable
          headers={["Payment Date", "Party", "Bill", "Amount", "Mode", "Reference", "Collected By", "Remarks", "Action"]}
          rows={paymentsInRange.map((payment) => [
            fmtDateTime(payment.createdAt),
            creditsById.get(payment.creditSaleId)?.customerName ?? "-",
            payment.billNo,
            money(payment.amount),
            payment.paymentMode.toUpperCase(),
            payment.reference || "-",
            payment.collectedBy,
            payment.remarks || "-",
            payment.reversalOf || returnedPayments.has(payment.id) ? <StatusBadge key="returned" tone="amber">Payment returned</StatusBadge> :
              <div key="actions" className="flex flex-wrap gap-2">
                <button type="button" onClick={() => { setEditingPayment(payment); setCorrectionMessage(""); }} className={cn(btnCls, "bg-amber-50 text-amber-700")}><Pencil className="size-3.5" /> Edit mode</button>
                {payment.reversalOf !== undefined && payment.purpose === 'credit_settlement' && payment.paymentMode !== 'mixed' && !creditsById.get(payment.creditSaleId)?.cancelledAt &&
                  <button type="button" onClick={() => { setReturningPayment(payment); setPaymentReturnReason(""); setPaymentReturnMessage(""); }}
                    className={cn(btnCls, "bg-red-50 text-red-700")}><RotateCcw className="size-3.5" /> Return payment</button>}
              </div>,
          ])}
          empty="No credit collections found."
        />
      </Panel>

      {returningPayment && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <form className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5" onSubmit={event => { event.preventDefault(); void returnPayment(); }}>
            <h3 className="font-black">Return credit bill payment</h3>
            <p className="text-sm">{returningPayment.billNo} · {money(returningPayment.amount)} · {returningPayment.paymentMode.toUpperCase()}</p>
            <p className="text-xs text-slate-600">This records the return in the original payment mode and puts the amount back on the bill balance. If money was received, refund it in that mode before confirming.</p>
            <Field label="Reason for the wrong entry"><textarea className={inputCls} required maxLength={500}
              value={paymentReturnReason} onChange={event => setPaymentReturnReason(event.target.value)} /></Field>
            {paymentReturnMessage && <p role="alert" className="text-xs text-red-700">{paymentReturnMessage}</p>}
            <div className="flex gap-2">
              <button type="submit" disabled={returning || !paymentReturnReason.trim()} className={cn(btnCls, "bg-red-700 text-white")}>{returning ? "Saving…" : "Confirm payment return"}</button>
              <button type="button" disabled={returning} onClick={() => setReturningPayment(null)} className={btnCls}>Back</button>
            </div>
          </form>
        </div>
      )}

      {editingPayment && (
        <EditCreditPaymentModeModal
          payment={editingPayment}
          onClose={() => setEditingPayment(null)}
          onSaved={async (message) => {
            setEditingPayment(null);
            setCorrectionMessage(message);
            await Promise.all([fetchCreditSales(BRANCH), fetchCreditPayments(BRANCH)]); // EGRESS FIX: correcting a payment mode only touches credit sales
          }}
        />
      )}
    </div>
  );
}

function CashierManagementTab({ userName }: { userName: string }) {
  const { cashiers, addCashier, updateCashier } = useBranchOpsStore();
  const { refreshing: cashiersRefreshing, refresh: refreshCashiers } = useOpsStoreRefresh();
  // BUG FIX (2026-09-26): "unable to see few persons I added" (found while
  // fixing the same issue for Salesperson Management) — this screen never
  // refreshed on mount or had a manual Refresh button at all, unlike every
  // other master-data tab in this file, so a cashier added on another
  // device/session wouldn't show up here until some unrelated action
  // happened to trigger a rehydrate. Added mount-time + manual refresh
  // (same useOpsStoreRefresh pattern already used for Suppliers), plus
  // real write-failure visibility now that addCashier reports its outcome.
  useEffect(() => { void refreshCashiers(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [form, setForm] = useState({ name: "", mobile: "", status: "Active", notes: "" });
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const rows = cashiers.filter((c) => c.branch === BRANCH);
  const save = async () => {
    if (!form.name.trim()) return;
    setSaveError(null);
    setSaving(true);
    const ok = await addCashier({ branch: BRANCH, name: form.name, mobile: form.mobile, status: form.status as any, notes: form.notes, createdBy: userName });
    setSaving(false);
    if (!ok) {
      setSaveError(`"${form.name}" was not saved — the server didn't confirm the write after retrying. Please try Save again.`);
      return;
    }
    setForm({ name: "", mobile: "", status: "Active", notes: "" });
  };
  return (
    <div className="grid gap-4 xl:grid-cols-[430px_minmax(0,1fr)]">
      <Panel title="Add Cashier" icon={<UserRound className="size-4" />}>
        <div className="space-y-3">
          <Field label="Name"><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Mobile"><input className={inputCls} value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} /></Field>
          <Field label="Status"><select className={inputCls} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option>Active</option><option>Inactive</option></select></Field>
          <Field label="Notes"><textarea className={inputCls} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          {saveError && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">{saveError}</div>}
          <button onClick={() => void save()} disabled={saving} className={cn(btnCls, "w-full bg-slate-950 text-white disabled:opacity-60")}>{saving ? "Saving…" : "Save Cashier"}</button>
        </div>
      </Panel>
      <Panel title="Cashier List" icon={<BookOpenCheck className="size-4" />} action={<button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void refreshCashiers()} disabled={cashiersRefreshing}><RefreshCcw className={cn("size-4", cashiersRefreshing && "animate-spin")} /> Refresh</button>}>
        <DataTable headers={["Name", "Mobile", "Status", "Notes", "Action"]} rows={rows.map((c) => [c.name, c.mobile || "-", <StatusBadge key="s" tone={c.status === "Active" ? "green" : "red"}>{c.status}</StatusBadge>, c.notes || "-", <button key="a" className={cn(btnCls, "bg-slate-100 text-slate-700")} onClick={() => updateCashier(c.id, { status: c.status === "Active" ? "Inactive" : "Active" }, userName)}>{c.status === "Active" ? "Deactivate" : "Activate"}</button>])} empty="No cashiers added." />
      </Panel>
    </div>
  );
}

function CurrentCashTab({ userName }: { userName: string }) {
  const { expenses, purchasePayments, bankDeposits } = useBranchOpsStore();
  const { refresh: refreshOps } = useOpsStoreRefresh();

  // Authoritative all-time source: every closed/open counter session ever
  // recorded for this branch (no date filter, not scoped to the page-level
  // date filter). Same source the Overview tab's breakdown uses, so these
  // numbers line up with the rest of the app.
  const allTimeReports = useSnbCashSummary(BRANCH);
  const [cashRefreshing, setCashRefreshing] = useState(false);
  const refreshCurrentCash = async () => {
    setCashRefreshing(true);
    try {
      await Promise.all([allTimeReports.refresh(), refreshOps()]);
    } finally {
      setCashRefreshing(false);
    }
  };
  const sessions = useMemo(
    () => allTimeReports.counterSessions.filter((row: any) => !row.branch || row.branch === BRANCH),
    [allTimeReports.counterSessions],
  );
  const sumSessions = (field: string) => sessions.reduce((sum: number, r: any) => sum + asNumber(r[field]), 0);
  const cashSalesTotal = sumSessions("cash_sales");
  const upiSalesTotal = sumSessions("upi_sales");
  const cardSalesTotal = sumSessions("card_sales");
  const grossSalesTotal = sumSessions("gross_sales");
  const netSalesTotal = sumSessions("net_sales");
  const creditCollectedTotal = sumSessions("credit_collected");
  const advanceCollectedTotal = sumSessions("advance_collected");
  const sessionSupplierPaymentsTotal = sumSessions("supplier_payments");

  const allDeposits = useMemo(() => bankDeposits.filter((d) => d.branch === BRANCH), [bankDeposits]);
  const bankDepositsTotal = allDeposits.reduce((sum, d) => sum + d.amount, 0);

  // Expenses breakdown - the actual expense entries (branch-wide, all
  // time, not date-filtered), grouped by category so it's easy to see
  // where the money went. The counter-session "expenses" column is not
  // reliably populated, so the real logged entries are the source of
  // truth here (and this is what Cash In Hand below is based on too).
  const allExpenses = useMemo(() => expenses.filter((e) => e.branch === BRANCH), [expenses]);
  const expensesByCategory = useMemo(() => {
    const map = new Map<string, { category: string; amount: number; count: number }>();
    allExpenses.forEach((e) => {
      const row = map.get(e.category) || { category: e.category, amount: 0, count: 0 };
      row.amount += e.amount;
      row.count += 1;
      map.set(e.category, row);
    });
    return [...map.values()].sort((a, b) => b.amount - a.amount);
  }, [allExpenses]);
  const expensesTotal = allExpenses.reduce((sum, e) => sum + e.amount, 0);
  // AUDIT FIX (2026-09-02): Cash In Hand must only subtract expenses that
  // actually left the physical till — a UPI/card/bank-mode expense never
  // touched cash, so subtracting it from cashInHand understated real
  // physical cash (expensesTotal itself, used for the "Total Expenses Paid"
  // KPI elsewhere on this tab, correctly stays all-mode).
  const cashExpensesTotal = allExpenses.filter((e) => e.mode === "cash").reduce((sum, e) => sum + e.amount, 0);

  const cashInHand = cashSalesTotal - cashExpensesTotal - bankDepositsTotal;

  // Supplier payments breakdown - prefer live database records (matches
  // the Payments/Invoices tabs), falling back to locally logged payments.
  const useDbSupplierPayments = allTimeReports.refreshedAt !== null && !allTimeReports.error.includes("snb_supplier_payments");
  const localPurchasePayments = useMemo(() => purchasePayments.filter((p) => p.branch === BRANCH), [purchasePayments]);
  const supplierPaymentsBySupplier = useMemo(() => {
    const map = new Map<string, { supplier: string; amount: number; count: number }>();
    if (useDbSupplierPayments) {
      allTimeReports.supplierPayments.forEach((p: any) => {
        const name = p.supplier_name || "Unknown Supplier";
        const row = map.get(name) || { supplier: name, amount: 0, count: 0 };
        row.amount += asNumber(p.amount);
        row.count += 1;
        map.set(name, row);
      });
    } else {
      localPurchasePayments.forEach((p) => {
        const name = p.supplier || "Unknown Supplier";
        const row = map.get(name) || { supplier: name, amount: 0, count: 0 };
        row.amount += p.amount;
        row.count += 1;
        map.set(name, row);
      });
    }
    return [...map.values()].sort((a, b) => b.amount - a.amount);
  }, [useDbSupplierPayments, allTimeReports.supplierPayments, localPurchasePayments]);
  const dbSupplierPaymentsTotal = allTimeReports.supplierPayments.reduce((sum: number, p: any) => sum + asNumber(p.amount), 0);
  const localSupplierPaymentsTotal = localPurchasePayments.reduce((sum, p) => sum + p.amount, 0);
  const supplierPaymentsTotal = sessions.length
    ? sessionSupplierPaymentsTotal
    : (useDbSupplierPayments ? dbSupplierPaymentsTotal : localSupplierPaymentsTotal);

  const printDetailReport = () => {
    const body = `
      <h1>Current Cash - Detailed Report (All-time)</h1>
      <p class="muted">Generated ${fmtDateTime(new Date().toISOString())} by ${userName}</p>
      <div class="section">
        <div class="row"><span>Cash Sales</span><b>${money(cashSalesTotal)}</b></div>
        <div class="row"><span>UPI Sales</span><b>${money(upiSalesTotal)}</b></div>
        <div class="row"><span>Card Sales</span><b>${money(cardSalesTotal)}</b></div>
        <div class="row"><span>Net Sales</span><b>${money(netSalesTotal)}</b></div>
        <div class="row"><span>Credit Collected</span><b>${money(creditCollectedTotal)}</b></div>
        <div class="row"><span>Advance Collected</span><b>${money(advanceCollectedTotal)}</b></div>
        <div class="row"><span>Total Bank Deposits</span><b>${money(bankDepositsTotal)}</b></div>
        <div class="row"><span>Total Expenses Paid</span><b>${money(expensesTotal)}</b></div>
        <div class="row"><span>Total Supplier Payments Paid</span><b>${money(supplierPaymentsTotal)}</b></div>
        <div class="row"><span>Cash In Hand (approx.)</span><b>${money(cashInHand)}</b></div>
      </div>
      <h3>Expenses by Category</h3>
      <table><thead><tr><th>Category</th><th>Bills</th><th>Amount</th></tr></thead>
      <tbody>${expensesByCategory.map((row) => `<tr><td>${row.category}</td><td>${row.count}</td><td>${money(row.amount)}</td></tr>`).join("")}</tbody></table>
      <h3>Supplier Payments by Supplier</h3>
      <table><thead><tr><th>Supplier</th><th>Payments</th><th>Amount</th></tr></thead>
      <tbody>${supplierPaymentsBySupplier.map((row) => `<tr><td>${row.supplier}</td><td>${row.count}</td><td>${money(row.amount)}</td></tr>`).join("")}</tbody></table>
    `;
    printHtml("Current Cash Report", body);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 ring-1 ring-indigo-100">
        <span>Showing complete cash flow from the first recorded sale till now - no date filter applies to this tab.</span>
        <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void refreshCurrentCash()} disabled={cashRefreshing}>
          <RefreshCcw className={cn("size-4", cashRefreshing && "animate-spin")} /> Refresh
        </button>
      </div>
      {allTimeReports.error && (
        <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900 ring-1 ring-amber-100">
          Some live report data could not load: {allTimeReports.error}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Cash In Hand" value={money(cashInHand)} icon={<Banknote className="size-5" />} tone={cashInHand >= 0 ? "green" : "red"} />
        <Kpi label="Cash Sales" value={money(cashSalesTotal)} icon={<Banknote className="size-5" />} tone="green" />
        <Kpi label="UPI Sales" value={money(upiSalesTotal)} icon={<Smartphone className="size-5" />} tone="blue" />
        <Kpi label="Card Sales" value={money(cardSalesTotal)} icon={<CreditCard className="size-5" />} tone="purple" />
        <Kpi label="Total Bank Deposits" value={money(bankDepositsTotal)} icon={<Landmark className="size-5" />} tone="slate" />
        <Kpi label="Total Expenses Paid" value={money(expensesTotal)} icon={<WalletCards className="size-5" />} tone="red" />
        <Kpi label="Total Supplier Payments" value={money(supplierPaymentsTotal)} icon={<Receipt className="size-5" />} tone="amber" />
        <Kpi label="Net Sales" value={money(netSalesTotal)} icon={<IndianRupee className="size-5" />} tone="green" />
      </div>

      <Panel title="Cash Position - Step by Step" icon={<Banknote className="size-4" />}>
        <div className="space-y-2">
          <div className="flex items-center justify-between rounded-2xl bg-emerald-50 p-3">
            <span className="text-sm font-bold text-emerald-700">Cash Sales Collected</span>
            <span className="font-black text-emerald-700">+{money(cashSalesTotal)}</span>
          </div>
          <div className="flex items-center justify-between rounded-2xl bg-red-50 p-3">
            <span className="text-sm font-bold text-red-600">− Expenses Paid (auto-deducted)</span>
            <span className="font-black text-red-600">−{money(expensesTotal)}</span>
          </div>
          <div className="flex items-center justify-between rounded-2xl bg-red-50 p-3">
            <span className="text-sm font-bold text-red-600">− Deposited to Bank (auto-deducted)</span>
            <span className="font-black text-red-600">−{money(bankDepositsTotal)}</span>
          </div>
          <div className="flex items-center justify-between rounded-2xl bg-slate-950 p-4">
            <span className="text-sm font-black text-white">= Cash In Hand (Remaining)</span>
            <span className="text-lg font-black text-white">{money(cashInHand)}</span>
          </div>
        </div>
        <p className="mt-3 text-xs font-bold text-slate-500">
          Expenses are auto-deducted from Cash Sales to arrive at Cash In Hand above. Supplier Payments are shown separately below and reduce cash only as each payment is made.
        </p>
      </Panel>

      <Panel title="Cash Flow Summary - What Came In vs What Went Out" icon={<BarChart3 className="size-4" />}>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={[
              { label: "Net Sales", amount: netSalesTotal },
              { label: "Expenses", amount: expensesTotal },
              { label: "Supplier Payments", amount: supplierPaymentsTotal },
              { label: "Bank Deposits", amount: bankDepositsTotal },
            ]}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" hide />
              <YAxis />
              <Tooltip formatter={(value: number) => money(value)} />
              <Bar dataKey="amount" radius={[8, 8, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
          <div className="space-y-2">
            <div className="flex items-center justify-between rounded-2xl bg-emerald-50 p-3">
              <span className="text-sm font-bold text-emerald-700">Net Sales</span>
              <span className="font-black text-emerald-700">+{money(netSalesTotal)}</span>
            </div>
            <div className="flex items-center justify-between rounded-2xl bg-red-50 p-3">
              <span className="text-sm font-bold text-red-600">Expenses Paid</span>
              <span className="font-black text-red-600">-{money(expensesTotal)}</span>
            </div>
            <div className="flex items-center justify-between rounded-2xl bg-red-50 p-3">
              <span className="text-sm font-bold text-red-600">Supplier Payments Paid</span>
              <span className="font-black text-red-600">-{money(supplierPaymentsTotal)}</span>
            </div>
            <div className="flex items-center justify-between rounded-2xl bg-slate-950 p-3">
              <span className="text-sm font-bold text-white">Cash In Hand</span>
              <span className="font-black text-white">{money(cashInHand)}</span>
            </div>
          </div>
        </div>
      </Panel>

      <Panel title="Expenses - How Much, For What (All-time)" icon={<WalletCards className="size-4" />} action={<div className="flex gap-2">
        <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={printDetailReport}><Printer className="size-4" /> Print Detail</button>
        <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => csvDownload("SNB_Expenses_By_Category.xls", expensesByCategory.map((row) => ({ Category: row.category, Bills: row.count, Amount: row.amount })))}><Download className="size-4" /> Export</button>
      </div>}>
        <DataTable
          headers={["Category", "Bills", "Amount"]}
          rows={expensesByCategory.map((row) => [
            row.category,
            row.count,
            <span key="amt" className="font-black text-red-600">{money(row.amount)}</span>,
          ])}
          empty="No expenses recorded yet."
        />
        <div className="mt-3 flex items-center justify-between rounded-2xl bg-slate-950 p-3">
          <span className="text-sm font-bold text-white">Total Expenses Paid</span>
          <span className="font-black text-white">{money(expensesTotal)}</span>
        </div>
        <p className="mt-2 text-xs font-bold text-emerald-700">
          ✓ This amount has already been subtracted from Cash In Hand above.
        </p>
      </Panel>

      <Panel title="Supplier Payments - How Much, To Whom (All-time)" icon={<Receipt className="size-4" />} action={<div className="flex gap-2">
        <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={printDetailReport}><Printer className="size-4" /> Print Detail</button>
        <button className={cn(btnCls, "bg-slate-950 text-white")} onClick={() => csvDownload("SNB_Supplier_Payments_By_Supplier.xls", supplierPaymentsBySupplier.map((row) => ({ Supplier: row.supplier, Payments: row.count, Amount: row.amount })))}><Download className="size-4" /> Export</button>
      </div>}>
        <DataTable
          headers={["Supplier", "Payments", "Amount"]}
          rows={supplierPaymentsBySupplier.map((row) => [
            row.supplier,
            row.count,
            <span key="amt" className="font-black text-amber-700">{money(row.amount)}</span>,
          ])}
          empty="No supplier payments recorded yet."
        />
        <div className="mt-3 flex items-center justify-between rounded-2xl bg-slate-950 p-3">
          <span className="text-sm font-bold text-white">Total Supplier Payments Paid</span>
          <span className="font-black text-white">{money(supplierPaymentsTotal)}</span>
        </div>
      </Panel>
    </div>
  );
}
function CashierReportTab(props: any) {
  const db = props.dbReports as ReturnType<typeof useSnbAdminReports>;
  const rows = useMemo(() => buildCashierSalesRows(db.operationBills, db.operationReturns, db.cashierPayments, db.counterSessions),
    [db.operationBills, db.operationReturns, db.cashierPayments, db.counterSessions]);
  const exportCashierReport = () => downloadExcelWorkbook(`SNB_Cashier_Report_${props.fromDate}_to_${props.toDate}.xls`, [
    {name: 'Cashier Summary', rows: rows.map(row => ({CashierLogin:row.name,Sessions:row.sessions,GrossSales:row.grossSales,Discount:row.discount,Returns:row.returns,NetSales:row.netSales,Bills:row.bills,Cash:row.cash,UPI:row.upi,Card:row.card,CreditSales:row.credit,AdvanceCollected:row.advance,AdvanceClosingTotalValue:row.advanceClosing,TotalAmountHandled:row.totalAmount}))},
    {name:'Advance Orders',rows:(db.bookings||[]).map(b=>({Order:b.order,DateIST:fmtDateTime(b.date),Cashier:b.cashier,OrderValue:b.value,Advance:b.advance,Mode:b.mode,Status:b.status,FinalBill:b.finalBill}))},
    {name: 'Sales Bills', rows: db.operationBills.map(b => ({BillType:billLabel(b),InvoiceNumber:b.billNo,DateIST:fmtDateTime(b.createdAt),RecordedAt:b.createdAt,Cashier:b.biller,Salesperson:b.salesperson,SalesAmount:b.total,Discount:b.discount,Payment:b.paymentMode,CounterSession:b.counterSessionId||''}))},
    {name: 'Return Receipts', rows: db.operationReturns.map(r => ({ReturnNo:r.returnNo,OriginalBill:r.originalBillNo,DateIST:fmtDateTime(r.createdAt),Cashier:r.returnedBy,ReturnAmount:r.total,RefundMode:r.returnPayMode||'',Reason:r.reason}))},
    {name: 'Collections', rows: db.cashierPayments.filter(p=>p.payment_purpose!=='credit_settlement').map(p => ({InvoiceNumber:p.bill_no||'',DateIST:fmtDateTime(p.created_at),Cashier:p.cashier_username||p.collected_by||'Legacy / Unattributed',Purpose:p.payment_purpose,Mode:p.payment_mode,Amount:Number(p.amount),CounterSession:p.counter_session_id||''}))},
    {name: 'Report Details', rows: [{From:props.fromDate,To:props.toDate,SalesBills:db.operationBills.length,SalesAmount:db.operationBills.reduce((sum,b)=>sum+b.total,0),DateRule:'Sales use invoice creation date in IST, matching History. Collections and returns use their own recorded date. Counter closures retain their session business date. Prior advances and credit collections are not additional sales.'}]},
  ]);

  const totalNet = rows.reduce((sum: number, row: any) => sum + row.netSales, 0);
  const totalBills = rows.reduce((sum: number, row: any) => sum + row.bills, 0);
  const grandTotalAmount = rows.reduce((sum: number, row: any) => sum + row.totalAmount, 0);
  const best = rows[0];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi label="Cashier Logins" value={rows.length} icon={<UserRound className="size-5" />} />
        <Kpi label="Total Bills" value={totalBills} icon={<Receipt className="size-5" />} tone="blue" />
        <Kpi label="Combined Net Sales" value={money(totalNet)} icon={<IndianRupee className="size-5" />} tone="green" />
        <Kpi label="Total Amount Handled" value={money(grandTotalAmount)} icon={<WalletCards className="size-5" />} tone="purple" />
        <Kpi label="Top Cashier" value={best ? best.name : "-"} sub={best ? money(best.netSales) : undefined} icon={<BarChart3 className="size-5" />} tone="amber" />
      </div>
      <p className="rounded-xl bg-blue-50 p-3 text-xs font-semibold text-blue-900">Sales follow the invoice date in IST, matching History and Excel. Advance deposits follow their payment date. Later credit collections are excluded. Advance Closing shows the full final invoice value, including earlier deposits. Only payments received in the selected period count toward Total Amount. Counter Closure retains the original session date; an old session may include a next-day invoice.</p>
      {props.dbReports.error && <div className="rounded-2xl bg-amber-50 p-3 text-xs font-bold text-amber-800 ring-1 ring-amber-100">Some database reports could not load: {props.dbReports.error}</div>}
      <Panel title="Cashier Accountability Report" icon={<BarChart3 className="size-4" />} action={<div className="flex flex-wrap gap-2"><button disabled={db.loading} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-50")} onClick={() => void db.refresh()}><RefreshCcw className={cn("size-4", db.loading && "animate-spin")} /> Refresh</button><button disabled={db.loading || !!db.error} className={cn(btnCls, "bg-slate-950 text-white disabled:opacity-50")} onClick={exportCashierReport}><Download className="size-4" /> Excel</button></div>}>
        <DataTable
          headers={["Rank", "Cashier Login", "Sessions", "Gross", "Discount", "Returns", "Net", "Bills", "Cash", "UPI", "Card", "Credit Sales", "Advance Closing (Total Advance Value)", "Advance", "Total Amount"]}
          rows={rows.map((row: any, index: number) => [`#${index + 1}`, row.name, row.sessions || "-", money(row.grossSales), money(row.discount), money(row.returns), <span key="net" className="font-black text-emerald-700">{money(row.netSales)}</span>, row.bills, money(row.cash), money(row.upi), money(row.card), money(row.credit), money(row.advanceClosing), money(row.advance), <span key="total" className="font-black text-purple-700">{money(row.totalAmount)}</span>])}
          empty={db.loading ? "Loading cashier sales data…" : db.error ? "Cashier report could not load completely. Refresh to retry." : "No cashier sales data found for the selected date range."}
          footer={rows.length > 0 ? [
            "Total", `${rows.length} Cashier${rows.length === 1 ? "" : "s"}`,
            rows.reduce((s: number, r: any) => s + (r.sessions || 0), 0),
            money(rows.reduce((s: number, r: any) => s + r.grossSales, 0)),
            money(rows.reduce((s: number, r: any) => s + r.discount, 0)),
            money(rows.reduce((s: number, r: any) => s + r.returns, 0)),
            money(totalNet),
            totalBills,
            money(rows.reduce((s: number, r: any) => s + r.cash, 0)),
            money(rows.reduce((s: number, r: any) => s + r.upi, 0)),
            money(rows.reduce((s: number, r: any) => s + r.card, 0)),
            money(rows.reduce((s: number, r: any) => s + r.credit, 0)),
            money(rows.reduce((s: number, r: any) => s + r.advanceClosing, 0)),
            money(rows.reduce((s: number, r: any) => s + r.advance, 0)),
            money(grandTotalAmount),
          ] : undefined}
        />
        {rows.length > 0 && (
          <div className="mt-3 flex items-center justify-between rounded-2xl bg-slate-950 px-4 py-3 text-sm font-black text-white">
            <span>Total Amount — All Cashiers</span>
            <span className="tabular-nums">{money(grandTotalAmount)}</span>
          </div>
        )}
      </Panel>
      <Panel title="Advance orders — booking date (not additional sales)" icon={<Receipt className="size-4" />}>
        <DataTable headers={['Order','Booked (IST)','Cashier','Order value','Advance','Mode','Status','Final bill']}
          rows={(db.bookings||[]).map(b=>[b.order,fmtDateTime(b.date),b.cashier,money(b.value),money(b.advance),b.mode,b.status,b.finalBill||'—'])}
          empty="No advance orders booked in this period." />
      </Panel>
      <Panel title="Advance orders — deposits by payment date" icon={<Receipt className="size-4" />}>
        <DataTable headers={['Order','Date (IST)','Cashier','Mode','Deposit']}
          rows={db.cashierPayments.filter(p=>p.payment_purpose==='advance_paid').map(p=>[p.bill_no||p.id,fmtDateTime(p.created_at),p.cashier_username||p.collected_by||'-',p.payment_mode,money(Number(p.amount))])}
          empty="No advance deposits in this period." />
      </Panel>
      <Panel title="Cashier bill details — invoice date" icon={<Receipt className="size-4" />}>
        <DataTable headers={['Bill type','Invoice','Date (IST)','Cashier','Salesperson','Sale amount','Payment']}
          rows={db.operationBills.map(b=>[billLabel(b),b.billNo,fmtDateTime(b.createdAt),b.biller,b.salesperson,money(b.total),b.paymentMode])}
          empty={db.loading?'Loading bills…':'No sales bills for the selected date range.'}/>
      </Panel>
    </div>
  );
}

function denominationRows(pack: Record<string, unknown> | null | undefined) {
  if (!pack) return [];
  return Object.entries(pack)
    .map(([denom, count]) => ({ denom: Number(denom), count: Number(count) || 0 }))
    .filter((row) => Number.isFinite(row.denom) && row.denom > 0 && row.count > 0)
    .sort((a, b) => b.denom - a.denom);
}

function DenominationAuditModal({ row, onClose }: { row: any; onClose: () => void }) {
  const opening = denominationRows(row.opening_denominations);
  const closing = denominationRows(row.closing_denominations);
  const openingTotal = opening.reduce((sum, r) => sum + r.denom * r.count, 0);
  const closingTotal = closing.reduce((sum, r) => sum + r.denom * r.count, 0);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-black text-slate-900">
            Denomination Audit — {row.cashier_display_name || row.cashier_username || "Legacy / Unattributed"} ({row.business_date})
          </h3>
          <button onClick={onClose}><X className="size-4 text-slate-400" /></button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-black uppercase tracking-wide text-slate-500">Opening Cash</p>
            {opening.length === 0 ? (
              <p className="text-xs font-bold text-slate-400">No denomination breakdown recorded.</p>
            ) : (
              <div className="space-y-1">
                {opening.map((r) => (
                  <div key={r.denom} className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs font-bold">
                    <span>₹{r.denom} × {r.count}</span>
                    <span className="tabular-nums">{money(r.denom * r.count)}</span>
                  </div>
                ))}
                <div className="flex items-center justify-between rounded-lg bg-slate-950 px-2.5 py-1.5 text-xs font-black text-white">
                  <span>Total</span><span className="tabular-nums">{money(openingTotal)}</span>
                </div>
              </div>
            )}
          </div>
          <div>
            <p className="mb-2 text-xs font-black uppercase tracking-wide text-slate-500">Closing Cash</p>
            {closing.length === 0 ? (
              <p className="text-xs font-bold text-slate-400">No denomination breakdown recorded.</p>
            ) : (
              <div className="space-y-1">
                {closing.map((r) => (
                  <div key={r.denom} className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs font-bold">
                    <span>₹{r.denom} × {r.count}</span>
                    <span className="tabular-nums">{money(r.denom * r.count)}</span>
                  </div>
                ))}
                <div className="flex items-center justify-between rounded-lg bg-slate-950 px-2.5 py-1.5 text-xs font-black text-white">
                  <span>Total</span><span className="tabular-nums">{money(closingTotal)}</span>
                </div>
              </div>
            )}
          </div>
        </div>
        {row.status === "finalized" && (
          <div className="mt-3 flex items-center justify-between rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 ring-1 ring-amber-100">
            <span>System-recorded Counted Cash</span>
            <span className="tabular-nums">{money(asNumber(row.counted_cash))}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function CashierClosureTab(props: { dbReports: ReturnType<typeof useSnbAdminReports>; fromDate: string; toDate: string }) {
  const db = props.dbReports;
  const rows = db.counterSessions.filter(row => row.status === "finalized");
  const [denomRow, setDenomRow] = useState<(typeof rows)[number] | null>(null);
  const exportDenominations = () => csvDownload("SNB_Cashier_Denominations.xls", rows.flatMap(row =>
    [500, 200, 100, 50, 20, 10, 5, 2, 1].map(denomination => {
      const opening = denominationRows(row.opening_denominations).find(entry => entry.denom === denomination);
      const closing = denominationRows(row.closing_denominations).find(entry => entry.denom === denomination);
      return { Date: row.business_date, Cashier: row.cashier_display_name || row.cashier_username,
        ClosedAt: row.closed_at, Denomination: denomination, OpeningCount: opening?.count ?? '',
        ClosingCount: closing?.count ?? '', ClosingValue: closing ? closing.count * denomination : '' };
    }),
  ));

  return (
    <Panel title="Cashier Closure" icon={<CalendarClock className="size-4" />}
      action={<div className="flex flex-wrap gap-2">
        <button disabled={db.loading} className={btnCls} onClick={() => void db.refresh()}><RefreshCcw className="size-4" /> Refresh</button>
        <button disabled={!rows.length} className={cn(btnCls, "bg-slate-950 text-white")} onClick={exportDenominations}><Download className="size-4" /> Excel</button>
      </div>}>
      <DataTable headers={["Date", "Cashier", "Closed At", "Bills", "Cash Sales", "UPI Sales", "Card Sales", "Opening Cash", "Expected Cash", "Counted Cash", "Cash Difference", "Denominations"]}
        rows={rows.map(row => [row.business_date, row.cashier_display_name || row.cashier_username || "Legacy / Unattributed",
          row.closed_at ? fmtDateTime(row.closed_at) : "—", asNumber(row.bill_count),
          money(asNumber(row.cash_sales)), money(asNumber(row.upi_sales)), money(asNumber(row.card_sales)),
          money(asNumber(row.opening_cash)), money(asNumber(row.expected_cash)), money(asNumber(row.counted_cash)),
          money(asNumber(row.difference)),
          <button key="denom" className={btnCls} onClick={() => setDenomRow(row)}><WalletCards className="size-4" /> View count</button>])}
        empty="No closed counters in the selected date range." />
      {denomRow && <DenominationAuditModal row={denomRow} onClose={() => setDenomRow(null)} />}
      <BranchUpiClosureReport branch="SNB" fromDate={props.fromDate} toDate={props.toDate} />
    </Panel>
  );
}


function PurchaseOrdersTab({ userName }: { userName: string }) {
  const catalogItems = useSNBCatalog();
  const { purchaseOrders, addPurchaseOrder, updatePoStatus, suppliers, addSupplier } =
    useBranchOpsStore();
  const [form, setForm] = useState({
    supplier: "",
    itemName: catalogItems[0]?.name || "",
    quantity: "",
    expectedRate: "",
    expectedDeliveryDate: dateInput(),
    remarks: "",
  });
  const [lines, setLines] = useState<Array<{ itemName: string; quantity: number; expectedRate: number; totalAmount: number }>>([]);
  const rows = purchaseOrders.filter((p) => p.branch === BRANCH);
  const addLine = () => {
    const qty = Number(form.quantity);
    const rate = Number(form.expectedRate);
    if (!qty || !rate) return;
    setLines((current) => [
      ...current,
      { itemName: form.itemName, quantity: qty, expectedRate: rate, totalAmount: qty * rate },
    ]);
    setForm({ ...form, quantity: "", expectedRate: "" });
  };
  const create = () => {
    const draftLines = lines.length
      ? lines
      : Number(form.quantity) && Number(form.expectedRate)
        ? [{ itemName: form.itemName, quantity: Number(form.quantity), expectedRate: Number(form.expectedRate), totalAmount: Number(form.quantity) * Number(form.expectedRate) }]
        : [];
    if (!form.supplier.trim() || draftLines.length === 0) return;
    ensureSupplierExists(form.supplier, suppliers, addSupplier, userName);
    const first = draftLines[0];
    addPurchaseOrder({
      branch: BRANCH,
      supplier: form.supplier,
      itemName: draftLines.length > 1 ? `${draftLines.length} items` : first.itemName,
      quantity: draftLines.reduce((sum, line) => sum + line.quantity, 0),
      expectedRate: draftLines.length > 1 ? 0 : first.expectedRate,
      items: draftLines,
      totalAmount: draftLines.reduce((sum, line) => sum + line.totalAmount, 0),
      expectedDeliveryDate: form.expectedDeliveryDate,
      remarks: form.remarks,
      createdBy: userName,
    });
    setForm({
      ...form,
      supplier: "",
      quantity: "",
      expectedRate: "",
      remarks: "",
    });
    setLines([]);
  };
  return (
    <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
      <Panel
        title="Create Purchase Order"
        icon={<ClipboardCheck className="size-4" />}
      >
        <div className="space-y-3">
          <Field label="Supplier">
            <input
              className={inputCls}
              value={form.supplier}
              onChange={(e) => setForm({ ...form, supplier: e.target.value })}
            />
          </Field>
          <Field label="Item">
            <select
              className={inputCls}
              value={form.itemName}
              onChange={(e) => setForm({ ...form, itemName: e.target.value })}
            >
              {catalogItems.map((item) => (
                <option key={item.name}>{item.name}</option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Quantity">
              <input
                type="number"
                className={inputCls}
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
              />
            </Field>
            <Field label="Purchase Price">
              <input
                type="number"
                className={inputCls}
                value={form.expectedRate}
                onChange={(e) =>
                  setForm({ ...form, expectedRate: e.target.value })
                }
              />
            </Field>
          </div>
          <button
            onClick={addLine}
            className={cn(btnCls, "w-full bg-white text-slate-700 ring-1 ring-slate-200")}
          >
            <Plus className="size-4" />
            Add Item To Order
          </button>
          {lines.length > 0 && (
            <div className="max-h-48 space-y-2 overflow-y-auto rounded-2xl bg-slate-50 p-2">
              {lines.map((line, index) => (
                <div key={`${line.itemName}-${index}`} className="flex items-center justify-between gap-2 rounded-xl bg-white p-3 text-sm font-bold">
                  <span>{line.itemName} - {line.quantity} x {money(line.expectedRate)}</span>
                  <button className="text-red-600" onClick={() => setLines((current) => current.filter((_, i) => i !== index))}>
                    <X className="size-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <Field label="Expected Delivery">
            <input
              type="date"
              className={inputCls}
              value={form.expectedDeliveryDate}
              onChange={(e) =>
                setForm({ ...form, expectedDeliveryDate: e.target.value })
              }
            />
          </Field>
          <Field label="Remarks">
            <textarea
              className={inputCls}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
            />
          </Field>
          <button
            onClick={create}
            className={cn(btnCls, "w-full bg-slate-950 text-white")}
          >
            <ClipboardCheck className="size-4" />
            Create PO
          </button>
        </div>
      </Panel>
      <Panel
        title="PO Management"
        icon={<Truck className="size-4" />}
        action={
          <button
            className={cn(
              btnCls,
              "bg-white text-slate-700 ring-1 ring-slate-200",
            )}
            onClick={() =>
              csvDownload(
                "SNB_Purchase_Orders.xls",
                rows.map((p) => ({
                  PONumber: p.poNo,
                  Supplier: p.supplier,
                  Item: p.itemName,
                  Quantity: p.quantity,
                  Rate: p.expectedRate,
                  Total: p.totalAmount,
                  Status: p.status,
                })),
              )
            }
          >
            <Download className="size-4" />
            Export
          </button>
        }
      >
        <div className="space-y-3">
          {rows.map((p) => (
            <div key={p.id} className="rounded-3xl border border-slate-200 p-4">
              <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <p className="font-black text-slate-950">
                    {p.poNo} · {p.supplier}
                  </p>
                  <p className="text-sm font-semibold text-slate-500">
                    {p.itemName} · {p.quantity} × {money(p.expectedRate)} ·{" "}
                    {money(p.totalAmount)}
                  </p>
                  <p className="text-xs font-semibold text-slate-400">
                    Expected {p.expectedDeliveryDate || "-"} ·{" "}
                    {p.remarks || "No remarks"}
                  </p>
                </div>
                <StatusBadge
                  tone={
                    p.status === "Received" || p.status === "Closed"
                      ? "green"
                      : p.status === "Rejected" || p.status === "Cancelled"
                        ? "red"
                        : "amber"
                  }
                >
                  {p.status}
                </StatusBadge>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {(
                  [
                    "Draft",
                    "Ordered",
                    "Partially Received",
                    "Received",
                    "Cancelled",
                  ] as const
                ).map((status) => (
                  <button
                    key={status}
                    className={cn(
                      btnCls,
                      "bg-slate-50 text-slate-700 ring-1 ring-slate-200",
                    )}
                    onClick={() => updatePoStatus(p.id, status, userName)}
                  >
                    {status}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}

export function PurchaseInvoicesTab({
  userName,
  fetchBranchData,
  setNotice,
  dbReports,
}: {
  userName: string;
  fetchBranchData: any;
  setNotice: (v: string) => void;
  dbReports: ReturnType<typeof useSnbAdminReports>;
}) {
  type PurchaseUnit = NonNullable<PurchaseRecord["unit"]>;
  type PurchaseLine = NonNullable<PurchaseRecord["items"]>[number];

  const catalogItems = useSNBCatalog();
  const {
    purchases,
    suppliers,
    addPurchase,
    updatePurchase,
    markPurchaseSynced,
    addAuditLog,
    addSupplier,
  } = useBranchOpsStore();

  const itemFromCatalog = (itemName: string) =>
    catalogItems.find((item) => normal(item.name) === normal(itemName));
  const createBlankForm = () => {
    const first = catalogItems[0];
    return {
      supplier: "",
      invoiceNo: "",
      invoiceDate: dateInput(),
      itemName: first?.name || "",
      quantity: "",
      unit: purchaseUnitFromCatalog(first?.uom),
      rate: first ? String(first.price) : "",
      tax: "0",
      discount: "0",
      remarks: "",
      editReason: "",
    };
  };

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPurchaseId, setEditingPurchaseId] = useState<string | null>(null);
  const [form, setForm] = useState(createBlankForm);
  const [itemSearch, setItemSearch] = useState("");
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [syncFilter, setSyncFilter] = useState<"all" | "synced" | "not-synced">("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [dateSort, setDateSort] = useState<"newest" | "oldest">("newest");
  const [viewingPurchase, setViewingPurchase] = useState<PurchaseRecord | null>(null);
  const [lines, setLines] = useState<PurchaseLine[]>([]);
  const [syncedBaseline, setSyncedBaseline] = useState<Array<{ itemName: string; quantity: number; unit?: PurchaseUnit }>>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!form.itemName && catalogItems[0]) {
      const first = catalogItems[0];
      setForm((current) => ({
        ...current,
        itemName: first.name,
        unit: purchaseUnitFromCatalog(first.uom),
        rate: String(first.price),
      }));
    }
  }, [catalogItems, form.itemName]);

  const supplierForItem = (itemName: string) =>
    suppliers.find(
      (supplier) =>
        supplier.branch === BRANCH &&
        supplier.itemsProvided.toLowerCase().includes(itemName.toLowerCase()),
    );

  const selectedCatalogItem = itemFromCatalog(form.itemName);
  const selectedSupplier = supplierForItem(form.itemName);
  const filteredCatalogItems = catalogItems.filter((item) =>
    item.name.toLowerCase().includes(itemSearch.trim().toLowerCase()),
  );
  const itemOptions = selectedCatalogItem && !filteredCatalogItems.some((item) => item.barcode === selectedCatalogItem.barcode)
    ? [selectedCatalogItem, ...filteredCatalogItems]
    : filteredCatalogItems;

  const rows = useMemo(() => {
    const localRows = purchases.filter((purchase) => purchase.branch === BRANCH);
    const localByDatabaseId = new Map(
      localRows.filter((purchase) => purchase.dbId).map((purchase) => [purchase.dbId as string, purchase]),
    );
    const databaseRows: PurchaseRecord[] = dbReports.purchaseInvoices.map((invoice) => {
      const local = localByDatabaseId.get(invoice.id) || localRows.find(
        (purchase) => normal(purchase.supplier) === normal(invoice.supplier_name) && normal(purchase.invoiceNo) === normal(invoice.invoice_number),
      );
      if (local) {
        return {
          ...local,
          dbId: invoice.id,
          supplier: invoice.supplier_name,
          invoiceNo: invoice.invoice_number,
          invoiceDate: invoice.invoice_date,
          total: asNumber(invoice.total_amount),
          paidAmount: asNumber(invoice.paid_amount),
          paymentMethod: ((invoice.payment_method || "credit").toLowerCase() as PurchaseRecord["paymentMethod"]),
          remarks: invoice.remarks || local.remarks,
          syncStatus: (invoice.sync_status || "Not Synced") as PurchaseRecord["syncStatus"],
          syncedToStock: invoice.sync_status === "Synced",
          syncedAt: invoice.synced_at || undefined,
          syncedBy: invoice.synced_by || undefined,
          lastEditedAt: invoice.last_edited_at || local.lastEditedAt,
          lastEditedBy: invoice.last_edited_by || local.lastEditedBy,
          createdAt: invoice.created_at || local.createdAt,
        };
      }
      return {
        id: `db:${invoice.id}`,
        dbId: invoice.id,
        branch: BRANCH,
        supplier: invoice.supplier_name,
        invoiceNo: invoice.invoice_number,
        invoiceDate: invoice.invoice_date,
        itemName: "Database purchase invoice",
        quantity: 0,
        unit: "nos",
        cost: 0,
        tax: 0,
        discount: 0,
        total: asNumber(invoice.total_amount),
        createdAt: invoice.created_at,
        enteredBy: invoice.created_by || "SNB Admin",
        paidAmount: asNumber(invoice.paid_amount),
        paymentMethod: ((invoice.payment_method || "credit").toLowerCase() as PurchaseRecord["paymentMethod"]),
        remarks: invoice.remarks || undefined,
        syncStatus: (invoice.sync_status || "Not Synced") as PurchaseRecord["syncStatus"],
        syncedToStock: invoice.sync_status === "Synced",
        syncedAt: invoice.synced_at || undefined,
        syncedBy: invoice.synced_by || undefined,
        lastEditedAt: invoice.last_edited_at || undefined,
        lastEditedBy: invoice.last_edited_by || undefined,
      };
    });
    const databaseIds = new Set(databaseRows.map((purchase) => purchase.dbId).filter(Boolean));
    const databaseKeys = new Set(databaseRows.map((purchase) => `${normal(purchase.supplier)}|${normal(purchase.invoiceNo)}`));
    const localOnly = localRows.filter((purchase) =>
      !(purchase.dbId && databaseIds.has(purchase.dbId)) &&
      !databaseKeys.has(`${normal(purchase.supplier)}|${normal(purchase.invoiceNo)}`),
    );
    return [...databaseRows, ...localOnly]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [dbReports.purchaseInvoices, purchases]);

  const visibleRows = useMemo(() => {
    const query = invoiceSearch.trim().toLowerCase();
    const filtered = rows.filter((purchase) => {
      const isSynced = purchase.syncedToStock || purchase.syncStatus === "Synced";
      const syncMatches =
        syncFilter === "all" ||
        (syncFilter === "synced" && isSynced) ||
        (syncFilter === "not-synced" && !isSynced);
      const itemText = (purchase.items?.length
        ? purchase.items.map((line) => line.itemName).join(" ")
        : purchase.itemName
      ).toLowerCase();
      const searchMatches =
        !query ||
        purchase.invoiceNo.toLowerCase().includes(query) ||
        purchase.supplier.toLowerCase().includes(query) ||
        itemText.includes(query);
      const invoiceDateKey = (purchase.invoiceDate || localDateKey(purchase.createdAt)).slice(0, 10);
      const dateMatches =
        (!dateFrom || invoiceDateKey >= dateFrom) &&
        (!dateTo || invoiceDateKey <= dateTo);
      return syncMatches && searchMatches && dateMatches;
    });
    return filtered.sort((a, b) => {
      const aKey = a.invoiceDate || localDateKey(a.createdAt);
      const bKey = b.invoiceDate || localDateKey(b.createdAt);
      const diff = new Date(aKey).getTime() - new Date(bKey).getTime();
      return dateSort === "newest" ? -diff : diff;
    });
  }, [invoiceSearch, rows, syncFilter, dateFrom, dateTo, dateSort]);

  const selectedPurchase = editingPurchaseId
    ? rows.find((purchase) => purchase.id === editingPurchaseId)
    : undefined;

  const findDatabaseInvoiceId = async (purchase?: PurchaseRecord) => {
    if (purchase?.dbId) return purchase.dbId;
    if (!purchase) return null;
    const { data, error } = await supabase
      .from("snb_purchase_invoices")
      .select("id")
      .eq("supplier_name", purchase.supplier)
      .eq("invoice_number", purchase.invoiceNo)
      .maybeSingle();
    if (error) throw new Error(`Failed to locate purchase invoice: ${error.message}`);
    return data?.id ? String(data.id) : null;
  };

  const persistDatabaseInvoice = async (
    purchase: PurchaseRecord | undefined,
    invoiceData: {
      supplier: string;
      invoiceNo: string;
      invoiceDate?: string;
      total: number;
      paymentMethod?: string;
      remarks?: string;
    },
    normalizedLines: PurchaseLine[],
    editReason: string,
  ) => {
    const databaseId = await findDatabaseInvoiceId(purchase);
    const rpcItems = normalizedLines.map((line) => ({
      item_name: line.itemName,
      quantity: Number(line.quantity || 0),
      unit: line.unit || "pcs",
      rate: Number(line.cost || 0),
      tax: Number(line.tax || 0),
      discount: Number(line.discount || 0),
      total_amount: lineTotal(line),
    }));
    const revisionEdit = Boolean(
      purchase && databaseId && (
        purchase.syncedToStock ||
        purchase.syncStatus === "Synced" ||
        purchase.syncStatus === "Re-sync Required"
      ),
    );
    const rpcName = revisionEdit
      ? "save_snb_purchase_invoice_revision_secure"
      : "save_snb_purchase_invoice_secure";
    const payload = revisionEdit
      ? {
          p_invoice_id: databaseId,
          p_supplier_name: invoiceData.supplier,
          p_invoice_number: invoiceData.invoiceNo,
          p_invoice_date: invoiceData.invoiceDate || dateInput(),
          p_items: rpcItems,
          p_payment_method: invoiceData.paymentMethod || "credit",
          p_remarks: invoiceData.remarks || null,
          p_edit_reason: editReason.trim(),
        }
      : {
          p_invoice_id: databaseId,
          p_supplier_name: invoiceData.supplier,
          p_invoice_number: invoiceData.invoiceNo,
          p_invoice_date: invoiceData.invoiceDate || dateInput(),
          p_items: rpcItems,
          p_payment_method: invoiceData.paymentMethod || "credit",
          p_remarks: invoiceData.remarks || null,
        };
    const { data, error } = await supabase.rpc(rpcName, payload);
    if (error) {
      const missingRpc = /save_snb_purchase_invoice|could not find the function|does not exist|schema cache/i.test(error.message);
      if (missingRpc) {
        throw new Error("The audited purchase-invoice revision migration is missing. Apply the included SNB revision migration before editing synced invoices.");
      }
      throw new Error(`Failed to save purchase invoice: ${error.message}`);
    }
    const result = data as Record<string, unknown> | null;
    const invoiceId = String(result?.invoiceId || result?.invoice_id || databaseId || "");
    if (!invoiceId) throw new Error("Purchase invoice saved without a database ID.");
    return {
      invoiceId,
      status: String(result?.status || (revisionEdit ? "Re-sync Required" : "Not Synced")),
      revisionNumber: Number(result?.revisionNumber || 0),
    };
  };

  const databaseInvoiceFor = (purchase: PurchaseRecord) =>
    dbReports.supplierOutstanding.find((row) =>
      (purchase.dbId && row.purchase_invoice_id === purchase.dbId) ||
      (normal(row.supplier_name) === normal(purchase.supplier) && normal(row.invoice_number) === normal(purchase.invoiceNo)),
    );
  const paidFor = (purchase: PurchaseRecord) =>
    databaseInvoiceFor(purchase) ? asNumber(databaseInvoiceFor(purchase)?.paid_amount) : Number(purchase.paidAmount || 0);
  const balanceFor = (purchase: PurchaseRecord) =>
    databaseInvoiceFor(purchase) ? asNumber(databaseInvoiceFor(purchase)?.balance_amount) : Math.max(0, Number(purchase.total || 0) - Number(purchase.paidAmount || 0));

  const totalInvoiceValue = rows.reduce((sum, purchase) => sum + Number(purchase.total || 0), 0);
  const totalOutstanding = rows.reduce((sum, purchase) => sum + balanceFor(purchase), 0);
  const pendingSyncCount = rows.filter(
    (purchase) => !(purchase.syncedToStock || purchase.syncStatus === "Synced"),
  ).length;

  const lineTotal = (line: Pick<PurchaseLine, "quantity" | "cost" | "tax" | "discount">) =>
    Math.max(
      0,
      Number(line.quantity || 0) * Number(line.cost || 0) +
        Number(line.tax || 0) -
        Number(line.discount || 0),
    );

  const invoiceAmountBeforeRoundOff = roundMoney(lines.reduce((sum, line) => sum + lineTotal(line), 0));
  const invoiceRoundOff = roundMoney(roundWholeRupee(invoiceAmountBeforeRoundOff) - invoiceAmountBeforeRoundOff);
  const invoiceTotal = roundWholeRupee(invoiceAmountBeforeRoundOff);

  const chooseItem = (itemName: string) => {
    const item = itemFromCatalog(itemName);
    const suggestedSupplier = supplierForItem(itemName);
    setForm((current) => ({
      ...current,
      itemName,
      unit: purchaseUnitFromCatalog(item?.uom),
      rate: item ? String(item.price) : current.rate,
      supplier: current.supplier || suggestedSupplier?.name || "",
    }));
  };

  const openCreate = () => {
    setEditingPurchaseId(null);
    setForm(createBlankForm());
    setLines([]);
    setSyncedBaseline([]);
    setItemSearch("");
    setEditorOpen(true);
  };

  const purchaseLines = (purchase: PurchaseRecord): PurchaseLine[] =>
    purchase.items?.length
      ? purchase.items.map((line) => ({
          ...line,
          tax: Number(line.tax || 0),
          discount: Number(line.discount || 0),
          total: lineTotal(line),
        }))
      : [
          {
            itemName: purchase.itemName,
            quantity: Number(purchase.quantity || 0),
            unit: purchase.unit || "pcs",
            cost: Number(purchase.cost || 0),
            tax: Number(purchase.tax || 0),
            discount: Number(purchase.discount || 0),
            total: Number(purchase.total || 0),
          },
        ];

  const openEdit = async (purchase: PurchaseRecord) => {
    let editableLines = purchaseLines(purchase);
    let baselineLines: Array<{ itemName: string; quantity: number; unit?: PurchaseUnit }> = [];
    if (purchase.dbId) {
      const { data, error } = await supabase
        .from("snb_purchase_invoice_items")
        .select("item_name,quantity,unit,rate,tax,discount,total_amount,synced_quantity")
        .eq("purchase_invoice_id", purchase.dbId)
        .order("created_at", { ascending: true });
      if (error) {
        setNotice(`Unable to load invoice items: ${error.message}`);
        return;
      }
      if (data?.length) {
        editableLines = data
          .filter((line) => asNumber(line.quantity) > 0)
          .map((line) => ({
            itemName: String(line.item_name),
            quantity: asNumber(line.quantity),
            unit: (String(line.unit || "nos").toLowerCase() as PurchaseUnit),
            cost: asNumber(line.rate),
            tax: asNumber(line.tax),
            discount: asNumber(line.discount),
            total: asNumber(line.total_amount),
          }));
        baselineLines = data
          .filter((line) => asNumber(line.synced_quantity) > 0)
          .map((line) => ({
            itemName: String(line.item_name),
            quantity: asNumber(line.synced_quantity),
            unit: (String(line.unit || "nos").toLowerCase() as PurchaseUnit),
          }));
      }
    }
    const first = catalogItems[0];
    setEditingPurchaseId(purchase.id);
    setForm({
      supplier: purchase.supplier,
      invoiceNo: purchase.invoiceNo,
      invoiceDate: purchase.invoiceDate || localDateKey(purchase.createdAt),
      itemName: first?.name || purchase.itemName,
      quantity: "",
      unit: purchaseUnitFromCatalog(first?.uom),
      rate: first ? String(first.price) : "",
      tax: "0",
      discount: "0",
      remarks: purchase.remarks || "",
      editReason: "",
    });
    setLines(editableLines);
    setSyncedBaseline(baselineLines);
    setItemSearch("");
    setEditorOpen(true);
  };

  const addLine = () => {
    const quantity = Number(form.quantity);
    const cost = Number(form.rate);
    const tax = Number(form.tax || 0);
    const discount = Number(form.discount || 0);
    if (!form.itemName || !Number.isFinite(quantity) || quantity <= 0) {
      setNotice("Enter a valid item quantity before adding it to the invoice.");
      return;
    }
    if (!Number.isFinite(cost) || cost < 0) {
      setNotice("Enter a valid item price before adding it to the invoice.");
      return;
    }
    const newLine: PurchaseLine = {
      itemName: form.itemName,
      quantity,
      unit: form.unit,
      cost,
      tax: Math.max(0, tax),
      discount: Math.max(0, discount),
      total: 0,
    };
    newLine.total = lineTotal(newLine);
    setLines((current) => [...current, newLine]);
    setForm((current) => ({
      ...current,
      quantity: "",
      tax: "0",
      discount: "0",
    }));
  };

  const updateLine = (index: number, updates: Partial<PurchaseLine>) => {
    setLines((current) =>
      current.map((line, lineIndex) => {
        if (lineIndex !== index) return line;
        const next = { ...line, ...updates };
        return { ...next, total: lineTotal(next) };
      }),
    );
  };

  const changeLineItem = (index: number, itemName: string) => {
    const item = itemFromCatalog(itemName);
    updateLine(index, {
      itemName,
      unit: purchaseUnitFromCatalog(item?.uom),
      cost: item ? Number(item.price) : 0,
    });
  };

  const aggregateQuantities = (purchaseLinesToAggregate: Array<{ itemName: string; quantity: number }>) => {
    const map = new Map<string, { itemName: string; quantity: number }>();
    purchaseLinesToAggregate.forEach((line) => {
      const key = normal(line.itemName);
      const current = map.get(key);
      map.set(key, {
        itemName: current?.itemName || line.itemName,
        quantity: Number(current?.quantity || 0) + Number(line.quantity || 0),
      });
    });
    return map;
  };

  const requiresRevisionReason = Boolean(
    selectedPurchase && (
      selectedPurchase.syncedToStock ||
      selectedPurchase.syncStatus === "Synced" ||
      selectedPurchase.syncStatus === "Re-sync Required"
    ),
  );

  const stockAdjustments = (() => {
    if (!requiresRevisionReason) {
      return [] as Array<{ itemName: string; delta: number }>;
    }
    const oldMap = aggregateQuantities(syncedBaseline);
    const newMap = aggregateQuantities(lines);
    return Array.from(new Set([...oldMap.keys(), ...newMap.keys()]))
      .map((key) => ({
        itemName: newMap.get(key)?.itemName || oldMap.get(key)?.itemName || key,
        delta: Number(newMap.get(key)?.quantity || 0) - Number(oldMap.get(key)?.quantity || 0),
      }))
      .filter((adjustment) => Math.abs(adjustment.delta) > 0.0001);
  })();

  const saveInvoice = async () => {
    if (saving) return;
    if (!form.supplier.trim()) {
      setNotice("Supplier is required.");
      return;
    }
    if (!form.invoiceNo.trim()) {
      setNotice("Invoice number is required.");
      return;
    }
    if (!lines.length) {
      setNotice("Add at least one item to the invoice.");
      return;
    }
    const duplicate = rows.find(
      (purchase) =>
        purchase.id !== editingPurchaseId &&
        purchase.invoiceNo.trim().toLowerCase() === form.invoiceNo.trim().toLowerCase(),
    );
    if (duplicate) {
      setNotice(`Invoice number ${form.invoiceNo.trim()} already exists.`);
      return;
    }

    const normalizedLines = lines.map((line) => ({
      ...line,
      quantity: Number(line.quantity || 0),
      cost: Number(line.cost || 0),
      tax: Math.max(0, Number(line.tax || 0)),
      discount: Math.max(0, Number(line.discount || 0)),
      total: lineTotal(line),
    }));
    if (normalizedLines.some((line) => !line.itemName || line.quantity <= 0 || line.cost < 0)) {
      setNotice("Every invoice item must have a valid item, quantity, unit, and price.");
      return;
    }
    const duplicateItemNames = normalizedLines
      .map((line) => normal(line.itemName))
      .filter((name, index, all) => all.indexOf(name) !== index);
    if (duplicateItemNames.length) {
      setNotice("Each item can appear only once in a purchase invoice. Combine duplicate quantities before saving.");
      return;
    }
    if (requiresRevisionReason && form.editReason.trim().length < 5) {
      setNotice("Enter a clear reason for editing this synced purchase invoice.");
      return;
    }
    const rawTotal = roundMoney(normalizedLines.reduce((sum, line) => sum + line.total, 0));
    const total = roundWholeRupee(rawTotal);
    const roundOff = roundMoney(total - rawTotal);
    if (selectedPurchase && total + 0.001 < paidFor(selectedPurchase)) {
      setNotice(`Invoice total cannot be below the already paid amount of ${money(paidFor(selectedPurchase))}.`);
      return;
    }
    ensureSupplierExists(form.supplier, suppliers, addSupplier, userName);

    const first = normalizedLines[0];
    const invoiceData = {
      supplier: form.supplier.trim(),
      invoiceNo: form.invoiceNo.trim(),
      invoiceDate: form.invoiceDate,
      itemName: normalizedLines.length > 1 ? `${normalizedLines.length} items` : first.itemName,
      quantity: normalizedLines.reduce((sum, line) => sum + line.quantity, 0),
      unit: first.unit || "pcs",
      cost: normalizedLines.length > 1 ? 0 : first.cost,
      items: normalizedLines,
      tax: normalizedLines.reduce((sum, line) => sum + line.tax, 0),
      discount: normalizedLines.reduce((sum, line) => sum + Number(line.discount || 0), 0),
      total,
      amountBeforeRoundOff: rawTotal,
      roundOff,
      paymentMethod: selectedPurchase?.paymentMethod || ("credit" as const),
      remarks: form.remarks.trim(),
    };

    setSaving(true);
    try {
      const saved = await persistDatabaseInvoice(
        selectedPurchase,
        invoiceData,
        normalizedLines,
        form.editReason,
      );
      const dbId = saved.invoiceId;
      const localPurchase = selectedPurchase
        ? purchases.find((purchase) => purchase.id === selectedPurchase.id || purchase.dbId === dbId)
        : undefined;
      if (localPurchase) {
        updatePurchase(localPurchase.id, { ...invoiceData, dbId }, userName);
      } else {
        addPurchase({
          branch: BRANCH,
          dbId,
          ...invoiceData,
          enteredBy: userName,
        });
      }
      if (requiresRevisionReason) {
        addAuditLog({
          branch: BRANCH,
          user: userName,
          action: "SNB Synced Purchase Invoice Edited",
          previousValue: selectedPurchase?.invoiceNo || form.invoiceNo.trim(),
          newValue: `Revision ${saved.revisionNumber} · ${form.editReason.trim()} · waiting for stock re-sync`,
        });
        setNotice(`${form.invoiceNo.trim()} updated. Revision ${saved.revisionNumber} is waiting for Sync Again; Admin and Owner were notified.`);
      } else {
        setNotice(selectedPurchase
          ? `${form.invoiceNo.trim()} updated in the SNB purchase ledger.`
          : `${form.invoiceNo.trim()} saved in the SNB purchase ledger. Stock sync is pending.`);
      }
      await dbReports.refresh();
      setEditorOpen(false);
      setEditingPurchaseId(null);
      setLines([]);
      setSyncedBaseline([]);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Purchase invoice save failed.");
    } finally {
      setSaving(false);
    }
  };

  const sync = async (purchase: PurchaseRecord) => {
    if (purchase.syncedToStock || purchase.syncStatus === "Synced") {
      setNotice("This purchase invoice is already synced to stock. Duplicate sync prevented.");
      return;
    }
    const isResync = purchase.syncStatus === "Re-sync Required";
    setSaving(true);
    try {
      const invoiceId = await findDatabaseInvoiceId(purchase);
      if (!invoiceId) throw new Error("This invoice is not present in the SNB database ledger. Edit and save it once before stock sync.");
      const { error } = await supabase.rpc("snb_sync_purchase_invoice_to_stock", {
        p_invoice_id: invoiceId,
        p_synced_by: userName,
      });
      if (error) throw new Error(`${isResync ? "Stock re-sync" : "Stock sync"} failed: ${error.message}`);
      const localPurchase = purchases.find((entry) => entry.id === purchase.id || entry.dbId === invoiceId);
      if (localPurchase) markPurchaseSynced(localPurchase.id, userName, "Synced");
      addAuditLog({
        branch: BRANCH,
        user: userName,
        action: isResync ? "SNB Purchase Revision Re-synced" : "SNB Purchase Sync To Stock",
        previousValue: purchase.invoiceNo,
        newValue: isResync
          ? `${purchase.invoiceNo} revision delta applied to stock`
          : `${purchaseLines(purchase).length} item(s) synced from ${purchase.invoiceNo}`,
      });
      await Promise.all([fetchBranchData(BRANCH, false, ['stock']), dbReports.refresh()]); // EGRESS FIX: purchase sync-to-stock only touches stock
      setNotice(isResync
        ? `${purchase.invoiceNo} changes were re-synced to SNB stock successfully. The audit notification was updated.`
        : `${purchase.invoiceNo} synced to SNB stock successfully.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Purchase stock sync failed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Purchase Invoices"
          value={rows.length}
          sub={`${visibleRows.length} currently shown`}
          icon={<Receipt className="size-5" />}
          tone="blue"
        />
        <Kpi
          label="Purchase Value"
          value={money(totalInvoiceValue)}
          sub="All recorded invoices"
          icon={<IndianRupee className="size-5" />}
          tone="purple"
        />
        <Kpi
          label="Outstanding"
          value={money(totalOutstanding)}
          sub="Pending supplier payment"
          icon={<WalletCards className="size-5" />}
          tone="amber"
        />
        <Kpi
          label="Pending Stock Sync"
          value={pendingSyncCount}
          sub="Invoices waiting for stock update"
          icon={<PackageCheck className="size-5" />}
          tone={pendingSyncCount ? "red" : "green"}
        />
      </div>

      <Panel
        title="Purchase Invoice Management"
        icon={<ShoppingCart className="size-4" />}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={dbReports.loading}
              className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-50")}
              onClick={() => void dbReports.refresh()}
            >
              <RefreshCcw className={cn("size-4", dbReports.loading && "animate-spin")} /> Refresh
            </button>
            <button
              className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")}
              onClick={() =>
                csvDownload(
                  "SNB_Purchase_Invoices.xls",
                  visibleRows.map((purchase) => ({
                    Invoice: purchase.invoiceNo,
                    Date: purchase.invoiceDate || localDateKey(purchase.createdAt),
                    Supplier: purchase.supplier,
                    Items: purchase.items?.length || 1,
                    Total: purchase.total,
                    Paid: paidFor(purchase),
                    Balance: balanceFor(purchase),
                    SyncStatus: purchase.syncStatus ?? "Not Synced",
                    LastEditedBy: purchase.lastEditedBy || "",
                  })),
                )
              }
            >
              <Download className="size-4" /> Export
            </button>
            <button
              className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")}
              onClick={() =>
                csvDownload(
                  "SNB_Purchase_Invoices_Itemwise.xls",
                  visibleRows.flatMap((purchase) =>
                    purchaseLines(purchase).map((line) => ({
                      Invoice: purchase.invoiceNo,
                      Date: purchase.invoiceDate || localDateKey(purchase.createdAt),
                      Supplier: purchase.supplier,
                      Item: line.itemName,
                      Quantity: line.quantity,
                      Unit: line.unit,
                      Rate: line.cost,
                      Tax: line.tax || 0,
                      Discount: line.discount || 0,
                      LineTotal: line.total,
                      InvoiceTotal: purchase.total,
                      SyncStatus: purchase.syncStatus ?? "Not Synced",
                    })),
                  ),
                )
              }
            >
              <Download className="size-4" /> Export (Item-wise)
            </button>
            <button
              className={cn(btnCls, "bg-slate-950 text-white")}
              onClick={openCreate}
            >
              <Plus className="size-4" /> New Invoice
            </button>
          </div>
        }
      >
        <div className="mb-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_220px_150px_150px_auto_auto]">
          <label className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input
              className={cn(inputCls, "pl-10")}
              value={invoiceSearch}
              onChange={(event) => setInvoiceSearch(event.target.value)}
              placeholder="Search invoice, supplier, or item"
            />
          </label>
          <label className="relative">
            <Filter className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <select
              className={cn(inputCls, "pl-10")}
              value={syncFilter}
              onChange={(event) => setSyncFilter(event.target.value as typeof syncFilter)}
            >
              <option value="all">All stock statuses</option>
              <option value="not-synced">Not synced</option>
              <option value="synced">Synced</option>
            </select>
          </label>
          <input
            type="date"
            className={inputCls}
            value={dateFrom}
            onChange={(event) => setDateFrom(event.target.value)}
            title="Invoice date from"
          />
          <input
            type="date"
            className={inputCls}
            value={dateTo}
            onChange={(event) => setDateTo(event.target.value)}
            title="Invoice date to"
          />
          <button
            className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")}
            onClick={() => setDateSort((current) => (current === "newest" ? "oldest" : "newest"))}
            title="Toggle date sort order"
          >
            <ArrowUpDown className="size-4" /> {dateSort === "newest" ? "Newest first" : "Oldest first"}
          </button>
          {(invoiceSearch || syncFilter !== "all" || dateFrom || dateTo) && (
            <button
              className={cn(btnCls, "bg-slate-100 text-slate-700")}
              onClick={() => {
                setInvoiceSearch("");
                setSyncFilter("all");
                setDateFrom("");
                setDateTo("");
              }}
            >
              <X className="size-4" /> Clear
            </button>
          )}
        </div>

        <DataTable
          headers={["Invoice", "Supplier", "Items", "Total", "Balance", "Payment", "Stock", "Actions"]}
          rows={visibleRows.map((purchase) => {
            const balance = balanceFor(purchase);
            const paidAmount = paidFor(purchase);
            const paymentStatus = balance <= 0 ? "Cleared" : paidAmount > 0 ? "Partial" : "Pending";
            const isSynced = purchase.syncedToStock || purchase.syncStatus === "Synced";
            const needsResync = purchase.syncStatus === "Re-sync Required";
            const invoiceLines = purchaseLines(purchase);
            return [
              <div key="invoice" className="min-w-[130px]">
                <p className="font-black text-slate-950">{purchase.invoiceNo}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {fmtDate(purchase.invoiceDate || purchase.createdAt)}
                </p>
                {purchase.lastEditedBy && (
                  <p className="mt-1 text-[10px] font-bold text-blue-600">
                    Edited by {purchase.lastEditedBy}
                  </p>
                )}
              </div>,
              <div key="supplier" className="min-w-[140px]">
                <p className="font-black text-slate-800">{purchase.supplier}</p>
                {purchase.remarks && <p className="mt-1 max-w-[180px] truncate text-xs text-slate-500">{purchase.remarks}</p>}
              </div>,
              <div key="items" className="min-w-[160px]">
                <p className="font-black text-slate-800">
                  {invoiceLines.length} item{invoiceLines.length === 1 ? "" : "s"}
                </p>
                <p className="mt-1 max-w-[210px] truncate text-xs text-slate-500">
                  {invoiceLines.map((line) => line.itemName).join(", ")}
                </p>
              </div>,
              <div key="total" className="font-black tabular-nums text-slate-950">{money(purchase.total)}</div>,
              <div key="balance" className="tabular-nums">
                <p className="font-black text-slate-800">{money(balance)}</p>
                <p className="mt-1 text-xs text-slate-500">Paid {money(paidAmount)}</p>
              </div>,
              <StatusBadge key="payment" tone={paymentStatus === "Cleared" ? "green" : paymentStatus === "Partial" ? "blue" : "amber"}>
                {paymentStatus}
              </StatusBadge>,
              <StatusBadge key="stock" tone={isSynced ? "green" : needsResync ? "red" : "amber"}>
                {purchase.syncStatus ?? "Not Synced"}
              </StatusBadge>,
              <div key="actions" className="flex min-w-[210px] flex-wrap gap-2">
                <button
                  onClick={() => setViewingPurchase(purchase)}
                  className={cn(btnCls, "bg-slate-50 px-3 py-1.5 text-slate-700 ring-1 ring-slate-200")}
                >
                  <Eye className="size-3.5" /> View
                </button>
                <button
                  onClick={() => void openEdit(purchase)}
                  className={cn(btnCls, "bg-blue-50 px-3 py-1.5 text-blue-700 ring-1 ring-blue-100")}
                >
                  <Pencil className="size-3.5" /> Edit
                </button>
                <button
                  onClick={() => sync(purchase)}
                  disabled={isSynced}
                  className={cn(
                    btnCls,
                    "px-3 py-1.5",
                    isSynced
                      ? "cursor-not-allowed bg-slate-100 text-slate-400"
                      : "bg-emerald-600 text-white",
                  )}
                >
                  <RefreshCcw className="size-3.5" />
                  {isSynced ? "Synced" : needsResync ? "Sync Again" : "Sync"}
                </button>
              </div>,
            ];
          })}
          empty="No purchase invoices match the current search and filters."
        />
      </Panel>

      {editorOpen && (
        <div
          className="fixed inset-0 z-[80] flex justify-end bg-slate-950/60"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) setEditorOpen(false);
          }}
        >
          <section className="flex h-full w-full max-w-5xl flex-col overflow-hidden bg-slate-50 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-600">
                  {selectedPurchase ? "Edit existing invoice" : "Create purchase invoice"}
                </p>
                <h2 className="mt-1 text-xl font-black text-slate-950">
                  {selectedPurchase ? selectedPurchase.invoiceNo : "New Purchase Invoice"}
                </h2>
              </div>
              <button
                className="flex size-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-600"
                onClick={() => !saving && setEditorOpen(false)}
                aria-label="Close invoice editor"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
              <Panel title="Invoice Details" icon={<Receipt className="size-4" />}>
                <div className="grid gap-3 md:grid-cols-3">
                  <Field label="Supplier *">
                    <input
                      className={inputCls}
                      value={form.supplier}
                      onChange={(event) => setForm({ ...form, supplier: event.target.value })}
                      list="snb-purchase-suppliers"
                      placeholder="Enter or select supplier"
                    />
                    <datalist id="snb-purchase-suppliers">
                      {suppliers
                        .filter((supplier) => supplier.branch === BRANCH)
                        .map((supplier) => <option key={supplier.id} value={supplier.name} />)}
                    </datalist>
                  </Field>
                  <Field label="Invoice No *">
                    <input
                      className={inputCls}
                      value={form.invoiceNo}
                      onChange={(event) => setForm({ ...form, invoiceNo: event.target.value })}
                      placeholder="Supplier invoice number"
                    />
                  </Field>
                  <Field label="Invoice Date">
                    <input
                      type="date"
                      className={inputCls}
                      value={form.invoiceDate}
                      onChange={(event) => setForm({ ...form, invoiceDate: event.target.value })}
                    />
                  </Field>
                </div>
              </Panel>

              <Panel
                title="Add Invoice Item"
                icon={<Package className="size-4" />}
                action={
                  <StatusBadge tone="blue">Price and unit autofill</StatusBadge>
                }
              >
                <div className="grid gap-3 lg:grid-cols-12">
                  <div className="lg:col-span-4">
                    <Field label="Search Item">
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                        <input
                          className={cn(inputCls, "pl-10")}
                          value={itemSearch}
                          onChange={(event) => setItemSearch(event.target.value)}
                          placeholder="Search catalogue"
                        />
                      </div>
                    </Field>
                  </div>
                  <div className="lg:col-span-4">
                    <Field label="Item *">
                      <select
                        className={inputCls}
                        value={form.itemName}
                        onChange={(event) => chooseItem(event.target.value)}
                      >
                        {itemOptions.map((item) => (
                          <option key={item.barcode} value={item.name}>{item.name}</option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <div className="lg:col-span-2">
                    <Field label="Quantity *">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        className={inputCls}
                        value={form.quantity}
                        onChange={(event) => setForm({ ...form, quantity: event.target.value })}
                        placeholder="0"
                      />
                    </Field>
                  </div>
                  <div className="lg:col-span-2">
                    <Field label="Unit *">
                      <select
                        className={inputCls}
                        value={form.unit}
                        onChange={(event) => setForm({ ...form, unit: event.target.value as PurchaseUnit })}
                      >
                        <option value="pcs">Pcs</option>
                        <option value="kg">KG</option>
                        <option value="ltr">Ltr</option>
                        <option value="nos">Nos</option>
                        <option value="bunch">Bunch</option>
                      </select>
                    </Field>
                  </div>
                  <div className="lg:col-span-3">
                    <Field label="Item Price / Rate *">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputCls}
                        value={form.rate}
                        onChange={(event) => setForm({ ...form, rate: event.target.value })}
                      />
                    </Field>
                  </div>
                  <div className="lg:col-span-3">
                    <Field label="Tax Amount">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputCls}
                        value={form.tax}
                        onChange={(event) => setForm({ ...form, tax: event.target.value })}
                      />
                    </Field>
                  </div>
                  <div className="lg:col-span-3">
                    <Field label="Discount Amount">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputCls}
                        value={form.discount}
                        onChange={(event) => setForm({ ...form, discount: event.target.value })}
                      />
                    </Field>
                  </div>
                  <div className="flex items-end lg:col-span-3">
                    <button
                      onClick={addLine}
                      className={cn(btnCls, "w-full bg-amber-500 text-slate-950")}
                    >
                      <Plus className="size-4" /> Add Item
                    </button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-bold text-slate-500">
                  {selectedCatalogItem && (
                    <span className="rounded-full bg-blue-50 px-3 py-1.5 text-blue-700">
                      Catalogue: {money(selectedCatalogItem.price)} / {purchaseUnitFromCatalog(selectedCatalogItem.uom)}
                    </span>
                  )}
                  {selectedSupplier && (
                    <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-emerald-700">
                      Suggested supplier: {selectedSupplier.name}
                    </span>
                  )}
                  <span>The auto-filled price and unit can be changed before adding the item.</span>
                </div>
              </Panel>

              <Panel
                title={`Invoice Items (${lines.length})`}
                icon={<ShoppingCart className="size-4" />}
                action={<p className="text-sm font-black text-slate-950">Before round-off: {money(invoiceAmountBeforeRoundOff)} · Round-off {invoiceRoundOff >= 0 ? "+" : ""}{money(invoiceRoundOff)} · Total: {money(invoiceTotal)}</p>}
              >
                {lines.length ? (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full min-w-[920px] text-sm">
                      <thead className="bg-slate-50 text-left text-[10px] font-black uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-3 py-2.5">Item</th>
                          <th className="px-3 py-2.5">Qty</th>
                          <th className="px-3 py-2.5">Unit</th>
                          <th className="px-3 py-2.5">Rate</th>
                          <th className="px-3 py-2.5">Tax</th>
                          <th className="px-3 py-2.5">Discount</th>
                          <th className="px-3 py-2.5 text-right">Amount</th>
                          <th className="w-14 px-3 py-2.5"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {lines.map((line, index) => (
                          <tr key={`${line.itemName}-${index}`}>
                            <td className="min-w-[230px] px-3 py-2.5">
                              <select
                                className="w-full rounded-xl border border-slate-200 px-2 py-1.5 font-black text-slate-800 outline-none focus:border-amber-400"
                                value={line.itemName}
                                onChange={(event) => changeLineItem(index, event.target.value)}
                              >
                                {catalogItems.map((item) => (
                                  <option key={item.barcode} value={item.name}>{item.name}</option>
                                ))}
                              </select>
                            </td>
                            <td className="px-3 py-2.5">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                className="w-24 rounded-xl border border-slate-200 px-2 py-1.5 font-bold outline-none focus:border-amber-400"
                                value={line.quantity}
                                onChange={(event) => updateLine(index, { quantity: Number(event.target.value) })}
                              />
                            </td>
                            <td className="px-3 py-2.5">
                              <select
                                className="w-24 rounded-xl border border-slate-200 px-2 py-1.5 font-bold outline-none focus:border-amber-400"
                                value={line.unit || "pcs"}
                                onChange={(event) => updateLine(index, { unit: event.target.value as PurchaseUnit })}
                              >
                                <option value="pcs">Pcs</option>
                                <option value="kg">KG</option>
                                <option value="ltr">Ltr</option>
                                <option value="nos">Nos</option>
                                <option value="bunch">Bunch</option>
                              </select>
                            </td>
                            <td className="px-3 py-2.5">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="w-28 rounded-xl border border-slate-200 px-2 py-1.5 font-bold outline-none focus:border-amber-400"
                                value={line.cost}
                                onChange={(event) => updateLine(index, { cost: Number(event.target.value) })}
                              />
                            </td>
                            <td className="px-3 py-2.5">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="w-24 rounded-xl border border-slate-200 px-2 py-1.5 font-bold outline-none focus:border-amber-400"
                                value={line.tax}
                                onChange={(event) => updateLine(index, { tax: Number(event.target.value) })}
                              />
                            </td>
                            <td className="px-3 py-2.5">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="w-24 rounded-xl border border-slate-200 px-2 py-1.5 font-bold outline-none focus:border-amber-400"
                                value={line.discount || 0}
                                onChange={(event) => updateLine(index, { discount: Number(event.target.value) })}
                              />
                            </td>
                            <td className="px-3 py-2.5 text-right font-black tabular-nums text-slate-950">{money(lineTotal(line))}</td>
                            <td className="px-3 py-2.5">
                              <button
                                className="flex size-8 items-center justify-center rounded-xl bg-red-50 text-red-600"
                                onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}
                                aria-label={`Remove ${line.itemName}`}
                              >
                                <Trash2 className="size-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-slate-50 p-8 text-center text-sm font-black text-slate-400">
                    Select an item above, confirm its auto-filled unit and price, and click Add Item.
                  </div>
                )}
              </Panel>

              {requiresRevisionReason && (
                <Panel title="Reason for Editing Synced Invoice *" icon={<AlertTriangle className="size-4" />}>
                  <textarea
                    className={cn(inputCls, "min-h-24 resize-y border-amber-300 bg-amber-50/50")}
                    value={form.editReason}
                    onChange={(event) => setForm({ ...form, editReason: event.target.value })}
                    placeholder="Explain why this synced invoice is being changed. This reason is saved in the audit history and sent to Admin and Owner."
                  />
                  <p className="mt-2 text-xs font-semibold text-amber-700">
                    Saving will not change stock immediately. The invoice will move to Re-sync Required and the stock difference must be applied with Sync Again.
                  </p>
                </Panel>
              )}

              <Panel title="Remarks" icon={<BookOpenCheck className="size-4" />}>
                <textarea
                  className={cn(inputCls, "min-h-24 resize-y")}
                  value={form.remarks}
                  onChange={(event) => setForm({ ...form, remarks: event.target.value })}
                  placeholder="Optional invoice notes"
                />
              </Panel>

              {requiresRevisionReason ? (
                <div className={cn(
                  "rounded-3xl p-4 ring-1",
                  stockAdjustments.length
                    ? "bg-amber-50 text-amber-900 ring-amber-200"
                    : "bg-emerald-50 text-emerald-900 ring-emerald-200",
                )}>
                  <div className="flex items-start gap-3">
                    {stockAdjustments.length ? <AlertTriangle className="mt-0.5 size-5 shrink-0" /> : <CheckCircle2 className="mt-0.5 size-5 shrink-0" />}
                    <div>
                      <p className="font-black">
                        {stockAdjustments.length ? "Stock difference waiting for re-sync" : "No stock quantity difference detected"}
                      </p>
                      <p className="mt-1 text-sm font-semibold opacity-80">
                        {stockAdjustments.length
                          ? stockAdjustments.map((adjustment) => `${adjustment.itemName}: ${adjustment.delta > 0 ? "+" : ""}${adjustment.delta}`).join(" · ")
                          : "Price, tax, discount, supplier, invoice number, or remarks changes still require an audited Sync Again confirmation."}
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="flex flex-col gap-3 border-t border-slate-200 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-black uppercase tracking-wide text-slate-400">Invoice Total</p>
                <p className="text-2xl font-black tabular-nums text-slate-950">{money(invoiceTotal)}</p>
                <p className="text-xs font-bold text-slate-500">Before round-off {money(invoiceAmountBeforeRoundOff)} · Round-off {invoiceRoundOff >= 0 ? "+" : ""}{money(invoiceRoundOff)}</p>
                {selectedPurchase && paidFor(selectedPurchase) > 0 && (
                  <p className="text-xs font-bold text-slate-500">Already paid: {money(paidFor(selectedPurchase))}</p>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  className={cn(btnCls, "bg-slate-100 text-slate-700")}
                  onClick={() => !saving && setEditorOpen(false)}
                >
                  Cancel
                </button>
                <button
                  disabled={saving || !lines.length}
                  className={cn(
                    btnCls,
                    "min-w-[180px]",
                    saving || !lines.length
                      ? "cursor-not-allowed bg-slate-200 text-slate-400"
                      : "bg-slate-950 text-white",
                  )}
                  onClick={saveInvoice}
                >
                  <CheckCircle2 className="size-4" />
                  {saving
                    ? "Saving..."
                    : requiresRevisionReason
                      ? "Save Changes & Require Re-sync"
                      : selectedPurchase
                        ? "Update Invoice"
                        : "Save Invoice"}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {viewingPurchase && (
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/60 p-4"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setViewingPurchase(null); }}
        >
          <section className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-600">Purchase Invoice</p>
                <h3 className="text-lg font-black text-slate-950">{viewingPurchase.invoiceNo}</h3>
              </div>
              <button onClick={() => setViewingPurchase(null)} className="rounded-full p-2 hover:bg-slate-100">
                <X className="size-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <div className="grid grid-cols-2 gap-3 rounded-2xl bg-slate-50 p-4 text-sm sm:grid-cols-4">
                <div><p className="text-[10px] font-bold uppercase text-slate-400">Supplier</p><p className="font-black text-slate-900">{viewingPurchase.supplier}</p></div>
                <div><p className="text-[10px] font-bold uppercase text-slate-400">Invoice Date</p><p className="font-black text-slate-900">{fmtDate(viewingPurchase.invoiceDate || viewingPurchase.createdAt)}</p></div>
                <div><p className="text-[10px] font-bold uppercase text-slate-400">Payment</p><p className="font-black text-slate-900 capitalize">{viewingPurchase.paymentMethod || "credit"}</p></div>
                <div><p className="text-[10px] font-bold uppercase text-slate-400">Stock Status</p><p className="font-black text-slate-900">{viewingPurchase.syncStatus ?? "Not Synced"}</p></div>
              </div>

              <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200">
                <table className="w-full min-w-[500px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="p-3">Item</th>
                      <th className="p-3 text-right">Qty</th>
                      <th className="p-3 text-right">Rate</th>
                      <th className="p-3 text-right">Tax</th>
                      <th className="p-3 text-right">Discount</th>
                      <th className="p-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchaseLines(viewingPurchase).map((line, idx) => (
                      <tr key={`${line.itemName}-${idx}`} className="border-t">
                        <td className="p-3 font-bold text-slate-800">{line.itemName}</td>
                        <td className="p-3 text-right tabular-nums">{line.quantity} {line.unit}</td>
                        <td className="p-3 text-right tabular-nums">{money(line.cost)}</td>
                        <td className="p-3 text-right tabular-nums">{money(line.tax || 0)}</td>
                        <td className="p-3 text-right tabular-nums">{money(line.discount || 0)}</td>
                        <td className="p-3 text-right font-black tabular-nums">{money(line.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 space-y-1.5 rounded-2xl bg-slate-50 p-4 text-sm font-bold">
                <div className="flex justify-between"><span className="text-slate-500">Total</span><span className="text-slate-900">{money(viewingPurchase.total)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Paid</span><span className="text-slate-900">{money(paidFor(viewingPurchase))}</span></div>
                <div className="flex justify-between border-t border-slate-200 pt-1.5 text-base"><span className="font-black text-slate-950">Balance</span><span className="font-black text-slate-950">{money(balanceFor(viewingPurchase))}</span></div>
              </div>
              {viewingPurchase.remarks && (
                <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-800">{viewingPurchase.remarks}</p>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
              <button onClick={() => setViewingPurchase(null)} className={cn(btnCls, "bg-slate-100 text-slate-700")}>Close</button>
              <button onClick={() => { setViewingPurchase(null); void openEdit(viewingPurchase); }} className={cn(btnCls, "bg-slate-950 text-white")}>
                <Pencil className="size-3.5" /> Edit This Invoice
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
function PurchaseReturnsTab({
  userName,
  branchStock,
  fetchBranchData,
  dbReports,
  setNotice,
}: {
  userName: string;
  branchStock: any[];
  fetchBranchData: (branch: Branch, force?: boolean, scopes?: BranchDataScope[]) => Promise<void>;
  dbReports: ReturnType<typeof useSnbAdminReports>;
  setNotice: (message: string) => void;
}) {
  type InvoiceItemRow = {
    id: string;
    purchase_invoice_id: string;
    item_name: string;
    quantity: number | string;
    unit: string;
    rate: number | string;
    tax: number | string;
    discount: number | string;
    total_amount: number | string;
    synced_quantity: number | string;
  };
  type ReturnLine = InvoiceItemRow & {
    returnable: number;
    stockAvailable: number;
    returnQuantity: string;
    itemReason: string;
    batchNo: string;
    expiryDate: string;
  };

  const [invoiceId, setInvoiceId] = useState("");
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [returnDate, setReturnDate] = useState(dateInput());
  const [reasonType, setReasonType] = useState("Damaged");
  const [settlementType, setSettlementType] = useState("Credit Note");
  const [creditNoteNo, setCreditNoteNo] = useState("");
  const [referenceNo, setReferenceNo] = useState("");
  const [remarks, setRemarks] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [lines, setLines] = useState<ReturnLine[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const eligibleInvoices = useMemo(() => dbReports.purchaseInvoices
    .filter((invoice) => isSyncedPurchaseStatus(invoice.sync_status))
    .sort((a, b) => {
      const aTime = new Date(a.invoice_date || a.created_at || 0).getTime();
      const bTime = new Date(b.invoice_date || b.created_at || 0).getTime();
      return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
    }), [dbReports.purchaseInvoices]);

  const selectedInvoice = eligibleInvoices.find((invoice) => String(invoice.id) === invoiceId);
  const syncedInvoices = useMemo(() => {
    const query = invoiceSearch.trim().toLowerCase();
    return eligibleInvoices
      .filter((invoice) =>
        !query ||
        String(invoice.invoice_number || "").toLowerCase().includes(query) ||
        String(invoice.supplier_name || "").toLowerCase().includes(query),
      );
  }, [eligibleInvoices, invoiceSearch]);
  const invoiceOptions = selectedInvoice && !syncedInvoices.some((invoice) => invoice.id === selectedInvoice.id)
    ? [selectedInvoice, ...syncedInvoices]
    : syncedInvoices;

  const returnedQtyByItem = useMemo(() => {
    const map = new Map<string, number>();
    dbReports.purchaseReturnItems.forEach((item) => {
      map.set(item.purchase_invoice_item_id, (map.get(item.purchase_invoice_item_id) || 0) + asNumber(item.quantity));
    });
    return map;
  }, [dbReports.purchaseReturnItems]);

  useEffect(() => {
    if (!invoiceId) {
      setLines([]);
      return;
    }
    let cancelled = false;
    const load = async () => {
      setLoadingItems(true);
      setError("");
      const { data, error: queryError } = await supabase
        .from("snb_purchase_invoice_items")
        .select("id, purchase_invoice_id, item_name, quantity, unit, rate, tax, discount, total_amount, synced_quantity")
        .eq("purchase_invoice_id", invoiceId)
        .order("item_name", { ascending: true });
      if (cancelled) return;
      setLoadingItems(false);
      if (queryError) {
        setLines([]);
        setError(`Unable to load invoice items: ${queryError.message}`);
        return;
      }
      const next = ((data || []) as InvoiceItemRow[]).map((item) => {
        const stockRow = branchStock.find((stock) => normal(stock.itemName) === normal(item.item_name));
        const returnable = Math.max(0, asNumber(item.synced_quantity) - (returnedQtyByItem.get(item.id) || 0));
        return {
          ...item,
          returnable,
          stockAvailable: asNumber(stockRow?.quantity),
          returnQuantity: "",
          itemReason: "",
          batchNo: "",
          expiryDate: "",
        };
      });
      setLines(next);
    };
    void load();
    return () => { cancelled = true; };
  }, [invoiceId, branchStock, returnedQtyByItem]);

  const selectedLines = lines.filter((line) => asNumber(line.returnQuantity) > 0);
  const lineValue = (line: ReturnLine) => {
    const quantity = asNumber(line.returnQuantity);
    const originalQty = asNumber(line.quantity);
    const ratio = originalQty > 0 ? quantity / originalQty : 0;
    return Math.max(0, quantity * asNumber(line.rate) + asNumber(line.tax) * ratio - asNumber(line.discount) * ratio);
  };
  const totalQuantity = selectedLines.reduce((sum, line) => sum + asNumber(line.returnQuantity), 0);
  const estimatedTotal = selectedLines.reduce((sum, line) => sum + lineValue(line), 0);

  const updateLine = (id: string, patch: Partial<ReturnLine>) => {
    setLines((current) => current.map((line) => line.id === id ? { ...line, ...patch } : line));
    setError("");
  };

  const clearForm = () => {
    setInvoiceId("");
    setReturnDate(dateInput());
    setReasonType("Damaged");
    setSettlementType("Credit Note");
    setCreditNoteNo("");
    setReferenceNo("");
    setRemarks("");
    setConfirmed(false);
    setLines([]);
    setError("");
  };

  const submitReturn = async () => {
    setError("");
    if (!selectedInvoice) return setError("Select a synced purchase invoice.");
    if (!returnDate) return setError("Return date is required.");
    if (returnDate > dateInput()) return setError("Return date cannot be in the future.");
    if (!selectedLines.length) return setError("Enter a return quantity for at least one item.");
    if (remarks.trim().length < 5) return setError("Enter clear return remarks with at least 5 characters.");
    if (settlementType === "Credit Note" && !creditNoteNo.trim()) return setError("Credit note number is mandatory for a credit-note return.");
    if (["Cash Refund", "Bank Refund"].includes(settlementType) && !referenceNo.trim()) return setError("Refund reference number is mandatory.");
    for (const line of selectedLines) {
      const qty = asNumber(line.returnQuantity);
      if (qty <= 0) return setError(`Enter a valid return quantity for ${line.item_name}.`);
      if (qty > line.returnable + 0.0001) return setError(`${line.item_name} can return only ${line.returnable} ${line.unit}.`);
      if (qty > line.stockAvailable + 0.0001) return setError(`${line.item_name} has only ${line.stockAvailable} ${line.unit} in live SNB stock.`);
      // AUDIT FIX (2026-09-02): pcs/nos items must stay whole numbers —
      // unlike the Stock Audit save flow, this had no unit-aware check, so
      // a fractional return quantity could deduct live stock and adjust the
      // supplier payable off a decimal piece count.
      if (/pcs|nos/i.test(line.unit || '') && !Number.isInteger(qty)) return setError(`${line.item_name} is tracked in pieces — return quantity must be a whole number.`);
      if (line.itemReason.trim().length < 3) return setError(`Enter damage/quality details for ${line.item_name}.`);
      if (reasonType === "Expired" && !line.expiryDate) return setError(`Expiry date is required for ${line.item_name}.`);
    }
    if (!confirmed) return setError("Confirm that the returned items were physically verified and removed from usable stock.");
    if (!window.confirm(`Post purchase return for ${selectedInvoice.invoice_number}? ${totalQuantity.toFixed(3)} item units will be deducted from SNB stock.`)) return;

    setSaving(true);
    const { data, error: rpcError } = await supabase.rpc("create_snb_purchase_return_secure", {
      p_purchase_invoice_id: selectedInvoice.id,
      p_return_date: returnDate,
      p_reason_type: reasonType,
      p_settlement_type: settlementType,
      p_credit_note_no: creditNoteNo.trim() || null,
      p_reference_no: referenceNo.trim() || null,
      p_remarks: remarks.trim(),
      p_items: selectedLines.map((line) => ({
        purchase_invoice_item_id: line.id,
        quantity: asNumber(line.returnQuantity),
        item_reason: line.itemReason.trim(),
        batch_no: line.batchNo.trim() || null,
        expiry_date: line.expiryDate || null,
      })),
    });
    setSaving(false);
    if (rpcError) {
      setError(`Purchase return failed: ${rpcError.message}`);
      return;
    }
    const result = (data || {}) as Record<string, unknown>;
    await Promise.all([fetchBranchData(BRANCH, false, ['stock']), dbReports.refresh()]); // EGRESS FIX: purchase return only touches stock
    setNotice(`${String(result.returnNo || "Purchase return")} posted by ${userName}. Damaged stock was deducted${asNumber(result.financialAdjustment) > 0 ? " and supplier payable was adjusted" : " without changing supplier payable"}.`);
    clearForm();
  };

  const historyRows = dbReports.purchaseReturns.map((entry) => {
    const items = dbReports.purchaseReturnItems.filter((item) => item.purchase_return_id === entry.id);
    return {
      entry,
      items,
      summary: items.map((item) => `${item.item_name} ${asNumber(item.quantity)} ${item.unit}`).join(", "),
    };
  });

  const printReturn = (entry: (typeof historyRows)[number]) => {
    printHtml(
      `Purchase Return ${entry.entry.return_no}`,
      `<div class="stamp">PURCHASE RETURN</div>
       <div class="section"><div class="row"><span>Return No</span><b>${entry.entry.return_no}</b></div><div class="row"><span>Date</span><b>${entry.entry.return_date}</b></div><div class="row"><span>Supplier</span><b>${entry.entry.supplier_name}</b></div><div class="row"><span>Invoice</span><b>${entry.entry.invoice_number}</b></div><div class="row"><span>Reason</span><b>${entry.entry.reason_type}</b></div><div class="row"><span>Settlement</span><b>${entry.entry.settlement_type}</b></div><div class="row"><span>Credit / Reference</span><b>${entry.entry.credit_note_no || entry.entry.reference_no || "-"}</b></div></div>
       <table><thead><tr><th>Item</th><th>Qty</th><th>Unit</th><th>Damage / Return Details</th><th>Stock Before</th><th>Stock After</th><th>Value</th></tr></thead><tbody>${entry.items.map((item) => `<tr><td>${item.item_name}</td><td>${asNumber(item.quantity)}</td><td>${item.unit}</td><td>${item.item_reason}${item.batch_no ? `<br/>Batch: ${item.batch_no}` : ""}</td><td>${asNumber(item.stock_before)}</td><td>${asNumber(item.stock_after)}</td><td>${money(asNumber(item.line_total))}</td></tr>`).join("")}</tbody></table>
       <div class="section"><div class="row"><span>Total Return Value</span><b>${money(asNumber(entry.entry.total_amount))}</b></div><div class="row"><span>Remarks</span><b>${entry.entry.remarks}</b></div><div class="row"><span>Entered By</span><b>${entry.entry.entered_by}</b></div></div>`,
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Purchase Returns" value={dbReports.purchaseReturns.length} icon={<RotateCcw className="size-5" />} tone="amber" />
        <Kpi label="Returned Quantity" value={dbReports.purchaseReturnItems.reduce((sum, item) => sum + asNumber(item.quantity), 0).toFixed(3)} icon={<Package className="size-5" />} tone="red" />
        <Kpi label="Return Value" value={money(dbReports.purchaseReturns.reduce((sum, entry) => sum + asNumber(entry.total_amount), 0))} icon={<IndianRupee className="size-5" />} tone="purple" />
        <Kpi label="Synced Invoices" value={eligibleInvoices.length} sub={`${syncedInvoices.length} match current search`} icon={<CheckCircle2 className="size-5" />} tone="green" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
        <Panel title="Purchase Return Details" icon={<RotateCcw className="size-4" />}>
          <div className="space-y-3">
            <div className="rounded-2xl bg-amber-50 p-3 text-sm font-bold text-amber-900 ring-1 ring-amber-100">
              Posting a return permanently removes the selected damaged quantity from live SNB stock and reduces the supplier payable balance.
            </div>
            <Field label="Find Invoice">
              <input className={inputCls} value={invoiceSearch} onChange={(event) => setInvoiceSearch(event.target.value)} placeholder="Search invoice or supplier" />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600 ring-1 ring-slate-200">
              <span>{dbReports.loading ? "Loading purchase invoices…" : `${eligibleInvoices.length} stock-synced invoice(s) available`}</span>
              <button type="button" className={cn(btnCls, "bg-white px-3 py-1.5 text-slate-700 ring-1 ring-slate-200")} onClick={() => void dbReports.refresh()} disabled={dbReports.loading}>
                <RefreshCcw className={cn("size-3.5", dbReports.loading && "animate-spin")} /> Refresh
              </button>
            </div>
            {!dbReports.loading && eligibleInvoices.length === 0 && (
              <div className="rounded-2xl bg-amber-50 p-3 text-sm font-bold text-amber-900 ring-1 ring-amber-100">
                {dbReports.purchaseInvoices.length > 0
                  ? "Purchase invoices exist, but none are stock-synced yet. Sync an invoice in Purchase Invoices before creating its return."
                  : "No purchase invoices were returned by the database. Apply the latest SNB workflow migration, then refresh this screen."}
              </div>
            )}
            {!dbReports.loading && invoiceSearch.trim() && syncedInvoices.length === 0 && eligibleInvoices.length > 0 && (
              <div className="rounded-2xl bg-slate-50 p-3 text-sm font-bold text-slate-600 ring-1 ring-slate-200">No synced invoice matches “{invoiceSearch.trim()}”.</div>
            )}
            <Field label="Synced Purchase Invoice *">
              <select className={inputCls} value={invoiceId} onChange={(event) => { setInvoiceId(event.target.value); setError(""); }}>
                <option value="">Select invoice</option>
                {invoiceOptions.map((invoice) => (
                  <option key={invoice.id} value={invoice.id}>{invoice.invoice_number} · {invoice.supplier_name} · {invoice.invoice_date}</option>
                ))}
              </select>
            </Field>
            {selectedInvoice && (
              <div className="rounded-2xl bg-slate-50 p-3 text-sm font-bold text-slate-700 ring-1 ring-slate-200">
                <div className="flex justify-between gap-3"><span>Supplier</span><b>{selectedInvoice.supplier_name}</b></div>
                <div className="mt-1 flex justify-between gap-3"><span>Invoice total</span><b>{money(asNumber(selectedInvoice.total_amount))}</b></div>
                <div className="mt-1 flex justify-between gap-3"><span>Supplier adjustments</span><b>{money(asNumber(selectedInvoice.return_amount))}</b></div>
                <div className="mt-1 flex justify-between gap-3"><span>Current payable</span><b className="text-amber-700">{money(asNumber(selectedInvoice.balance_amount))}</b></div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Return Date *"><input type="date" max={dateInput()} className={inputCls} value={returnDate} onChange={(event) => setReturnDate(event.target.value)} /></Field>
              <Field label="Reason Type *"><select className={inputCls} value={reasonType} onChange={(event) => setReasonType(event.target.value)}><option>Damaged</option><option>Expired</option><option>Quality Issue</option><option>Short Received</option><option>Wrong Item</option><option>Other</option></select></Field>
            </div>
            <Field label="Supplier Settlement *"><select className={inputCls} value={settlementType} onChange={(event) => setSettlementType(event.target.value)}><option>Credit Note</option><option>Replacement</option><option>Cash Refund</option><option>Bank Refund</option><option>Pending</option></select></Field>
            {settlementType === "Credit Note" && <Field label="Credit Note Number *"><input className={inputCls} value={creditNoteNo} onChange={(event) => setCreditNoteNo(event.target.value)} /></Field>}
            <Field label={["Cash Refund", "Bank Refund"].includes(settlementType) ? "Refund Reference *" : "Reference Number"}><input className={inputCls} value={referenceNo} onChange={(event) => setReferenceNo(event.target.value)} placeholder="Supplier reference, LR number, refund transaction…" /></Field>
            <Field label="Mandatory Remarks *"><textarea className={cn(inputCls, "min-h-24")} value={remarks} onChange={(event) => setRemarks(event.target.value)} placeholder="Explain the damage, supplier communication and return handling." /></Field>
            <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
              <input type="checkbox" className="mt-1 size-4" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
              <span className="text-sm font-bold text-slate-700">I physically verified these items and confirm they must be removed from usable SNB stock.</span>
            </label>
            {error && <p className="rounded-2xl bg-red-50 p-3 text-sm font-black text-red-700 ring-1 ring-red-100">{error}</p>}
            <button disabled={saving || loadingItems} onClick={submitReturn} className={cn(btnCls, "w-full bg-slate-950 text-white disabled:cursor-not-allowed disabled:opacity-50")}>
              {saving ? <RefreshCcw className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
              {saving ? "Posting Return…" : `Post Return · ${money(estimatedTotal)}`}
            </button>
          </div>
        </Panel>

        <Panel title="Damaged / Return Items" icon={<Package className="size-4" />}>
          {loadingItems ? (
            <div className="flex min-h-64 items-center justify-center"><RefreshCcw className="size-6 animate-spin text-slate-400" /></div>
          ) : !invoiceId ? (
            <div className="rounded-3xl bg-slate-50 p-10 text-center font-black text-slate-400">Select a synced purchase invoice to load its items.</div>
          ) : !lines.length ? (
            <div className="rounded-3xl bg-red-50 p-10 text-center font-black text-red-600">No returnable invoice items were found.</div>
          ) : (
            <div className="space-y-3">
              {lines.map((line) => {
                const qty = asNumber(line.returnQuantity);
                const invalid = qty > line.returnable || qty > line.stockAvailable;
                return (
                  <div key={line.id} className={cn("rounded-3xl border p-4", qty > 0 ? "border-orange-200 bg-orange-50/40" : "border-slate-200 bg-white")}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div><p className="font-black text-slate-950">{line.item_name}</p><p className="text-xs font-bold text-slate-500">Purchased {asNumber(line.quantity)} {line.unit} · Returnable {line.returnable} · Live stock {line.stockAvailable}</p></div>
                      <p className="font-black text-slate-950">{money(lineValue(line))}</p>
                    </div>
                    <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                      <Field label="Return Qty *"><input type="number" min="0" max={Math.min(line.returnable, line.stockAvailable)} step="0.001" className={cn(inputCls, invalid && "border-red-400 bg-red-50")} value={line.returnQuantity} onChange={(event) => updateLine(line.id, { returnQuantity: event.target.value })} /></Field>
                      <Field label="Damage / Item Details *"><input className={inputCls} value={line.itemReason} onChange={(event) => updateLine(line.id, { itemReason: event.target.value })} placeholder="Broken pack, leakage, fungus…" /></Field>
                      <Field label="Batch Number"><input className={inputCls} value={line.batchNo} onChange={(event) => updateLine(line.id, { batchNo: event.target.value })} /></Field>
                      <Field label={reasonType === "Expired" ? "Expiry Date *" : "Expiry Date"}><input type="date" className={inputCls} value={line.expiryDate} onChange={(event) => updateLine(line.id, { expiryDate: event.target.value })} /></Field>
                    </div>
                    {invalid && <p className="mt-2 text-xs font-black text-red-600">Quantity cannot exceed both returnable invoice quantity and current live stock.</p>}
                  </div>
                );
              })}
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl bg-slate-950 p-4 text-white"><p className="text-[10px] font-black uppercase text-white/60">Selected Items</p><p className="mt-1 text-2xl font-black">{selectedLines.length}</p></div>
                <div className="rounded-2xl bg-slate-950 p-4 text-white"><p className="text-[10px] font-black uppercase text-white/60">Return Quantity</p><p className="mt-1 text-2xl font-black">{totalQuantity.toFixed(3)}</p></div>
                <div className="rounded-2xl bg-orange-500 p-4 text-white"><p className="text-[10px] font-black uppercase text-white/70">Estimated Value</p><p className="mt-1 text-2xl font-black">{money(estimatedTotal)}</p></div>
              </div>
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title="Purchase Return History"
        icon={<History className="size-4" />}
        action={<button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => csvDownload("SNB_Purchase_Returns.xls", historyRows.map(({ entry, summary }) => ({ ReturnNo: entry.return_no, Date: entry.return_date, Supplier: entry.supplier_name, Invoice: entry.invoice_number, Items: summary, Reason: entry.reason_type, Settlement: entry.settlement_type, CreditNote: entry.credit_note_no || "", Reference: entry.reference_no || "", Total: asNumber(entry.total_amount), EnteredBy: entry.entered_by, Remarks: entry.remarks })))}><Download className="size-4" /> Excel</button>}
      >
        <DataTable
          headers={["Return No", "Date", "Supplier", "Invoice", "Items", "Reason", "Settlement", "Value", "Entered By", "Action"]}
          rows={historyRows.map((row) => [row.entry.return_no, row.entry.return_date, row.entry.supplier_name, row.entry.invoice_number, row.summary || "-", row.entry.reason_type, row.entry.settlement_type, money(asNumber(row.entry.total_amount)), row.entry.entered_by, <button key="print" className={cn(btnCls, "bg-slate-100 text-slate-700")} onClick={() => printReturn(row)}><Printer className="size-4" /> Print</button>])}
          empty="No purchase returns found for the selected date range."
        />
      </Panel>
    </div>
  );
}

function SupplierPaymentsTab({
  userName,
  dbReports,
  setNotice,
}: {
  userName: string;
  dbReports: ReturnType<typeof useSnbAdminReports>;
  setNotice: (message: string) => void;
}) {
  const [supplier, setSupplier] = useState("");
  const [supplierSearch, setSupplierSearch] = useState("");
  const [search, setSearch] = useState("");
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<"cash" | "upi" | "card" | "bank" | "cheque">("cash");
  const [reference, setReference] = useState("");
  const [chequeNo, setChequeNo] = useState("");
  const [chequeDate, setChequeDate] = useState(dateInput());
  const [chequeBank, setChequeBank] = useState("");
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const pendingRows = useMemo(() => dbReports.supplierOutstanding
    .filter((row) => asNumber(row.balance_amount) > 0.0001 && String(row.supplier_name || "").trim())
    .sort((a, b) => {
      const aTime = new Date(a.invoice_date || a.created_at || 0).getTime();
      const bTime = new Date(b.invoice_date || b.created_at || 0).getTime();
      return (Number.isFinite(aTime) ? aTime : 0) - (Number.isFinite(bTime) ? bTime : 0);
    }), [dbReports.supplierOutstanding]);
  const suppliers = useMemo(() => {
    const names = new Map<string, string>();
    pendingRows.forEach((row) => {
      const displayName = String(row.supplier_name || "").trim();
      const key = normal(displayName);
      if (key && !names.has(key)) names.set(key, displayName);
    });
    return Array.from(names.values()).sort((a, b) => a.localeCompare(b));
  }, [pendingRows]);
  const visibleSuppliers = useMemo(() => {
    const query = normal(supplierSearch);
    const filtered = query ? suppliers.filter((name) => normal(name).includes(query)) : suppliers;
    return supplier && !filtered.some((name) => normal(name) === normal(supplier))
      ? [supplier, ...filtered]
      : filtered;
  }, [supplier, supplierSearch, suppliers]);
  const allSupplierRows = pendingRows.filter((row) => normal(String(row.supplier_name || "")) === normal(supplier));
  const invoiceQuery = search.trim().toLowerCase();
  const supplierRows = allSupplierRows.filter((row) =>
    !invoiceQuery ||
    String(row.invoice_number || "").toLowerCase().includes(invoiceQuery) ||
    String(row.invoice_date || "").toLowerCase().includes(invoiceQuery),
  );
  const allocationRows = allSupplierRows
    .map((row) => ({ row, amount: asNumber(allocations[row.purchase_invoice_id]) }))
    .filter(({ amount }) => amount > 0);
  const total = allocationRows.reduce((sum, entry) => sum + entry.amount, 0);

  useEffect(() => {
    if (supplier && !suppliers.some((name) => normal(name) === normal(supplier))) {
      setSupplier("");
      setAllocations({});
    }
  }, [supplier, suppliers]);

  const selectAllDue = () => {
    const next: Record<string, string> = {};
    allSupplierRows.forEach((row) => { next[row.purchase_invoice_id] = String(asNumber(row.balance_amount)); });
    setAllocations(next);
    setError("");
  };

  const clearAllocations = () => {
    setAllocations({});
    setError("");
  };

  const save = async () => {
    setError("");
    if (!supplier) return setError("Select a supplier.");
    if (!allocationRows.length) return setError("Enter a payment amount against at least one invoice.");
    for (const { row, amount } of allocationRows) {
      if (amount <= 0 || amount > asNumber(row.balance_amount) + 0.001) {
        return setError(`Allocation for ${row.invoice_number} cannot exceed ${money(asNumber(row.balance_amount))}.`);
      }
    }
    if (mode !== "cash" && mode !== "cheque" && !reference.trim()) return setError(`${mode.toUpperCase()} reference number is mandatory.`);
    if (mode === "cheque" && (!chequeNo.trim() || !chequeDate || !chequeBank.trim())) return setError("Cheque number, cheque date and bank are mandatory.");
    if (remarks.trim().length < 3) return setError("Enter payment remarks.");
    const paymentReference = mode === "cheque"
      ? `${chequeNo.trim()} | ${chequeDate} | ${chequeBank.trim()}`
      : reference.trim();
    if (!window.confirm(`Post ${money(total)} to ${supplier} across ${allocationRows.length} invoice(s)?`)) return;

    setSaving(true);
    const { data, error: rpcError } = await supabase.rpc("post_snb_supplier_payment_batch", {
      p_supplier_name: supplier,
      p_allocations: allocationRows.map(({ row, amount }) => ({ invoice_id: row.purchase_invoice_id, amount })),
      p_payment_method: mode,
      p_reference_no: paymentReference || null,
      p_remarks: remarks.trim(),
    });
    setSaving(false);
    if (rpcError) {
      setError(`Supplier payment failed: ${rpcError.message}`);
      return;
    }
    const result = (data || {}) as Record<string, unknown>;
    await dbReports.refresh();
    setNotice(`Supplier payment batch ${String(result.batchId || "")} saved by ${userName}: ${money(total)} to ${supplier}.`);
    setAllocations({});
    setReference("");
    setChequeNo("");
    setChequeDate(dateInput());
    setChequeBank("");
    setRemarks("");
  };

  const paymentRows = dbReports.supplierPayments;
  const paymentBatches = useMemo(() => {
    const invoiceNumbers = new Map(dbReports.purchaseInvoices.map((invoice) => [invoice.id, invoice.invoice_number]));
    const batches = new Map<string, {
      id: string;
      supplierName: string;
      paymentDate: string;
      amount: number;
      paymentMethod: string;
      referenceNo: string;
      remarks: string;
      paidBy: string;
      allocations: Array<{ label: string; amount: number }>;
    }>();
    paymentRows.forEach((payment) => {
      const batchId = payment.payment_batch_id || payment.id;
      const existing = batches.get(batchId) || {
        id: batchId,
        supplierName: payment.supplier_name,
        paymentDate: payment.payment_date,
        amount: 0,
        paymentMethod: payment.payment_method,
        referenceNo: payment.reference_no || "",
        remarks: payment.remarks || "",
        paidBy: payment.paid_by || "-",
        allocations: [],
      };
      const allocationAmount = asNumber(payment.amount);
      existing.amount += allocationAmount;
      existing.allocations.push({
        label: payment.purchase_invoice_id
          ? invoiceNumbers.get(payment.purchase_invoice_id) || payment.purchase_invoice_id
          : "Unallocated payment",
        amount: allocationAmount,
      });
      batches.set(batchId, existing);
    });
    return Array.from(batches.values()).sort((a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime());
  }, [dbReports.purchaseInvoices, paymentRows]);

  const printSupplierPayment = (batch: (typeof paymentBatches)[number]) => {
    printAccountingVoucher({
      voucherType: "Supplier Payment Voucher",
      voucherNo: batch.id,
      voucherDate: fmtDate(batch.paymentDate),
      createdAt: batch.paymentDate,
      debitAccount: `Supplier - ${batch.supplierName}`,
      creditAccount: `${batch.paymentMethod.toUpperCase()} Account`,
      amount: batch.amount,
      paymentMode: batch.paymentMethod,
      narration: batch.remarks,
      reference: batch.referenceNo || batch.id,
      createdBy: batch.paidBy,
      allocationLines: batch.allocations,
    });
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Outstanding Suppliers" value={suppliers.length} icon={<Truck className="size-5" />} tone="amber" />
        <Kpi label="Pending Invoices" value={pendingRows.length} icon={<Receipt className="size-5" />} tone="red" />
        <Kpi label="Total Outstanding" value={money(pendingRows.reduce((sum, row) => sum + asNumber(row.balance_amount), 0))} icon={<IndianRupee className="size-5" />} tone="purple" />
        <Kpi label="Selected Payment" value={money(total)} sub={`${allocationRows.length} invoice allocation(s)`} icon={<WalletCards className="size-5" />} tone="green" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[430px_minmax(0,1fr)]">
        <Panel title="Supplier Payment Batch" icon={<WalletCards className="size-4" />}>
          <div className="space-y-3">
            <div className="rounded-2xl bg-blue-50 p-3 text-sm font-bold text-blue-800 ring-1 ring-blue-100">
              Select one supplier and distribute a single payment across any number of pending invoices. The server prevents overpayment and records one auditable batch.
            </div>
            <Field label="Find Supplier">
              <input className={inputCls} value={supplierSearch} onChange={(event) => setSupplierSearch(event.target.value)} placeholder="Search supplier name" />
            </Field>
            <Field label="Supplier *">
              <select className={inputCls} value={supplier} onChange={(event) => { setSupplier(event.target.value); setAllocations({}); setError(""); }}>
                <option value="">Select supplier</option>
                {visibleSuppliers.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600 ring-1 ring-slate-200">
              <span>{dbReports.loading ? "Loading supplier balances…" : `${suppliers.length} supplier(s) with pending balances`}</span>
              <button type="button" className={cn(btnCls, "bg-white px-3 py-1.5 text-slate-700 ring-1 ring-slate-200")} onClick={() => void dbReports.refresh()} disabled={dbReports.loading}>
                <RefreshCcw className={cn("size-3.5", dbReports.loading && "animate-spin")} /> Refresh
              </button>
            </div>
            {!dbReports.loading && suppliers.length === 0 && (
              <div className="rounded-2xl bg-amber-50 p-3 text-sm font-bold text-amber-900 ring-1 ring-amber-100">
                {dbReports.purchaseInvoices.length > 0
                  ? "All loaded purchase invoices are fully paid, or their balance values are zero."
                  : "No supplier invoices were returned by the database. Apply the latest SNB workflow migration, then refresh this screen."}
              </div>
            )}
            {!dbReports.loading && supplierSearch.trim() && visibleSuppliers.length === 0 && suppliers.length > 0 && (
              <div className="rounded-2xl bg-slate-50 p-3 text-sm font-bold text-slate-600 ring-1 ring-slate-200">No supplier matches “{supplierSearch.trim()}”.</div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Payment Mode *"><select className={inputCls} value={mode} onChange={(event) => { setMode(event.target.value as typeof mode); setError(""); }}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank Transfer</option><option value="cheque">Cheque</option></select></Field>
              <Field label="Batch Total"><div className="flex min-h-11 items-center rounded-xl bg-slate-950 px-3 font-black text-white">{money(total)}</div></Field>
            </div>
            {mode === "cheque" ? (
              <div className="space-y-3 rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
                <Field label="Cheque Number *"><input className={inputCls} value={chequeNo} onChange={(event) => setChequeNo(event.target.value)} /></Field>
                <div className="grid grid-cols-2 gap-3"><Field label="Cheque Date *"><input type="date" className={inputCls} value={chequeDate} onChange={(event) => setChequeDate(event.target.value)} /></Field><Field label="Bank *"><input className={inputCls} value={chequeBank} onChange={(event) => setChequeBank(event.target.value)} /></Field></div>
              </div>
            ) : (
              <Field label={mode === "cash" ? "Reference (optional)" : `${mode.toUpperCase()} Reference *`}><input className={inputCls} value={reference} onChange={(event) => setReference(event.target.value)} /></Field>
            )}
            <Field label="Remarks *"><textarea className={cn(inputCls, "min-h-20")} value={remarks} onChange={(event) => setRemarks(event.target.value)} placeholder="Purpose, approval or payment notes" /></Field>
            {error && <p className="rounded-2xl bg-red-50 p-3 text-sm font-black text-red-700 ring-1 ring-red-100">{error}</p>}
            <button disabled={saving || total <= 0} onClick={save} className={cn(btnCls, "w-full bg-slate-950 text-white disabled:cursor-not-allowed disabled:opacity-50")}>
              {saving ? <RefreshCcw className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
              {saving ? "Posting Batch…" : `Post ${money(total)}`}
            </button>
          </div>
        </Panel>

        <Panel
          title="Allocate Pending Invoices"
          icon={<Receipt className="size-4" />}
          action={<div className="flex gap-2"><button disabled={!allSupplierRows.length} className={cn(btnCls, "bg-emerald-50 text-emerald-700 disabled:opacity-40")} onClick={selectAllDue}>Pay All Due</button><button disabled={!Object.keys(allocations).length} className={cn(btnCls, "bg-slate-100 text-slate-700 disabled:opacity-40")} onClick={clearAllocations}>Clear</button></div>}
        >
          <div className="mb-3"><input className={inputCls} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search invoice number or date" /></div>
          {!supplier ? (
            <div className="rounded-3xl bg-slate-50 p-10 text-center font-black text-slate-400">Select a supplier to view pending invoices.</div>
          ) : !allSupplierRows.length ? (
            <div className="rounded-3xl bg-emerald-50 p-10 text-center font-black text-emerald-700">No outstanding invoices for this supplier.</div>
          ) : !supplierRows.length ? (
            <div className="rounded-3xl bg-slate-50 p-10 text-center font-black text-slate-500">No pending invoice matches the current search.</div>
          ) : (
            <div className="space-y-2">
              {supplierRows.map((row) => {
                const amount = allocations[row.purchase_invoice_id] || "";
                const invalid = asNumber(amount) > asNumber(row.balance_amount);
                return (
                  <div key={row.purchase_invoice_id} className={cn("grid gap-3 rounded-2xl border p-3 md:grid-cols-[minmax(0,1fr)_140px]", asNumber(amount) > 0 ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200 bg-white")}>
                    <div><div className="flex flex-wrap items-center gap-2"><p className="font-black text-slate-950">{row.invoice_number}</p><StatusBadge tone={row.sync_status === "Synced" ? "green" : "amber"}>{row.sync_status || "-"}</StatusBadge></div><p className="mt-1 text-xs font-bold text-slate-500">Invoice {row.invoice_date || "-"} · Total {money(asNumber(row.total_amount))} · Paid {money(asNumber(row.paid_amount))}</p><p className="mt-1 font-black text-red-600">Due {money(asNumber(row.balance_amount))}</p></div>
                    <Field label="Pay Amount"><input type="number" min="0" max={asNumber(row.balance_amount)} step="0.01" className={cn(inputCls, invalid && "border-red-400 bg-red-50")} value={amount} onChange={(event) => setAllocations((current) => ({ ...current, [row.purchase_invoice_id]: event.target.value }))} /></Field>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Supplier Payment History" icon={<History className="size-4" />} action={<button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => csvDownload("SNB_Supplier_Payments.xls", paymentRows.map((payment) => ({ Date: payment.payment_date, Supplier: payment.supplier_name, InvoiceId: payment.purchase_invoice_id || "", Amount: asNumber(payment.amount), Mode: payment.payment_method, Reference: payment.reference_no || "", BatchId: payment.payment_batch_id || "", BatchTotal: asNumber(payment.batch_total), PaidBy: payment.paid_by || "", Remarks: payment.remarks || "" })))}><Download className="size-4" /> Excel</button>}>
        <DataTable headers={["Date", "Supplier", "Invoices", "Batch Amount", "Mode", "Reference", "Paid By", "Remarks", "Action"]} rows={paymentBatches.map((batch) => [fmtDateTime(batch.paymentDate), batch.supplierName, batch.allocations.map((allocation) => allocation.label).join(", ") || "-", money(batch.amount), batch.paymentMethod.toUpperCase(), batch.referenceNo || "-", batch.paidBy, batch.remarks || "-", <button key={`print-${batch.id}`} className={cn(btnCls, "bg-slate-100 px-3 py-1.5 text-slate-700")} onClick={() => printSupplierPayment(batch)}><Printer className="size-4" /> Print</button>])} empty="No supplier payments found for the selected date range." />
      </Panel>
    </div>
  );
}

function BankDepositsTab({ userName }: { userName: string }) {
  const { bankDeposits, addBankDeposit, updateBankDeposit, expenses } = useBranchOpsStore();
  const { currentUser } = useAuthStore();
  const { refresh: refreshOps } = useOpsStoreRefresh();

  // Authoritative all-time source: every closed/open counter session ever
  // recorded for this branch (no date filter). This is the same source
  // the Overview tab's Rupee Source Breakdown uses, so the numbers here
  // line up with the rest of the app.
  const allTimeReports = useSnbCashSummary(BRANCH);
  const [depositsRefreshing, setDepositsRefreshing] = useState(false);
  const refreshDeposits = async () => {
    setDepositsRefreshing(true);
    try {
      await Promise.all([allTimeReports.refresh(), refreshOps()]);
    } finally {
      setDepositsRefreshing(false);
    }
  };
  const sessions = useMemo(
    () => allTimeReports.counterSessions.filter((row: any) => !row.branch || row.branch === BRANCH),
    [allTimeReports.counterSessions],
  );
  const sessionsSorted = useMemo(
    () => [...sessions].sort((a: any, b: any) => String(a.business_date).localeCompare(String(b.business_date))),
    [sessions],
  );
  const cashSalesTotal = sessions.reduce((sum: number, r: any) => sum + asNumber(r.cash_sales), 0);
  const upiBalance = sessions.reduce((sum: number, r: any) => sum + asNumber(r.upi_sales), 0);
  const cardBalance = sessions.reduce((sum: number, r: any) => sum + asNumber(r.card_sales), 0);
  // The counter-session "expenses" column is not reliably populated, so use
  // the actual logged expense entries (branch-wide, all time) instead -
  // this matches the Expenses breakdown table shown to the user.
  const expensesTotal = expenses.filter((e) => e.branch === BRANCH).reduce((sum, e) => sum + e.amount, 0);
  // AUDIT FIX (2026-09-02): cash-balance reconciliation below must only
  // subtract expenses actually paid from the physical till — see the
  // matching fix + comment in CurrentCashTab above.
  const cashExpensesTotal = expenses.filter((e) => e.branch === BRANCH && e.mode === "cash").reduce((sum, e) => sum + e.amount, 0);
  const supplierPaymentsTotal = sessions.reduce((sum: number, r: any) => sum + asNumber(r.supplier_payments), 0);

  const depositRows = useMemo(
    () =>
      bankDeposits
        .filter((d) => d.branch === BRANCH)
        .slice()
        .sort(
          (a, b) =>
            new Date(a.createdAt || a.depositDate).getTime() -
            new Date(b.createdAt || b.depositDate).getTime(),
        ),
    [bankDeposits],
  );
  const bankBalance = depositRows.reduce((sum, d) => sum + d.amount, 0);

  // Cash balance = all cash sales collected, minus expenses paid from the
  // till, minus supplier payments paid from the till, minus everything
  // already deposited to the owner. This is an operating estimate, not a
  // penny-perfect audit figure.
  const cashBalance = cashSalesTotal - cashExpensesTotal - bankBalance;

  const expensesSorted = useMemo(
    () => expenses.filter((e) => e.branch === BRANCH).slice().sort((a, b) => a.expenseDate.localeCompare(b.expenseDate)),
    [expenses],
  );
  const cumulativeCashPositionAsOf = (dateStr: string) => {
    let cash = 0;
    for (const r of sessionsSorted) {
      if (String(r.business_date) > dateStr) break;
      cash += asNumber(r.cash_sales);
    }
    for (const e of expensesSorted) {
      if (e.expenseDate > dateStr) break;
      cash -= e.amount;
    }
    return cash;
  };

  // Enrich each deposit with: running total deposited so far, and the
  // cash-in-hand right after that deposit (cash collected minus expenses
  // and supplier payments up to that date, minus deposits up to and
  // including this one).
  let cumulativeDeposited = 0;
  const enrichedDeposits = depositRows.map((d) => {
    cumulativeDeposited += d.amount;
    const cashAfter = cumulativeCashPositionAsOf(d.depositDate) - cumulativeDeposited;
    return { ...d, cumulativeDeposited, cashAfter };
  });
  const rows = [...enrichedDeposits].reverse(); // newest first for display

  const printDetailReport = () => {
    const body = `
      <h1>Bank Deposits - Detailed Report (All-time)</h1>
      <p class="muted">Generated ${fmtDateTime(new Date().toISOString())} by ${userName}</p>
      <div class="section">
        <div class="row"><span>Cash Balance (All-time, approx.)</span><b>${money(cashBalance)}</b></div>
        <div class="row"><span>UPI Sales (All-time)</span><b>${money(upiBalance)}</b></div>
        <div class="row"><span>Card Sales (All-time)</span><b>${money(cardBalance)}</b></div>
        <div class="row"><span>Total Expenses Paid</span><b>${money(expensesTotal)}</b></div>
        <div class="row"><span>Supplier Payments Paid</span><b>${money(supplierPaymentsTotal)}</b></div>
        <div class="row"><span>Total Deposited to Owner</span><b>${money(bankBalance)}</b></div>
      </div>
      <h3>Bank Deposit History</h3>
      <table><thead><tr><th>Date</th><th>Amount</th><th>Method</th><th>Bank</th><th>Slip</th><th>Ref</th><th>Entered By</th><th>Remarks</th><th>Total Deposited</th><th>Cash After (approx.)</th></tr></thead>
      <tbody>${rows.map((d) => `<tr><td>${fmtDate(d.depositDate)}</td><td>${money(d.amount)}</td><td>${d.paymentMode}</td><td>${d.bankAccount}</td><td>${d.slipNo || "-"}</td><td>${d.transactionRef || "-"}</td><td>${d.enteredBy}</td><td>${d.remarks || "-"}</td><td>${money(d.cumulativeDeposited)}</td><td>${money(d.cashAfter)}</td></tr>`).join("")}</tbody></table>
    `;
    printHtml("Bank Deposits Report", body);
  };

  const [form, setForm] = useState({
    depositDate: dateInput(),
    amount: "",
    bankAccount: "SNB Main Bank Account",
    paymentMode: "Cash Deposit",
    slipNo: "",
    transactionRef: "",
    remarks: "",
  });
  const save = () => {
    const amount = Number(form.amount);
    // AUDIT FIX (2026-09-02): `!amount` let a negative deposit through.
    if (!(amount > 0)) return;
    addBankDeposit({
      branch: BRANCH,
      depositDate: form.depositDate,
      amount,
      bankAccount: form.bankAccount,
      paymentMode: form.paymentMode as any,
      slipNo: form.slipNo,
      transactionRef: form.transactionRef,
      remarks: form.remarks,
      enteredBy: userName,
    });
    setForm({
      ...form,
      amount: "",
      slipNo: "",
      transactionRef: "",
      remarks: "",
    });
  };

  const [editingDeposit, setEditingDeposit] = useState<(typeof rows)[number] | null>(null);
  const [editForm, setEditForm] = useState({ amount: "", bankAccount: "", paymentMode: "Cash Deposit", slipNo: "", transactionRef: "", remarks: "" });
  const openEdit = (deposit: (typeof rows)[number]) => {
    setEditingDeposit(deposit);
    // BUG FIX (2026-08-09): `bankAccount` (and `paymentMode`) were copied
    // into editForm with no fallback, unlike slipNo/transactionRef/remarks
    // just below. A deposit row missing bankAccount (legacy/imported data)
    // made editForm.bankAccount `undefined`, and confirmEdit's
    // `.trim()` call on it threw an uncaught TypeError inside this async
    // handler - surfacing as an unhandled-rejection "error" banner every
    // time the user tried to edit that deposit, with no way to proceed.
    setEditForm({ amount: String(deposit.amount ?? ""), bankAccount: deposit.bankAccount || "", paymentMode: deposit.paymentMode || "Cash Deposit", slipNo: deposit.slipNo || "", transactionRef: deposit.transactionRef || "", remarks: deposit.remarks || "" });
  };
  const confirmEdit = async (password: string): Promise<string | null> => {
    if (!editingDeposit) return "No deposit selected.";
    const amount = Number(editForm.amount);
    if (!editForm.bankAccount.trim() || !amount || amount <= 0) return "Enter a valid bank account and amount.";
    if (!currentUser?.id) return "Your session is missing a user id — please re-login.";
    const { data: verified, error: verifyError } = await supabase.rpc("verify_staff_password", { p_user_id: currentUser.id, p_password: password });
    if (verifyError) return `Could not verify password: ${verifyError.message}`;
    if (!verified) return "Incorrect password.";
    updateBankDeposit(editingDeposit.id, { amount, bankAccount: editForm.bankAccount.trim(), paymentMode: editForm.paymentMode as any, slipNo: editForm.slipNo.trim(), transactionRef: editForm.transactionRef.trim(), remarks: editForm.remarks.trim() }, userName);
    setEditingDeposit(null);
    return null;
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 ring-1 ring-indigo-100">
        Showing complete history from the first recorded sale till now - no date filter applies to this tab.
      </div>
      {allTimeReports.error && (
        <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900 ring-1 ring-amber-100">
          Some live report data could not load: {allTimeReports.error}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi
          label="Cash Balance (All-time)"
          value={money(cashBalance)}
          icon={<Banknote className="size-5" />}
          tone="green"
        />
        <Kpi
          label="UPI Sales (All-time)"
          value={money(upiBalance)}
          icon={<Smartphone className="size-5" />}
          tone="blue"
        />
        <Kpi
          label="Card Sales (All-time)"
          value={money(cardBalance)}
          icon={<CreditCard className="size-5" />}
          tone="purple"
        />
        <Kpi
          label="Expenses Paid"
          value={money(expensesTotal)}
          icon={<WalletCards className="size-5" />}
          tone="red"
        />
        <Kpi
          label="Supplier Payments Paid"
          value={money(supplierPaymentsTotal)}
          icon={<Receipt className="size-5" />}
          tone="amber"
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-1">
        <Kpi
          label="Total Deposited to Owner"
          value={money(bankBalance)}
          icon={<Landmark className="size-5" />}
          tone="slate"
        />
      </div>
      <div className="rounded-2xl bg-slate-50 p-3 text-xs font-bold text-slate-600 ring-1 ring-slate-100">
        Money deposited here has been handed over to the Owner's bank account - it is no longer with the branch. Cash Balance above already reduces automatically by expenses, supplier payments, and the deposited amount.
      </div>
      <Panel title="Cash Balance - Step by Step" icon={<Banknote className="size-4" />}>
        <div className="space-y-2">
          <div className="flex items-center justify-between rounded-2xl bg-emerald-50 p-3">
            <span className="text-sm font-bold text-emerald-700">Cash Sales Collected</span>
            <span className="font-black text-emerald-700">+{money(cashSalesTotal)}</span>
          </div>
          <div className="flex items-center justify-between rounded-2xl bg-red-50 p-3">
            <span className="text-sm font-bold text-red-600">− Expenses Paid (auto-deducted)</span>
            <span className="font-black text-red-600">−{money(expensesTotal)}</span>
          </div>
          <div className="flex items-center justify-between rounded-2xl bg-red-50 p-3">
            <span className="text-sm font-bold text-red-600">− Deposited to Bank (auto-deducted)</span>
            <span className="font-black text-red-600">−{money(bankBalance)}</span>
          </div>
          <div className="flex items-center justify-between rounded-2xl bg-slate-950 p-4">
            <span className="text-sm font-black text-white">= Cash Balance (Remaining)</span>
            <span className="text-lg font-black text-white">{money(cashBalance)}</span>
          </div>
        </div>
        <p className="mt-3 text-xs font-bold text-slate-500">
          Expenses are auto-deducted from Cash Sales to arrive at the Cash Balance above. Supplier Payments are shown separately and reduce cash only as each payment is made.
        </p>
      </Panel>
      <div className="grid gap-4 xl:grid-cols-[430px_minmax(0,1fr)]">
        <Panel
          title="Bank Deposit Entry"
          icon={<Landmark className="size-4" />}
        >
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Deposit Date">
                <input
                  type="date"
                  className={inputCls}
                  value={form.depositDate}
                  onChange={(e) =>
                    setForm({ ...form, depositDate: e.target.value })
                  }
                />
              </Field>
              <Field label="Amount">
                <input
                  type="number"
                  className={inputCls}
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                />
              </Field>
            </div>
            <Field label="Bank Account">
              <input
                className={inputCls}
                value={form.bankAccount}
                onChange={(e) =>
                  setForm({ ...form, bankAccount: e.target.value })
                }
              />
            </Field>
            <Field label="Deposit Method">
              <select
                className={inputCls}
                value={form.paymentMode}
                onChange={(e) =>
                  setForm({ ...form, paymentMode: e.target.value })
                }
              >
                <option>Cash Deposit</option>
                <option>UPI Transfer</option>
                <option>Card Settlement</option>
                <option>Bank Transfer</option>
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Slip No">
                <input
                  className={inputCls}
                  value={form.slipNo}
                  onChange={(e) => setForm({ ...form, slipNo: e.target.value })}
                />
              </Field>
              <Field label="Transaction Ref">
                <input
                  className={inputCls}
                  value={form.transactionRef}
                  onChange={(e) =>
                    setForm({ ...form, transactionRef: e.target.value })
                  }
                />
              </Field>
            </div>
            <Field label="Remarks">
              <input
                className={inputCls}
                value={form.remarks}
                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              />
            </Field>
            <button
              onClick={save}
              className={cn(btnCls, "w-full bg-slate-950 text-white")}
            >
              <Landmark className="size-4" />
              Save Deposit
            </button>
          </div>
        </Panel>
        <Panel
          title="Bank Deposit History (All-time)"
          icon={<History className="size-4" />}
          action={<div className="flex gap-2">
            <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void refreshDeposits()} disabled={depositsRefreshing}><RefreshCcw className={cn("size-4", depositsRefreshing && "animate-spin")} /> Refresh</button>
            <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={printDetailReport}><Printer className="size-4" /> Print Detail</button>
            <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => csvDownload("SNB_Bank_Deposits.xls", rows.map((d) => ({ Date: d.depositDate, Amount: d.amount, Method: d.paymentMode, BankAccount: d.bankAccount, Slip: d.slipNo, Ref: d.transactionRef, EnteredBy: d.enteredBy, Remarks: d.remarks, TotalDepositedSoFar: d.cumulativeDeposited, CashInHandAfter: d.cashAfter })))}><Download className="size-4" /> Export</button>
          </div>}
        >
          <DataTable
            headers={[
              "Date",
              "Amount",
              "Method",
              "Bank",
              "Slip",
              "Ref",
              "Entered By",
              "Remarks",
              "Bank Deposited (Total)",
              "Cash In Hand After",
              "Action",
            ]}
            rows={rows.map((d) => [
              fmtDate(d.depositDate),
              money(d.amount),
              d.paymentMode,
              d.bankAccount,
              d.slipNo,
              d.transactionRef,
              d.enteredBy,
              d.remarks,
              <span key="cum" className="font-black text-purple-700">{money(d.cumulativeDeposited)}</span>,
              <span key="cash" className={cn("font-black", d.cashAfter >= 0 ? "text-emerald-700" : "text-red-600")}>{money(d.cashAfter)}</span>,
              <button key="edit" className={cn(btnCls, "bg-amber-50 px-3 py-1.5 text-amber-700 ring-1 ring-amber-200")} onClick={() => openEdit(d)}><Pencil className="size-3.5" /> Edit</button>,
            ])}
            empty="No bank deposits saved."
          />
        </Panel>
      </div>

      {editingDeposit && (
        <PasswordConfirmEditModal title={`Edit Deposit — ${fmtDate(editingDeposit.depositDate)}`} onCancel={() => setEditingDeposit(null)} onConfirm={confirmEdit}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount"><input type="number" className={inputCls} value={editForm.amount} onChange={(e) => setEditForm({ ...editForm, amount: e.target.value })} /></Field>
            <Field label="Method">
              <select className={inputCls} value={editForm.paymentMode} onChange={(e) => setEditForm({ ...editForm, paymentMode: e.target.value })}>
                <option value="Cash Deposit">Cash Deposit</option>
                <option value="UPI Transfer">UPI Transfer</option>
                <option value="Card Settlement">Card Settlement</option>
                <option value="Bank Transfer">Bank Transfer</option>
              </select>
            </Field>
          </div>
          <Field label="Bank Account"><input className={inputCls} value={editForm.bankAccount} onChange={(e) => setEditForm({ ...editForm, bankAccount: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Slip No"><input className={inputCls} value={editForm.slipNo} onChange={(e) => setEditForm({ ...editForm, slipNo: e.target.value })} /></Field>
            <Field label="Reference"><input className={inputCls} value={editForm.transactionRef} onChange={(e) => setEditForm({ ...editForm, transactionRef: e.target.value })} /></Field>
          </div>
          <Field label="Remarks"><textarea className={inputCls} value={editForm.remarks} onChange={(e) => setEditForm({ ...editForm, remarks: e.target.value })} /></Field>
        </PasswordConfirmEditModal>
      )}
    </div>
  );
}
function SalespersonManagementTab({ userName }: { userName: string }) {
  const { salespeople, addSalesperson, updateSalesperson, removeSalesperson, refreshSalespeople } =
    useBranchOpsStore();

  // URGENT FIX: fetch the salesperson roster directly on open rather than
  // relying solely on the general branch-ops hydration, so a stale/
  // incomplete persisted snapshot can't leave this screen showing nobody.
  useEffect(() => { void refreshSalespeople(BRANCH); }, [refreshSalespeople]);

  const [rosterRefreshing, setRosterRefreshing] = useState(false);
  const refreshRoster = async () => {
    setRosterRefreshing(true);
    try {
      await refreshSalespeople(BRANCH);
    } finally {
      setRosterRefreshing(false);
    }
  };

  const [editId, setEditId] = useState("");
  const [form, setForm] = useState({
    name: "",
    mobile: "",
    address: "",
    role: "Salesperson",
    joiningDate: dateInput(),
    status: "Active",
    remarks: "",
  });
  const rows = salespeople.filter((p) => p.branch === BRANCH);
  // BUG FIX (2026-09-26): "unable to see few persons I added, multiple
  // times" — addSalesperson's DB write was fire-and-forget with no retry;
  // a transient failure (statement timeout under load, confirmed common in
  // this app) silently dropped the new person while this screen still
  // showed them (optimistic local state), so nobody knew to re-add them.
  // addSalesperson now reports back whether the write actually succeeded;
  // saving is a real error is surfaced right here instead of a false "saved".
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const reset = () => {
    setEditId("");
    setForm({
      name: "",
      mobile: "",
      address: "",
      role: "Salesperson",
      joiningDate: dateInput(),
      status: "Active",
      remarks: "",
    });
  };
  const save = async () => {
    if (!form.name.trim()) return;
    setSaveError(null);
    const details: Partial<SalespersonProfile> = {
      mobile: form.mobile,
      address: form.address,
      role: form.role,
      joiningDate: form.joiningDate,
      status: form.status as any,
      active: form.status === "Active",
      assignedBranch: BRANCH,
      remarks: form.remarks,
    };
    const name = form.name;
    if (editId) {
      updateSalesperson(editId, name, form.status === "Active", userName, details);
      reset();
      return;
    }
    setSaving(true);
    const ok = await addSalesperson(BRANCH, name, userName, details);
    setSaving(false);
    if (!ok) {
      setSaveError(`"${name}" was not saved — the server didn't confirm the write after retrying. Please try Add again; if it keeps failing, check your connection.`);
      return;
    }
    reset();
  };
  const edit = (p: SalespersonProfile) => {
    setEditId(p.id);
    setForm({
      name: p.name,
      mobile: p.mobile || "",
      address: p.address || "",
      role: p.role || "Salesperson",
      joiningDate: p.joiningDate || dateInput(),
      status: p.active ? "Active" : "Inactive",
      remarks: p.remarks || "",
    });
  };
  return (
    <div className="grid gap-4 xl:grid-cols-[430px_minmax(0,1fr)]">
      <Panel
        title={editId ? "Edit Salesperson" : "Add Salesperson"}
        icon={<UserRound className="size-4" />}
      >
        <div className="space-y-3">
          <Field label="Name">
            <input
              className={inputCls}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mobile">
              <input
                className={inputCls}
                value={form.mobile}
                onChange={(e) => setForm({ ...form, mobile: e.target.value })}
              />
            </Field>
            <Field label="Joining Date">
              <input
                type="date"
                className={inputCls}
                value={form.joiningDate}
                onChange={(e) =>
                  setForm({ ...form, joiningDate: e.target.value })
                }
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Role">
              <input
                className={inputCls}
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
              />
            </Field>
            <Field label="Status">
              <select
                className={inputCls}
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
              >
                <option>Active</option>
                <option>Inactive</option>
              </select>
            </Field>
          </div>
          <Field label="Address">
            <textarea
              className={inputCls}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </Field>
          <Field label="Remarks">
            <input
              className={inputCls}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
            />
          </Field>
          {saveError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">
              {saveError}
            </div>
          )}
          <div className="flex gap-2">
            <button
              onClick={() => void save()}
              disabled={saving}
              className={cn(btnCls, "flex-1 bg-slate-950 text-white disabled:opacity-60")}
            >
              {saving ? "Saving…" : `${editId ? "Update" : "Add"} Salesperson`}
            </button>
            {editId && (
              <button
                onClick={reset}
                className={cn(
                  btnCls,
                  "bg-white text-slate-700 ring-1 ring-slate-200",
                )}
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      </Panel>
      <Panel
        title="Salesperson Master"
        icon={<BookOpenCheck className="size-4" />}
        action={
          <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void refreshRoster()} disabled={rosterRefreshing}>
            <RefreshCcw className={cn("size-4", rosterRefreshing && "animate-spin")} /> Refresh
          </button>
        }
      >
        <DataTable
          headers={[
            "Name",
            "Mobile",
            "Role",
            "Joining",
            "Status",
            "Address",
            "Remarks",
            "Action",
          ]}
          rows={rows.map((p) => [
            p.name,
            p.mobile || "-",
            p.role || "Salesperson",
            p.joiningDate || "-",
            <StatusBadge key="s" tone={p.active ? "green" : "red"}>
              {p.active ? "Active" : "Inactive"}
            </StatusBadge>,
            p.address || "-",
            p.remarks || "-",
            <div key="a" className="flex gap-2">
              <button
                className={cn(btnCls, "bg-amber-50 text-amber-700")}
                onClick={() => edit(p)}
              >
                Edit
              </button>
              <button data-delete-confirmation="Are you sure you want to delete or remove this item? Choose Cancel to keep it."
                className={cn(btnCls, "bg-red-50 text-red-600")}
                onClick={() => {
                  if (window.confirm(`Delete salesperson ${p.name}?`)) {
                    removeSalesperson(p.id, userName);
                  }
                }}
              >
                Delete
              </button>
            </div>,
          ])}
          empty="No salesperson profiles added."
        />
      </Panel>
    </div>
  );
}

function SalespersonReportTab(props: any) {
  const db = props.dbReports as ReturnType<typeof useSnbAdminReports>;
  const [selectedPerson, setSelectedPerson] = useState("All");
  const paymentByPerson = useMemo(() => {
    const map = new Map<string, { cash: number; upi: number; card: number; credit: number }>();
    const ensure = (name: string) => {
      const current = map.get(name) ?? { cash: 0, upi: 0, card: 0, credit: 0 };
      map.set(name, current);
      return current;
    };
    (props.branchBills || []).forEach((bill: any) => {
      const row = ensure(bill.salesperson || "Unassigned");
      if (bill.paymentMode === "cash") row.cash += asNumber(bill.total);
      else if (bill.paymentMode === "upi") row.upi += asNumber(bill.total);
      else if (bill.paymentMode === "card") row.card += asNumber(bill.total);
      else if (bill.paymentMode === "credit") row.credit += asNumber(bill.total);
      else if (bill.paymentMode === "split") {
        row.cash += asNumber(bill.split?.cash);
        row.upi += asNumber(bill.split?.upi);
        row.card += asNumber(bill.split?.card);
      }
    });
    return map;
  }, [props.branchBills]);

  const rows = useMemo(() => {
    const map = new Map<string, any>();
    props.dbReports.salespersonBills.forEach((bill: any) => {
      const name = bill.salesperson || "Unassigned";
      const allocations = paymentByPerson.get(name) ?? { cash: 0, upi: 0, card: 0, credit: 0 };
      const row = map.get(name) || { name, grossSales: 0, discounts: 0, netSales: 0, bills: 0, outstanding: 0, cashierLogins: new Set<string>(), ...allocations };
      row.grossSales += asNumber(bill.subtotal);
      row.discounts += asNumber(bill.discount);
      row.netSales += asNumber(bill.total);
      row.outstanding += asNumber(bill.balance);
      row.bills += 1;
      if (bill.cashier_username) row.cashierLogins.add(bill.cashier_username);
      map.set(name, row);
    });
    return Array.from(map.values()).map((row: any) => ({ ...row, avgBillValue: row.bills ? row.netSales / row.bills : 0, cashierCount: row.cashierLogins.size })).sort((a: any, b: any) => b.netSales - a.netSales);
  }, [props.dbReports.salespersonBills, paymentByPerson]);
  const filteredRows = selectedPerson === "All" ? rows : rows.filter((row: any) => row.name === selectedPerson);
  const topPerformer = rows[0];
  const totalNet = rows.reduce((sum: number, row: any) => sum + row.netSales, 0);
  const totalDiscount = rows.reduce((sum: number, row: any) => sum + row.discounts, 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Salespersons" value={rows.length} icon={<UserRound className="size-5" />} />
        <Kpi label="Top Performer" value={topPerformer ? topPerformer.name : "-"} sub={topPerformer ? money(topPerformer.netSales) : undefined} icon={<BarChart3 className="size-5" />} tone="amber" />
        <Kpi label="Net Sales" value={money(totalNet)} icon={<IndianRupee className="size-5" />} tone="green" />
        <Kpi label="Discounts" value={money(totalDiscount)} icon={<RotateCcw className="size-5" />} tone="red" />
      </div>
      {props.dbReports.error && <div className="rounded-2xl bg-amber-50 p-3 text-xs font-bold text-amber-800 ring-1 ring-amber-100">Some database reports could not load: {props.dbReports.error}</div>}
      {rows.length > 0 && (
        <Panel title="Net Sales by Salesperson" icon={<Activity className="size-4" />}>
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" tickFormatter={(value) => `₹${Number(value / 1000).toFixed(0)}k`} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(value: number) => money(Number(value))} />
                <Bar dataKey="netSales" fill="#C5973E" radius={[0, 8, 8, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      )}
      <Panel
        title="Salesperson Performance"
        icon={<BarChart3 className="size-4" />}
        action={
          <div className="flex flex-wrap gap-2">
            <select className={inputCls} value={selectedPerson} onChange={(event) => setSelectedPerson(event.target.value)}>
              <option value="All">All Salespersons</option>
              {rows.map((row: any) => <option key={row.name} value={row.name}>{row.name}</option>)}
            </select>
            <button disabled={db.loading} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-50")} onClick={() => void db.refresh()}>
              <RefreshCcw className={cn("size-4", db.loading && "animate-spin")} /> Refresh
            </button>
            <button className={cn(btnCls, "bg-slate-950 text-white")} onClick={() => csvDownload("SNB_Salesperson_Report.xls", filteredRows.map((row: any) => ({ Salesperson: row.name, GrossSales: row.grossSales, Discounts: row.discounts, NetSales: row.netSales, Cash: row.cash, UPI: row.upi, Card: row.card, CreditSales: row.credit, Reconciliation: row.cash + row.upi + row.card + row.credit, Bills: row.bills, AverageBill: row.avgBillValue, Outstanding: row.outstanding, CashierLogins: row.cashierCount })))}><Download className="size-4" /> Excel</button>
          </div>
        }
      >
        <DataTable headers={["Rank", "Salesperson", "Gross", "Discounts", "Net", "Cash", "UPI", "Card", "Credit", "Payment Reconciliation", "Bills", "Avg Bill", "Outstanding", "Cashier Logins"]} rows={filteredRows.map((row: any) => [`#${rows.indexOf(row) + 1}`, row.name, money(row.grossSales), money(row.discounts), <span key="net" className="font-black text-emerald-700">{money(row.netSales)}</span>, money(row.cash), money(row.upi), money(row.card), money(row.credit), money(asNumber(row.cash) + asNumber(row.upi) + asNumber(row.card) + asNumber(row.credit)), row.bills, money(row.avgBillValue), money(row.outstanding), row.cashierCount || "-"])} empty="No salesperson sales data for the selected period." />
      </Panel>
    </div>
  );
}

function printDailyClosure(props: any, branchLabel: string) {
  const rows = [
    ["Date", dateInput()],
    ["Cashier", props.userName],
    ["Opening Balance", money(props.openingCash)],
    ["—", "—"],
    ["Gross Sales", money(props.grossSales)],
    ["Return Amount", money(props.returnAmount)],
    ["Net Sales", money(props.netSales)],
    ["Cash Sales", money(props.cashSales)],
    ["UPI Sales", money(props.upiSales)],
    ["Card Sales", money(props.cardSales)],
    ["Credit Sales", money(props.creditBillAmount)],
    ["Credit Collections", money(props.clearedCredit)],
    ["Advance Collected", money(props.advanceCollected)],
    ["Advance Balance Collected", money(props.advanceBalanceCollected)],
    ["Purchase Payments", money(props.purchasePaid)],
    ["Expenses", money(props.expenseAmount)],
    ["Bank Deposits", money(props.depositAmount)],
    ["Pending Credit", money(props.pendingCredit)],
    ["—", "—"],
    ["Expected Cash", money(props.expectedCash)],
    ["Closing Cash Counted", money(props.closingCash)],
    ["Difference", money(props.diff)],
    ["Remarks", props.remarks || "-"],
  ];
  const body = `<div class="stamp">DAILY CLOSURE REPORT</div><h2 class="c">${branchLabel}</h2>${rows
    .map(([label, value]) =>
      label === "—"
        ? `<div class="dash"></div>`
        : `<div class="row"><span>${label}</span><b>${value}</b></div>`,
    )
    .join("")}<div class="dash"></div><div class="c">Printed ${new Date().toLocaleString("en-IN")}</div>`;
  printHtml(`${branchLabel} Daily Closure - ${dateInput()}`, body);
}

function DailyClosureTab({ userName, ...props }: any) {
  const db = props.dbReports as ReturnType<typeof useSnbAdminReports>;
  const dailyRows = db.dailySummary;
  const sessionRows = db.counterSessions as any[];
  const totalGross = dailyRows.reduce((sum, row) => sum + asNumber(row.gross_sales), 0);
  const totalNet = dailyRows.reduce((sum, row) => sum + asNumber(row.net_sales), 0);
  const totalExpected = dailyRows.reduce((sum, row) => sum + asNumber(row.expected_cash), 0);
  const totalCounted = dailyRows.reduce((sum, row) => sum + asNumber(row.counted_cash), 0);
  const totalDifference = dailyRows.reduce((sum, row) => sum + asNumber(row.difference), 0);
  const openCounters = dailyRows.reduce((sum, row) => sum + asNumber(row.open_counter_count), 0);
  const closedCounters = dailyRows.reduce((sum, row) => sum + asNumber(row.closed_counter_count), 0);

  const printClosureReport = () => {
    printHtml(
      `SNB Daily Closure ${props.fromDate} to ${props.toDate}`,
      `<div class="stamp">DAILY CLOSURE REPORT</div>
       <div class="section"><div class="row"><span>Date Range</span><b>${props.fromDate} to ${props.toDate}</b></div><div class="row"><span>Prepared By</span><b>${userName}</b></div><div class="row"><span>Closed Counters</span><b>${closedCounters}</b></div><div class="row"><span>Open Counters</span><b>${openCounters}</b></div></div>
       <table><thead><tr><th>Date</th><th>Gross</th><th>Discounts</th><th>Returns</th><th>Net</th><th>Expected Cash</th><th>Counted Cash</th><th>Difference</th></tr></thead><tbody>${dailyRows.map((row) => `<tr><td>${row.business_date}</td><td>${money(asNumber(row.gross_sales))}</td><td>${money(asNumber(row.discounts))}</td><td>${money(asNumber(row.returns))}</td><td>${money(asNumber(row.net_sales))}</td><td>${money(asNumber(row.expected_cash))}</td><td>${money(asNumber(row.counted_cash))}</td><td>${money(asNumber(row.difference))}</td></tr>`).join("")}</tbody></table>
       <div class="section"><div class="row"><span>Total Gross</span><b>${money(totalGross)}</b></div><div class="row"><span>Total Net</span><b>${money(totalNet)}</b></div><div class="row"><span>Expected Cash</span><b>${money(totalExpected)}</b></div><div class="row"><span>Counted Cash</span><b>${money(totalCounted)}</b></div><div class="row"><span>Difference</span><b>${money(totalDifference)}</b></div></div>`,
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Closed Counters" value={closedCounters} icon={<CheckCircle2 className="size-5" />} tone="green" />
        <Kpi label="Open Counters" value={openCounters} icon={<Activity className="size-5" />} tone={openCounters ? "amber" : "green"} />
        <Kpi label="Net Sales" value={money(totalNet)} icon={<IndianRupee className="size-5" />} tone="blue" />
        <Kpi label="Cash Difference" value={money(totalDifference)} icon={<AlertTriangle className="size-5" />} tone={Math.abs(totalDifference) < 0.01 ? "green" : "red"} />
      </div>

      <div className="rounded-2xl bg-blue-50 p-3 text-sm font-bold text-blue-900 ring-1 ring-blue-100">
        Daily closure is consolidated from each cashier's individual counter session. SNB Admin cannot overwrite a cashier's closure, which preserves accountability.
      </div>

      <Panel
        title="Consolidated Daily Closure"
        icon={<CalendarClock className="size-4" />}
        action={<div className="flex flex-wrap gap-2"><button disabled={db.loading} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-50")} onClick={() => void db.refresh()}><RefreshCcw className={cn("size-4", db.loading && "animate-spin")} /> Refresh</button><button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={printClosureReport}><Printer className="size-4" /> Print</button><button className={cn(btnCls, "bg-slate-950 text-white")} onClick={() => csvDownload("SNB_Daily_Closure.xls", dailyRows.map((row) => ({ Date: row.business_date, ClosedCounters: asNumber(row.closed_counter_count), OpenCounters: asNumber(row.open_counter_count), GrossSales: asNumber(row.gross_sales), Discounts: asNumber(row.discounts), Returns: asNumber(row.returns), NetSales: asNumber(row.net_sales), CashSales: asNumber(row.cash_sales), UPISales: asNumber(row.upi_sales), CardSales: asNumber(row.card_sales), CreditSales: asNumber(row.credit_sales), CreditCollected: asNumber(row.credit_collected), AdvanceCollected: asNumber(row.advance_collected), ExpectedCash: asNumber(row.expected_cash), CountedCash: asNumber(row.counted_cash), Difference: asNumber(row.difference) })))}><Download className="size-4" /> Excel</button></div>}
      >
        <DataTable headers={["Date", "Closed Counters", "Open Counters", "Gross", "Discounts", "Returns", "Net", "Cash", "UPI", "Card", "Credit Sales", "Credit Collected", "Advance", "Expected Cash", "Counted Cash", "Difference"]} rows={dailyRows.map((row) => [row.business_date, asNumber(row.closed_counter_count), asNumber(row.open_counter_count), money(asNumber(row.gross_sales)), money(asNumber(row.discounts)), money(asNumber(row.returns)), money(asNumber(row.net_sales)), money(asNumber(row.cash_sales)), money(asNumber(row.upi_sales)), money(asNumber(row.card_sales)), money(asNumber(row.credit_sales)), money(asNumber(row.credit_collected)), money(asNumber(row.advance_collected)), money(asNumber(row.expected_cash)), money(asNumber(row.counted_cash)), <span key="difference" className={cn("font-black", Math.abs(asNumber(row.difference)) < 0.01 ? "text-emerald-700" : "text-red-600")}>{money(asNumber(row.difference))}</span>])} empty="No consolidated daily closure data found for the selected date range." />
      </Panel>

      <Panel title="Cashier Session Drill-down" icon={<UserRound className="size-4" />} action={<button className={cn(btnCls, "bg-slate-950 text-white")} onClick={() => csvDownload("SNB_Daily_Closure_Cashier_Detail.xls", sessionRows.map((row) => ({ Date: row.business_date, CashierLogin: row.cashier_display_name || row.cashier_username || "Legacy / Unattributed", Status: row.status, OpenedAt: row.opened_at, ClosedAt: row.closed_at || "", OpeningCash: asNumber(row.opening_cash), GrossSales: asNumber(row.gross_sales), Discounts: asNumber(row.discounts), Returns: asNumber(row.returns), NetSales: asNumber(row.net_sales), CashSales: asNumber(row.cash_sales), UPISales: asNumber(row.upi_sales), CardSales: asNumber(row.card_sales), CreditSales: asNumber(row.credit_sales), CreditCollected: asNumber(row.credit_collected), AdvanceCollected: asNumber(row.advance_collected), Expenses: asNumber(row.expenses), SupplierPayments: asNumber(row.supplier_payments), BankDeposits: asNumber(row.bank_deposits), ExpectedCash: asNumber(row.expected_cash), CountedCash: asNumber(row.counted_cash), Difference: asNumber(row.difference), Bills: asNumber(row.bill_count), Notes: row.notes || "" })))}><Download className="size-4" /> Excel Detail</button>}>
        <DataTable headers={["Date", "Cashier Login", "Status", "Opened", "Closed", "Opening", "Gross", "Returns", "Net", "Expected", "Counted", "Difference", "Bills", "Expenses", "Supplier Payments", "Bank Deposits", "Notes"]} rows={sessionRows.map((row) => [row.business_date, row.cashier_display_name || row.cashier_username || "Legacy / Unattributed", <StatusBadge key="status" tone={row.status === "finalized" ? "green" : "amber"}>{row.status === "finalized" ? "closed" : row.status}</StatusBadge>, fmtDateTime(row.opened_at), row.closed_at ? fmtDateTime(row.closed_at) : "-", money(asNumber(row.opening_cash)), money(asNumber(row.gross_sales)), money(asNumber(row.returns)), money(asNumber(row.net_sales)), money(asNumber(row.expected_cash)), row.status === "finalized" ? money(asNumber(row.counted_cash)) : "-", row.status === "finalized" ? money(asNumber(row.difference)) : "-", asNumber(row.bill_count), money(asNumber(row.expenses)), money(asNumber(row.supplier_payments)), money(asNumber(row.bank_deposits)), row.notes || "-"])} empty="No cashier sessions found for the selected date range." />
      </Panel>
    </div>
  );
}

export function HistoryTab(props: any) {
  const db = props.dbReports as ReturnType<typeof useSnbAdminReports>;
  const billRows = buildSalesRows({ ...props, branchBills: db.operationBills, branchReturns: db.operationReturns,
    legacySalesRows: [], movementInRange: [], creditPaymentsInRange: [] })
    .filter((r: any) => r.type === 'Sale')
    .sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const historyRows=paymentHistory(db.operationBills,db.cashierPayments||[]);
  const itemMap = new Map<string, any>();
  billRows.forEach((r: any) => allocateReportItems(r.items || [], r.net).forEach((i: any) => {
    const day = new Date(r.date).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const key = `${day}|${i.itemName}|${i.unit || ''}`;
    const row = itemMap.get(key) || { business_date: day, item_name: i.itemName, unit: i.unit, quantity_sold: 0, gross_sales: 0, item_discount: 0, tax: 0, net_item_sales: 0, bill_count: 0 };
    row.quantity_sold += (r.type === 'Return' ? -1 : 1) * asNumber(i.quantity);
    row.gross_sales += (r.type === 'Return' ? -1 : 1) * asNumber(i.lineTotal);
    row.net_item_sales += i.allocatedSales;
    row.bill_count += 1;
    itemMap.set(key, row);
  }));
  const itemsSoldRows = Array.from(itemMap.values());
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [historyPage,setHistoryPage]=useState(1);
  useEffect(()=>{setHistoryPage(1);setExpandedRow(null);},[props.fromDate,props.toDate,db.refreshedAt]);
  const pages=Math.max(1,Math.ceil(historyRows.length/100));
  const page=Math.min(historyPage,pages);
  const visibleHistory=historyRows.slice((page-1)*100,page*100);
  const emptyHistory=db.loading?'Loading live history…':db.error?'Live history could not load. Retry failed sources above.':'No history records for selected date range.';

  const exportAll = () =>
    downloadExcelWorkbook(`SNB_History_${props.fromDate}_to_${props.toDate}.xls`, [
      { name: 'Sales Summary', rows: [{ From: props.fromDate, To: props.toDate,
        SalesBeforeReturns: db.operationBills.reduce((s, b) => s + b.total, 0),
        Returns: db.operationReturns.reduce((s, r) => s + r.total, 0),
        NetSales: historyRows.reduce((s: number, r: any) => s + r.net, 0) - db.operationReturns.reduce((s, r) => s + r.total, 0),
        CreditSalesIncluded: historyRows.filter(r=>r.payment==='credit').reduce((s,r)=>s+r.net,0),
        Bills: db.operationBills.length,
        Notes: 'Main billing ledger. Branch History and Bill Items SalesContribution sum to sales before returns. Returns are separate. Credit collections and advances are not additional sales.' }] },
      { name: 'Returns', rows: db.operationReturns.map(r => ({ ReturnNo: r.returnNo, OriginalBill: r.originalBillNo, Date: fmtDateTime(r.createdAt), Amount: r.total, Reason: r.reason })) },
      {
        name: "Branch History",
        rows: historyRows.map((r: any) => ({
          Type: r.type,
          Number: r.no,
          Date: fmtDateTime(r.date),
          Salesperson: r.person,
          Cashier: r.cashier,
          SalesBeforeReturns: r.gross,
          ReturnAmount: r.returns,
          NetSales: r.net,
          AmountByMode: r.amount,
          Payment: r.payment,
        })),
      },
      {
        name: "Bill Items",
        rows: billRows.flatMap((r: any) =>
          allocateReportItems(r.items || [], r.net).map((item: any) => ({
            Type: r.type,
            BillNo: r.no,
            Date: fmtDateTime(r.date),
            Salesperson: r.person,
            Cashier: r.cashier,
            Item: item.itemName,
            Quantity: item.quantity,
            Unit: item.unit || "",
            UnitPrice: item.price,
            Discount: item.discount || 0,
            Tax: item.tax || 0,
            RecordedLineAmount: item.lineTotal,
            BillAdjustment: item.billAdjustment,
            Payment: r.payment,
            SalesContribution: item.allocatedSales,
          })),
        ),
      },
      {
        name: "Items Sold",
        rows: itemsSoldRows.map((row: any) => ({
          Date: row.business_date,
          Item: row.item_name,
          Unit: row.unit || "",
          Quantity: asNumber(row.quantity_sold),
          RecordedItemAmount: asNumber(row.gross_sales),
          BillAdjustment: asNumber(row.net_item_sales) - asNumber(row.gross_sales),
          SalesContribution: asNumber(row.net_item_sales),
          Bills: asNumber(row.bill_count),
        })),
      },
    ]);

  return (
    <div className="space-y-4">
      <p className="rounded-xl bg-blue-50 p-3 text-sm">Split payments have one row per mode. Advance deposits show zero sales. Final bills include applied deposits. Use Net Sales for sales totals.</p>
      <Panel
        title="SNB Branch History — includes credit sales; refunds shown separately"
        icon={<History className="size-4" />}
        action={
          <div className="flex flex-wrap gap-2">
            <button disabled={db.loading} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-50")} onClick={() => void db.refresh()}>
              <RefreshCcw className={cn("size-4", db.loading && "animate-spin")} /> Refresh
            </button>
            <button disabled={db.loading || !!db.error || !db.refreshedAt} className={cn(btnCls, "bg-slate-950 text-white disabled:opacity-50")} onClick={exportAll}>
              <Download className="size-4" />
              Export Excel
            </button>
          </div>
        }
      >
        <div className="overflow-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[960px] text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50">
              <tr className="text-left text-[10px] font-black uppercase tracking-wide text-slate-500">
                <th className="p-2">Type</th>
                <th className="p-2">No</th>
                <th className="p-2">Date</th>
                <th className="p-2">Salesperson</th>
                <th className="p-2">Cashier</th>
                <th className="p-2 text-right">Gross Sales</th>
                <th className="p-2 text-right">Return Amount</th>
                <th className="p-2 text-right">Net Sales</th>
                <th className="p-2 text-right">Amount by mode</th>
                <th className="p-2">Payment</th>
              </tr>
            </thead>
            <tbody>
              {historyRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="p-6 text-center font-bold text-slate-500">
                    {emptyHistory}
                  </td>
                </tr>
              ) : (
                visibleHistory.map((r: any, localIndex: number) => {
                  const index=(page-1)*100+localIndex;
                  const rowKey = `${r.type}-${r.no}-${index}`;
                  const hasItems = (r.items || []).length > 0;
                  return (
                    <Fragment key={rowKey}>
                      <tr className="border-t">
                        <td className="p-2">
                          <StatusBadge
                            tone={
                              r.type === "Return"
                                ? "red"
                                : r.type === "Advance"
                                  ? "blue"
                                  : r.type === "Credit Collected"
                                    ? "amber"
                                    : "green"
                            }
                          >
                            {r.type}
                          </StatusBadge>
                        </td>
                        <td className="p-2 font-black">
                          {hasItems ? (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1"
                              onClick={() => setExpandedRow(expandedRow === rowKey ? null : rowKey)}
                            >
                              <ChevronDown className={cn("size-4 transition", expandedRow === rowKey && "rotate-180")} />
                              {r.no}
                            </button>
                          ) : (
                            r.no
                          )}
                        </td>
                        <td className="p-2 text-xs">{fmtDateTime(r.date)}</td>
                        <td className="p-2">{r.person}</td>
                        <td className="p-2">{r.cashier}</td>
                        <td className="p-2 text-right font-black">{money(r.gross)}</td>
                        <td className="p-2 text-right font-black">{money(r.returns)}</td>
                        <td className={cn("p-2 text-right font-black", r.net < 0 ? "text-red-600" : "text-emerald-700")}>
                          {money(r.net)}
                        </td>
                    <td className="p-2 text-right">{money(r.amount)}</td>
                        <td className="p-2 uppercase">{String(r.payment)}</td>
                      </tr>
                      {expandedRow === rowKey && hasItems && (
                        <tr className="border-t bg-slate-50">
                          <td colSpan={10} className="p-2">
                            <div className="overflow-x-auto">
                              <table className="w-full min-w-[620px] text-xs">
                                <thead>
                                  <tr className="text-left uppercase text-slate-500">
                                    <th className="p-2">Item</th>
                                    <th className="p-2 text-right">Qty</th>
                                    <th className="p-2">Unit</th>
                                    <th className="p-2 text-right">Unit Price</th>
                                    <th className="p-2 text-right">Discount</th>
                                    <th className="p-2 text-right">Tax</th>
                                    <th className="p-2 text-right">Line Total</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {r.items.map((item: any, itemIndex: number) => (
                                    <tr key={`${item.itemName}-${itemIndex}`} className="border-t">
                                      <td className="p-2 font-bold">{item.itemName}</td>
                                      <td className="p-2 text-right">{item.quantity}</td>
                                      <td className="p-2">{item.unit || "-"}</td>
                                      <td className="p-2 text-right">{money(item.price)}</td>
                                      <td className="p-2 text-right">{money(item.discount || 0)}</td>
                                      <td className="p-2 text-right">{money(item.tax || 0)}</td>
                                      <td className="p-2 text-right font-black">{money(item.lineTotal)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {historyRows.length>0&&<div className="mt-3 flex items-center justify-between gap-3 text-xs">
          <span>{db.operationBills.length} bills · Page {page} of {pages} · Excel includes all bills</span>
          <div className="flex gap-2">
            <button type="button" disabled={page===1} onClick={()=>setHistoryPage(page-1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Previous</button>
            <button type="button" disabled={page===pages} onClick={()=>setHistoryPage(page+1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Next</button>
          </div>
        </div>}
      </Panel>
      <Panel title="Refunds — deducted in Sales Summary" icon={<RotateCcw className="size-4" />}>
        <DataTable headers={['Return No', 'Original Bill', 'Date', 'Amount']} rows={db.operationReturns.map(r => [r.returnNo, r.originalBillNo, fmtDateTime(r.createdAt), money(r.total)])} empty={db.loading?'Loading live refunds…':db.error?'Refund data is incomplete; retry failed sources above.':'No refunds in this range.'} />
      </Panel>
      <Panel title="Items Sold" icon={<Package className="size-4" />}>
        <DataTable
          headers={["Date", "Item", "Unit", "Qty", "Recorded Amount", "Bill Adjustment", "Sales Contribution", "Bills"]}
          rows={itemsSoldRows.map((row: any) => [
            row.business_date,
            row.item_name,
            row.unit || "-",
            asNumber(row.quantity_sold),
            money(asNumber(row.gross_sales)),
            money(asNumber(row.net_item_sales) - asNumber(row.gross_sales)),
            money(asNumber(row.net_item_sales)),
            asNumber(row.bill_count),
          ])}
          empty={db.loading?'Loading live item details…':db.error?'Item data is incomplete; retry failed sources above.':'No item-wise sales for this date range.'}
        />
      </Panel>
    </div>
  );
}

function ReportsTab(props: any) {
  const { creditSales } = useBranchStore();
  const { expenses, bankDeposits, wasteLogs, quotations } = useBranchOpsStore();
  const db = props.dbReports as ReturnType<typeof useSnbAdminReports>;
  const dueCredits = (creditSales[BRANCH] || []).filter((credit) => credit.status !== "settled");
  const branchExpenses = expenses.filter((entry) => entry.branch === BRANCH && inRange(entry.expenseDate || entry.createdAt, props.fromDate, props.toDate));
  const branchDeposits = bankDeposits.filter((entry) => entry.branch === BRANCH && inRange(entry.createdAt, props.fromDate, props.toDate));
  const branchWaste = wasteLogs.filter((entry) => entry.branch === BRANCH && inRange(entry.createdAt, props.fromDate, props.toDate));
  const branchQuotes = quotations.filter((entry) => entry.branch === BRANCH && inRange(entry.createdAt, props.fromDate, props.toDate));

  const databaseGross = db.dailySummary.reduce((sum, row) => sum + asNumber(row.gross_sales), 0);
  const databaseNet = db.dailySummary.reduce((sum, row) => sum + asNumber(row.net_sales), 0);
  const databaseReturns = db.dailySummary.reduce((sum, row) => sum + asNumber(row.returns), 0);
  const databaseDiscounts = db.dailySummary.reduce((sum, row) => sum + asNumber(row.discounts), 0);
  const grossSales = db.dailySummary.length ? databaseGross : props.grossSales;
  const netSales = db.dailySummary.length ? databaseNet : props.netSales;
  const returnAmount = db.dailySummary.length ? databaseReturns : props.returnAmount;
  const discountAmount = db.dailySummary.length ? databaseDiscounts : db.discountBills.reduce((sum, row) => sum + asNumber(row.discount), 0);
  const supplierDue = db.supplierOutstanding.reduce((sum, row) => sum + asNumber(row.balance_amount), 0);
  const purchaseTotal = db.supplierOutstanding.reduce((sum, row) => sum + asNumber(row.total_amount), 0);
  const purchaseReturnValue = db.purchaseReturns.reduce((sum, row) => sum + asNumber(row.total_amount), 0);
  const supplierPaymentTotal = db.supplierPayments.reduce((sum, row) => sum + asNumber(row.amount), 0);
  const collectionTotal = db.dailySummary.length
    ? db.dailySummary.reduce((sum, row) => sum + asNumber(row.cash_sales) + asNumber(row.upi_sales) + asNumber(row.card_sales) + asNumber(row.credit_collected) + asNumber(row.advance_collected), 0)
    : props.cashSales + props.upiSales + props.cardSales + props.clearedCredit + props.advanceCollected + props.advanceBalanceCollected;

  const refreshButton = (
    <button disabled={db.loading} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-50")} onClick={() => void db.refresh()}>
      <RefreshCcw className={cn("size-4", db.loading && "animate-spin")} /> Refresh Database
    </button>
  );
  const downloadBranchWorkbook = () => downloadExcelWorkbook("SNB_Branch_Report_Workbook.xls", [
    {
      name: "Summary",
      rows: [{
        FromDate: props.fromDate,
        ToDate: props.toDate,
        GeneratedBy: props.userName,
        GrossSales: grossSales,
        Discounts: discountAmount,
        SalesReturns: returnAmount,
        NetSales: netSales,
        TotalCollections: collectionTotal,
        PendingCredit: props.pendingCredit,
        PurchaseInvoiceValue: purchaseTotal,
        PurchaseReturns: purchaseReturnValue,
        SupplierPayments: supplierPaymentTotal,
        SupplierDue: supplierDue,
        Expenses: props.expenseAmount,
        BankDeposits: props.depositAmount,
      }],
    },
    {
      name: "Item Sales",
      rows: db.itemSales.map((row) => ({
        Date: row.business_date,
        Item: row.item_name,
        Unit: row.unit || "",
        Quantity: asNumber(row.quantity_sold),
        Gross: asNumber(row.gross_sales),
        Discount: asNumber(row.item_discount),
        Tax: asNumber(row.tax),
        Net: asNumber(row.net_item_sales),
        Bills: asNumber(row.bill_count),
      })),
    },
    {
      name: "Category Sales",
      rows: db.categorySales.map((row) => ({
        Date: row.business_date,
        Category: row.category,
        Quantity: asNumber(row.quantity_sold),
        Gross: asNumber(row.gross_sales),
        Discount: asNumber(row.item_discount),
        Net: asNumber(row.net_item_sales),
        Bills: asNumber(row.bill_count),
      })),
    },
    {
      name: "Discounts",
      rows: db.discountBills.map((row) => ({
        Bill: row.bill_no,
        DateTime: row.bill_datetime,
        Cashier: row.cashier || "",
        Salesperson: row.salesperson || "",
        Customer: row.customer_name || "",
        Subtotal: asNumber(row.subtotal),
        Discount: asNumber(row.discount),
        DiscountPercent: asNumber(row.effective_discount_percent),
        Tax: asNumber(row.tax),
        RoundOff: asNumber(row.round_off),
        Total: asNumber(row.total),
      })),
    },
    {
      name: "Daily Closure",
      rows: db.dailySummary.map((row) => ({
        Date: row.business_date,
        ClosedCounters: asNumber(row.closed_counter_count),
        OpenCounters: asNumber(row.open_counter_count),
        Gross: asNumber(row.gross_sales),
        Discounts: asNumber(row.discounts),
        Returns: asNumber(row.returns),
        Net: asNumber(row.net_sales),
        Cash: asNumber(row.cash_sales),
        UPI: asNumber(row.upi_sales),
        Card: asNumber(row.card_sales),
        CreditSales: asNumber(row.credit_sales),
        CreditCollected: asNumber(row.credit_collected),
        Advance: asNumber(row.advance_collected),
        ExpectedCash: asNumber(row.expected_cash),
        CountedCash: asNumber(row.counted_cash),
        Difference: asNumber(row.difference),
      })),
    },
    {
      name: "Supplier Outstanding",
      rows: db.supplierOutstanding.map((row) => ({
        Supplier: row.supplier_name,
        Invoice: row.invoice_number,
        InvoiceDate: row.invoice_date || "",
        Total: asNumber(row.total_amount),
        Returned: asNumber(row.return_amount),
        Paid: asNumber(row.paid_amount),
        Balance: asNumber(row.balance_amount),
        PaymentMethod: row.payment_method || "",
        SyncStatus: row.sync_status || "",
      })),
    },
    {
      name: "Supplier Payments",
      rows: db.supplierPayments.map((row) => ({
        Date: row.payment_date,
        Supplier: row.supplier_name,
        Amount: asNumber(row.amount),
        Mode: row.payment_method,
        Reference: row.reference_no || "",
        Batch: row.payment_batch_id || "",
        PaidBy: row.paid_by || "",
      })),
    },
    {
      name: "Purchase Returns",
      rows: db.purchaseReturns.map((row) => ({
        Return: row.return_no,
        Date: row.return_date,
        Supplier: row.supplier_name,
        Invoice: row.invoice_number,
        Reason: row.reason_type,
        Settlement: row.settlement_type,
        Value: asNumber(row.total_amount),
        EnteredBy: row.entered_by,
      })),
    },
    {
      name: "Credit",
      rows: dueCredits.map((credit) => ({
        Customer: credit.customerName,
        Bill: credit.billNo,
        Total: credit.subtotal,
        Paid: credit.amountPaid,
        Balance: credit.creditAmount,
        DueDate: credit.dueDate || "",
        Status: credit.status,
      })),
    },
    {
      name: "Expenses Deposits",
      rows: [
        ...branchExpenses.map((entry) => ({ Type: "Expense", Date: entry.expenseDate, Details: `${entry.category} - ${entry.description}`, Amount: entry.amount, ModeOrBank: entry.mode.toUpperCase() })),
        ...branchDeposits.map((entry) => ({ Type: "Bank Deposit", Date: entry.depositDate, Details: entry.remarks || entry.transactionRef || entry.slipNo || "", Amount: entry.amount, ModeOrBank: entry.bankAccount })),
      ],
    },
    {
      name: "Waste Quotations",
      rows: [
        ...branchWaste.map((entry) => ({ Type: "Waste", Date: entry.createdAt, Reference: entry.logType, Details: `${entry.itemName} - ${entry.reason}`, ValueOrQty: `${entry.quantity} ${entry.unit}`, Status: entry.verifiedBy })),
        ...branchQuotes.map((entry) => ({ Type: "Quotation", Date: entry.createdAt, Reference: entry.quoteNo, Details: entry.customerName, ValueOrQty: entry.total, Status: entry.status })),
      ],
    },
  ]);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Net Sales" value={money(netSales)} sub={`${props.fromDate} to ${props.toDate}`} icon={<IndianRupee className="size-5" />} tone="green" />
        <Kpi label="Returns + Discounts" value={money(returnAmount + discountAmount)} icon={<RotateCcw className="size-5" />} tone="red" />
        <Kpi label="Supplier Due" value={money(supplierDue)} icon={<Truck className="size-5" />} tone="amber" />
        <Kpi label="Purchase Returns" value={money(purchaseReturnValue)} icon={<Package className="size-5" />} tone="purple" />
      </div>

      {db.error && <div className="rounded-2xl bg-amber-50 p-3 text-sm font-bold text-amber-900 ring-1 ring-amber-100">Some database report sources could not load. Available reports are still shown. {db.error}</div>}

      <Panel
        title="SNB Branch Report Summary"
        icon={<FileSpreadsheet className="size-4" />}
        action={<div className="flex flex-wrap gap-2">{refreshButton}<button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => printOverview({ ...props, grossSales, netSales, returnAmount }, "SNB")}><Printer className="size-4" /> Print</button><button className={cn(btnCls, "bg-slate-950 text-white")} onClick={downloadBranchWorkbook}><Download className="size-4" /> Excel Workbook</button></div>}
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["Gross sales", grossSales, "Before discounts and returns"],
            ["Discounts", -discountAmount, "Bill and item discounts"],
            ["Sales returns", -returnAmount, "Customer return impact"],
            ["Net sales", netSales, "Final sales value"],
            ["Collections", collectionTotal, "Cash, UPI, card, credit and advance"],
            ["Purchase invoices", purchaseTotal, "Supplier invoice value"],
            ["Purchase returns", -purchaseReturnValue, "Damaged/returned purchase value"],
            ["Supplier due", supplierDue, "Current payable after payments and returns"],
          ].map(([label, value, note]) => (
            <div key={String(label)} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">{label}</p>
              <p className={cn("mt-1 text-xl font-black tabular-nums", Number(value) < 0 ? "text-red-600" : "text-slate-950")}>{money(Number(value))}</p>
              <p className="mt-1 text-[11px] font-bold text-slate-500">{note}</p>
            </div>
          ))}
        </div>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Item-wise Sales" icon={<Package className="size-4" />} action={<button className={cn(btnCls, "bg-slate-950 text-white")} onClick={() => csvDownload("SNB_Item_Wise_Sales.xls", db.itemSales.map((row) => ({ Date: row.business_date, Item: row.item_name, Unit: row.unit || "", Quantity: asNumber(row.quantity_sold), Gross: asNumber(row.gross_sales), Discount: asNumber(row.item_discount), Tax: asNumber(row.tax), Net: asNumber(row.net_item_sales), Bills: asNumber(row.bill_count) })))}><Download className="size-4" /> Excel</button>}>
          <DataTable headers={["Date", "Item", "Unit", "Qty", "Gross", "Discount", "Tax", "Net", "Bills"]} rows={db.itemSales.map((row) => [row.business_date, row.item_name, row.unit || "-", asNumber(row.quantity_sold), money(asNumber(row.gross_sales)), money(asNumber(row.item_discount)), money(asNumber(row.tax)), money(asNumber(row.net_item_sales)), asNumber(row.bill_count)])} empty="No item-wise database sales for this date range." />
        </Panel>

        <Panel title="Category-wise Sales" icon={<BarChart3 className="size-4" />} action={<button className={cn(btnCls, "bg-slate-950 text-white")} onClick={() => csvDownload("SNB_Category_Wise_Sales.xls", db.categorySales.map((row) => ({ Date: row.business_date, Category: row.category, Quantity: asNumber(row.quantity_sold), Gross: asNumber(row.gross_sales), Discount: asNumber(row.item_discount), Net: asNumber(row.net_item_sales), Bills: asNumber(row.bill_count) })))}><Download className="size-4" /> Excel</button>}>
          <DataTable headers={["Date", "Category", "Qty", "Gross", "Discount", "Net", "Bills"]} rows={db.categorySales.map((row) => [row.business_date, row.category, asNumber(row.quantity_sold), money(asNumber(row.gross_sales)), money(asNumber(row.item_discount)), money(asNumber(row.net_item_sales)), asNumber(row.bill_count)])} empty="No category-wise database sales for this date range." />
        </Panel>

        <Panel title="Discount Report" icon={<Receipt className="size-4" />} action={<button className={cn(btnCls, "bg-slate-950 text-white")} onClick={() => csvDownload("SNB_Discount_Report.xls", db.discountBills.map((row) => ({ Bill: row.bill_no, DateTime: row.bill_datetime, Cashier: row.cashier || "", Salesperson: row.salesperson || "", Customer: row.customer_name || "", Subtotal: asNumber(row.subtotal), Discount: asNumber(row.discount), DiscountPercent: asNumber(row.effective_discount_percent), Tax: asNumber(row.tax), RoundOff: asNumber(row.round_off), Total: asNumber(row.total) })))}><Download className="size-4" /> Excel</button>}>
          <DataTable headers={["Bill", "Date", "Cashier", "Salesperson", "Customer", "Subtotal", "Discount", "%", "Tax", "Total"]} rows={db.discountBills.map((row) => [row.bill_no, fmtDateTime(row.bill_datetime), row.cashier || "Legacy / Unattributed", row.salesperson || "-", row.customer_name || "Walk-in", money(asNumber(row.subtotal)), money(asNumber(row.discount)), `${asNumber(row.effective_discount_percent).toFixed(2)}%`, money(asNumber(row.tax)), money(asNumber(row.total))])} empty="No discounted bills for this date range." />
        </Panel>

        <Panel title="Daily Counter Summary" icon={<CalendarClock className="size-4" />} action={<button className={cn(btnCls, "bg-slate-950 text-white")} onClick={() => csvDownload("SNB_Daily_Counter_Summary.xls", db.dailySummary.map((row) => ({ Date: row.business_date, ClosedCounters: asNumber(row.closed_counter_count), OpenCounters: asNumber(row.open_counter_count), Gross: asNumber(row.gross_sales), Discounts: asNumber(row.discounts), Returns: asNumber(row.returns), Net: asNumber(row.net_sales), Cash: asNumber(row.cash_sales), UPI: asNumber(row.upi_sales), Card: asNumber(row.card_sales), CreditSales: asNumber(row.credit_sales), CreditCollected: asNumber(row.credit_collected), Advance: asNumber(row.advance_collected), ExpectedCash: asNumber(row.expected_cash), CountedCash: asNumber(row.counted_cash), Difference: asNumber(row.difference) })))}><Download className="size-4" /> Excel</button>}>
          <DataTable headers={["Date", "Closed", "Open", "Gross", "Discounts", "Returns", "Net", "Cash", "UPI", "Card", "Credit", "Credit Collected", "Advance", "Expected", "Counted", "Difference"]} rows={db.dailySummary.map((row) => [row.business_date, asNumber(row.closed_counter_count), asNumber(row.open_counter_count), money(asNumber(row.gross_sales)), money(asNumber(row.discounts)), money(asNumber(row.returns)), money(asNumber(row.net_sales)), money(asNumber(row.cash_sales)), money(asNumber(row.upi_sales)), money(asNumber(row.card_sales)), money(asNumber(row.credit_sales)), money(asNumber(row.credit_collected)), money(asNumber(row.advance_collected)), money(asNumber(row.expected_cash)), money(asNumber(row.counted_cash)), money(asNumber(row.difference))])} empty="No daily counter summaries for this date range." />
        </Panel>
      </div>

      <Panel title="Supplier Outstanding Position" icon={<Truck className="size-4" />} action={<button className={cn(btnCls, "bg-slate-950 text-white")} onClick={() => csvDownload("SNB_Supplier_Outstanding.xls", db.supplierOutstanding.map((row) => ({ Supplier: row.supplier_name, Invoice: row.invoice_number, InvoiceDate: row.invoice_date || "", Total: asNumber(row.total_amount), Returned: asNumber(row.return_amount), Paid: asNumber(row.paid_amount), Balance: asNumber(row.balance_amount), PaymentMethod: row.payment_method || "", SyncStatus: row.sync_status || "" })))}><Download className="size-4" /> Excel</button>}>
        <DataTable headers={["Supplier", "Invoice", "Date", "Total", "Returned", "Paid", "Balance", "Payment", "Stock Sync"]} rows={db.supplierOutstanding.map((row) => [row.supplier_name, row.invoice_number, row.invoice_date || "-", money(asNumber(row.total_amount)), money(asNumber(row.return_amount)), money(asNumber(row.paid_amount)), <span key="balance" className="font-black text-red-600">{money(asNumber(row.balance_amount))}</span>, row.payment_method || "-", row.sync_status || "-"])} empty="No supplier invoices found." />
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Supplier Payments" icon={<WalletCards className="size-4" />}>
          <DataTable headers={["Date", "Supplier", "Amount", "Mode", "Reference", "Batch", "Paid By"]} rows={db.supplierPayments.map((row) => [fmtDateTime(row.payment_date), row.supplier_name, money(asNumber(row.amount)), row.payment_method.toUpperCase(), row.reference_no || "-", row.payment_batch_id || "-", row.paid_by || "-"])} empty="No supplier payments for this date range." />
        </Panel>
        <Panel title="Purchase Returns" icon={<RotateCcw className="size-4" />}>
          <DataTable headers={["Return", "Date", "Supplier", "Invoice", "Reason", "Settlement", "Value", "Entered By"]} rows={db.purchaseReturns.map((row) => [row.return_no, row.return_date, row.supplier_name, row.invoice_number, row.reason_type, row.settlement_type, money(asNumber(row.total_amount)), row.entered_by])} empty="No purchase returns for this date range." />
        </Panel>
      </div>

      <Panel title="Due Customer Credits" icon={<WalletCards className="size-4" />}>
        <DataTable headers={["Customer", "Bill", "Total", "Paid", "Balance", "Due Date", "Status"]} rows={dueCredits.map((credit) => [credit.customerName, credit.billNo, money(credit.subtotal), money(credit.amountPaid), money(credit.creditAmount), credit.dueDate || "-", credit.status])} empty="No due credit records." />
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Expenses & Bank Deposits" icon={<Landmark className="size-4" />}>
          <DataTable headers={["Type", "Date", "Details", "Amount", "Mode / Bank"]} rows={[...branchExpenses.map((entry) => ["Expense", fmtDate(entry.expenseDate), `${entry.category} - ${entry.description}`, money(entry.amount), entry.mode.toUpperCase()]), ...branchDeposits.map((entry) => ["Bank Deposit", fmtDate(entry.depositDate), entry.remarks || entry.transactionRef || entry.slipNo || "-", money(entry.amount), entry.bankAccount])]} empty="No expenses or deposits for this date range." />
        </Panel>
        <Panel title="Waste & Quotations" icon={<Trash2 className="size-4" />}>
          <DataTable headers={["Type", "Date", "Reference", "Details", "Value / Qty", "Status"]} rows={[...branchWaste.map((entry) => ["Waste", fmtDateTime(entry.createdAt), entry.logType, `${entry.itemName} - ${entry.reason}`, `${entry.quantity} ${entry.unit}`, entry.verifiedBy]), ...branchQuotes.map((entry) => ["Quotation", fmtDateTime(entry.createdAt), entry.quoteNo, entry.customerName, money(entry.total), entry.status])]} empty="No waste or quotations for this date range." />
        </Panel>
      </div>
    </div>
  );
}

// FEATURE (audit 2026-08-28): SNB Stock Count 2-person split — "SNB Admin
// can release" a stuck claim (someone claimed a stock but went home /
// crashed before clicking Done, blocking the other person for the rest of
// the day). Auto-release after inactivity is the primary safety net (see
// claim_stock_count_group's idle-timeout logic); this is the deliberate
// manual override for when they don't want to wait it out.
function StockCountClaimsPanel({ userName }: { userName: string }) {
  const [claims, setClaims] = useState<StockCountGroupClaim[]>([]);
  const [loading, setLoading] = useState(true);
  const [releasingGroup, setReleasingGroup] = useState<string | null>(null);
  const [error, setError] = useState("");
  const businessDate = useMemo(() => stockCountBusinessDate(), []);

  const load = async () => {
    try {
      const rows = await fetchStockCountClaims(BRANCH, businessDate);
      setClaims(rows);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load stock count status.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    const unsubscribe = subscribeStockCountClaims();
    const onChange = () => void load();
    window.addEventListener("stock-count-claims-changed", onChange);
    return () => {
      unsubscribe();
      window.removeEventListener("stock-count-claims-changed", onChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessDate]);

  if (loading || claims.length === 0) return null;

  const release = async (group: "stock_1" | "stock_2") => {
    setReleasingGroup(group);
    setError("");
    try {
      await releaseStockCountClaim(BRANCH, businessDate, group as "stock_1" | "stock_2", userName, "Released by SNB Admin");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not release this stock group.");
    } finally {
      setReleasingGroup(null);
    }
  };

  return (
    <Panel title="Today's Stock Count — In Progress" icon={<ClipboardCheck className="size-4" />}>
      {error && <p className="mb-2 text-xs font-bold text-red-600">{error}</p>}
      <div className="space-y-2">
        {claims.map((claim) => (
          <div key={claim.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-50 px-4 py-3">
            <div>
              <p className="text-sm font-black text-slate-900">{claim.stock_group === "stock_1" ? "Stock 1" : "Stock 2"} — {claim.claimed_by}</p>
              <p className="text-xs font-semibold text-slate-500">
                {claim.status === "done" ? "Done, waiting on the other stock" : "Still counting"} · claimed {new Date(claim.claimed_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void release(claim.stock_group as "stock_1" | "stock_2")}
              disabled={releasingGroup === claim.stock_group}
              className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-black text-red-600 hover:bg-red-50 disabled:opacity-50"
              title="Release this claim so someone else can take it"
            >
              <RotateCcw className="size-3.5" /> {releasingGroup === claim.stock_group ? "Releasing..." : "Release"}
            </button>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function StockAuditTab({
  userName,
  branchStock,
  fetchBranchData,
  setNotice,
}: {
  userName: string;
  branchStock: Array<{ itemName: string; price: number | null }>;
  fetchBranchData: (branch: Branch, force?: boolean, scopes?: BranchDataScope[]) => Promise<void>;
  setNotice: (message: string) => void;
}) {
  const catalogItems = useSNBCatalog();
  const { stockCountReports, updateStockCountPhysicalQty, confirmStockCountReport } = useBranchOpsStore();
  const { refreshing: auditRefreshing, refresh: refreshAudit } = useOpsStoreRefresh();
  const [savingId, setSavingId] = useState("");
  const [savingLine, setSavingLine] = useState("");
  const [physicalDrafts, setPhysicalDrafts] = useState<Record<string, string>>({});
  const [reversingId, setReversingId] = useState("");
  // BUG FIX (2026-09-17): window.confirm() here never actually resolves in
  // some embedded/kiosk browser contexts (native dialogs suppressed) --
  // "Confirm & Save" looked completely dead with no error and no feedback.
  // An in-app confirmation works everywhere a native dialog might not.
  const [confirmingReportId, setConfirmingReportId] = useState<string | null>(null);
  const [reportReversals, setReportReversals] = useState<Record<string, { by: string; reason: string; at: string }>>({});
  const [sort, setSort] = useState<{ field: "difference" | "value"; direction: "asc" | "desc" }>({
    field: "difference",
    direction: "desc",
  });
  // PERF FIX (2026-09-26): "click on the stock audit tab it takes 5 sec to
  // reflect" — confirmed live and by reading the render code: this used to
  // render the FULL line-item table (System Qty, Physical Qty input,
  // Difference, Difference Value, Edit History — a real <table> with a min
  // width of 1100px) for ALL 90 reports at once (not just the 17 pending
  // ones), unconditionally, the instant this tab mounted — no new network
  // fetch involved at all (stockCountReports was already in the store from
  // login), so this was purely a client-side render-cost problem: with
  // ~1682 total difference lines across all reports, that's thousands of
  // interactive table rows (each with a number input + Save button)
  // mounted at once. Collapsed every report to a summary header by
  // default; the line-item table now only renders for a report the admin
  // actually expands.
  const [expandedReportIds, setExpandedReportIds] = useState<Set<string>>(new Set());
  const toggleReportExpanded = (id: string) => setExpandedReportIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  // AUDIT CONTROL (2026-09-08): "Create a new sub tab called Audit Control —
  // the Admin should have the power to add new stock audit persons, select
  // which items each should audit, and add department/category and items
  // under those." Sibling sub-tab alongside the existing report review,
  // same inline segmented-button pattern WasteLogsTab already uses.
  const [topSubTab, setTopSubTab] = useState<"reports" | "control">("reports");
  const reports = stockCountReports
    .filter((report) => report.branch === BRANCH)
    .sort((a, b) => Number(new Date(b.createdAt)) - Number(new Date(a.createdAt)));
  const pending = reports.filter((report) => report.status === "Pending Admin Review");
  const postingIssueText = (issue: StockCountPostingIssue, unit?: string) => {
    if (issue.reason === "COUNT_BELOW_RESERVED" || issue.physicalQty < issue.reservedQuantity) {
      const orders = issue.advanceOrders?.length ? ` for ${issue.advanceOrders.join(", ")}` : "";
      return `Counted ${roundQty(issue.physicalQty)} ${unit ?? ""}, with ${roundQty(issue.reservedQuantity)} ${unit ?? ""} reserved${orders}. Resolve the advance reservation, then recount.`;
    }
    if (issue.reason === "STOCK_CHANGED_SINCE_COUNT") return "Stock moved after the count. Recount this item before posting.";
    return issue.reason;
  };

  useEffect(() => {
    let mounted = true;
    void supabase
      .from("branch_operation_records")
      .select("record_id, actor, payload, created_at")
      .eq("branch", BRANCH)
      .eq("record_type", "stock_count_reversal")
      .then(({ data }) => {
        if (!mounted) return;
        const next: Record<string, { by: string; reason: string; at: string }> = {};
        ((data || []) as Array<Record<string, unknown>>).forEach((row) => {
          const payload = (row.payload || {}) as Record<string, unknown>;
          next[String(row.record_id)] = {
            by: String(row.actor || payload.reversedBy || "Admin"),
            reason: String(payload.reason || ""),
            at: String(payload.reversedAt || row.created_at || ""),
          };
        });
        setReportReversals(next);
      });
    return () => { mounted = false; };
  }, []);

  const itemMeta = useMemo(() => {
    const map = new Map<string, { price: number; category: string; unit: "kg" | "pcs" }>();
    catalogItems.forEach((item) => {
      map.set(normal(item.name), { price: Number(item.price || 0), category: String(item.category || "-"), unit: item.uom === "Kgs" ? "kg" : "pcs" });
    });
    branchStock.forEach((item) => {
      const key = normal(item.itemName);
      const current = map.get(key) ?? { price: 0, category: "-", unit: "pcs" as const };
      const livePrice = Number(item.price);
      map.set(key, { ...current, price: Number.isFinite(livePrice) && livePrice > 0 ? livePrice : current.price });
    });
    return map;
  }, [branchStock, catalogItems]);

  const linePrice = (itemName: string) => itemMeta.get(normal(itemName))?.price ?? 0;
  // BUG FIX (2026-09-26): "Groundnut Biscuit showing as pcs instead of Kg,
  // keeps happening for different items" — the review table used to trust
  // line.unit exactly as it was captured in stock_count_reports at
  // SUBMISSION time. Confirmed live: for Groundnut Biscuit, both the
  // current SNB catalog (uom='Kgs') and the current branch_stock row
  // (unit='kg') are correct RIGHT NOW — so a report line showing 'pcs' can
  // only be a stale snapshot from whenever it was originally submitted
  // (e.g. before the catalog/stock unit was itself corrected), which never
  // gets refreshed once baked into the report. The catalog is the single
  // source of truth for what unit an item should be measured in, so the
  // review screen now cross-checks against it live instead of trusting the
  // frozen snapshot — falls back to the stored line.unit only for an item
  // the catalog doesn't have at all (can't happen for anything sellable,
  // but keeps this safe for any legacy/removed item name).
  const correctLineUnit = (line: { itemName: string; unit?: string }) =>
    itemMeta.get(normal(line.itemName))?.unit ?? line.unit;
  const lineValue = (line: { itemName: string; difference: number }) =>
    Math.round(Number(line.difference || 0) * linePrice(line.itemName) * 100) / 100;
  const openDifferences = pending.reduce(
    (sum, report) => sum + report.lines.filter((line) => line.difference !== 0).length,
    0,
  );
  const openVarianceValue = pending.reduce(
    (sum, report) => sum + report.lines.reduce((lineSum, line) => lineSum + Math.abs(lineValue(line)), 0),
    0,
  );

  const toggleSort = (field: "difference" | "value") => {
    setSort((current) => ({
      field,
      direction: current.field === field && current.direction === "desc" ? "asc" : "desc",
    }));
  };

  const sortedLines = (report: (typeof reports)[number]) =>
    [...report.lines].sort((a, b) => {
      const left = sort.field === "difference" ? Number(a.difference || 0) : lineValue(a);
      const right = sort.field === "difference" ? Number(b.difference || 0) : lineValue(b);
      const result = left - right;
      return (sort.direction === "asc" ? result : -result) || a.itemName.localeCompare(b.itemName);
    });

  const savePhysicalQty = async (report: (typeof reports)[number], line: (typeof report.lines)[number]) => {
    const key = `${report.id}::${line.itemName}`;
    const raw = physicalDrafts[key] ?? String(line.physicalQty);
    if (raw.trim() === "") {
      setNotice("Enter a physical quantity before saving.");
      return;
    }
    const quantity = Number(raw);
    if (!Number.isFinite(quantity) || quantity < 0) {
      setNotice("Physical stock must be a valid number greater than or equal to zero.");
      return;
    }
    const unit = String(correctLineUnit(line) || "").toLowerCase();
    if ((unit === "pcs" || unit.includes("nos")) && !Number.isInteger(quantity)) {
      setNotice("Piece items must use a whole-number physical quantity.");
      return;
    }
    const rounded = Math.round(quantity * 1000) / 1000;
    if (Math.abs(rounded - Number(line.physicalQty || 0)) < 0.0001) {
      setNotice(`${line.itemName} already has physical stock ${rounded}.`);
      return;
    }
    const ok = window.confirm(
      `Change ${line.itemName} physical stock in ${report.reportNo} from ${line.physicalQty} to ${rounded}?`,
    );
    if (!ok) return;
    setSavingLine(key);
    try {
      const error = await updateStockCountPhysicalQty(report.id, line.itemName, rounded, userName);
      if (error) {
        setNotice(error);
        return;
      }
      setPhysicalDrafts((current) => ({ ...current, [key]: String(rounded) }));
      setNotice(`${report.reportNo}: ${line.itemName} physical stock updated to ${rounded}.`);
    } finally {
      setSavingLine("");
    }
  };

  const downloadAudit = () => {
    const rows = reports.flatMap((report) =>
      sortedLines(report).map((line) => {
        const differenceValue = lineValue(line);
        const postingIssue = report.postingIssues?.find(issue => issue.itemName === line.itemName);
        return {
          "Report No": report.reportNo,
          "Report Status": report.status,
          "Reported Date": fmtDateTime(report.createdAt),
          "Reported By": report.reportedBy,
          "Confirmed By": report.confirmedBy || "",
          "Reversed By": reportReversals[report.id]?.by || "",
          "Reversal Reason": reportReversals[report.id]?.reason || "",
          "Reversed At": reportReversals[report.id]?.at ? fmtDateTime(reportReversals[report.id].at) : "",
          Category: itemMeta.get(normal(line.itemName))?.category ?? "-",
          Item: line.itemName,
          Unit: correctLineUnit(line) || "",
          "System Qty": line.systemQty,
          "Physical Qty": line.physicalQty,
          "Posting Exception": postingIssue ? postingIssueText(postingIssue, correctLineUnit(line)) : "",
          "System Qty at Approval": postingIssue?.liveQty ?? "",
          Difference: line.difference,
          "Difference Value": differenceValue,
          "Absolute Difference Value": Math.abs(differenceValue),
          Status: line.difference > 0 ? "Excess" : line.difference < 0 ? "Short" : "Matched",
          "Admin Edited": line.editedAt ? "Yes" : "No",
          "Original Physical Qty": line.originalPhysicalQty ?? line.physicalQty,
          "Edited By": line.editedBy || "",
          "Edited At": line.editedAt ? fmtDateTime(line.editedAt) : "",
        };
      }),
    );
    downloadExcel(
      `${BRANCH}_Stock_Audit_${dateInput()}.xls`,
      `${BRANCH} Stock Audit`,
      rows,
    );
  };

  const confirmReport = async (reportId: string) => {
    const report = reports.find((row) => row.id === reportId);
    if (!report) return;
    if (report.status !== "Pending Admin Review") {
      setNotice(`${report.reportNo} is already ${report.status}.`);
      return;
    }
    setConfirmingReportId(null);
    setSavingId(reportId);
    try {
      const { data: rpcData, error: rpcError } = await supabase.rpc("confirm_branch_stock_count_report", {
        p_report_id: report.id,
        p_confirmed_by: userName,
      });
      if (rpcError) {
        setNotice(`Stock count confirmation failed: ${rpcError.message}`);
        return;
      }
      const result = rpcData as { skipped?: StockCountPostingIssue[] } | null;
      const skipped = Array.isArray(result?.skipped) ? result.skipped : [];
      confirmStockCountReport(report.id, userName, skipped);
      if (skipped.length > 0) {
        const names = skipped.map((s) => s.itemName).join(", ");
        setNotice(
          `${report.reportNo} confirmed with ${skipped.length} unposted item(s): ${names}. Review the posting exceptions on the report.`,
        );
      } else {
        setNotice(`${report.reportNo} confirmed. SNB stock updated and variance sent to Owner/Admin.`);
      }
      await fetchBranchData(BRANCH, true, ['stock']);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not confirm or refresh the stock count. Refresh Stock Audit before retrying.");
    } finally {
      setSavingId("");
    }
  };

  const reverseReport = async (reportId: string) => {
    const report = reports.find((row) => row.id === reportId);
    if (!report || report.status !== "Confirmed") return;
    if (reportReversals[report.id]) {
      setNotice(`${report.reportNo} was already reversed.`);
      return;
    }
    const reason = window.prompt(`Reason for reversing ${report.reportNo}?`)?.trim() || "";
    if (!reason) {
      setNotice("A reversal reason is mandatory.");
      return;
    }
    if (!window.confirm(`Reverse ${report.reportNo} and restore the exact pre-confirmation quantities? This is blocked if stock changed after confirmation.`)) return;
    setReversingId(report.id);
    try {
      const { data, error } = await supabase.rpc("reverse_branch_stock_count_report", {
        p_report_id: report.id,
        p_reversed_by: userName,
        p_reason: reason,
      });
      if (error) {
        setNotice(`Stock audit reversal failed: ${error.message}`);
        return;
      }
      const payload = (data || {}) as Record<string, unknown>;
      setReportReversals((current) => ({ ...current, [report.id]: { by: userName, reason, at: new Date().toISOString() } }));
      await fetchBranchData(BRANCH, false, ['stock']); // EGRESS FIX: stock count reversal only touches stock
      setNotice(`${String(payload.reportNo || report.reportNo)} reversed. Pre-confirmation stock was restored.`);
    } finally {
      setReversingId("");
    }
  };

  const confirmingReport = confirmingReportId ? reports.find((row) => row.id === confirmingReportId) : null;

  return (
    <div className="space-y-4">
      {confirmingReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-sm font-black">Confirm {confirmingReport.reportNo}?</h3>
            <p className="mt-1 text-xs font-semibold text-slate-500">
              Confirm to post the physical count. Items with a reservation conflict or a changed stock balance will be flagged for review.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmingReportId(null)} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")}>Cancel</button>
              <button type="button" onClick={() => void confirmReport(confirmingReport.id)} className={cn(btnCls, "bg-orange-500 text-white shadow-lg shadow-orange-200")}>
                Confirm & Save
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={() => setTopSubTab("reports")} className={cn(btnCls, topSubTab === "reports" ? "bg-orange-500 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200")}>Reports</button>
        <button type="button" onClick={() => setTopSubTab("control")} className={cn(btnCls, topSubTab === "control" ? "bg-orange-500 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200")}>Audit Control</button>
      </div>
      {topSubTab === "control" ? (
        <AuditControlPanel userName={userName} />
      ) : (
      <>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Pending Reports" value={pending.length} icon={<ClipboardCheck className="size-4" />} tone="amber" />
        <Kpi label="Total Reports" value={reports.length} icon={<PackageCheck className="size-4" />} tone="blue" />
        <Kpi label="Open Difference Lines" value={openDifferences} icon={<AlertTriangle className="size-4" />} tone="red" />
        <Kpi label="Open Variance Value" value={money(openVarianceValue)} icon={<IndianRupee className="size-4" />} tone={openVarianceValue ? "red" : "green"} />
      </div>

      <div className="flex flex-col gap-3 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-black text-slate-900">Admin stock verification</p>
          <p className="text-xs font-semibold text-slate-500">Pending physical quantities can be corrected before confirmation. Click Difference or Difference Value to sort.</p>
        </div>
        <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void refreshAudit()} disabled={auditRefreshing} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")}>
          <RefreshCcw className={cn("size-4", auditRefreshing && "animate-spin")} /> Refresh
        </button>
        <button type="button" onClick={downloadAudit} className={cn(btnCls, "bg-emerald-600 text-white shadow-lg shadow-emerald-100")}>
          <FileSpreadsheet className="size-4" /> Download Excel
        </button>
        </div>
      </div>

      <StockCountClaimsPanel userName={userName} />

      {reports.length === 0 ? (
        <Panel title="Incoming Stock Count Reports" icon={<ClipboardCheck className="size-4" />}>
          <p className="text-sm font-bold text-slate-500">No SNB receiver stock-count reports submitted yet.</p>
        </Panel>
      ) : (
        reports.map((report) => {
          const isExpanded = expandedReportIds.has(report.id);
          const postingIssues = new Map(report.postingIssues?.map(issue => [issue.itemName, issue]));
          return (
          <Panel
            key={report.id}
            title={`${report.reportNo} - ${postingIssues.size && report.status === "Confirmed" ? "Confirmed with exceptions" : report.status}`}
            icon={<ClipboardCheck className="size-4" />}
            action={
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleReportExpanded(report.id)}
                  className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")}
                >
                  <ChevronDown className={cn("size-4 transition", isExpanded && "rotate-180")} />
                  {isExpanded ? "Collapse" : `View ${report.lines.length} item${report.lines.length === 1 ? "" : "s"}`}
                </button>
                {report.status === "Pending Admin Review" ? (
                  <button
                    type="button"
                    disabled={savingId === report.id || Boolean(savingLine)}
                    onClick={() => setConfirmingReportId(report.id)}
                    className={cn(btnCls, "bg-orange-500 text-white shadow-lg shadow-orange-200 disabled:opacity-50")}
                  >
                    {savingId === report.id ? "Saving..." : "Confirm & Save"}
                  </button>
                ) : reportReversals[report.id] ? (
                  <StatusBadge tone="amber">Reversed</StatusBadge>
                ) : postingIssues.size ? (
                  <StatusBadge tone="amber">{postingIssues.size} unposted</StatusBadge>
                ) : (
                  <button
                    type="button"
                    disabled={reversingId === report.id}
                    onClick={() => void reverseReport(report.id)}
                    className={cn(btnCls, "bg-red-600 text-white shadow-lg shadow-red-100 disabled:opacity-50")}
                  >
                    <RotateCcw className="size-4" /> {reversingId === report.id ? "Reversing..." : "Reverse Confirmation"}
                  </button>
                )}
              </div>
            }
          >
            <div className="mb-3 grid gap-2 text-xs font-bold text-slate-500 sm:grid-cols-3">
              <span>Reported by: <b className="text-slate-900">{report.reportedBy}</b></span>
              <span>Date: <b className="text-slate-900">{fmtDateTime(report.createdAt)}</b></span>
              <span>Confirmed by: <b className="text-slate-900">{report.confirmedBy || "-"}</b></span>
              {reportReversals[report.id] && <span className="sm:col-span-3 rounded-xl bg-red-50 p-2 text-red-700">Reversed by <b>{reportReversals[report.id].by}</b> · {reportReversals[report.id].at ? fmtDateTime(reportReversals[report.id].at) : ""} · {reportReversals[report.id].reason}</span>}
            </div>
            {!isExpanded ? (
              <button type="button" onClick={() => toggleReportExpanded(report.id)} className="w-full rounded-2xl border border-dashed border-slate-200 bg-slate-50 py-3 text-xs font-black text-slate-500 hover:bg-slate-100">
                Click to load and review {report.lines.length} item{report.lines.length === 1 ? "" : "s"}
              </button>
            ) : (
            <div className="overflow-x-auto rounded-3xl border border-slate-200">
              <table className="w-full min-w-[1100px] text-sm">
                <thead className="bg-slate-50 text-left text-[11px] font-black uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Item</th>
                    <th className="px-4 py-3 text-right">System Qty at Count</th>
                    <th className="px-4 py-3">Physical Qty</th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => toggleSort("difference")} className="ml-auto flex items-center gap-1" title="Sort by stock difference">
                        Difference
                        <ChevronDown className={cn("size-3 transition", sort.field !== "difference" && "opacity-30", sort.field === "difference" && sort.direction === "asc" && "rotate-180")} />
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => toggleSort("value")} className="ml-auto flex items-center gap-1" title="Sort by difference value">
                        Difference Value
                        <ChevronDown className={cn("size-3 transition", sort.field !== "value" && "opacity-30", sort.field === "value" && sort.direction === "asc" && "rotate-180")} />
                      </button>
                    </th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Edit History</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {sortedLines(report).map((line) => {
                    const key = `${report.id}::${line.itemName}`;
                    const draft = physicalDrafts[key] ?? String(line.physicalQty);
                    const parsedDraft = Number(draft);
                    const changed = draft.trim() !== "" && Number.isFinite(parsedDraft) && Math.abs(parsedDraft - Number(line.physicalQty || 0)) >= 0.0001;
                    const differenceValue = lineValue(line);
                    const displayUnit = correctLineUnit(line);
                    const postingIssue = postingIssues.get(line.itemName);
                    const unit = String(displayUnit || "").toLowerCase();
                    const step = unit === "pcs" || unit.includes("nos") ? "1" : "0.001";
                    return (
                      <tr key={line.itemName} className="align-top hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <p className="font-black text-slate-900">{line.itemName}</p>
                          <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">{itemMeta.get(normal(line.itemName))?.category ?? "-"}</p>
                        </td>
                        <td className="px-4 py-3 text-right font-black tabular-nums text-slate-700">{roundQty(line.systemQty)} {displayUnit}</td>
                        <td className="px-4 py-3">
                          {report.status === "Pending Admin Review" ? (
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                min="0"
                                step={step}
                                value={draft}
                                onChange={(event) => {
                                  // BUG FIX (2026-09-08): "for Pcs don't allow the decimal" —
                                  // step alone doesn't stop typing "2.5"; strip it as-typed.
                                  const sanitized = sanitizeDecimalInput(event.target.value, step !== "1");
                                  setPhysicalDrafts((current) => ({ ...current, [key]: sanitized }));
                                }}
                                className="w-28 rounded-xl border border-slate-200 bg-white px-3 py-2 text-right font-black tabular-nums outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
                                aria-label={`Edit physical stock for ${line.itemName}`}
                              />
                              <span className="text-xs font-bold text-slate-400">{displayUnit}</span>
                              <button
                                type="button"
                                disabled={!changed || savingLine === key}
                                onClick={() => savePhysicalQty(report, line)}
                                className="rounded-xl bg-slate-950 px-3 py-2 text-xs font-black text-white disabled:cursor-not-allowed disabled:opacity-35"
                              >
                                {savingLine === key ? "Saving..." : "Save"}
                              </button>
                            </div>
                          ) : (
                            <span className="font-black tabular-nums">{roundQty(line.physicalQty)} {displayUnit}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <StatusBadge tone={line.difference === 0 ? "green" : line.difference > 0 ? "blue" : "red"}>
                            {/* BUG FIX (2026-09-08): "max decimal points should be
                                3" — line.difference is a raw physical-minus-system
                                float subtraction; rendered directly it showed IEEE-754
                                drift like "0.04200000000000004". */}
                            {line.difference > 0 ? `+${roundQty(line.difference)}` : roundQty(line.difference)}
                          </StatusBadge>
                        </td>
                        <td className={cn("px-4 py-3 text-right font-black tabular-nums", differenceValue > 0 ? "text-blue-600" : differenceValue < 0 ? "text-red-600" : "text-emerald-700")}>
                          {money(differenceValue)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge tone={line.difference === 0 ? "green" : line.difference > 0 ? "blue" : "red"}>
                            {line.difference > 0 ? "Excess" : line.difference < 0 ? "Short" : "Matched"}
                          </StatusBadge>
                          {postingIssue && (
                            <div className="mt-2 max-w-xs text-xs font-semibold text-amber-800">
                              <p className="font-black">Stock not updated</p>
                              {postingIssue.liveQty != null && <p>System balance at approval {roundQty(postingIssue.liveQty)} {displayUnit}</p>}
                              <p>{postingIssueText(postingIssue, displayUnit)}</p>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-slate-500">
                          {line.editedAt ? (
                            <div className="space-y-1">
                              <p className="font-black text-amber-700">Admin corrected</p>
                              <p>Original: <b className="text-slate-800">{roundQty(line.originalPhysicalQty ?? line.physicalQty)} {displayUnit}</b></p>
                              <p>{line.editedBy || "Admin"} · {fmtDateTime(line.editedAt)}</p>
                            </div>
                          ) : (
                            <span className="text-slate-400">Not edited</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
          </Panel>
          );
        })
      )}
      </>
      )}
    </div>
  );
}

// FEATURE (2026-09-08): Stock Audit's "Audit Control" sub-tab — admin-managed
// roster of stock-audit groups (was a hardcoded "Stock 1"/"Stock 2") plus a
// Department -> Category -> item picker for bulk-assigning who audits what.
function AuditControlPanel({ userName }: { userName: string }) {
  const catalogItems = useSNBCatalog();
  const { departments, loadDepartments, addDepartment, categories, loadCategories, addCategory, assignItemsToDepartment } = useBranchCatalogStore();
  useEffect(() => { void loadDepartments("SNB"); void loadCategories("SNB"); }, [loadDepartments, loadCategories]);

  const [groups, setGroups] = useState<StockAuditGroup[] | null>(null);
  const [groupAssignment, setGroupAssignment] = useState<Map<string, StockGroup>>(new Map());
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [groupError, setGroupError] = useState("");
  const loadGroups = useCallback(async () => {
    setLoadingGroups(true);
    setGroupError("");
    try {
      const [gs, gm] = await Promise.all([
        fetchStockAuditGroups("SNB", { activeOnly: false }),
        fetchStockCountGroupAssignment("SNB"),
      ]);
      setGroups(gs);
      setGroupAssignment(gm);
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : "Could not load audit groups.");
    } finally {
      setLoadingGroups(false);
    }
  }, []);
  useEffect(() => { void loadGroups(); }, [loadGroups]);

  const [newGroupName, setNewGroupName] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const handleAddGroup = async () => {
    const name = newGroupName.trim();
    if (!name) return;
    setCreatingGroup(true);
    setGroupError("");
    try {
      await createStockAuditGroup("SNB", name, userName);
      setNewGroupName("");
      await loadGroups();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : "Could not add this audit person.");
    } finally {
      setCreatingGroup(false);
    }
  };
  const handleDeactivateGroup = async (slug: string, name: string) => {
    if (!window.confirm(`Remove "${name}" from the audit roster? Items currently assigned to them keep their assignment, but no one will be able to claim this group for counting anymore.`)) return;
    try {
      await deactivateStockAuditGroup("SNB", slug, userName);
      await loadGroups();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "Could not remove this audit person.");
    }
  };

  // Department -> Category -> items picker for bulk assignment.
  const [deptFilter, setDeptFilter] = useState("");
  const [catFilter, setCatFilter] = useState("");
  const [newDept, setNewDept] = useState("");
  const [newCat, setNewCat] = useState("");
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [assignTarget, setAssignTarget] = useState("");
  const [assigning, setAssigning] = useState(false);
  const [assignMsg, setAssignMsg] = useState("");
  // FEATURE (2026-09-08): "if there are any missing items also notify the
  // SNB Admin in Stock Audit -> Audit Control" — an active catalog item with
  // no stock_count_group assigned is never seen by anyone's count screen
  // (SnbSplitStockCountPanel only ever shows items matching a claimed
  // group), so it silently never gets audited. Surfaced as a banner right
  // here rather than a separate notification channel, since this tab is
  // exactly where the admin can act on it immediately.
  const [showOnlyUnassigned, setShowOnlyUnassigned] = useState(false);
  const unassignedItems = useMemo(
    () => catalogItems.filter((item) => !groupAssignment.has(item.name)),
    [catalogItems, groupAssignment],
  );

  const filteredItems = useMemo(() => catalogItems.filter((item) =>
    (!deptFilter || item.department === deptFilter)
    && (!catFilter || item.category === catFilter)
    && (!showOnlyUnassigned || !groupAssignment.has(item.name)),
  ), [catalogItems, deptFilter, catFilter, showOnlyUnassigned, groupAssignment]);
  const selectedBarcodes = Object.entries(selected).filter(([, v]) => v).map(([k]) => Number(k));
  const toggleSelected = (barcode: number) => setSelected((prev) => ({ ...prev, [barcode]: !prev[barcode] }));
  const selectAllFiltered = () => setSelected((prev) => {
    const next = { ...prev };
    filteredItems.forEach((item) => { next[item.barcode] = true; });
    return next;
  });
  const clearSelection = () => setSelected({});

  const handleCreateDept = async () => {
    const name = newDept.trim();
    if (!name) return;
    const err = await addDepartment("SNB", name, userName);
    if (err) setAssignMsg(err);
    else { setNewDept(""); setDeptFilter(name); setAssignMsg(""); }
  };
  const handleCreateCat = async () => {
    const name = newCat.trim();
    if (!name) return;
    const err = await addCategory("SNB", name, userName);
    if (err) setAssignMsg(err);
    else { setNewCat(""); setCatFilter(name); setAssignMsg(""); }
  };

  const handleAssignDepartment = async () => {
    if (selectedBarcodes.length === 0 || !deptFilter) { setAssignMsg("Pick a department and select at least one item first."); return; }
    setAssigning(true);
    setAssignMsg("");
    try {
      const err = await assignItemsToDepartment("SNB", selectedBarcodes, deptFilter, userName);
      setAssignMsg(err || `Assigned ${selectedBarcodes.length} item(s) to "${deptFilter}".`);
      if (!err) clearSelection();
    } finally {
      setAssigning(false);
    }
  };

  const handleAssignGroup = async () => {
    if (selectedBarcodes.length === 0 || !assignTarget) { setAssignMsg("Pick an audit person and select at least one item first."); return; }
    setAssigning(true);
    setAssignMsg("");
    try {
      await assignItemsToStockAuditGroup("SNB", selectedBarcodes, assignTarget, userName);
      const groupName = groups?.find((g) => g.slug === assignTarget)?.name ?? assignTarget;
      setAssignMsg(`Assigned ${selectedBarcodes.length} item(s) to ${groupName} for stock counting.`);
      clearSelection();
      await loadGroups();
    } catch (err) {
      setAssignMsg(err instanceof Error ? err.message : "Could not assign these items.");
    } finally {
      setAssigning(false);
    }
  };

  const activeGroups = (groups ?? []).filter((g) => g.active);
  const itemCountByGroup = useMemo(() => {
    const counts = new Map<string, number>();
    for (const group of groupAssignment.values()) counts.set(group, (counts.get(group) ?? 0) + 1);
    return counts;
  }, [groupAssignment]);

  return (
    <div className="space-y-4">
      {unassignedItems.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-amber-300 bg-amber-50 px-4 py-3 shadow-sm">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-5 shrink-0 text-amber-600" />
            <p className="text-sm font-black text-amber-900">
              {unassignedItems.length} item{unassignedItems.length === 1 ? "" : "s"} {unassignedItems.length === 1 ? "isn't" : "aren't"} assigned to any audit person — {unassignedItems.length === 1 ? "it" : "they"} will never get counted until you assign {unassignedItems.length === 1 ? "it" : "them"}.
            </p>
          </div>
          <button
            type="button"
            onClick={() => { setShowOnlyUnassigned(true); setDeptFilter(""); setCatFilter(""); }}
            className="shrink-0 rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-black text-white hover:bg-amber-700"
          >
            Show unassigned items
          </button>
        </div>
      )}

      <Panel title="Stock-Audit Persons" icon={<ClipboardCheck className="size-4" />}>
        {groupError && <div className="mb-3 rounded-2xl bg-red-50 p-3 text-sm font-black text-red-700 ring-1 ring-red-100">{groupError}</div>}
        {loadingGroups ? (
          <p className="text-sm font-bold text-slate-500">Loading…</p>
        ) : (
          <div className="space-y-2">
            {(groups ?? []).map((g) => (
              <div key={g.slug} className={cn("flex items-center justify-between gap-3 rounded-2xl px-4 py-3 ring-1", g.active ? "bg-white ring-slate-200" : "bg-slate-50 ring-slate-100 opacity-60")}>
                <div>
                  <p className="font-black text-slate-900">{g.name}{!g.active && <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-black uppercase text-slate-600">Removed</span>}</p>
                  <p className="text-xs font-semibold text-slate-500">{itemCountByGroup.get(g.slug) ?? 0} item(s) assigned</p>
                </div>
                {g.active && (
                  <button type="button" onClick={() => void handleDeactivateGroup(g.slug, g.name)} className="rounded-xl bg-red-50 px-3 py-1.5 text-xs font-black text-red-700 ring-1 ring-red-200 hover:bg-red-100">Remove</button>
                )}
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-slate-300 p-3">
              <input value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} placeholder="New audit person's name (e.g. Person 3)" className={cn(inputCls, "max-w-xs")} />
              <button type="button" onClick={() => void handleAddGroup()} disabled={creatingGroup || !newGroupName.trim()} className={cn(btnCls, "bg-emerald-600 text-white disabled:opacity-40")}>
                {creatingGroup ? "Adding…" : "+ Add Audit Person"}
              </button>
            </div>
          </div>
        )}
      </Panel>

      <Panel title="Assign Items to an Audit Person" icon={<Package className="size-4" />}>
        <p className="mb-3 text-xs font-semibold text-slate-500">Filter by department/category to narrow the list, tick the items, then assign them to a department and/or an audit person.</p>
        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <select className={inputCls} value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
                <option value="">All departments</option>
                {departments.SNB.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <input value={newDept} onChange={(e) => setNewDept(e.target.value)} placeholder="+ New department" className={inputCls} />
              <button type="button" onClick={() => void handleCreateDept()} disabled={!newDept.trim()} className={cn(btnCls, "shrink-0 bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-40")}>Add</button>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <select className={inputCls} value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                <option value="">All categories</option>
                {categories.SNB.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="+ New category" className={inputCls} />
              <button type="button" onClick={() => void handleCreateCat()} disabled={!newCat.trim()} className={cn(btnCls, "shrink-0 bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-40")}>Add</button>
            </div>
          </div>
        </div>

        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <p className="text-xs font-black uppercase tracking-wide text-slate-500">{filteredItems.length} item(s) · {selectedBarcodes.length} selected</p>
            <button
              type="button"
              onClick={() => setShowOnlyUnassigned((v) => !v)}
              className={cn(
                "rounded-full px-2.5 py-1 text-[10px] font-black uppercase ring-1",
                showOnlyUnassigned ? "bg-amber-600 text-white ring-amber-600" : "bg-white text-amber-700 ring-amber-300",
              )}
            >
              Unassigned only {unassignedItems.length > 0 ? `(${unassignedItems.length})` : ""}
            </button>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={selectAllFiltered} className="text-xs font-black text-blue-600 hover:underline">Select all</button>
            <button type="button" onClick={clearSelection} className="text-xs font-black text-slate-500 hover:underline">Clear</button>
          </div>
        </div>
        <div className="max-h-72 space-y-1 overflow-y-auto rounded-2xl border border-slate-200 p-2">
          {filteredItems.length === 0 ? (
            <p className="p-3 text-sm font-bold text-slate-400">{showOnlyUnassigned ? "Every item is assigned to someone — nothing unassigned right now." : "No items match this filter."}</p>
          ) : filteredItems.map((item) => {
            const currentGroup = groupAssignment.get(item.name);
            return (
              <label key={item.barcode} className={cn("flex items-center justify-between gap-2 rounded-xl px-3 py-2 hover:bg-slate-50", !currentGroup && "bg-amber-50/60")}>
                <span className="flex items-center gap-2">
                  <input type="checkbox" checked={Boolean(selected[item.barcode])} onChange={() => toggleSelected(item.barcode)} className="size-4" />
                  <span className="text-sm font-bold text-slate-800">{item.name}</span>
                  {item.department && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-black text-slate-500">{item.department}</span>}
                </span>
                <span className={cn("text-[10px] font-black uppercase", currentGroup ? "text-slate-400" : "text-amber-600")}>{currentGroup ? (groups?.find((g) => g.slug === currentGroup)?.name ?? currentGroup) : "Unassigned"}</span>
              </label>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void handleAssignDepartment()} disabled={assigning || selectedBarcodes.length === 0 || !deptFilter} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-40")}>
            Set Department: {deptFilter || "—"}
          </button>
          <select value={assignTarget} onChange={(e) => setAssignTarget(e.target.value)} className={inputCls}>
            <option value="">Assign to audit person…</option>
            {activeGroups.map((g) => <option key={g.slug} value={g.slug}>{g.name}</option>)}
          </select>
          <button type="button" onClick={() => void handleAssignGroup()} disabled={assigning || selectedBarcodes.length === 0 || !assignTarget} className={cn(btnCls, "bg-emerald-600 text-white disabled:opacity-40")}>
            {assigning ? "Assigning…" : "Assign for Counting"}
          </button>
        </div>
        {assignMsg && <p className="mt-2 text-xs font-bold text-slate-600">{assignMsg}</p>}
      </Panel>

      <StockCountClaimsPanel userName={userName} />
    </div>
  );
}

function IncomingDisputeReview({ userName }: { userName: string }) {
  const { incoming, fetchBranchData, confirmIncoming } = useBranchStore();
  const { notifications, updateNotificationStatus } = useBranchOpsStore();
  const [qtyById, setQtyById] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState("");
  const [message, setMessage] = useState("");
  const disputes = (incoming[BRANCH] || []).filter((item) => item.disputed && !item.confirmed);

  useEffect(() => {
    void fetchBranchData(BRANCH, false, ['incoming']); // EGRESS FIX: this panel only ever reads incoming
  }, [fetchBranchData]);

  useEffect(() => {
    setQtyById((prev) => {
      const next = { ...prev };
      disputes.forEach((item) => {
        if (next[item.id] === undefined) next[item.id] = String(item.quantity);
      });
      return next;
    });
  }, [disputes]);

  const resolveAndConfirm = async (incomingId: string) => {
    const item = disputes.find((row) => row.id === incomingId);
    if (!item) return;
    const correctedQty = Number(qtyById[incomingId] ?? item.quantity);
    if (!Number.isFinite(correctedQty) || correctedQty < 0) {
      setMessage("Enter a valid corrected quantity before confirming.");
      return;
    }
    setSavingId(incomingId);
    setMessage("");
    const { error } = await supabase
      .from("branch_incoming")
      .update({
        quantity: Math.round(correctedQty * 1000) / 1000,
        disputed: false,
        dispute_reason: `${item.disputeReason || "Dispute"} | Resolved by ${userName}`,
      })
      .eq("id", incomingId)
      .eq("branch", BRANCH);
    if (error) {
      setMessage(`Could not update disputed stock: ${error.message}`);
      setSavingId("");
      return;
    }
    await fetchBranchData(BRANCH, false, ['incoming']); // EGRESS FIX: resolving a dispute only touches incoming
    const confirmError = await confirmIncoming(BRANCH, incomingId);
    if (confirmError) {
      setMessage(confirmError);
      setSavingId("");
      return;
    }
    notifications
      .filter((n) => n.branch === BRANCH && n.type === "Stock Dispute" && n.status !== "Resolved" && n.details.includes(item.itemName))
      .forEach((n) => updateNotificationStatus(n.id, "Resolved", userName));
    setMessage(`${item.itemName} confirmed with corrected quantity ${correctedQty} ${item.unit}. Stock synced.`);
    setSavingId("");
    await fetchBranchData(BRANCH);
  };

  if (disputes.length === 0) return null;

  return (
    <Panel title="Incoming Stock Dispute Review" icon={<AlertTriangle className="size-4" />}>
      {message && <p className="mb-3 rounded-2xl bg-blue-50 px-3 py-2 text-sm font-black text-blue-700">{message}</p>}
      <DataTable
        headers={["Item", "Dispatched Qty", "Correct Qty", "Reason", "Raised By", "Action"]}
        rows={disputes.map((item) => [
          <span key="i" className="font-black">{item.itemName}</span>,
          <span key="d" className="font-black tabular-nums">{item.quantity} {item.unit}</span>,
          <input
            key="q"
            type="number"
            min="0"
            step={item.unit === "kg" ? "0.001" : "1"}
            value={qtyById[item.id] ?? String(item.quantity)}
            onChange={(event) => setQtyById((prev) => ({ ...prev, [item.id]: event.target.value }))}
            className="h-10 w-28 rounded-2xl border border-slate-200 px-3 text-sm font-black tabular-nums"
          />,
          item.disputeReason || "-",
          item.disputedBy || "-",
          <button
            key="a"
            type="button"
            disabled={savingId === item.id}
            onClick={() => void resolveAndConfirm(item.id)}
            className={cn(btnCls, "bg-orange-500 text-white shadow-lg shadow-orange-200 disabled:opacity-50")}
          >
            {savingId === item.id ? "Saving..." : "Confirm & Sync"}
          </button>,
        ])}
      />
    </Panel>
  );
}

function NotificationsTab({ userName }: { userName: string }) {
  const { notifications, cashierClosures, updateNotificationStatus } = useBranchOpsStore();
  const { creditSales, fetchBranchData } = useBranchStore();
  const { refresh: refreshOps } = useOpsStoreRefresh();
  const [priceNotifications, setPriceNotifications] = useState<any[]>([]);
  const [notifRefreshing, setNotifRefreshing] = useState(false);
  const loadPriceNotifications = async () => {
    const { data, error } = await supabase
      .from("admin_notifications")
      .select("id, type, title, body, ref_label, meta, created_at")
      .in("type", ["price_change", "snb_purchase_invoice_revision"])
      .order("created_at", { ascending: false })
      .limit(100);
    if (!error) {
      setPriceNotifications(
        (data || []).filter((n: any) => {
          const metaBranch = n.meta?.branch;
          const label = String(n.ref_label || "");
          return n.type === "snb_purchase_invoice_revision" || metaBranch === BRANCH || label.includes(BRANCH);
        }),
      );
    }
  };
  useEffect(() => {
    void loadPriceNotifications();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const refreshNotifications = async () => {
    setNotifRefreshing(true);
    try {
      await Promise.all([loadPriceNotifications(), refreshOps(), fetchBranchData(BRANCH, true, ['credit'])]);
    } finally {
      setNotifRefreshing(false);
    }
  };
  const rows = [
    ...priceNotifications.map((n) => {
      const isPurchaseRevision = n.type === "snb_purchase_invoice_revision";
      const changes = Array.isArray(n.meta?.changes)
        ? n.meta.changes
            .map((change: any) => `${change.itemName}: ${Number(change.delta) > 0 ? "+" : ""}${Number(change.delta || 0)}`)
            .join(" · ")
        : "";
      return {
        id: `${isPurchaseRevision ? "purchase-revision" : "price"}-${n.id}`,
        date: n.created_at,
        type: isPurchaseRevision ? "Purchase Invoice Revision" : "Price Change",
        title: n.title,
        details: isPurchaseRevision
          ? `${n.body || n.ref_label || "-"}${n.meta?.editReason ? ` Reason: ${n.meta.editReason}.` : ""}${changes ? ` Stock change: ${changes}.` : ""}`
          : n.body || n.ref_label || "-",
        raisedBy: isPurchaseRevision ? n.meta?.editedBy || n.meta?.resyncedBy || "SNB Admin" : n.meta?.updatedBy || "Admin",
        status: isPurchaseRevision ? n.meta?.status || "Pending Re-sync" : "Unread",
        source: "supabase",
      };
    }),
    ...notifications
      .filter((n) => n.branch === BRANCH && n.type === "Complaint")
      .map((n) => ({
        id: n.id,
        date: n.createdAt,
        type: "Complaint Reply",
        title: n.title,
        details: n.details,
        raisedBy: n.raisedBy,
        status: n.status,
        source: "branchOps",
      })),
    ...(creditSales[BRANCH] || []).map((c) => ({
      id: `credit-${c.id}`,
      date: c.createdAt,
      type: "Credit Sale",
      title: `${c.billNo} credit sale`,
      details: `${c.customerName} pending ${money(c.creditAmount)} due ${c.dueDate || "-"}`,
      raisedBy: c.soldBy,
      status: c.status,
      source: "credit",
    })),
    ...cashierClosures
      .filter((c) => c.branch === BRANCH && Number(c.difference || 0) !== 0)
      .map((c) => ({
        id: `closure-${c.id}`,
        date: c.createdAt,
        type: "Cash Closure Difference",
        title: `${c.cashier} closure difference`,
        details: `Expected ${money(c.expectedCash)} / counted ${money(c.closingCash)} / difference ${money(c.difference)}`,
        raisedBy: c.cashier,
        status: "Open",
        source: "closure",
      })),
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  return (
    <div className="space-y-4">
    <Panel
      title="Admin Notifications"
      icon={<Bell className="size-4" />}
      action={
        <button className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200")} onClick={() => void refreshNotifications()} disabled={notifRefreshing}>
          <RefreshCcw className={cn("size-4", notifRefreshing && "animate-spin")} /> Refresh
        </button>
      }
    >
      <DataTable
        headers={[
          "Date",
          "Type",
          "Title",
          "Details",
          "Raised By",
          "Status",
          "Action",
        ]}
        rows={rows.map((n) => [
          fmtDateTime(n.date),
          n.type,
          n.title,
          n.details,
          n.raisedBy,
          <StatusBadge
            key="s"
            tone={
              n.status === "Resolved"
                ? "green"
                : n.status === "Seen"
                  ? "blue"
                  : "amber"
            }
          >
            {n.status}
          </StatusBadge>,
          n.source === "branchOps" ? (
            <div key="a" className="flex gap-2">
              <button
                className={cn(btnCls, "bg-blue-50 text-blue-700")}
                onClick={() => updateNotificationStatus(n.id, "Seen", userName)}
              >
                Review
              </button>
              <button
                className={cn(btnCls, "bg-emerald-50 text-emerald-700")}
                onClick={() =>
                  updateNotificationStatus(n.id, "Resolved", userName)
                }
              >
                Clear / Resolve
              </button>
            </div>
          ) : (
            <StatusBadge key="a" tone="blue">Auto</StatusBadge>
          ),
        ])}
        empty="No SNB Admin notifications for purchase revisions, price changes, complaint replies, credit sales, or cash closure differences."
      />
    </Panel>
    </div>
  );
}

function tableCellText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(tableCellText).join(" ");
  if (isValidElement(node)) return tableCellText((node.props as { children?: ReactNode }).children);
  return "";
}

function DataTable({
  headers,
  rows,
  empty = "No records found.",
  footer,
}: {
  headers: string[];
  rows?: ReactNode[][];
  empty?: string;
  // BUG FIX (2026-08-09): reports like the Cashier Accountability Report only
  // had a single grand-total callout below the table (e.g. just "Total
  // Amount"), when what was asked for was a row-wise total across every
  // column (Gross, Returns, Net, Bills, Cash, UPI... each with its own sum).
  // This optional pinned footer row renders that - always visible regardless
  // of the table's own search/sort/pagination, since it's a total over ALL
  // rows, not just the currently visible page.
  footer?: ReactNode[];
}) {
  const safeRows = useMemo(() => rows || [], [rows]);
  const [query, setQuery] = useState("");
  const [sortIndex, setSortIndex] = useState<number | null>(null);
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const pageSize = safeRows.length > 150 ? 50 : 25;

  const preparedRows = useMemo(() => {
    const search = query.trim().toLowerCase();
    const filtered = !search
      ? [...safeRows]
      : safeRows.filter((row) => row.some((cell) => tableCellText(cell).toLowerCase().includes(search)));
    if (sortIndex == null) return filtered;
    const direction = sortDirection === "asc" ? 1 : -1;
    return filtered.sort((a, b) => {
      const left = tableCellText(a[sortIndex]).trim();
      const right = tableCellText(b[sortIndex]).trim();
      const leftNumber = Number(left.replace(/[₹,%\s,]/g, ""));
      const rightNumber = Number(right.replace(/[₹,%\s,]/g, ""));
      const bothNumbers = left !== "" && right !== "" && Number.isFinite(leftNumber) && Number.isFinite(rightNumber);
      if (bothNumbers) return (leftNumber - rightNumber) * direction;
      return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" }) * direction;
    });
  }, [query, safeRows, sortDirection, sortIndex]);

  useEffect(() => {
    setPage(1);
  }, [query, sortDirection, sortIndex, safeRows.length]);

  if (!safeRows.length)
    return (
      <div className="rounded-3xl bg-slate-50 p-8 text-center text-sm font-black text-slate-400 ring-1 ring-slate-100">
        {empty}
      </div>
    );

  const totalPages = Math.max(1, Math.ceil(preparedRows.length / pageSize));
  const activePage = Math.min(page, totalPages);
  const pageRows = preparedRows.slice((activePage - 1) * pageSize, activePage * pageSize);
  const toggleSort = (index: number) => {
    if (sortIndex === index) setSortDirection((current) => current === "asc" ? "desc" : "asc");
    else {
      setSortIndex(index);
      setSortDirection("asc");
    }
  };

  return (
    <div className="space-y-3">
      {safeRows.length > 5 && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <label className="relative min-w-0 flex-1 sm:max-w-md">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input
              className={cn(inputCls, "pl-10")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter this table…"
            />
          </label>
          <p className="text-xs font-black text-slate-500">{preparedRows.length} of {safeRows.length} records</p>
        </div>
      )}
      <div className="overflow-x-auto rounded-3xl border border-slate-200">
        <table className="w-full min-w-[850px] text-sm">
          <thead className="bg-slate-50 text-left text-[11px] font-black uppercase tracking-wide text-slate-500">
            <tr>
              {headers.map((header, index) => (
                <th key={`${header}-${index}`} className="px-4 py-3">
                  <button type="button" className="flex w-full items-center gap-1 text-left hover:text-slate-950" onClick={() => toggleSort(index)}>
                    <span>{header}</span>
                    <ArrowUpDown className={cn("size-3", sortIndex === index ? "text-orange-500" : "text-slate-300")} />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {pageRows.map((row, rowIndex) => (
              <tr key={`${activePage}-${rowIndex}`} className="align-top hover:bg-slate-50/70">
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex} className="px-4 py-3 font-semibold text-slate-700">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {footer && (
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-950">
                {footer.map((cell, cellIndex) => (
                  <td key={cellIndex} className="px-4 py-3 font-black text-white">
                    {cell}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {preparedRows.length > pageSize && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-50 px-3 py-2 ring-1 ring-slate-100">
          <p className="text-xs font-black text-slate-500">Page {activePage} of {totalPages}</p>
          <div className="flex items-center gap-2">
            <button disabled={activePage <= 1} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-40")} onClick={() => setPage((current) => Math.max(1, current - 1))}><ChevronLeft className="size-4" /> Previous</button>
            <button disabled={activePage >= totalPages} className={cn(btnCls, "bg-white text-slate-700 ring-1 ring-slate-200 disabled:opacity-40")} onClick={() => setPage((current) => Math.min(totalPages, current + 1))}>Next <ChevronRight className="size-4" /></button>
          </div>
        </div>
      )}
    </div>
  );
}
