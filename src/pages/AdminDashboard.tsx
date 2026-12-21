import { separateCancellations,billKey,type Cancellation } from '@/lib/billCancellations';
import { branchNetSales } from '@/lib/branchNetSales';
import { branchSalesBillReference, reconcileBranchSalesExport, sumSalesMoney } from '@/lib/branchSalesExport';
import {isGstCheckedBill} from '@/lib/gstBillFilter';
import {invoiceTax,hosurLedgerTax,reconcileHosurItems} from '@/lib/hosurReportAccounting';
import { ReportSourceFailures } from '@/components/ReportSourceFailures';
import { ReportReadCache, type ReportReadFailure } from '@/lib/reportReadCache';
import { AdminSummaryCard, AdminReportDateRange } from '@/components/admin/AdminReportControls';
import { fetchVerifiedAdminRows as fetchVerifiedAdminRowsUncached } from '@/lib/adminReportPaging';
import { branchReportTotals } from '@/lib/branchReportTotals';
import { allocateReportItems } from '@/lib/reportItemAllocation';
import { cafeGstCollection, summarizeCafeGst } from '@/lib/cafeGst';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ElementType, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAdminBillReferences } from '@/hooks/useAdminBillReferences';
import ReportPager from '@/components/admin/ReportPager';
import { useAdminCafeOrders } from '@/hooks/useAdminCafeOrders';
import { fetchAdminRows } from '@/lib/adminReportData';
import { useShallow } from 'zustand/react/shallow';
import { useBranchStore } from '@/branch/branchStore';
import { useBranchOpsStore } from '@/branch/branchOpsStore';
import { useAuthStore } from '@/stores/authStore';
import { useBranchCatalogStore } from '@/stores/branchCatalogStore';
import { formatCurrency, roundQty } from '@/lib/utils';
import { cn } from '@/lib/utils';
import type { Branch } from '@/branch/types';
import { BRANCHES, BRANCH_LABELS, BRANCH_COLORS } from '@/branch/types';
import SnbItemsTab from '@/components/admin/SnbItemsTab';
import VrsnbItemsTab from '@/components/admin/VrsnbItemsTab';
import MenuManagement from '@/pages/MenuManagement';
import AdminCreditTab from '@/components/admin/AdminCreditTab';
import AdminDispatchDetailsTab from '@/components/admin/AdminDispatchDetailsTab';
import { useSortableRows, SortableTh } from '@/components/admin/SortableTable';
import AdminAdvanceTab from '@/components/admin/AdminAdvanceTab';
import AttendanceSalary from '@/pages/AttendanceSalary';
import AdminWalletTab from '@/components/admin/AdminWalletTab';
import AdminPromotionsTab from '@/components/admin/AdminPromotionsTab';
import AdminInvoicesTab from '@/bakery/AdminInvoicesTab';
import AdminPurchaseOrdersTab from '@/bakery/AdminPurchaseOrdersTab';
import AdminTestimonialsTab from '@/components/admin/AdminTestimonialsTab';
import AdminCakeGalleryTab from '@/components/admin/AdminCakeGalleryTab';
import AdminPromoBannersTab from '@/components/admin/AdminPromoBannersTab';
import AdminLeadsTab from '@/components/admin/AdminLeadsTab';
import { useBranchLedger } from '@/hooks/useBranchLedger';
import { useNotificationStore } from '@/bakery/notificationStore';
import { supabase, fetchAllRows } from '@/lib/supabase';
import { exportWorkbook, exportReportPdf, pdfMoney } from '@/lib/exportAdminReport';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart,
  Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  Activity, AlertTriangle, Banknote, BarChart3, Bell, CalendarClock,
  CheckCircle2, ChevronDown, ClipboardList, CreditCard, Download, FileDown,
  FileSpreadsheet, Filter, History, IndianRupee, Landmark, LayoutDashboard,
  Lock, Package, PackageSearch, Printer, RefreshCw, Search,
  ShieldCheck, ShoppingBag, Smartphone, Store, TrendingDown, TrendingUp,
  Trash2, WalletCards, Gift, X, Truck, Star, Image, Megaphone, Users,
} from 'lucide-react';

const CHART_COLORS = ['#2563eb', '#d97706', '#059669', '#7c3aed', '#dc2626', '#0891b2', '#ea580c'];
const PAYMENT_COLORS = ['#16a34a', '#2563eb', '#7c3aed', '#f97316', '#dc2626'];

// CHANGE 3: Removed 'stock-alerts' from AdminTab union
type AdminTab = 'wallet' | 'promotions' | 'overview' | 'cafe' | 'branches' | 'hosur' | 'dispatch-details' | 'items' | 'daily-closure' | 'credits' | 'advance' | 'stock-disputes' | 'stock-variance' | 'waste' | 'audit' | 'invoices' | 'purchase-orders' | 'alerts' | 'complaints' | 'attendance' | 'testimonials' | 'cake-gallery' | 'promo-banners' | 'leads';

type SalesTxn = {
  id: string; branch: Branch; itemName: string; qty: number; revenue: number;
  payment: string; soldAt: string; soldBy: string; billNo: string | null;
};

type ClosureRow = {
  branch: Branch; openingBalance: number; totalSales: number; cashSales: number;
  upiSales: number; cardSales: number; creditSales: number; returns: number;
  netSales: number; expenses: number; purchasePayments: number; bankDeposits: number;
  closingBalance: number; differenceAmount: number; remarks: string;
  status: 'Closed' | 'Pending' | 'Review'; closedBy: string; closedAt: string;
  advanceCollected: number; advanceBalanceCollected: number;
};

// CHANGE 3: Removed 'stock-alerts' nav item
// MOVED (2026-09-08): PublicOrder type + PUBLIC_ORDER_STATUS_OPTIONS moved
// to PlannerDashboard.tsx along with the "Online Orders" tab itself.

const NAV_ITEMS: Array<{ id: AdminTab; label: string; description: string; icon: ElementType; adminOnly?: boolean }> = [
  // MOVED (2026-09-08): "Online Orders" relocated to Planner Dashboard's
  // Incoming Orders tab (a new "Online Orders" sub-tab there) per explicit
  // request. See PlannerDashboard.tsx's IncomingOrdersTab for the live
  // version — this tab, PublicOrdersTab and its supporting state were
  // removed from here.
  { id: 'wallet', label: 'Wallet', description: 'Create prepaid wallets, credit balances and audit usage', icon: WalletCards, adminOnly: true },
  { id: 'promotions', label: 'Promotions', description: 'Create, test, schedule and analyse promotional campaigns', icon: Gift, adminOnly: true },
  { id: 'overview', label: 'Dashboard Overview', description: 'Business KPIs, charts and reports', icon: LayoutDashboard },
  { id: 'cafe', label: 'Cafe Control', description: 'Cafe sales and payment split', icon: Store },
  { id: 'branches', label: 'Branch Sales', description: 'SNB and VRSNB performance', icon: BarChart3 },
  { id: 'hosur', label: 'Hosur Sales', description: 'Hosur wholesale shop billing and dispatch', icon: Truck },
  { id: 'dispatch-details', label: 'Dispatch Details', description: 'Every Planner dispatch invoice — TO (SNB/VRSNB), SALES (Hosur/Sales) and Cake', icon: FileSpreadsheet },
  { id: 'items', label: 'Items', description: 'SNB and VRSNB item controls', icon: PackageSearch, adminOnly: true },
  { id: 'daily-closure', label: 'Daily Closure', description: 'Cafe and branch closing verification', icon: CalendarClock, adminOnly: true },
  { id: 'credits', label: 'Credit Pending', description: 'Customer credit and due collection', icon: WalletCards, adminOnly: true },
  { id: 'advance', label: 'Advance Orders', description: 'Advance bookings and balances', icon: ClipboardList, adminOnly: true },
  { id: 'stock-disputes', label: 'Stock Disputes', description: 'Incoming stock mismatch approvals', icon: AlertTriangle, adminOnly: true },
  { id: 'stock-variance', label: 'Stock Variance', description: 'Physical stock count differences from branches', icon: AlertTriangle, adminOnly: true },
  { id: 'waste', label: 'Waste & Loss', description: 'Waste deductions reported by every branch', icon: Trash2, adminOnly: true },
  { id: 'audit', label: 'Audit Logs', description: 'Sensitive action history', icon: ShieldCheck, adminOnly: true },
  { id: 'invoices', label: 'GRN', description: 'Goods receipt review and approval', icon: FileSpreadsheet, adminOnly: true },
  { id: 'purchase-orders', label: 'Purchase Orders', description: 'Status of Store purchase orders (Owner approves)', icon: ClipboardList, adminOnly: true },
  { id: 'alerts', label: 'Alerts', description: 'Business alerts (no low-stock)', icon: Bell, adminOnly: true },
  { id: 'complaints', label: 'Complaints', description: 'Branch admin complaints and issues', icon: ClipboardList, adminOnly: true },
  { id: 'attendance', label: 'Attendance & Payroll', description: 'Staff attendance and salary management', icon: CalendarClock, adminOnly: true },
  // FEATURE (2026-09-30 homepage redesign): admin CMS for the new DB-backed
  // homepage sections — see src/pages/Landing.tsx and src/components/admin/.
  { id: 'testimonials', label: 'Testimonials', description: 'Manage homepage reviews (Cafe and Bakery)', icon: Star, adminOnly: true },
  { id: 'cake-gallery', label: 'Cake Gallery', description: 'Photos shown in the homepage cake gallery', icon: Image, adminOnly: true },
  { id: 'promo-banners', label: 'Promo Banners', description: 'Homepage announcement banner', icon: Megaphone, adminOnly: true },
  { id: 'leads', label: 'Leads', description: 'Party hall enquiries and PAN-India waitlist sign-ups', icon: Users, adminOnly: true },
];

function todayInput(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function lastWeekInput() { const d = new Date(); d.setDate(d.getDate() - 6); return todayInput(d); }
function startOfDay(value: string) { return value ? new Date(`${value}T00:00:00+05:30`) : new Date(0); }
function endOfDay(value: string) { return new Date(`${value || '2999-12-31'}T23:59:59.999+05:30`); }
function inRange(iso: string, fromDate: string, toDate: string) { const t = new Date(iso).getTime(); return t >= startOfDay(fromDate).getTime() && t <= endOfDay(toDate).getTime(); }
function localDateKey(iso: string) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)); }
function fmtDate(iso: string) { return new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }); }
function fmtDateTime(iso: string) { return new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); }
// FEATURE (2026-09-04): bill-wise Excel sheets need Date and Time as their
// own columns (not one combined string) — added alongside fmtDate/fmtDateTime
// rather than reformatting those, since several existing sheets/PDFs still
// rely on the combined form.
function fmtTime(iso: string) { return new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }); }
// Cafe orders carry a single paymentType + an optional paymentBreakdown
// (only populated for 'part_payment') rather than the per-payment-row table
// branch/Hosur bills use — this derives the same {cash, upi, card} shape so
// the bill-wise sheet's Cash/UPI/Card columns mean the same thing everywhere.
function cafePaidByMode(paymentType: string, breakdown?: { cash: number; upi: number; card: number } | null, total = 0) {
  if (paymentType === 'part_payment' && breakdown) return { cash: breakdown.cash || 0, upi: breakdown.upi || 0, card: breakdown.card || 0 };
  if (paymentType === 'cash') return { cash: total, upi: 0, card: 0 };
  if (paymentType === 'upi') return { cash: 0, upi: total, card: 0 };
  if (paymentType === 'card') return { cash: 0, upi: 0, card: total };
  return { cash: 0, upi: 0, card: 0 }; // wallet/credit/advance/unpaid — not cash/upi/card
}
function paymentIncludes(payment: string | null | undefined, key: 'cash' | 'upi' | 'card' | 'credit') {
  const m = (payment || '').toLowerCase();
  if (key === 'cash') return m === 'cash' || m.includes('cash');
  if (key === 'upi') return m === 'upi' || m.includes('upi');
  if (key === 'card') return m === 'card' || m.includes('card');
  return m === 'credit' || m.includes('credit');
}
function paymentAmount(revenue: number, payment: string | null | undefined, key: 'cash' | 'upi' | 'card' | 'credit') {
  return paymentIncludes(payment, key) ? revenue : 0;
}

function Panel({ title, subtitle, action, children, className }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-3xl border border-slate-200 bg-white shadow-sm shadow-slate-200/60 overflow-hidden', className)}>
      <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 className="font-display text-base font-bold text-slate-950">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function KpiCard({ label, value, sub, icon, tone = 'slate' }: { label: string; value: ReactNode; sub?: ReactNode; icon: ReactNode; tone?: 'slate' | 'green' | 'amber' | 'red' | 'blue' | 'purple' }) {
  return <AdminSummaryCard label={label} value={value} sub={sub} icon={icon} tone={tone} />;
}

function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'green' | 'amber' | 'red' | 'blue' | 'purple' }) {
  const tones = { slate: 'bg-slate-100 text-slate-700', green: 'bg-emerald-100 text-emerald-700', amber: 'bg-amber-100 text-amber-700', red: 'bg-red-100 text-red-700', blue: 'bg-blue-100 text-blue-700', purple: 'bg-purple-100 text-purple-700' };
  return <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide', tones[tone])}>{children}</span>;
}

function BranchPill({ branch }: { branch: Branch }) {
  return <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] font-black uppercase', BRANCH_COLORS[branch]?.badge)}>{BRANCH_LABELS[branch] ?? branch}</span>;
}

function EmptyState({ label }: { label: string }) {
  return (
    <div className="grid place-items-center rounded-2xl border border-dashed border-slate-200 bg-slate-50 py-10 text-center">
      <p className="text-sm font-semibold text-slate-500">{label}</p>
    </div>
  );
}

function ChartWrap({ children, minHeight = 260 }: { children: ReactNode; minHeight?: number }) {
  return <div style={{ minHeight }} className="h-[280px] w-full">{children}</div>;
}

// CHANGE 4: Date preset component
const DATE_PRESETS = [
  { label: 'Today', days: 0 },
  { label: 'Yesterday', days: -1 },
  { label: '7 Days', days: 6 },
  { label: '15 Days', days: 14 },
  { label: '1 Month', days: 29 },
  // FEATURE: "show all the sales invoice also, sequence from the starting"
  // — an explicit, on-demand widen (matches the EGRESS FIX comment below:
  // default stays Today, this is only fetched when the admin clicks it).
  // BUG FIX (2026-09-29): "All Time keeps giving an error" — 3650 days
  // (10 years) forced every date-scoped fetch this page triggers (Hosur
  // Sales' 9-stream Promise.all, branchOpsStore's fetchBillsInRange,
  // useBranchLedger's branch_daily_closure_ledger_ranged RPC) to deep-paginate
  // through the real data's entire history at once, all concurrently —
  // confirmed live in edge_logs: several of those requests genuinely 500'd
  // under the combined load (not a bug in any single query — each one is
  // fast in isolation; it's the simultaneous depth across ~10+ streams).
  // The real data only goes back to late June 2026, so 3650 days was buying
  // nothing; 400 days covers all real history (~13 months of headroom) at a
  // fraction of the page count.
  { label: 'All Time', days: 400 },
] as const;

function DatePresets({ fromDate, toDate, setFromDate, setToDate }: { fromDate: string; toDate: string; setFromDate: (d: string) => void; setToDate: (d: string) => void }) {
  function applyPreset(days: number) {
    const today = todayInput();
    if (days === -1) {
      const d = new Date(); d.setDate(d.getDate() - 1);
      const y = todayInput(d);
      setFromDate(y); setToDate(y);
    } else {
      const d = new Date(); d.setDate(d.getDate() - days);
      setFromDate(todayInput(d)); setToDate(today);
    }
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {DATE_PRESETS.map(p => {
        const today = todayInput();
        const expectedFrom = p.days === -1
          ? todayInput(new Date(Date.now() - 86400000))
          : todayInput(new Date(Date.now() - p.days * 86400000));
        const expectedTo = p.days === -1 ? expectedFrom : today;
        const active = fromDate === expectedFrom && toDate === expectedTo;
        return (
          <button key={p.label} onClick={() => applyPreset(p.days)}
            aria-pressed={active}
            className={cn('rounded-full border px-3 py-1 text-xs font-black transition', active
              ? 'border-slate-950 bg-slate-950 text-white shadow-sm'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100')}>
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

const ADMIN_BRANCHES: Branch[] = ['Cafe', 'VRSNB', 'SNB', 'Hosur'];

function AdminDashboard() {
  const { currentUser } = useAuthStore();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdmin = ['admin', 'owner'].includes(currentUser?.role || '');
  const adminName = currentUser?.displayName || currentUser?.username || 'Admin';
  const requestedTab = searchParams.get('tab') as AdminTab | null;
  const allowedNavItems = useMemo(() => NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin), [isAdmin]);
  const activeTab: AdminTab = requestedTab && allowedNavItems.some((item) => item.id === requestedTab) ? requestedTab : 'overview';
  // EGRESS FIX: default to today only — this dashboard used to load a full
  // rolling week of bills across every branch on every mount, even before the
  // admin touched the date filter. Admin can still widen the range with the
  // preset buttons (7d/30d/etc.) below, which is an explicit, on-demand fetch.
  const [fromDate, setFromDate] = useState(todayInput());
  const [toDate, setToDate] = useState(todayInput());
  const [closureDate, setClosureDate] = useState(todayInput());
  const [branchFilter, setBranchFilter] = useState<Branch | 'all'>('all');
  // GUARDRAIL (2026-09-30): "make sure this will never ever occur again" —
  // 91 counter sessions (SNB+VRSNB) were found marked status='void' by a
  // 2026-09-08 manual cleanup while 79 of them still had real bills worth
  // ~Rs.4.78L attached, invisible to Daily Closure/Branch Report/GST
  // reporting until recovered the same day this was written. The root cause
  // (a session-scoping bug in open_branch_counter_session_secure) is fixed
  // and the current function is airtight — it always finds and properly
  // auto-closes any prior open session before opening a new one, so this
  // exact failure shouldn't recur. This is the backstop regardless: flags
  // ANY void session that still has a real bill attached, from any cause,
  // the moment an admin opens this tab, rather than letting it sit
  // undiscovered for weeks like the first one did.
  const [voidSessionsWithBills, setVoidSessionsWithBills] = useState<{ id: string; branch: string; businessDate: string; billCount: number; revenue: number }[]>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from('branch_counter_sessions')
        .select('id, branch, business_date, branch_bill_headers!inner(id, subtotal, status)')
        .eq('status', 'void')
        .eq('branch_bill_headers.status', 'original');
      if (cancelled || error || !data) return;
      const rows = (data as unknown as { id: string; branch: string; business_date: string; branch_bill_headers: { subtotal: number }[] }[])
        .map(r => ({
          id: r.id, branch: r.branch, businessDate: r.business_date,
          billCount: r.branch_bill_headers.length,
          revenue: r.branch_bill_headers.reduce((s, b) => s + Number(b.subtotal || 0), 0),
        }));
      setVoidSessionsWithBills(rows);
    })();
    return () => { cancelled = true; };
  }, []);
  const [expandedBillId, setExpandedBillId] = useState<string | null>(null);
  const [billSearch, setBillSearch] = useState('');
  const [itemsSection, setItemsSection] = useState<'snb' | 'vrsnb' | 'cafe'>('cafe');
  // Audit tab filters
  const [auditSearch, setAuditSearch] = useState('');
  const [auditBranchFilter, setAuditBranchFilter] = useState<Branch | 'all'>('all');

  // Cafe reports use the verified date-ranged server register below, rather
  // than another ninety-day download into an unused operational order store.
  const { stock, sales, incoming, creditSales, stockMismatches, fetchBranchData, fetchStockMismatches } = useBranchStore();
  const { bills, returns, purchasePayments, cashMovements, bankDeposits, cashierClosures, stockVarianceRecords, auditLogs, notifications, updateNotificationStatus, complaints, updateComplaintStatus, fetchBillsInRange } = useBranchOpsStore();
  // The in-memory `bills` array is capped for performance (see
  // branchOpsStore's hydration limit). Whenever the selected report range
  // changes, fetch that exact range directly (across all branches, since this
  // dashboard covers all of them) so totals are never silently clipped.
  // BUG FIX: "switch tabs / log in, see the error" — a single unscoped call
  // (no branch) makes Postgres scan branch_operation_records with no branch
  // filter; confirmed live that a wide "All Time" range then matches over
  // half the table and a deep page takes 5+ seconds, tripping the statement
  // timeout and firing the red data-error banner. SNB/VRSNB are the only
  // branches that write 'bill'/'advance_final_bill' records here (Cafe uses
  // orderStore, Hosur uses hosur_bills) — fetching each separately, like
  // AdminVRSNBDashboard already does, keeps every request branch-scoped and
  // fast (~390ms even at the same depth) without changing what data loads.
  useEffect(() => {
    if (!['overview', 'audit'].includes(activeTab)) return;
    void Promise.all((['SNB', 'VRSNB'] as const).map((b) => fetchBillsInRange(fromDate, toDate, b)));
  }, [fromDate, toDate, fetchBillsInRange, activeTab]);
  const { notifications: adminNotifications, load: loadAdminNotifications, markRead } = useNotificationStore();
  const adminLedger = useBranchLedger(fromDate, toDate, ['VRSNB', 'SNB', 'Hosur'], ['overview', 'branches'].includes(activeTab));
  // Daily Closure tab has its own independent date picker (closureDate), separate
  // from the Overview's fromDate/toDate range — needs its own ledger fetch scoped
  // to that exact date, or it silently misses whenever closureDate falls outside
  // the Overview range (see BUG FIX note in closureRows below).
  const closureLedger = useBranchLedger(closureDate, closureDate, ['VRSNB', 'SNB', 'Hosur'], activeTab === 'daily-closure');
  const selectTab = (next: AdminTab) => {
    setSearchParams(next === 'overview' ? {} : { tab: next });
  };

  // AUDIT FIX (2026-09-04): named so the header's "Refresh" button (and the
  // new per-tab Refresh buttons on Overview/Audit below) can call the exact
  // same fetch on demand instead of only ever running once on mount.
  // PERF FIX: "switch tabs / log in, see the error" — firing all branches'
  // fetchBranchData (each up to 7 sub-queries) at once on every mount/refresh
  // spiked concurrent DB load enough to push borderline queries over the
  // statement timeout (see project_data_error_banner_root_cause memory).
  // Stagger the start of each branch's fetch instead — same data, same
  // freshness, just spread out so the peak concurrent request count drops.
  const refreshBranchAndStock = useCallback(() => {
    BRANCHES.forEach((branch, index) => {
      if (index === 0) { void fetchBranchData(branch); return; }
      setTimeout(() => void fetchBranchData(branch), index * 200);
    });
    void fetchStockMismatches();
  }, [fetchBranchData, fetchStockMismatches]);
  useEffect(() => {
    if(['stock-disputes','stock-variance','waste','credits','advance','daily-closure'].includes(activeTab))refreshBranchAndStock();
  }, [refreshBranchAndStock,activeTab]);
  // Branch waste (dump/damage/transfer-out) is shared across SNB Order, SNB Admin,
  // VRSNB Admin, Owner, and here via the `branch_waste_logs` Supabase table.
  // This used to read a local-only branchOpsStore that never synced across devices.
  const [wasteLogs, setWasteLogs] = useState<Array<{
    id: string; branch: string; logType: string; itemName: string;
    quantity: number; unit: string; reason: string; verifiedBy: string; createdAt: string;
  }>>([]);
  const [wasteLogsLoading, setWasteLogsLoading] = useState(false);
  // AUDIT FIX (2026-09-04): extracted out of the mount/date-change effect
  // below so the Waste & Loss tab (previously refresh-only-on-date-change,
  // with no manual re-fetch) can call this same query on demand — see the
  // `wasteRequestRef` generation-counter pattern's comment further down.
  const wasteRequestRef = useRef(0);
  const fetchWasteLogsNow = useCallback(async () => {
    // BUG FIX: a date <input> can be cleared to an empty string (select-all
    // + delete, or some mobile date pickers) which propagated straight into
    // `${fromDate}T00:00:00` here, producing the literal string "T00:00:00"
    // — invalid timestamptz syntax that Postgres rejected on every keystroke
    // until a new valid date was picked. Skip the query entirely until both
    // dates are actually set rather than sending a malformed filter.
    if (!fromDate || !toDate) return;
    const requestId = ++wasteRequestRef.current;
    setWasteLogsLoading(true);
    // BUG FIX (2026-09-08): branch_waste_logs already holds 1000+ rows —
    // a plain `.limit(2000)` here is silently capped at 1000 by PostgREST's
    // project-wide response cap (see fetchAllRows in src/lib/supabase.ts),
    // so a wide-enough range could silently drop older waste entries.
    const { data, error } = await fetchAllRows<Record<string, unknown>>(
      'branch_waste_logs',
      (q) => q
        .select('id,branch,log_type,item_name,quantity,unit,reason,verified_by,created_at')
        .gte('created_at', `${fromDate}T00:00:00`)
        .lte('created_at', `${toDate}T23:59:59`)
        .order('created_at', { ascending: false }),
      { maxRows: 10000 },
    ).then((r) => ({ data: r.data, error: r.error ? { message: r.error } : null }));
    if (wasteRequestRef.current !== requestId) return;
    if (!error && data) {
      setWasteLogs(data.map((d: any) => ({
        id: d.id,
        branch: d.branch,
        logType: d.log_type,
        itemName: d.item_name,
        quantity: Number(d.quantity || 0),
        unit: d.unit,
        reason: d.reason || '',
        verifiedBy: d.verified_by || '',
        createdAt: d.created_at,
      })));
    }
    setWasteLogsLoading(false);
  }, [fromDate, toDate]);
  useEffect(() => {
    void fetchWasteLogsNow();
  }, [fetchWasteLogsNow]);

  // BUG FIX: "Branch sales data is wrong." Branch-wise revenue/trend/payment-
  // split above all derived from `opsBillsInRange` (useBranchOpsStore's
  // `bills`, hydrated from branch_operation_records — a recovery mirror, not
  // the source of truth) merged with `branchTransactions` (the old per-item
  // `branch_sales` table, superseded once real billing moved to
  // branch_bill_headers/branch_bill_items). Investigation found the mirror's
  // payload shape changed over time — many historical bill rows only carry
  // {items, payments, creditAmount} with no `id`/`createdAt`/`total`, so
  // fetchBillsInRange's `.filter(p => p?.id)` silently drops them, making
  // months of real revenue vanish from every branch chart (flat zero, then a
  // spike only on the most recent day). branch_bill_headers +
  // branch_bill_items are the tables the app actually bills against — they
  // have complete, correct data back to day one (confirmed directly against
  // the DB) — same fix pattern Owner Dashboard already applies for Hosur
  // (see useHosurSalesSummary there querying hosur_bills directly instead of
  // this same broken mirror). Also gives Admin real bill-level + item-level
  // drill-down, not just aggregate totals.
  const [realBills, setRealBills] = useState<Array<{
    id: string; billNo: string; branch: Branch; total: number; subtotal: number;
    billType?:string;
    discount: number; createdAt: string; status: 'cancelled' | 'original' | 'returned' | 'duplicate_printed';
    salesperson: string; biller: string; invoiceNo?: string; dataCheckOk?: boolean; isGstInvoice?: boolean;
    tax?: ReturnType<typeof invoiceTax>; itemSubtotal?:number;
    invoiceTaxes?:Record<string,ReturnType<typeof invoiceTax>>;
    invoiceReconciliationError?:string;
  }>>([]);
  const [realBillItems, setRealBillItems] = useState<Array<{
    billId: string; branch: Branch; itemName: string; quantity: number; unit: string;
    unitPrice: number; lineTotal: number;
  }>>([]);
  const [realPayments, setRealPayments] = useState<Array<{ billId: string; purpose?: string; mode: string; amount: number }>>([]);
  const [realSalesLoading, setRealSalesLoading] = useState(false);
  const [realSalesError, setRealSalesError] = useState('');
  const [activeAdvanceTotals,setActiveAdvanceTotals]=useState<Record<string,number>>({});
  const [cancelledBills,setCancelledBills]=useState<Cancellation[]>([]);
  const [reportReturns, setReportReturns] = useState<Array<{ branch: string; amount: number; returnNo: string; originalBillNo: string; createdAt: string; reason: string; paymentMode: string; items: unknown }>>([]);
  // FEATURE: "Hosur Sales" tab — orders Planner has already dispatched to a
  // shop but that never got billed (bill_id still null). Found while
  // investigating why Hosur revenue always showed ₹0: Planner's Dispatch &
  // Billing Queue is the step that's supposed to confirm receipt and create
  // the bill, but it's very rarely being completed — as of this
  // investigation, 106 dispatched orders worth ~₹1.86L had never been
  // billed. Surfacing this list directly (not just the revenue total) is
  // the whole point of "show all the data clearly" for Hosur.
  const [hosurUnbilledDispatched, setHosurUnbilledDispatched] = useState<Array<{
    id: string; orderNumber: string; invoiceNo: string; shopName: string; subtotal: number; createdAt: string;
  }>>([]);
  // FEATURE: "All the invoices that start with Sales I need them in Hosur
  // sales tab" — a SALES/26-27/N invoice that's still unpaid/cancelled/test
  // data (found live: a VRSNB "Sample Bill" with fake customer details) is
  // deliberately NOT folded into hosurBillsInRange/hosurTotalBilled (that
  // would inflate real revenue with money that was never actually
  // collected) — shown here instead, in its own clearly-labeled panel.
  const [unconfirmedSalesInvoices, setUnconfirmedSalesInvoices] = useState<Array<{
    id: string; invoiceNo: string; scope: string; status: string; total: number; who: string; createdAt: string;
  }>>([]);
  // BUG FIX: "Purchases & Expenses" — the store's own `purchases`/`expenses`
  // arrays (fed by branchOpsStore's paginated branch_operation_records
  // hydration, capped at 2 pages of 2500 for admin/owner's no-branch-filter
  // path) were badly truncated: real 2-month Expenses total ₹2.97L (143
  // records) showed as ₹1,000 (1 record — just whichever single expense
  // happened to survive being in the top-2500-most-recent-of-19-mixed-types
  // window); real Purchases ₹1.22 crore (750 invoices) showed as ₹10.5L
  // (~9%). Fetch both directly, paged properly, scoped to the exact
  // selected range — same fix pattern as realBills/realBillItems above.
  const [realExpenses, setRealExpenses] = useState<Array<{ id: string; branch: string; amount: number; mode: string; category: string; description: string; createdAt: string }>>([]);
  const [realPurchases, setRealPurchases] = useState<Array<{ id: string; branch: string; supplier: string; total: number; createdAt: string }>>([]);
  // FEATURE (2026-09-28): "I need both to show as different rows" — a Hosur
  // bill spanning >1 dispatch batch stores a comma-joined invoice_no (by
  // design, see hosurBillingBridge.ts) with ONE combined total. Splitting
  // into real rows needs to know each batch's own share — dispatch_invoices
  // (already fetched as part of the SALES/ scan below) is the only place
  // that per-batch split still exists, keyed by invoice_no. This map holds
  // just enough (invoice_no -> that batch's own dispatch total) to compute
  // the RATIO between batches; the actual row amount is still derived from
  // the bill's own (shop-price-correct) total, never this raw dispatch
  // figure directly — some shops bill at a discount off the dispatch/MRP
  // price recorded here, so using it as an absolute amount would overstate
  // the row.
  const [hosurDispatchTotalsByInvoiceNo, setHosurDispatchTotalsByInvoiceNo] = useState<Map<string, number>>(new Map());

  // AUDIT FIX (2026-09-04): extracted out of the mount/date-change effect so
  // Overview, Cafe, Branches and Hosur (every tab that reads realBills/
  // realBillItems/realPayments/realExpenses/realPurchases/
  // hosurUnbilledDispatched) can also trigger this exact fetch on demand via
  // their own "Refresh" button, not just implicitly on a date-range change.
  // requestId (rather than the previous cancelled-boolean-per-effect-run
  // pattern) also correctly supersedes an in-flight run when the button is
  // clicked again before the first call resolves.
  const realSalesReadCache=useRef(new ReportReadCache());
  const [realSalesFailures,setRealSalesFailures]=useState<ReportReadFailure[]>([]);
  const realSalesRequestRef = useRef(0);
  const realSalesAbortRef = useRef<AbortController | null>(null);
  const fetchRealSalesData = useCallback(async (onlySource?:string) => {
    if (!fromDate || !toDate) return;
    const cache=realSalesReadCache.current;
    if(onlySource)cache.retry(onlySource);else{cache.reset();setRealSalesFailures([]);}
    const requestId = ++realSalesRequestRef.current;
    realSalesAbortRef.current?.abort();
    const controller = new AbortController(); realSalesAbortRef.current = controller;
    const needHosur = activeTab === 'hosur' || activeTab === 'overview';
    const empty = () => Promise.resolve({ data: [], error: null });
    try {
      setRealSalesLoading(true);
      setRealSalesError('');
      if(!onlySource){setRealBills([]); setRealBillItems([]); setRealPayments([]); setReportReturns([]);setCancelledBills([]);setActiveAdvanceTotals({});}
      const fromTs = `${fromDate}T00:00:00+05:30`;
      const toTs = `${toDate}T23:59:59.999+05:30`;
      const fromMs = new Date(fromTs).getTime();
      const toMs = new Date(toTs).getTime();
      const untilTs = new Date(toMs + 1).toISOString();
      // BUG FIX (2026-09-30): a Hosur bill's confirmed_at (when the shop's
      // credit got settled) can trail its dispatch date by days or weeks
      // (confirmed live: SALES/26-27/272 dispatched 15 Sept, confirmed 25
      // Sept) — since the Hosur Sales tab now displays dispatch date (see
      // below), a hosur_bills fetch filtered strictly by confirmed_at<=toTs
      // would silently drop a bill dispatched inside the selected range but
      // confirmed after it. Widen the fetch's upper bound generously; the
      // real [fromMs,toMs] window is still enforced afterward against the
      // same resolved (dispatch-date-first) value actually shown on screen.
      const hosurConfirmedFetchToTs = new Date(toMs + 60 * 24 * 60 * 60 * 1000).toISOString();
      // BUG FIX: PostgREST caps rows per request (commonly 1000) regardless
      // of a `.limit()` requesting more — a single request for
      // branch_bill_items on a day with 400+ bills (several items each)
      // silently came back truncated to the first page, so most bills in
      // the "Bills" drill-down below showed 0 items even though the DB had
      // them (confirmed directly against the DB: a bill with 11 real items
      // rendered "No line items recorded"). Page through every query
      // instead of trusting one request to return everything.
      // BUG FIX: this runs 9 independently-paginated fetch streams (headers,
      // items, payments, hosur bills/items, unbilled x2, expenses,
      // purchases) all at once via Promise.all — enough concurrent load on
      // the DB that a page occasionally hits a genuine "canceling statement
      // due to statement timeout" (confirmed live: the exact same query
      // that ran in ~0.4-0.8s standalone timed out here under combined
      // load). One retry after a short backoff clears a transient
      // contention spike without needing to throttle overall concurrency.
      // Page by unique IDs: a timestamp-only cursor skips tied records.
      const fetchAllRows = <T,>(build:()=>any,pageSize?:number) => {
        const url=new URL(build().url.toString());
        const source=url.pathname.split('/').pop()||'Report data';
        const filter=url.searchParams.get('record_type');
        const id=filter?`${source} (${filter.replace(/^eq\./,'')})`:source;
        return cache.read(id,url.toString(),()=>fetchAdminRows<T>(build,pageSize));
      };
      const fetchVerifiedAdminRows = <T=Record<string,any>,>(...args:Parameters<typeof fetchVerifiedAdminRowsUncached<T>>) => {
        const [source,from,until,options]=args;
        return cache.read(source,JSON.stringify([source,from,until,options?.branch,options?.billIds]),()=>fetchVerifiedAdminRowsUncached<T>(...args));
      };

      // BUG FIX (2026-09-29): "All Time keeps giving multiple errors" (cont'd)
      // — even with keyset pagination + supporting indexes, some of these
      // streams (branch_bill_items especially) still touch nearly the whole
      // table on a wide range, because real data saturates any realistic
      // "All Time" window — Postgres correctly prefers a sequential scan
      // over an index there (confirmed via EXPLAIN: the index goes unused,
      // selectivity too high for it to help). Firing all 9 of those
      // full/near-full scans at the exact same instant (the previous
      // Promise.all) is what pushes the DB into genuine contention/timeout
      // territory. Capping concurrency trades a little wall-clock time for
      // not overwhelming the connection pool — same DB work, spread out.
      const runLimited = async <T,>(tasks: Array<() => Promise<T>>, limit: number): Promise<T[]> => {
        const results: T[] = new Array(tasks.length);
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, async () => {
          while (next < tasks.length) {
            const i = next++;
            results[i] = await tasks[i]();
          }
        }));
        return results;
      };

      const [headersRes, initialItemsRes, paymentsRes, hosurRes, unbilledRes, expensesRes, purchasesRes, salesInvoicesRes, walkinBillsRes] = await runLimited([
        () => fetchVerifiedAdminRows('branch_headers', fromTs, untilTs, { signal: controller.signal }),
        async () => ({ data: [], error: null }),
        // BUG FIX (2026-09-05): "the payment mode ... is not displaying" for
        // a handful of Branch Sales bills in the Excel export — those bills'
        // real payment rows exist in branch_sale_payments with purpose
        // 'advance_balance' (balance paid at pickup for an advance order) or
        // 'credit_settlement' (a credit bill paid off, possibly same day),
        // both 100%-verified live to always reference a real bill_id — but
        // this filter only ever allowed 'bill_collection'/'credit_upfront',
        // so billPaidByMode's lookup missed them and every cash/UPI/card
        // column silently fell back to 0 despite a real, nonzero bill total.
        () => empty(),
        // FEATURE (2026-09-05): "dont use bill number anywhere ... use
        // invoice number" — invoice_no is the real GST-sequence number
        // (SALES/26-27/N), written directly onto the bill by
        // dispatchReceiveAndBill at billing time (see hosurBillingBridge.ts)
        // rather than inferred here — no join needed.
        () => !needHosur ? empty() : fetchAllRows(() => supabase.from('hosur_bills')
          .select('id, bill_no, invoice_no, shop_id, shop_name, subtotal, paid_amount, credit_amount, return_credit_amount, payment_mode, confirmed_at, status, created_at, updated_at')
          .not('confirmed_at', 'is', null)
          .neq('status', 'cancelled')
          .gte('confirmed_at', fromTs).lte('confirmed_at', hosurConfirmedFetchToTs)),
        () => empty(),
        // BUG FIX (2026-09-03): this used to also query
        // hosur_orders_archive_20260827 (a one-time snapshot table from an
        // 2026-08-27 archival pass) for the same "dispatched, never billed"
        // gap among older archived orders. That table (and every other
        // *_archive_* snapshot table in the schema) was permanently deleted
        // this same day at the owner's explicit request — the query below
        // started failing with "Could not find the table … in the schema
        // cache" on every single load, and since this whole block is one
        // Promise.all, that one failure silently broke Branch Sales' "Bills"
        // panel AND Hosur Sales' "Billed Sales"/"Confirmed Bills" together
        // (both ₹0, both stuck on "Loading bills…" forever) — Cafe Control
        // was unaffected since it reads from a completely separate source
        // (orderStore). If a future archive round adds a new dated table
        // that should be included here, add it deliberately — don't leave a
        // stale reference like this one behind when a table gets dropped.
        () => activeTab !== 'overview' ? empty() : fetchAllRows(() => supabase.from('branch_operation_records')
          .select('id, payload, created_at')
          .eq('record_type', 'expense')
          .gte('created_at', fromTs).lt('created_at', untilTs)),
        () => activeTab !== 'overview' ? empty() : fetchAllRows(() => supabase.from('branch_operation_records')
          .select('id, payload, created_at')
          .eq('record_type', 'purchase_invoice')
          .gte('created_at', fromTs).lt('created_at', untilTs)),
        // FEATURE: "All the invoices that start with Sales I need them in
        // Hosur sales tab" — the SALES/26-27/N sequence isn't Hosur-exclusive
        // (a VRSNB "Custom"/Planned-sale dispatch, or a Planner walk-in sale,
        // can draw the same number series), and while investigating this the
        // Anjana Super Market SALES/26-27/272 case turned up a real gap: a
        // dispatch_invoices row marked 'paid' whose number was never appended
        // to any hosur_bills row at all, so it was invisible everywhere.
        // Fetch every SALES/ invoice directly (not filtered by scope) so
        // nothing like that can hide again; scope='Hosur' rows are
        // deduplicated against hosur_bills below rather than dropped, so an
        // orphaned one like /272 still surfaces.
        () => !needHosur ? empty() : fetchAllRows(() => supabase.from('dispatch_invoices')
          .select('id, invoice_no, scope, status, total, subtotal, discount_amount, gst_supply_type, items, hosur_shop_name, customer_name, created_at, dispatch_entry_ids, is_gst_invoice')
          .ilike('invoice_no', 'SALES/%')
          .gte('created_at', fromTs).lt('created_at', untilTs)),
        () => !needHosur ? empty() : fetchAllRows(() => supabase.from('bakery_walkin_bills')
          .select('id, bill_no, items, total, subtotal, discount_amount, gst_supply_type, payment_mode, cashier_name, status, customer_name, created_at, is_gst_invoice')
          .ilike('bill_no', 'SALES/%')
          .gte('created_at', fromTs).lt('created_at', untilTs)),
      ], 1);
      let itemsRes=initialItemsRes;
      // Items belong to the selected bills even if their sync timestamp is later.
      const branchItemRows: Record<string, unknown>[] = [];
      const selectedBillIds = (headersRes.data as Record<string, unknown>[]).map(r => String(r.id));
      for (let offset = 0; offset < selectedBillIds.length; offset += 200) {
        const result = await fetchVerifiedAdminRows<Record<string, unknown>>('branch_items', fromTs, untilTs, { billIds: selectedBillIds.slice(offset, offset + 200), signal: controller.signal });
        if (result.error) { itemsRes = result; break; }
        branchItemRows.push(...result.data);
        itemsRes = { data: branchItemRows, error: null };
      }
      if (realSalesRequestRef.current !== requestId) return;
      const err = headersRes.error || itemsRes.error || paymentsRes.error || hosurRes.error || unbilledRes.error || expensesRes.error || purchasesRes.error || salesInvoicesRes.error || walkinBillsRes.error;
      if (err) { setRealSalesError(err.message); setRealSalesLoading(false); return; }
      const billsWithItems = new Set(branchItemRows.map(i => String(i.bill_id)));
      const missingBreakdown = (headersRes.data as Record<string, any>[]).find(h =>
        h.bill_type !== 'return' && !/returned|cancelled|void|deleted/i.test(h.status) && Number(h.total) !== 0 && !billsWithItems.has(String(h.id)));
      if (missingBreakdown) {
        setRealSalesError(`Missing item breakdown for ${missingBreakdown.bill_no}. Reconcile before exporting.`);
        setRealSalesLoading(false); return;
      }
      const refundResult = await fetchAllRows<Record<string, unknown>>(() => supabase.from('branch_return_records')
        .select('id, branch, amount, refund_amount, created_at, return_no, bill_no, reason, payment_mode, items').in('branch', ['SNB', 'VRSNB'])
        .gte('created_at', fromTs).lt('created_at', untilTs).abortSignal(controller.signal));
      if (realSalesRequestRef.current !== requestId) return;
      if (refundResult.error) { setRealSalesError(refundResult.error.message); setRealSalesLoading(false); return; }
      // A credit can be cancelled after the original report period.
      const creditNumbers = (headersRes.data as Record<string,any>[]).filter(h=>h.bill_type==='credit'||h.bill_type==='advance_final').map(h=>String(h.bill_no));
      const receipts=new Map(refundResult.data.map(r=>[r.id,r]));
      for(let start=0;start<creditNumbers.length;start+=150){
        const linked=await fetchAllRows<Record<string,unknown>>(()=>supabase.from('branch_return_records')
          .select('id,branch,amount,refund_amount,created_at,return_no,bill_no,reason,payment_mode,items')
          .in('branch',['SNB','VRSNB']).in('bill_no',creditNumbers.slice(start,start+150))
          .ilike('return_no','%-CREDIT-CANCEL-%').abortSignal(controller.signal));
        if(realSalesRequestRef.current!==requestId)return;
        if(linked.error){setRealSalesError(linked.error.message);setRealSalesLoading(false);return;}
        linked.data.forEach(r=>receipts.set(r.id,r));
      }
      const orders=await fetchAllRows<Record<string,unknown>>(()=>supabase.from('branch_operation_records')
        .select('id,branch,record_no,payload,amount,updated_at').in('branch',['SNB','VRSNB']).eq('record_type','advance_order')
        .ilike('status','cancelled').or('and(updated_at.gte.'+fromTs+',updated_at.lt.'+untilTs+'),and(created_at.gte.'+fromTs+',created_at.lt.'+untilTs+')').abortSignal(controller.signal));
      if(realSalesRequestRef.current!==requestId)return;
      if(orders.error){setRealSalesError(orders.error.message);setRealSalesLoading(false);return;}
      const separated=separateCancellations(headersRes.data as Record<string,unknown>[],[...receipts.values()],orders.data);
      const datedAdvances=await fetchAllRows<Record<string,unknown>>(()=>supabase.from('branch_sale_payments')
        .select('id,branch,bill_no,amount,created_at').in('branch',['SNB','VRSNB']).eq('payment_purpose','advance_paid')
        .gte('created_at',fromTs).lt('created_at',untilTs).abortSignal(controller.signal));
      if(realSalesRequestRef.current!==requestId)return;
      if(datedAdvances.error){setRealSalesError(datedAdvances.error.message);setRealSalesLoading(false);return;}
      const advanceTotals:Record<string,number>={};
      for(const p of datedAdvances.data){
        if(separated.entries.has(billKey(p.branch,p.bill_no)))continue;
        const branch=String(p.branch);
        advanceTotals[branch]=(advanceTotals[branch]||0)+Number(p.amount);
      }
      setActiveAdvanceTotals(advanceTotals);
      setCancelledBills([...separated.entries.values()]);
      setReportReturns(separated.returns.map(r => ({ branch: String(r.branch), amount: Number(r.amount || 0), returnNo: String(r.return_no), originalBillNo: String(r.bill_no), createdAt: String(r.created_at), reason: String(r.reason || ''), paymentMode: String(r.payment_mode || ''), items: r.items })));

      // BUG FIX (audit 2026-09-02): hosur_bill_items has no branch/date column of its own,
      // so this used to fetch the ENTIRE table (up to fetchAllRows' 50,000-row cap) on
      // every date-range change and filter it client-side against hosurBillIds below —
      // real, unbounded egress. Now that hosurRes (already date-scoped via confirmed_at)
      // has resolved, scope the items fetch server-side to just those bill ids, chunked to
      // stay well under any URL-length limit on a wide date range with many bills.
      const hosurBillIdList = (hosurRes.data as Array<Record<string, unknown>>).map((b) => String(b.id));
      const hosurItemsChunks: Array<Record<string, unknown>> = [];
      const CHUNK_SIZE = 300;
      for (let i = 0; i < hosurBillIdList.length; i += CHUNK_SIZE) {
        const chunk = hosurBillIdList.slice(i, i + CHUNK_SIZE);
        const chunkRes = await fetchAllRows<Record<string, unknown>>(() => supabase.from('hosur_bill_items')
          .select('id, bill_id, item_name, quantity, unit, unit_price, line_total, created_at')
          .in('bill_id', chunk));
        if (chunkRes.error) { setRealSalesError(chunkRes.error.message); setRealSalesLoading(false); return; }
        hosurItemsChunks.push(...chunkRes.data);
      }
      if (realSalesRequestRef.current !== requestId) return;
      const hosurItemsRes = { data: hosurItemsChunks, error: null as { message: string } | null };
      // FEATURE (2026-09-29): "Dont show Order id show Invoice Number" — a
      // dispatched-not-yet-billed order can already have a real dispatch_invoices
      // row (invoice minted at dispatch time) even though hosur_orders.bill_id is
      // still null (the shop hasn't been billed) — same /272-orphan mechanism
      // documented below. Match on dispatch_entry_ids[].orderId, same field
      // used for the SALES/ invoice-splitting logic further down.
      const orderInvoiceMap = new Map<string, string>();
      (salesInvoicesRes.data as Array<Record<string, unknown>>).forEach((s) => {
        const inv = String(s.invoice_no ?? '');
        if (!inv) return;
        ((s.dispatch_entry_ids as Array<{ orderId?: string }> | null) || []).forEach((e) => {
          if (e?.orderId) orderInvoiceMap.set(String(e.orderId), inv);
        });
      });
      setHosurUnbilledDispatched((unbilledRes.data as Array<Record<string, unknown>>).map((o) => ({
        id: String(o.id), orderNumber: String(o.order_number ?? ''), invoiceNo: orderInvoiceMap.get(String(o.id)) ?? '',
        shopName: String(o.shop_name ?? ''), subtotal: Number(o.subtotal || 0), createdAt: String(o.created_at),
      })));
      setRealExpenses((expensesRes.data as Array<{ payload: Record<string, unknown>; created_at: string }>).map((r) => ({
        id: String(r.payload?.id ?? ''), branch: String(r.payload?.branch ?? ''), amount: Number(r.payload?.amount || 0),
        mode: String(r.payload?.mode ?? ''), category: String(r.payload?.category ?? ''), description: String(r.payload?.description ?? ''),
        createdAt: String(r.payload?.createdAt ?? r.created_at),
      })));
      setRealPurchases((purchasesRes.data as Array<{ payload: Record<string, unknown>; created_at: string }>).map((r) => ({
        id: String(r.payload?.id ?? ''), branch: String(r.payload?.branch ?? ''), supplier: String(r.payload?.supplier ?? ''),
        total: Number(r.payload?.total || 0), createdAt: String(r.payload?.createdAt ?? r.created_at),
      })));

      const headers = (headersRes.data || []) as Array<Record<string, unknown>>;
      const hosurBills = (hosurRes.data || []) as Array<Record<string, unknown>>;
      const hosurBillIds = new Set(hosurBills.map((b) => String(b.id)));

      // FEATURE: fold in every other SALES/ invoice — a paid one not yet
      // reflected on any hosur_bills row (the /272 orphan case) becomes real,
      // previously-invisible revenue; anything not paid/active is kept out
      // of the money-bearing arrays entirely and surfaced separately below.
      const hosurCoveredInvoiceNos = new Set(
        hosurBills.flatMap((h) => String(h.invoice_no ?? '').split(',').map((s) => s.trim()).filter(Boolean)),
      );
      const salesInvoices = (salesInvoicesRes.data || []) as Array<Record<string, unknown>>;
      const gstInvoiceNumbers = new Set(salesInvoices.filter(r=>r.is_gst_invoice===true).map(r=>String(r.invoice_no)));
      const taxInvoices=new Map(salesInvoices.map(r=>[String(r.invoice_no),r]));
      // Resolve the persisted checkbox even when a confirmed bill links an older
      // dispatch invoice outside this report's dispatch creation range.
      const linkedNumbers=[...new Set(hosurBills.flatMap(h=>String(h.invoice_no||'').split(',').map(n=>n.trim()).filter(Boolean)))];
      for(let offset=0;offset<linkedNumbers.length;offset+=200){
        const flags=await fetchAllRows<Record<string,unknown>>(()=>supabase.from('dispatch_invoices').select('invoice_no,status,is_gst_invoice,total,subtotal,discount_amount,gst_supply_type,items').in('invoice_no',linkedNumbers.slice(offset,offset+200)).abortSignal(controller.signal));
        if(realSalesRequestRef.current!==requestId)return;
        if(flags.error){setRealSalesError('GST bill flags could not load: '+flags.error.message);setRealSalesLoading(false);return;}
        flags.data.filter(r=>r.is_gst_invoice===true).forEach(r=>gstInvoiceNumbers.add(String(r.invoice_no)));
        flags.data.forEach(r=>taxInvoices.set(String(r.invoice_no),r));
      }
      const missingInvoiceNumbers=linkedNumbers.filter(n=>!taxInvoices.has(n));
      if(missingInvoiceNumbers.length){setRealSalesError('Linked invoice details could not load: '+missingInvoiceNumbers.join(', '));setRealSalesLoading(false);return;}


      const walkinBills = (walkinBillsRes.data || []) as Array<Record<string, unknown>>;
      const dispatchTotalsByInvoiceNo = new Map<string, number>();
      // BUG FIX (2026-09-30): "Excel is showing wrong date" — this tab used
      // hosur_bills.confirmed_at (when the shop's credit got settled) as the
      // bill's date, but SALES/26-27/N is minted at dispatch time — the
      // invoice's real date is dispatch date, same as every neighboring
      // invoice number in the same sequence. Confirmed live: a bill billed
      // days after dispatch (Anjana Super Market, /272, dispatched 15 Sept,
      // confirmed 25 Sept) showed 25 Sept here, out of order against /271
      // and /273 right next to it, both dated 15 Sept. Root cause of the
      // original client complaint — an earlier same-day attempt at this fix
      // moved Planner's date to confirmed_at to match this tab instead of
      // fixing this tab to use dispatch date; reverted, fixed here instead.
      const dispatchCreatedAtByInvoiceNo = new Map<string, string>();
      salesInvoices.filter((s) => String(s.scope) === 'Hosur').forEach((s) => {
        dispatchTotalsByInvoiceNo.set(String(s.invoice_no ?? ''), Number(s.total || 0));
        if (s.created_at) dispatchCreatedAtByInvoiceNo.set(String(s.invoice_no ?? ''), String(s.created_at));
      });
      setHosurDispatchTotalsByInvoiceNo(dispatchTotalsByInvoiceNo);
      // A Hosur-scope dispatch invoice's own 'paid' flag is NOT a reliable
      // signal of real collected revenue on its own — found live: /272
      // (Anjana Super Market, ₹875) was marked 'paid' here yet its own
      // hosur_orders row still had bill_id = null (never actually billed to
      // the shop) and still shows in "Dispatched, Not Yet Billed" today.
      // hosur_bills is the only trustworthy "shop confirmed + collected"
      // record for Hosur, so an uncovered Hosur-scope row ALWAYS goes to the
      // review list below, regardless of its own status — never auto-counted
      // as revenue. Non-Hosur scopes (VRSNB Custom dispatch, etc.) don't go
      // through that two-step dispatch-then-bill flow, so their own status
      // is authoritative.
      const isUncoveredHosur = (s: Record<string, unknown>) =>
        String(s.scope) === 'Hosur' && !hosurCoveredInvoiceNos.has(String(s.invoice_no));
      const paidExtraSalesInvoices = salesInvoices.filter((s) =>
        String(s.status) === 'paid' && String(s.scope) !== 'Hosur');
      const activeWalkinBills = walkinBills.filter((w) => String(w.status) === 'active');
      const unconfirmedExtra = [
        ...salesInvoices.filter((s) => String(s.status)==='cancelled' || isUncoveredHosur(s) || (String(s.scope) !== 'Hosur' && String(s.status) !== 'paid')),
        ...walkinBills.filter((w) => String(w.status) !== 'active'),
      ];
      setUnconfirmedSalesInvoices(unconfirmedExtra.map((r) => ({
        id: String(r.id), invoiceNo: String(r.invoice_no ?? r.bill_no ?? ''),
        scope: String(r.scope ?? 'Walk-in'), status: String(r.status ?? ''), total: Number(r.total || 0),
        who: String(r.hosur_shop_name || r.customer_name || ''), createdAt: String(r.created_at),
      })));

      setRealBills([
        ...headers.filter(h => h.bill_type !== 'return').map((h) => ({
          billType: String(h.bill_type||''),
          id: String(h.id), billNo: String(h.bill_no ?? ''), branch: h.branch as Branch,
          total: Number(h.total || 0), subtotal: Number(h.subtotal || 0), discount: Number(h.discount || 0),
          createdAt: String(h.created_at), status: separated.entries.has(billKey(h.branch,h.bill_no)) ? 'cancelled' as const : (h.status as 'original' | 'returned' | 'duplicate_printed') || 'original',
          salesperson: String(h.salesperson ?? ''), biller: String(h.biller ?? ''),
        })),
        // GUARDRAIL (2026-09-30): "make sure this issue won't occur in
        // future" — root cause was a leftover duplicate hosur_bill_items row
        // from an already-fixed re-bill bug (see hosurBillingBridge.ts's
        // hasUnbilledQuantity guard), left uncleaned so subtotal silently
        // disagreed with credit_amount+paid_amount for weeks before a client
        // caught it in this exact Excel export. Flag that same disagreement
        // here, at read time, for every Hosur bill regardless of cause — a
        // future bug of any kind that re-introduces this drift now surfaces
        // immediately (banner below + Bill-wise Sales column) instead of
        // silently reaching a client again.
        ...hosurBills.map((h) => {
          // A bill spanning multiple dispatch batches has a comma-joined
          // invoice_no — the first one dispatched is the representative
          // date here (same "shared across split rows" approximation
          // hosurBillsSplitForDisplay already documents for this case).
          const firstInvoiceNo = String(h.invoice_no ?? '').split(',').map((s) => s.trim()).filter(Boolean)[0];
          const dispatchDate = firstInvoiceNo ? dispatchCreatedAtByInvoiceNo.get(firstInvoiceNo) : undefined;
          const linked=String(h.invoice_no||'').split(',').map(n=>taxInvoices.get(n.trim()));
          const active=linked.filter((r):r is Record<string,unknown>=>!!r&&r.status!=='cancelled');
          const accounting=hosurLedgerTax(active,Number(h.subtotal||0),hosurItemsChunks.filter(i=>String(i.bill_id)===String(h.id)));
          return {
            id: String(h.id), billNo: String(h.bill_no ?? ''), branch: 'Hosur' as Branch,
            tax:accounting.tax,
            invoiceTaxes:accounting.invoiceTaxes,
            invoiceReconciliationError: linked.length>0&&active.length===0?'No active linked invoice remains. Review the cancelled invoices before export.':undefined,
            itemSubtotal:accounting.tax?.itemSubtotal,
            total: Number(h.subtotal || 0), subtotal: Number(h.subtotal || 0), discount: 0,
            createdAt: dispatchDate || String(h.confirmed_at), status: 'original' as const,
            salesperson: '', biller: String(h.shop_name ?? ''),
            invoiceNo: active.map(r=>String(r.invoice_no)).join(', ') || String(h.invoice_no ?? '') || String(h.bill_no ?? ''),
            isGstInvoice: active.some(r=>r.is_gst_invoice===true),
            dataCheckOk: Math.abs(Number(h.subtotal || 0) - (Number(h.credit_amount || 0) + Number(h.paid_amount || 0) - Number(h.return_credit_amount || 0))) < 0.01,
          };
        // The confirmed_at fetch above was deliberately widened past toTs so
        // a late-confirmed bill dispatched inside the selected range isn't
        // silently dropped. Enforce the real [fromMs,toMs] window here
        // against the SAME resolved date just assigned to createdAt above —
        // this must always match what's displayed, or a bill can appear
        // "out of range" (or a real in-range bill can go missing) again.
        }).filter((b) => { const t = new Date(b.createdAt).getTime(); return t >= fromMs && t <= toMs; }),
        ...paidExtraSalesInvoices.map((s) => ({
          tax:invoiceTax(s),itemSubtotal:invoiceTax(s).itemSubtotal,
          id: String(s.id), billNo: String(s.invoice_no ?? ''), branch: 'Hosur' as Branch,
          total: Number(s.total || 0), subtotal: Number(s.total || 0), discount: 0,
          createdAt: String(s.created_at), status: 'original' as const,
          salesperson: '', biller: String(s.hosur_shop_name || s.customer_name || (String(s.scope) === 'Hosur' ? '' : `${s.scope} dispatch`)),
          invoiceNo: String(s.invoice_no ?? ''), isGstInvoice: s.is_gst_invoice===true,
        })),
        ...activeWalkinBills.map((w) => ({
          tax:invoiceTax(w),itemSubtotal:invoiceTax(w).itemSubtotal,
          isGstInvoice: w.is_gst_invoice===true, id: String(w.id), billNo: String(w.bill_no ?? ''), branch: 'Hosur' as Branch,
          total: Number(w.total || 0), subtotal: Number(w.total || 0), discount: 0,
          createdAt: String(w.created_at), status: 'original' as const,
          salesperson: String(w.cashier_name ?? ''), biller: String(w.customer_name || 'Walk-in'),
          invoiceNo: String(w.bill_no ?? ''),
        })),
      ]);

      const items = (itemsRes.data || []) as Array<Record<string, unknown>>;
      const hosurItems = (hosurItemsRes.data || []) as Array<Record<string, unknown>>;
      const extraItemsFromJsonb = (rows: Array<Record<string, unknown>>, idKey: string) => rows.flatMap((row) =>
        ((row.items as Array<Record<string, unknown>>) || []).map((i) => ({
          billId: String(row[idKey]), branch: 'Hosur' as Branch, itemName: String(i.itemName ?? ''),
          quantity: Number(i.quantity || 0), unit: String(i.unit ?? ''), unitPrice: Number(i.unitPrice ?? i.price ?? 0),
          lineTotal: Number(i.lineTotal || 0),
        })));
      setRealBillItems([
        ...items.map((i) => ({
          billId: String(i.bill_id), branch: i.branch as Branch, itemName: String(i.item_name ?? ''),
          quantity: Number(i.quantity || 0), unit: String(i.unit ?? ''), unitPrice: Number(i.unit_price || 0),
          lineTotal: Number(i.line_total || 0),
        })),
        // hosur_bill_items has no branch/date column of its own — scope it to
        // just the confirmed Hosur bills already fetched in this same range.
        ...hosurItems.filter((i) => hosurBillIds.has(String(i.bill_id))).map((i) => ({
          billId: String(i.bill_id), branch: 'Hosur' as Branch, itemName: String(i.item_name ?? ''),
          quantity: Number(i.quantity || 0), unit: String(i.unit ?? ''), unitPrice: Number(i.unit_price || 0),
          lineTotal: Number(i.line_total || 0),
        })),
        ...extraItemsFromJsonb(paidExtraSalesInvoices, 'id'),
        ...extraItemsFromJsonb(activeWalkinBills, 'id'),
      ]);

      // Collections belong to these bills even when paid outside the selected dates.
      const payments: Array<Record<string, unknown>> = [];
      for (let offset = 0; offset < selectedBillIds.length; offset += 200) {
        const result = await fetchAllRows<Record<string, unknown>>(() => supabase.from('branch_sale_payments')
          .select('id, bill_id, payment_purpose, payment_mode, amount, created_at')
          .in('bill_id', selectedBillIds.slice(offset, offset + 200))
          .in('payment_purpose', ['bill_collection', 'credit_upfront', 'advance_balance', 'credit_settlement'])
          .abortSignal(controller.signal));
        if (realSalesRequestRef.current !== requestId) return;
        if (result.error) { setRealSalesError(result.error.message); setRealSalesLoading(false); return; }
        payments.push(...result.data);
      }

      // BUG FIX (2026-09-05): "this Excel is used for GST filing" — even
      // after including 'advance_balance'/'credit_settlement' above, an
      // advance-order bill's Cash/UPI/Card still didn't add up to its Total
      // Sales. Reason: the deposit taken when the advance order was PLACED
      // is its own branch_sale_payments row with payment_purpose
      // 'advance_paid' and bill_id = null (no bill exists yet at that
      // point) — only the *balance* paid at pickup/billing carries the real
      // bill_id, and some advance orders are fully covered by the deposit
      // alone (no balance row at all). The reliable link (confirmed live
      // across every advance-order bill, not just ones with a balance
      // payment) is the advance order's own tag string, e.g. "SNB-ADV-259":
      // branch_bill_headers.notes always starts with it, and the deposit
      // row's `bill_no` holds the same tag. Fetched separately (not
      // date-scoped) because the deposit is very often collected on an
      // earlier day than the balance/billing.
      const advanceTagByBillId = new Map<string, string>();
      headers.forEach((h) => {
        const match = /^([A-Za-z]+-ADV-\d+)/.exec(String(h.notes ?? ''));
        if (match) advanceTagByBillId.set(String(h.id), match[1]);
      });
      const advanceTags = Array.from(new Set(advanceTagByBillId.values()));
      let advanceDeposits: Array<Record<string, unknown>> = [];
      if (advanceTags.length > 0) {
        const depositRes = await fetchAllRows<Record<string, unknown>>(() => supabase.from('branch_sale_payments')
          .select('id, bill_no, payment_mode, amount, created_at')
          .eq('payment_purpose', 'advance_paid')
          .in('bill_no', advanceTags));
        if (depositRes.error) { setRealSalesError(depositRes.error.message); setRealSalesLoading(false); return; }
        advanceDeposits = depositRes.data;
      }
      const depositsByTag = new Map<string, Array<{ mode: string; amount: number }>>();
      advanceDeposits.forEach((d) => {
        const tag = String(d.bill_no ?? '').trim();
        const list = depositsByTag.get(tag) ?? [];
        list.push({ mode: String(d.payment_mode ?? '').toLowerCase(), amount: Number(d.amount || 0) });
        depositsByTag.set(tag, list);
      });

      if (realSalesRequestRef.current !== requestId) return;
      setRealPayments([
        ...payments.filter(p => p.payment_purpose !== 'refund').map(p => ({
          purpose:String(p.payment_purpose), billId: String(p.bill_id), mode: String(p.payment_mode ?? '').toLowerCase(), amount: Number(p.amount || 0),
        })),
        // The matched deposit is attributed to the FINAL bill's id (from the
        // header it was matched via), not left under its own null bill_id —
        // that's what makes it show up on the right bill's row.
        ...Array.from(advanceTagByBillId.entries()).flatMap(([billId, tag]) =>
          (depositsByTag.get(tag) ?? []).map((d) => ({ billId, mode: d.mode, amount: d.amount }))),
        ...hosurBills.map((h) => ({ billId: String(h.id), mode: String(h.payment_mode ?? '').toLowerCase() || 'cash', amount: Number(h.paid_amount || 0) })),
      ]);
      setRealSalesLoading(false);
    } catch(error) {if(realSalesRequestRef.current===requestId)setRealSalesError(error instanceof Error?error.message:String(error));}
    finally {if(realSalesRequestRef.current===requestId){setRealSalesFailures(cache.errors);setRealSalesLoading(false);}}
  }, [fromDate, toDate, activeTab]);

  useEffect(() => {
    if (['overview', 'branches', 'hosur'].includes(activeTab)) void fetchRealSalesData();
    else { ++realSalesRequestRef.current; setRealSalesLoading(false); }
    return () => { ++realSalesRequestRef.current; realSalesAbortRef.current?.abort(); };
  }, [fetchRealSalesData, activeTab]);

  useEffect(() => { void loadAdminNotifications(); }, [loadAdminNotifications]);
  useEffect(() => {
    if (requestedTab === 'items') navigate('/bakery/items', { replace: true });
  }, [navigate, requestedTab]);
  useEffect(() => {
    if (!requestedTab) return;
    const allowed = allowedNavItems.some((item) => item.id === requestedTab);
    if (!allowed) {
      setSearchParams({}, { replace: true });
    }
  }, [allowedNavItems, requestedTab, setSearchParams]);

  const rangeLabel = fromDate === toDate
    ? new Date(`${fromDate}T00:00:00`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })
    : `${new Date(`${fromDate}T00:00:00`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' })} – ${new Date(`${toDate}T00:00:00`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })}`;

  const cafeRegister = useAdminCafeOrders(fromDate, toDate, activeTab === 'cafe' || activeTab === 'overview');
  const closureCafeRegister = useAdminCafeOrders(closureDate, closureDate, activeTab === 'daily-closure');
  const cafeOrdersInRange = cafeRegister.orders;
  const [cafePage, setCafePage] = useState(1);
  const [branchPage, setBranchPage] = useState(1);
  useEffect(() => { setCafePage(1); setBranchPage(1); }, [fromDate, toDate, branchFilter, billSearch]);
  const cafeOriginalBill = useMemo(() => new Map(cafeOrdersInRange.filter(o => o.balanceOrderId).map(o => [o.balanceOrderId, o.orderNumber])), [cafeOrdersInRange]);
  // GUARDRAIL (2026-09-30): "make sure this issue won't occur in future" —
  // three real advance/pre-orders (#2216, #2207, #2208) were marked
  // fullyPaidAt (balance collected in cash, confirmed by the owner) but had
  // no linked balance order and `total` never updated from the initial
  // advance amount — invisible to SalesReport.tsx's GST sheets (which
  // exclude paymentType='advance' rows entirely and rely on a proper linked
  // balance order, tagged paymentType='cash', to carry that revenue into
  // CGST/SGST) AND understated on this tab's own Bill-wise Sales export.
  // Fixed by creating the missing linked balance orders (#4915/4916/4917)
  // and reverting these three back to advance-only totals, matching what
  // the app's own collectBalance() flow produces — that's the CORRECT
  // shape (total = advance amount, balanceOrderId set), so the check below
  // only flags fullyPaidAt-without-a-linked-balance-order, not every
  // advance/total gap.
  const cafeDataIntegrityIssues = useMemo(
    () => cafeOrdersInRange.filter(o =>
      o.paymentType === 'advance' && o.fullyPaidAt && !o.balanceOrderId
      && Math.abs((o.total || 0) - (o.fullAmount ?? o.subtotal ?? 0)) > 1),
    [cafeOrdersInRange],
  );
  const { sorted: sortedCafeOrders, sortKey: cafeOrdersSortKey, sortDir: cafeOrdersSortDir, toggleSort: toggleCafeOrdersSort } = useSortableRows(
    cafeOrdersInRange,
    (o, key) => {
      switch (key) {
        case 'order': return o.orderNumber;
        case 'customer': return o.customerName || '';
        case 'items': return o.items.reduce((s, i) => s + i.quantity, 0);
        case 'payment': return o.paymentType || '';
        case 'total': return o.total || 0;
        case 'status': return o.status;
        default: return new Date(o.createdAt).getTime();
      }
    },
    'date',
    'asc',
  );
  const cafeServedOrders = useMemo(() => cafeOrdersInRange.filter(o => o.status === 'served'), [cafeOrdersInRange]);
  const cafeGstTotals = useMemo(() => summarizeCafeGst(cafeOrdersInRange), [cafeOrdersInRange]);
  const cafeCancelledOrders = useMemo(() => cafeOrdersInRange.filter(o => o.status === 'cancelled'), [cafeOrdersInRange]);
  const cafeSalesTotal = useMemo(() => cafeServedOrders.reduce((sum, o) => sum + Number(o.total || 0), 0), [cafeServedOrders]);

  const cafePaymentSplit = useMemo(() => {
    const split = { cash: 0, upi: 0, card: 0, credit: 0 };
    cafeServedOrders.forEach(o => {
      if (o.paymentType === 'cash') split.cash += Number(o.total || 0);
      else if (o.paymentType === 'upi') split.upi += Number(o.total || 0);
      else if (o.paymentType === 'card') split.card += Number(o.total || 0);
      else if (o.paymentType === 'unpaid') split.credit += Number(o.total || 0);
      else if (o.paymentType === 'part_payment' && o.paymentBreakdown) {
        split.cash += Number(o.paymentBreakdown.cash || 0);
        split.upi += Number(o.paymentBreakdown.upi || 0);
        split.card += Number(o.paymentBreakdown.card || 0);
      }
    });
    return split;
  }, [cafeServedOrders]);

  const branchTransactions = useMemo<SalesTxn[]>(() => {
    const result: SalesTxn[] = [];
    BRANCHES.filter(b => b !== 'Cafe').forEach(branch => {
      (sales[branch] || []).filter(s => inRange(s.soldAt, fromDate, toDate)).forEach(s => {
        result.push({ id: s.id, branch, itemName: s.itemName, qty: Number(s.quantitySold || 0), revenue: Number(s.unitPrice || 0) * Number(s.quantitySold || 0), payment: s.paymentMethod || '-', soldAt: s.soldAt, soldBy: s.soldBy, billNo: s.billNo });
      });
    });
    return result.sort((a, b) => new Date(b.soldAt).getTime() - new Date(a.soldAt).getTime());
  }, [sales, fromDate, toDate]);

  const cancelledNumbers=useMemo(()=>new Set(cancelledBills.map(c=>billKey(c.branch,c.bill))),[cancelledBills]);
  const opsBillsInRange = useMemo(() => bills.filter(b => inRange(b.createdAt, fromDate, toDate)), [bills, fromDate, toDate]);
  const branchRevenueFromSales = useMemo(() => branchTransactions.reduce((sum, t) => sum + t.revenue, 0), [branchTransactions]);
  const opsBillRevenue = useMemo(() => opsBillsInRange.filter(b=>!cancelledNumbers.has(billKey(b.branch,b.billNo))).reduce((sum, b) => sum + Number(b.total || 0), 0), [opsBillsInRange,cancelledNumbers]);
  const billedNumbers = new Set(opsBillsInRange.map((bill) => bill.billNo));
  const legacyOnlyRevenue = branchTransactions
    .filter((transaction) => !transaction.billNo || (!billedNumbers.has(transaction.billNo)&&!cancelledNumbers.has(billKey(transaction.branch,transaction.billNo))))
    .reduce((sum, transaction) => sum + transaction.revenue, 0);
  const branchSalesTotal = opsBillRevenue + legacyOnlyRevenue;
  const businessTotalSales = cafeSalesTotal + branchSalesTotal;

  // Real, non-returned bills for the selected range — see the fetch effect
  // above for why this replaces opsBillsInRange/branchTransactions as the
  // source of truth for every branch-sales figure below.
  const realBillsInRange = useMemo(() => realBills.filter(b => !/returned|cancelled|void|deleted/i.test(b.status)), [realBills]);

  const branchSalesByBranch = useMemo(() => {
    return BRANCHES.map(branch => {
      if (branch === 'Cafe') return { branch, label: 'Cafe', sales: cafeSalesTotal, orders: cafeServedOrders.length, returns: 0 };
      const bills = realBillsInRange.filter(b => b.branch === branch);
      const revenue = bills.reduce((sum, bill) => sum + bill.total, 0);
      return { branch, label: branch, sales: revenue, orders: bills.length, returns: branch==='SNB'||branch==='VRSNB'?reportReturns.filter(r=>r.branch===branch&&!r.returnNo.includes('-ADV-REF-')).reduce((s,r)=>s+r.amount,0):returns.filter(r => r.branch === branch && inRange(r.createdAt, fromDate, toDate)).reduce((sum, r) => sum + Number(r.total || 0), 0) };
    });
  }, [cafeSalesTotal, cafeServedOrders.length, realBillsInRange, returns, reportReturns, fromDate, toDate]);

  // CHANGE 5: filtered branch sales for overview
  const filteredBranchSalesByBranch = useMemo(() => branchFilter === 'all' ? branchSalesByBranch : branchSalesByBranch.filter(b => b.branch === branchFilter), [branchSalesByBranch, branchFilter]);

  // FEATURE: "Admin should see complete details of each branch — total
  // sales including advance amount and advance collected and expenses all
  // those." Full financial breakdown per branch for the selected date
  // range, reusing the same real ledger/purchase/expense records Owner
  // Dashboard already reads from (not the broken bills mirror) so these
  // numbers are trustworthy and match what Owner sees.
  const branchFinancialDetail = useMemo(() => {
    return BRANCHES.map((branch) => {
      if (branch === 'Cafe') {
        return {
          branch, totalSales: cafeSalesTotal, netSales: cafeSalesTotal, advanceCollected: 0, advanceBalanceCollected: 0,
          cash: cafePaymentSplit.cash, upi: cafePaymentSplit.upi, card: cafePaymentSplit.card, credit: cafePaymentSplit.credit,
          expenses: 0, purchases: 0, returns: 0, orderCount: cafeServedOrders.length,
        };
      }
      const ledgerRows = adminLedger.closureRows.filter((row) => row.branch === branch);
      const refunds = reportReturns.filter(r => r.branch === branch && !r.returnNo.includes('-ADV-REF-')).reduce((sum, r) => sum + r.amount, 0);
      const reconciled = branchReportTotals(realBills.filter(b => b.branch === branch), refunds);
      const advanceCollected = branch==="SNB"||branch==="VRSNB" ? (activeAdvanceTotals[branch]||0) : ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.advance_collected), 0);
      const advanceBalanceCollected = ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.advance_balance_collected), 0);
      const cash = ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.cash_total), 0);
      const upi = ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.upi_total), 0);
      const card = ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.card_total), 0);
      const initialPayments=new Map<string,number>();
      for(const p of realPayments){
        if(p.purpose==='credit_settlement')continue;
        initialPayments.set(p.billId,(initialPayments.get(p.billId)||0)+p.amount);
      }
      const credit = branch==='SNB'||branch==='VRSNB'
        ? sumSalesMoney(realBillsInRange.filter(b=>b.branch===branch && (b.billType==='credit'||b.billType==='advance_final'))
            .map(b=>Math.max(0,b.total-(initialPayments.get(b.id)||0))))
        : ledgerRows.reduce((sum, row) => sum + adminLedger.toNumber(row.credit_billed), 0);
      // BUG FIX: was summing branch_daily_closures.expenses (only populated
      // when a cashier has actually submitted a closure for that day) and
      // the flaky `purchases` store field (same truncation as expenseTotal/
      // purchaseTotal above — confirmed via direct DB check). Both now use
      // the same direct, fully-paginated fetch used everywhere else on this
      // page.
      const expensesForBranch = realExpenses.filter((e) => e.branch === branch).reduce((sum, e) => sum + e.amount, 0);
      const purchasesForBranch = realPurchases.filter((p) => p.branch === branch).reduce((sum, p) => sum + p.total, 0);
      return { branch, ...reconciled, advanceCollected, advanceBalanceCollected, cash, upi, card, credit, expenses: expensesForBranch, purchases: purchasesForBranch };
    });
  }, [realPayments,realBillsInRange,activeAdvanceTotals,realBills, reportReturns, adminLedger, cafeSalesTotal, cafeServedOrders.length, cafePaymentSplit, realExpenses, realPurchases, returns, fromDate, toDate]);

  const dailySalesTrend = useMemo(() => {
    const days: Record<string, { date: string; Cafe: number; SNB: number; VRSNB: number; Hosur: number; Total: number }> = {};
    for (let d = new Date(`${fromDate}T00:00:00`); d <= endOfDay(toDate); d.setDate(d.getDate() + 1)) {
      const key = todayInput(d);
      days[key] = { date: d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' }), Cafe: 0, SNB: 0, VRSNB: 0, Hosur: 0, Total: 0 };
    }
    cafeServedOrders.forEach(o => { const key = localDateKey(o.createdAt); if (!days[key]) return; days[key].Cafe += Number(o.total || 0); days[key].Total += Number(o.total || 0); });
    realBillsInRange.forEach((bill) => {
      const key = localDateKey(bill.createdAt); if (!days[key]) return;
      days[key][bill.branch] += bill.total; days[key].Total += bill.total;
    });
    return Object.values(days);
  }, [fromDate, toDate, cafeServedOrders, realBillsInRange]);

  const filteredDailySalesTrend = useMemo(() => {
    if (branchFilter === 'all') return dailySalesTrend;
    return dailySalesTrend.map(d => ({ ...d, Total: d[branchFilter as keyof typeof d] as number }));
  }, [dailySalesTrend, branchFilter]);

  const paymentSplit = useMemo(() => {
    const totals = { cash: cafePaymentSplit.cash, upi: cafePaymentSplit.upi, card: cafePaymentSplit.card, credit: cafePaymentSplit.credit };
    opsBillsInRange.forEach(b => {
      if (b.paymentMode === 'cash') totals.cash += Number(b.total || 0);
      else if (b.paymentMode === 'upi') totals.upi += Number(b.total || 0);
      else if (b.paymentMode === 'card') totals.card += Number(b.total || 0);
      else if (b.paymentMode === 'credit') totals.credit += Number(b.total || 0);
      else if (b.paymentMode === 'split') { totals.cash += Number(b.split?.cash || 0); totals.upi += Number(b.split?.upi || 0); totals.card += Number(b.split?.card || 0); }
    });
    const representedBills = new Set(opsBillsInRange.map((bill) => bill.billNo).filter(Boolean));
    branchTransactions.filter((transaction) => !transaction.billNo || !representedBills.has(transaction.billNo)).forEach(t => {
      if (paymentIncludes(t.payment, 'cash')) totals.cash += t.revenue;
      else if (paymentIncludes(t.payment, 'upi')) totals.upi += t.revenue;
      else if (paymentIncludes(t.payment, 'card')) totals.card += t.revenue;
      else if (paymentIncludes(t.payment, 'credit')) totals.credit += t.revenue;
    });
    return [{ name: 'Cash', value: totals.cash }, { name: 'UPI', value: totals.upi }, { name: 'Card', value: totals.card }, { name: 'Credit', value: totals.credit }].filter(item => item.value > 0);
  }, [cafePaymentSplit, opsBillsInRange, branchTransactions]);

  const topSellingItems = useMemo(() => {
    const map = new Map<string, { item: string; qty: number; revenue: number }>();
    const filteredCafeOrders = branchFilter === 'all' || branchFilter === 'Cafe' ? cafeServedOrders : [];
    const filteredItems = branchFilter === 'all' || branchFilter === 'Cafe' ? realBillItems : realBillItems.filter(i => i.branch === branchFilter);
    filteredCafeOrders.forEach(o => o.items.forEach(ci => {
      const key = ci.menuItem.name;
      const existing = map.get(key) || { item: key, qty: 0, revenue: 0 };
      existing.qty += Number(ci.quantity || 0); existing.revenue += Number(ci.menuItem.price || 0) * Number(ci.quantity || 0);
      map.set(key, existing);
    }));
    filteredItems.forEach(i => {
      const existing = map.get(i.itemName) || { item: i.itemName, qty: 0, revenue: 0 };
      existing.qty += i.quantity; existing.revenue += i.lineTotal; map.set(i.itemName, existing);
    });
    return [...map.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 10).map(item => ({ ...item, short: item.item.length > 16 ? `${item.item.slice(0, 16)}…` : item.item }));
  }, [cafeServedOrders, realBillItems, branchFilter]);

  // CHANGE 3: stockAlerts kept for OverviewTab KpiCard only (no StockAlertsTab)
  const stockAlerts = useMemo(() => {
    let count = 0;
    BRANCHES.filter(b => b !== 'Cafe').forEach(branch => {
      (stock[branch] || []).forEach(s => { if (Number(s.quantity || 0) <= 0) count++; });
    });
    return count;
  }, [stock]);

  const creditPendingTotal = useMemo(() => BRANCHES.reduce((sum, branch) => sum + (creditSales[branch] || []).filter(c => c.status !== 'settled').reduce((s, c) => s + Number(c.creditAmount || 0), 0), 0), [creditSales]);
  const purchaseTotal = useMemo(() => realPurchases.reduce((sum, p) => sum + p.total, 0), [realPurchases]);
  // BUG FIX: "Purchases & Expenses" always showed ₹0 for Expenses regardless
  // of range — it was reading `cashMovements` (till cash in/out adjustments,
  // record_type 'cash_movement') filtered for a purpose containing
  // "expense", but real expenses are recorded as their own distinct
  // `record_type: 'expense'` (143 real records confirmed in the DB) and
  // already load into this same store's dedicated `expenses` array — this
  // just wasn't reading it.
  const expenseTotal = useMemo(() => realExpenses.reduce((sum, e) => sum + e.amount, 0), [realExpenses]);

  const balanceSummary = useMemo(() => {
    const totals = { cash: 0, upi: 0, card: 0, bank: 0 };
    cashMovements.filter((movement) => inRange(movement.dateTime, fromDate, toDate)).forEach(m => {
      if (!['cash', 'upi', 'card', 'bank'].includes(m.paymentMode)) return;
      const key = m.paymentMode as keyof typeof totals;
      totals[key] += m.direction === 'in' ? Number(m.amount || 0) : -Number(m.amount || 0);
    });
    bankDeposits.filter((deposit) => inRange(deposit.createdAt, fromDate, toDate)).forEach(d => {
      const amount = Number(d.amount || 0); totals.bank += amount;
      if (d.paymentMode === 'Cash Deposit') totals.cash -= amount;
      if (d.paymentMode === 'UPI Transfer') totals.upi -= amount;
      if (d.paymentMode === 'Card Settlement') totals.card -= amount;
    });
    // BUG FIX: real expenses (record_type 'expense') never show up as a
    // 'cash_movement' entry — confirmed against the DB, every cash_movement
    // row in this business is "Advance balance collection" (direction:
    // in), never an expense outflow — so this balance was overstated by
    // the full expense total (₹2.97L over a recent 2-month check) because
    // money genuinely spent on expenses was never subtracted anywhere.
    realExpenses.forEach((e) => {
      if (e.mode === 'cash') totals.cash -= e.amount;
      else if (e.mode === 'upi') totals.upi -= e.amount;
      else if (e.mode === 'card') totals.card -= e.amount;
      else if (e.mode === 'bank') totals.bank -= e.amount;
    });
    return totals;
  }, [cashMovements, bankDeposits, realExpenses, fromDate, toDate]);

  const closureRows = useMemo<ClosureRow[]>(() => {
    return BRANCHES.map(branch => {
      const ledger = closureLedger.closureByBranchDate.get(`${branch}:${closureDate}`);
      const savedLedgerClosure = closureLedger.savedClosureByBranchDate.get(`${branch}:${closureDate}`);
      if (branch !== 'Cafe' && ledger) {
        const openingBalance = Number(savedLedgerClosure?.opening_cash || 0);
        // BUG FIX: "branch sales data is wrong" / see the matching fix in
        // OwnerDashboard.tsx — totalSales used to subtract advance_collected
        // + advance_balance_collected from sales_total, so it disagreed with
        // this same row's own cash/upi/card/credit breakdown just below
        // (those were never adjusted). Use sales_total directly so both
        // always match; advance amounts now surface as their own explicit
        // fields instead of silently being subtracted out of the total.
        const totalSales = closureLedger.toNumber(ledger.sales_total);
        const advanceCollected = closureLedger.toNumber(ledger.advance_collected);
        const advanceBalanceCollected = closureLedger.toNumber(ledger.advance_balance_collected);
        const cashSales = closureLedger.toNumber(ledger.cash_total);
        const upiSales = closureLedger.toNumber(ledger.upi_total);
        const cardSales = closureLedger.toNumber(ledger.card_total);
        const creditSalesDay = closureLedger.toNumber(ledger.credit_billed);
        const returnsDay = closureLedger.toNumber(savedLedgerClosure?.refunds || 0);
        const expensesDay = closureLedger.toNumber(savedLedgerClosure?.expenses || 0);
        // BUG FIX (audit 2026-09-02): this projected-balance estimate (only used when no
        // savedLedgerClosure exists yet) omitted purchase payments and bank deposits —
        // the exact same formula in the fallback branch path just below (line ~832)
        // correctly subtracts both. purchase_payments IS a real column on this ledger row
        // (already read below for display); bank deposits has no column here (see the
        // bankDeposits:0 comment below), so read it from the same raw per-date store array
        // the fallback path uses.
        const purchasePaymentsDay = closureLedger.toNumber(savedLedgerClosure?.purchase_payments || 0);
        const bankDepositsDay = bankDeposits.filter(d => d.branch === branch && localDateKey(d.createdAt) === closureDate).reduce((sum, d) => sum + Number(d.amount || 0), 0);
        const closingBalance = savedLedgerClosure ? closureLedger.toNumber(savedLedgerClosure.actual_cash) : openingBalance + cashSales - returnsDay - expensesDay - purchasePaymentsDay - bankDepositsDay;
        const differenceAmount = savedLedgerClosure ? closureLedger.toNumber(savedLedgerClosure.difference) : 0;
        const status: ClosureRow['status'] = savedLedgerClosure ? (Math.abs(differenceAmount) >= 10 ? 'Review' : 'Closed') : 'Pending';
        return {
          branch,
          openingBalance,
          totalSales,
          cashSales,
          upiSales,
          cardSales,
          creditSales: creditSalesDay,
          returns: returnsDay,
          netSales: Math.max(0, totalSales - returnsDay),
          expenses: expensesDay,
          purchasePayments: purchasePaymentsDay,
          // BUG FIX (audit 2026-09-02): branch_daily_closures has no bank_deposits column
          // (see LedgerSavedClosure), so this literally always showed 0 regardless of real
          // deposits — now sourced from the same raw snb_bank_deposits/vrsnb_bank_deposits-
          // backed store array (bankDepositsDay, computed above) the non-ledger fallback
          // path already used correctly.
          bankDeposits: bankDepositsDay,
          closingBalance,
          differenceAmount,
          remarks: savedLedgerClosure?.notes || (savedLedgerClosure ? 'Closed and verified from Supabase' : 'Pending branch closure'),
          status,
          closedBy: savedLedgerClosure?.cashier || '-',
          closedAt: savedLedgerClosure ? fmtDateTime(savedLedgerClosure.created_at) : '-',
          advanceCollected,
          advanceBalanceCollected,
        };
      }
      const closureRecords = cashierClosures.filter(c => c.branch === branch && localDateKey(c.createdAt) === closureDate);
      const latestClosure = closureRecords[0] || null;
      // BUG FIX: previously sourced from branchTransactions/opsBillsInRange, which
      // are pre-filtered to the Overview tab's fromDate/toDate range. This tab has
      // its own independent closureDate picker, so whenever closureDate fell
      // outside that range (the common case), these silently returned empty and
      // the whole card showed ₹0 sales despite a real saved closing balance.
      // Read straight from the raw, unscoped store arrays instead.
      const txns: SalesTxn[] = branch === 'Cafe' ? [] : (sales[branch] || [])
        .filter(s => localDateKey(s.soldAt) === closureDate)
        .map(s => ({ id: s.id, branch, itemName: s.itemName, qty: Number(s.quantitySold || 0), revenue: Number(s.unitPrice || 0) * Number(s.quantitySold || 0), payment: s.paymentMethod || '-', soldAt: s.soldAt, soldBy: s.soldBy, billNo: s.billNo }));
      const opsBills = bills.filter(b => b.branch === branch && localDateKey(b.createdAt) === closureDate);
      const cafeDayOrders = branch === 'Cafe' ? closureCafeRegister.orders.filter(o => o.status === 'served') : [];
      const representedBills = new Set(opsBills.map((bill) => bill.billNo).filter(Boolean));
      const legacyTxns = txns.filter((transaction) => !transaction.billNo || !representedBills.has(transaction.billNo));
      const totalSales = branch === 'Cafe' ? cafeDayOrders.reduce((sum, o) => sum + Number(o.total || 0), 0) : opsBills.reduce((sum, b) => sum + Number(b.total || 0), 0) + legacyTxns.reduce((sum, t) => sum + t.revenue, 0);
      const cashSales = branch === 'Cafe' ? cafeDayOrders.reduce((sum, o) => sum + (o.paymentType === 'part_payment' ? Number(o.paymentBreakdown?.cash || 0) : o.paymentType === 'cash' ? Number(o.total || 0) : 0), 0) : opsBills.reduce((sum, b) => sum + (b.paymentMode === 'cash' ? Number(b.total || 0) : b.paymentMode === 'split' ? Number(b.split?.cash || 0) : 0), 0) + legacyTxns.reduce((sum, t) => sum + paymentAmount(t.revenue, t.payment, 'cash'), 0);
      const upiSales = branch === 'Cafe' ? cafeDayOrders.reduce((sum, o) => sum + (o.paymentType === 'part_payment' ? Number(o.paymentBreakdown?.upi || 0) : o.paymentType === 'upi' ? Number(o.total || 0) : 0), 0) : opsBills.reduce((sum, b) => sum + (b.paymentMode === 'upi' ? Number(b.total || 0) : b.paymentMode === 'split' ? Number(b.split?.upi || 0) : 0), 0) + legacyTxns.reduce((sum, t) => sum + paymentAmount(t.revenue, t.payment, 'upi'), 0);
      const cardSales = branch === 'Cafe' ? cafeDayOrders.reduce((sum, o) => sum + (o.paymentType === 'part_payment' ? Number(o.paymentBreakdown?.card || 0) : o.paymentType === 'card' ? Number(o.total || 0) : 0), 0) : opsBills.reduce((sum, b) => sum + (b.paymentMode === 'card' ? Number(b.total || 0) : b.paymentMode === 'split' ? Number(b.split?.card || 0) : 0), 0) + legacyTxns.reduce((sum, t) => sum + paymentAmount(t.revenue, t.payment, 'card'), 0);
      const creditSalesDay = branch === 'Cafe' ? cafeDayOrders.reduce((sum, o) => sum + (o.paymentType === 'unpaid' ? Number(o.total || 0) : 0), 0) : opsBills.reduce((sum, b) => sum + (b.paymentMode === 'credit' ? Number(b.total || 0) : 0), 0) + legacyTxns.reduce((sum, t) => sum + paymentAmount(t.revenue, t.payment, 'credit'), 0);
      const returnsDay = returns.filter(r => r.branch === branch && localDateKey(r.createdAt) === closureDate).reduce((sum, r) => sum + Number(r.total || 0), 0);
      const expensesDay = cashMovements.filter(m => m.branch === branch && localDateKey(m.dateTime) === closureDate && m.direction === 'out' && m.purpose.toLowerCase().includes('expense')).reduce((sum, m) => sum + Number(m.amount || 0), 0);
      const paymentsDay = purchasePayments.filter(p => p.branch === branch && localDateKey(p.createdAt) === closureDate).reduce((sum, p) => sum + Number(p.amount || 0), 0);
      const depositsDay = bankDeposits.filter(d => d.branch === branch && localDateKey(d.createdAt) === closureDate).reduce((sum, d) => sum + Number(d.amount || 0), 0);
      const previousClosure = cashierClosures.filter(c => c.branch === branch && localDateKey(c.createdAt) < closureDate).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
      const openingBalance = Number(previousClosure?.closingCash || 0);
      const closingBalance = latestClosure ? Number(latestClosure.closingCash || 0) : openingBalance + cashSales - returnsDay - expensesDay - paymentsDay - depositsDay;
      const differenceAmount = latestClosure ? Number(latestClosure.difference || 0) : 0;
      // CHANGE 9b: improved status badge logic
      const status: ClosureRow['status'] = latestClosure ? (Math.abs(differenceAmount) >= 10 ? 'Review' : 'Closed') : 'Pending';
      return { branch, openingBalance, totalSales, cashSales, upiSales, cardSales, creditSales: creditSalesDay, returns: returnsDay, netSales: totalSales - returnsDay, expenses: expensesDay, purchasePayments: paymentsDay, bankDeposits: depositsDay, closingBalance, differenceAmount, remarks: latestClosure?.notes || (latestClosure ? 'Closed and verified' : 'Pending branch closure'), status, closedBy: latestClosure?.cashier || '-', closedAt: latestClosure ? fmtDateTime(latestClosure.createdAt) : '-', advanceCollected: 0, advanceBalanceCollected: 0 };
    });
  }, [closureLedger, cashierClosures, sales, bills, closureCafeRegister.orders, returns, cashMovements, purchasePayments, bankDeposits, closureDate]);

  const closureStatusChart = useMemo(() => [
    { status: 'Closed', count: closureRows.filter(r => r.status === 'Closed').length },
    { status: 'Review', count: closureRows.filter(r => r.status === 'Review').length },
    { status: 'Pending', count: closureRows.filter(r => r.status === 'Pending').length },
  ], [closureRows]);
  const filteredClosureRows = useMemo(() => closureRows.filter(row => branchFilter === 'all' || row.branch === branchFilter), [closureRows, branchFilter]);

  // CHANGE 9d: Closure totals summary
  const closureTotals = useMemo(() => ({
    sales: filteredClosureRows.reduce((s, r) => s + r.totalSales, 0),
    cash: filteredClosureRows.reduce((s, r) => s + r.cashSales, 0),
    upi: filteredClosureRows.reduce((s, r) => s + r.upiSales, 0),
    card: filteredClosureRows.reduce((s, r) => s + r.cardSales, 0),
    credit: filteredClosureRows.reduce((s, r) => s + r.creditSales, 0),
    diff: filteredClosureRows.reduce((s, r) => s + Math.abs(r.differenceAmount), 0),
  }), [filteredClosureRows]);

  const closureReady = !closureLedger.loading && !closureLedger.error && !closureCafeRegister.loading && !closureCafeRegister.error;
  const exportDailyClosure = () => closureReady && exportWorkbook(`Admin_DailyClosure_${closureDate}`, [{
    name: 'Sales Details', title: `Daily Closure — Sales Detail (${closureDate})`,
    columns: [
      { header: 'Branch', key: 'Branch' }, { header: 'Opening Balance', key: 'Opening Balance' }, { header: 'Total Sales', key: 'Total Sales' },
      { header: 'Cash Sales', key: 'Cash Sales' }, { header: 'UPI Sales', key: 'UPI Sales' }, { header: 'Card Sales', key: 'Card Sales' }, { header: 'Credit Sales', key: 'Credit Sales' },
      { header: 'Returns', key: 'Returns' }, { header: 'Net Sales', key: 'Net Sales' }, { header: 'Expenses', key: 'Expenses' }, { header: 'Purchase Payments', key: 'Purchase Payments' },
      { header: 'Bank Deposits', key: 'Bank Deposits' }, { header: 'Closing Balance', key: 'Closing Balance' }, { header: 'Difference', key: 'Difference' },
      { header: 'Remarks', key: 'Remarks', width: 24 }, { header: 'Status', key: 'Status' }, { header: 'Closed By', key: 'Closed By' }, { header: 'Closed At', key: 'Closed At', width: 18 },
    ],
    rows: filteredClosureRows.map(r => ({
      Branch: BRANCH_LABELS[r.branch], 'Opening Balance': r.openingBalance, 'Total Sales': r.totalSales,
      'Cash Sales': r.cashSales, 'UPI Sales': r.upiSales, 'Card Sales': r.cardSales, 'Credit Sales': r.creditSales,
      Returns: r.returns, 'Net Sales': r.netSales, Expenses: r.expenses, 'Purchase Payments': r.purchasePayments,
      'Bank Deposits': r.bankDeposits, 'Closing Balance': r.closingBalance, Difference: r.differenceAmount,
      Remarks: r.remarks, Status: r.status, 'Closed By': r.closedBy, 'Closed At': r.closedAt,
    })),
  }]);

  const exportDailyClosurePdf = () => closureReady && exportReportPdf({
    filename: `Admin_DailyClosure_${closureDate}`,
    title: 'Daily Closure Verification',
    subtitle: `Date: ${closureDate}`,
    kpis: [
      { label: 'Total Sales', value: formatCurrency(closureTotals.sales) },
      { label: 'Cash', value: formatCurrency(closureTotals.cash) },
      { label: 'UPI', value: formatCurrency(closureTotals.upi) },
      { label: 'Card', value: formatCurrency(closureTotals.card) },
      { label: 'Credit', value: formatCurrency(closureTotals.credit) },
      { label: 'Difference', value: formatCurrency(closureTotals.diff) },
    ],
    sections: [{
      heading: 'Branch Closure Detail',
      columns: [{ header: 'Branch', width: 22 }, { header: 'Status', width: 18 }, { header: 'Opening', width: 20, align: 'right' }, { header: 'Total Sales', width: 22, align: 'right' }, { header: 'Cash', width: 20, align: 'right' }, { header: 'UPI', width: 20, align: 'right' }, { header: 'Card', width: 18, align: 'right' }, { header: 'Credit', width: 20, align: 'right' }, { header: 'Returns', width: 18, align: 'right' }, { header: 'Closing', width: 20, align: 'right' }, { header: 'Difference', width: 20, align: 'right' }, { header: 'Closed By', width: 30 }],
      rows: filteredClosureRows.map(r => [BRANCH_LABELS[r.branch], r.status, pdfMoney(r.openingBalance), pdfMoney(r.totalSales), pdfMoney(r.cashSales), pdfMoney(r.upiSales), pdfMoney(r.cardSales), pdfMoney(r.creditSales), pdfMoney(r.returns), pdfMoney(r.closingBalance), pdfMoney(r.differenceAmount), r.closedBy]),
    }],
  });

  const escapeHtml = (value: unknown): string =>
    String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const printDailyClosure = () => {
    if (!closureReady) return;
    // AUDIT FIX (2026-09-05): "the payment should be round off there should
    // not be any decimal points".
    // AUDIT FIX (2026-09-09): closedBy/remarks are free text (a closure note
    // could contain '<'/'>') interpolated raw into document.write'd HTML.
    const rows = filteredClosureRows.map(r => `<tr><td>${BRANCH_LABELS[r.branch]}</td><td>${r.status}</td><td>₹${Math.round(r.openingBalance)}</td><td>₹${Math.round(r.totalSales)}</td><td>₹${Math.round(r.cashSales)}</td><td>₹${Math.round(r.upiSales)}</td><td>₹${Math.round(r.cardSales)}</td><td>₹${Math.round(r.creditSales)}</td><td>₹${Math.round(r.returns)}</td><td>₹${Math.round(r.purchasePayments)}</td><td>₹${Math.round(r.bankDeposits)}</td><td>₹${Math.round(r.closingBalance)}</td><td>₹${Math.round(r.differenceAmount)}</td><td>${escapeHtml(r.closedBy)}</td><td>${escapeHtml(r.remarks)}</td></tr>`).join('');
    const html = `<!doctype html><html><head><title>Daily Closure ${closureDate}</title><style>@page{size:landscape;margin:9mm}@media print{html,body{height:auto !important}}*{box-sizing:border-box}body{margin:0;background:#f8fafc;color:#111827;font-family:Arial,sans-serif;font-size:12px}body:before{content:"";display:block;height:12px;background:linear-gradient(90deg,#f97316,#059669,#111827)}main{background:#fff;min-height:100vh;padding:24px}.hero{display:flex;justify-content:space-between;gap:18px;align-items:flex-start;margin-bottom:18px;border-bottom:2px solid #111827;padding-bottom:14px}.stamp{display:inline-block;border-radius:999px;background:#fff7ed;color:#c2410c;padding:7px 12px;font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:.12em}h1{font-size:24px;line-height:1.05;margin:7px 0 0;font-weight:900}.muted{color:#64748b;font-size:12px;font-weight:700}table{width:100%;border-collapse:separate;border-spacing:0;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden}th,td{border-bottom:1px solid #e2e8f0;padding:9px 10px;font-size:12px;text-align:left;vertical-align:top}th{background:#f1f5f9;color:#475569;font-size:10px;text-transform:uppercase;letter-spacing:.08em;font-weight:900}tr:nth-child(even) td{background:#f8fafc}tr:last-child td{border-bottom:0}@media print{body{background:#fff;print-color-adjust:exact;-webkit-print-color-adjust:exact}main{padding:16px}tr{break-inside:avoid}button{display:none}}</style></head><body><main><div class="hero"><div><div class="stamp">Admin Report</div><h1>Daily Closure Verification</h1></div><p class="muted">Date: ${closureDate}<br/>Generated ${new Date().toLocaleString('en-IN')}</p></div><table><thead><tr><th>Branch</th><th>Status</th><th>Opening</th><th>Total Sales</th><th>Cash</th><th>UPI</th><th>Card</th><th>Credit</th><th>Returns</th><th>Purchase Pay.</th><th>Bank Deposit</th><th>Closing</th><th>Difference</th><th>Closed By</th><th>Remarks</th></tr></thead><tbody>${rows}</tbody></table><script>window.onload=()=>window.print()</script></main></body></html>`;
    const win = window.open('', '_blank', 'width=1200,height=800');
    if (win) { win.document.write(html); win.document.close(); }
  };

  // CHANGE 12: Filtered audit logs
  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs
      .filter(l => auditBranchFilter === 'all' || l.branch === auditBranchFilter)
      .filter(l => inRange(l.createdAt, fromDate, toDate))
      .filter(l => !q || `${l.action} ${l.user} ${l.branch}`.toLowerCase().includes(q));
  }, [auditLogs, auditBranchFilter, fromDate, toDate, auditSearch]);

  const rangeControls = (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <AdminReportDateRange fromDate={fromDate} toDate={toDate} setFromDate={setFromDate} setToDate={setToDate} thirtyDays />
      <select value={branchFilter} onChange={e => setBranchFilter(e.target.value as Branch | 'all')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none">
        <option value="all">All branches</option>
        {BRANCHES.map(branch => <option key={branch} value={branch}>{BRANCH_LABELS[branch]}</option>)}
      </select>
    </div>
  );

  // CHANGE 14: Removed top KPI grid from OverviewTab. CHANGE 4/5: Added date presets + branch filter + Excel download
  const overviewPaymentSplit = useMemo(() => {
    const isAll = branchFilter === 'all';
    const isCafe = branchFilter === 'Cafe';
    const totals = { cash: 0, upi: 0, card: 0, credit: 0 };
    if (isAll || isCafe) {
      totals.cash += cafePaymentSplit.cash; totals.upi += cafePaymentSplit.upi;
      totals.card += cafePaymentSplit.card; totals.credit += cafePaymentSplit.credit;
    }
    if (isAll || !isCafe) {
      const filteredBills = isAll ? realBillsInRange : realBillsInRange.filter(b => b.branch === branchFilter);
      const billIds = new Set(filteredBills.map(b => b.id));
      // What was actually collected, by mode — sum straight from
      // branch_sale_payments/hosur_bills rather than a single paymentMode
      // string per bill, so a split payment counts correctly under each mode.
      const paidByBill = new Map<string, number>();
      realPayments.filter(p => billIds.has(p.billId)).forEach(p => {
        if (p.mode === 'cash') totals.cash += p.amount;
        else if (p.mode === 'upi') totals.upi += p.amount;
        else if (p.mode === 'card' || p.mode === 'card_pos' || p.mode === 'card_swipe') totals.card += p.amount;
        paidByBill.set(p.billId, (paidByBill.get(p.billId) || 0) + p.amount);
      });
      // Whatever a bill's total isn't covered by a collected payment is the
      // credit portion — matches how the branch billing screens themselves
      // treat an under-collected bill (see branch_credit_sales).
      filteredBills.forEach(b => {
        const shortfall = b.total - (paidByBill.get(b.id) || 0);
        if (shortfall > 0.5) totals.credit += shortfall;
      });
    }
    return [{ name: 'Cash', value: totals.cash }, { name: 'UPI', value: totals.upi }, { name: 'Card', value: totals.card }, { name: 'Credit', value: totals.credit }].filter(item => item.value > 0);
  }, [branchFilter, cafePaymentSplit, realBillsInRange, realPayments]);

  const overviewReady = !realSalesLoading && !adminLedger.loading && !cafeRegister.loading && !realSalesError && !adminLedger.error && !cafeRegister.error;
  const exportOverviewExcel = () => overviewReady && exportWorkbook(`Admin_Overview_${fromDate}_${toDate}`, [
    {
      name: 'Sales Details', title: `Dashboard Overview — Sales (${fromDate} to ${toDate})`,
      columns: [{ header: 'Branch', key: 'branch' }, { header: 'Sales', key: 'sales' }, { header: 'Transactions', key: 'orders' }, { header: 'Returns', key: 'returns' }],
      rows: filteredBranchSalesByBranch.map(r => ({ branch: r.label, sales: r.sales, orders: r.orders, returns: r.returns })),
    },
    {
      name: 'Payment Split', title: `Dashboard Overview — Payment Mode Split (${fromDate} to ${toDate})`,
      columns: [{ header: 'Mode', key: 'name' }, { header: 'Amount', key: 'value' }],
      rows: overviewPaymentSplit,
    },
  ]);

  const exportOverviewPdf = () => overviewReady && exportReportPdf({
    filename: `Admin_Overview_${fromDate}_${toDate}`,
    title: 'Dashboard Overview',
    subtitle: `${fromDate} to ${toDate} · ${branchFilter === 'all' ? 'All branches' : BRANCH_LABELS[branchFilter]}`,
    kpis: overviewPaymentSplit.map(p => ({ label: p.name, value: formatCurrency(p.value) })),
    sections: [
      {
        heading: 'Branch-wise Sales', columns: [{ header: 'Branch', width: 60 }, { header: 'Sales', width: 50, align: 'right' }, { header: 'Transactions', width: 50, align: 'right' }, { header: 'Returns', width: 50, align: 'right' }],
        rows: filteredBranchSalesByBranch.map(r => [r.label, pdfMoney(r.sales), String(r.orders), pdfMoney(r.returns)]),
      },
      {
        heading: 'Payment Mode Split', columns: [{ header: 'Mode', width: 60 }, { header: 'Amount', width: 60, align: 'right' }],
        rows: overviewPaymentSplit.map(p => [p.name, pdfMoney(p.value)]),
      },
    ],
  });

  const OverviewTab = (
    <div className="space-y-5">
      {/* TOP BAR: date presets + branch filter + excel */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        
        <div className="flex flex-wrap items-center gap-2">
          <AdminReportDateRange fromDate={fromDate} toDate={toDate} setFromDate={setFromDate} setToDate={setToDate} thirtyDays />
          <select value={branchFilter} onChange={e => setBranchFilter(e.target.value as Branch | 'all')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none">
            <option value="all">All branches</option>
            {BRANCHES.map(branch => <option key={branch} value={branch}>{BRANCH_LABELS[branch]}</option>)}
          </select>
          {/* AUDIT FIX (2026-09-04): this whole tab (branch-wise sales,
              payment split, daily trend, top items, purchases/expenses,
              available balance) previously had no manual refresh at all —
              realBills/realExpenses/realPurchases (fetchRealSalesData) and
              the ledger-backed balance figures (adminLedger) only ever
              re-fetch on a fromDate/toDate change, and `orders` only via the
              90s background poll. */}
          <button
            onClick={() => { void fetchRealSalesData(); adminLedger.refresh(); cafeRegister.refresh(); }}
            disabled={realSalesLoading}
            className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            <RefreshCw className={cn('size-3.5', realSalesLoading && 'animate-spin')} />Refresh
          </button>
          <button disabled={!overviewReady} onClick={exportOverviewExcel}
            className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-3 py-2 text-xs font-black text-white">
            <FileSpreadsheet className="size-3.5" /> Excel
          </button>
          <button disabled={!overviewReady} onClick={exportOverviewPdf}
            className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-3 py-2 text-xs font-black text-white">
            <FileDown className="size-3.5" /> PDF
          </button>
        </div>
      </div>

      <ReportSourceFailures failures={realSalesFailures} busy={realSalesLoading} onRetry={id => void fetchRealSalesData(id)} />
      {realSalesError && !realSalesFailures.length && <p role="alert">{realSalesError}</p>}
      {cafeRegister.error && <p role="alert">Cafe register: {cafeRegister.error} <button onClick={cafeRegister.refresh}>Retry Cafe only</button></p>}
      {!overviewReady && <p role="status" className="rounded-2xl bg-amber-50 p-4 text-amber-900">Waiting for complete report data. Charts and exports become available after all required sources load successfully.</p>}
      {overviewReady && <>
      <div className="grid gap-5 xl:grid-cols-[1.4fr_0.9fr]">
        <Panel title="Branch-wise Sales Comparison" subtitle="Cafe, SNB, VRSNB and Hosur revenue for selected range">
          <ChartWrap>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={filteredBranchSalesByBranch}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} width={72} tickFormatter={v => `₹${Number(v) / 1000}k`} />
                <Tooltip formatter={value => formatCurrency(Number(value))} />
                <Bar dataKey="sales" radius={[10, 10, 0, 0]}>
                  {filteredBranchSalesByBranch.map((_, index) => <Cell key={index} fill={CHART_COLORS[index % CHART_COLORS.length]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </ChartWrap>
        </Panel>

        <Panel title="Payment Mode Split" subtitle={`Cash, UPI, card and credit mix${branchFilter !== 'all' ? ` — ${BRANCH_LABELS[branchFilter]}` : ' — All branches'}`}>
          {overviewPaymentSplit.length === 0 ? <EmptyState label="No payment data in selected range." /> : (
            <ChartWrap>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={overviewPaymentSplit} dataKey="value" nameKey="name" innerRadius={55} outerRadius={95} paddingAngle={4}>
                    {overviewPaymentSplit.map((_, index) => <Cell key={index} fill={PAYMENT_COLORS[index % PAYMENT_COLORS.length]} />)}
                  </Pie>
                  <Tooltip formatter={value => formatCurrency(Number(value))} />
                </PieChart>
              </ResponsiveContainer>
            </ChartWrap>
          )}
          <div className="grid grid-cols-2 gap-2">
            {overviewPaymentSplit.map((row, index) => (
              <div key={row.name} className="rounded-2xl bg-slate-50 p-3">
                <div className="flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: PAYMENT_COLORS[index % PAYMENT_COLORS.length] }} /><p className="text-xs font-black text-slate-700">{row.name}</p></div>
                <p className="mt-1 text-sm font-black text-slate-950">{formatCurrency(row.value)}</p>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Daily Sales Trend" subtitle="Trend helps identify slow days and peak days">
          <ChartWrap>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={filteredDailySalesTrend}>
                <defs><linearGradient id="totalSalesFill" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#2563eb" stopOpacity={0.3} /><stop offset="95%" stopColor="#2563eb" stopOpacity={0} /></linearGradient></defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} width={72} tickFormatter={v => `₹${Number(v) / 1000}k`} />
                <Tooltip formatter={value => formatCurrency(Number(value))} />
                <Area type="monotone" dataKey="Total" stroke="#2563eb" fill="url(#totalSalesFill)" strokeWidth={3} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartWrap>
        </Panel>

        <Panel title="Top-selling Items" subtitle="Highest revenue items across cafe and branches">
          {topSellingItems.length === 0 ? <EmptyState label="No sold items for selected range." /> : (
            <ChartWrap>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topSellingItems.slice(0, 8)} layout="vertical" margin={{ left: 12, right: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={v => `₹${Number(v) / 1000}k`} />
                  <YAxis type="category" dataKey="short" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={value => formatCurrency(Number(value))} />
                  <Bar dataKey="revenue" fill="#059669" radius={[0, 10, 10, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartWrap>
          )}
        </Panel>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel title="Purchases & Expenses" subtitle="Cost visibility for selected range">
          <div className="space-y-3">
            <KpiCard label="Purchases" value={formatCurrency(purchaseTotal)} icon={<ShoppingBag className="size-5" />} tone="blue" />
            <KpiCard label="Expenses" value={formatCurrency(expenseTotal)} icon={<TrendingDown className="size-5" />} tone="red" />
          </div>
        </Panel>
        <Panel title="Available Balance" subtitle="Ledger-based current balance split">
          <div className="grid grid-cols-2 gap-3">
            <KpiCard label="Cash" value={formatCurrency(balanceSummary.cash)} icon={<Banknote className="size-5" />} tone="green" />
            <KpiCard label="UPI" value={formatCurrency(balanceSummary.upi)} icon={<Smartphone className="size-5" />} tone="blue" />
            <KpiCard label="Card" value={formatCurrency(balanceSummary.card)} icon={<CreditCard className="size-5" />} tone="purple" />
            <KpiCard label="Bank" value={formatCurrency(balanceSummary.bank)} icon={<Landmark className="size-5" />} tone="slate" />
          </div>
        </Panel>
        <Panel title="Daily Closure Status" subtitle={`Status for ${closureDate}`}>
          <div className="space-y-3">
            {closureStatusChart.map((row, index) => (
              <div key={row.status} className="flex items-center justify-between rounded-2xl bg-slate-50 p-3">
                <div className="flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: CHART_COLORS[index] }} /><p className="text-sm font-bold text-slate-700">{row.status}</p></div>
                <p className="text-xl font-black text-slate-950">{row.count}</p>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      </>}
    </div>
  );

  // FEATURE (2026-09-02): "the Excel report should contain 3 sheets — total sales
  // (cash/upi/card etc), item-wise sales, bill-wise sales" — requested for Cafe Control,
  // Branch Sales and Hosur Sales alike. Previously this tab's "Bill Details" sheet mixed
  // both concerns (one row per item, repeating the bill total on every line) with no
  // standalone item-wise totals anywhere. Split into 3 clean sheets; item-wise is
  // aggregated from cafeServedOrders only (cancelled orders never actually sold anything).
  const cafeItemWiseSales = useMemo(() => {
    const map = new Map<string, { itemName: string; qty: number; revenue: number; bills: number }>();
    cafeServedOrders.forEach(o => o.items.forEach(i => {
      const row = map.get(i.menuItem.id) ?? { itemName: i.menuItem.name, qty: 0, revenue: 0, bills: 0 };
      row.qty += i.quantity;
      row.revenue += Number(i.menuItem.price || 0) * Number(i.quantity || 0);
      row.bills += 1;
      map.set(i.menuItem.id, row);
    }));
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [cafeServedOrders]);

  const exportCafeExcel = () => exportWorkbook(`Admin_Cafe_${fromDate}_${toDate}`, [
    {
      name: 'Total Sales', title: `Cafe Control — Total Sales (${fromDate} to ${toDate})`,
      columns: [{ header: 'Metric', key: 'metric' }, { header: 'Amount', key: 'amount' }],
      rows: [
        { metric: 'Total Sales (includes GST)', amount: cafeSalesTotal },
        { metric: 'GST charged on bills', amount: cafeGstTotals.billed },
        { metric: 'GST collected at billing', amount: cafeGstTotals.collected },
        { metric: 'CGST collected at billing', amount: cafeGstTotals.cgst },
        { metric: 'SGST collected at billing', amount: cafeGstTotals.sgst },
        { metric: 'GST on credit portion at billing', amount: cafeGstTotals.credit },
        { metric: 'Extra collected after rounding due to GST', amount: cafeGstTotals.extraCollected },
        { metric: 'Cash', amount: cafePaymentSplit.cash },
        { metric: 'UPI', amount: cafePaymentSplit.upi },
        { metric: 'Card', amount: cafePaymentSplit.card },
        { metric: 'Credit', amount: cafePaymentSplit.credit },
        { metric: 'Served Orders', amount: cafeServedOrders.length },
        { metric: 'Cancelled Orders', amount: cafeCancelledOrders.length },
      ],
    },
    {
      name: 'Item-wise Sales', title: `Cafe Control — Item-wise Sales (${fromDate} to ${toDate})`,
      columns: [{ header: 'Item Name', key: 'itemName', width: 28 }, { header: 'Qty Sold', key: 'qty' }, { header: 'Sales Contribution (after bill adjustments)', key: 'revenue', width: 35 }, { header: 'Bills', key: 'bills' }],
      rows: cafeItemWiseSales,
    },
    {
      // FEATURE (2026-09-04): standardized bill-wise column set across
      // Cafe Control / Branch Sales / Hosur Sales / Dispatch Details —
      // Branch, Bill No, Date, Time, Total Sales, Cash, UPI, Card,
      // Salesperson, Biller, in that exact order.
      name: 'Bill-wise Sales', title: `Cafe Control — Bill-wise Sales (${fromDate} to ${toDate})`,
      columns: [
        { header: 'Branch', key: 'branch' }, { header: 'Bill No', key: 'billNo' }, { header: 'Date', key: 'date', width: 14 }, { header: 'Time', key: 'time', width: 12 },
        { header: 'Total Sales', key: 'totalSales' }, { header: 'Cash', key: 'cash' }, { header: 'UPI', key: 'upi' }, { header: 'Card', key: 'card' },
        { header: 'GST Enabled', key: 'gstEnabled' }, { header: 'Taxable Amount', key: 'taxableAmount' },
        { header: 'CGST', key: 'cgst' }, { header: 'SGST', key: 'sgst' }, { header: 'GST Charged', key: 'gst' },
        { header: 'GST Collected at Billing', key: 'gstCollected' }, { header: 'GST on Credit', key: 'gstCredit' },
        { header: 'Salesperson', key: 'salesperson', width: 18 }, { header: 'Biller', key: 'biller', width: 18 },
        // GUARDRAIL (2026-09-30): see cafeDataIntegrityIssues above.
        { header: 'Data Check', key: 'dataCheck', width: 34 }, { header: 'Status', key: 'status' }, { header: 'Original Advance Bill', key: 'originalBill' }, { header: 'Payment Recorded At (IST)', key: 'paidAt', width: 24 }, { header: 'Cancellation Reason', key: 'cancelReason', width: 32 },
      ],
      rows: cafeOrdersInRange.map(o => {
        const paid = o.status === 'served' ? cafePaidByMode(o.paymentType, o.paymentBreakdown, o.total || 0) : { cash: 0, upi: 0, card: 0 };
        const dataCheck = o.paymentType === 'advance' && o.fullyPaidAt && !o.balanceOrderId && Math.abs((o.total || 0) - (o.fullAmount ?? o.subtotal ?? 0)) > 1
          ? 'MISMATCH — verify before use' : 'OK';
        return { gstEnabled: o.gstEnabled ? 'Yes' : o.gstRate === 0 ? 'Off' : 'Legacy bill', taxableAmount: o.taxableAmount ?? '', cgst: o.status === 'cancelled' ? 0 : o.cgstAmount || 0, sgst: o.status === 'cancelled' ? 0 : o.sgstAmount || 0, gst: cafeGstCollection(o).billed, gstCollected: cafeGstCollection(o).collected, gstCredit: cafeGstCollection(o).credit, branch: 'Cafe', billNo: o.orderNumber, date: fmtDate(o.createdAt), time: fmtTime(o.createdAt), totalSales: o.status === 'served' ? o.total || 0 : 0, cash: paid.cash, upi: paid.upi, card: paid.card, salesperson: o.createdBy || '-', biller: o.billedBy || o.createdBy || '-', dataCheck: cafeOriginalBill.has(o.id) ? 'Linked balance receipt — see original bill and payment date' : dataCheck, status: o.status, originalBill: cafeOriginalBill.get(o.id) || '', paidAt: o.fullyPaidAt ? fmtDateTime(o.fullyPaidAt) : '', cancelReason: o.cancelReason || '' };
      }),
    },
    {
      // FEATURE (2026-09-04): "extra sheet with bill number and what all
      // item was sold in that bill" — one row per item per bill, same order
      // set as the Bill-wise Sales sheet above.
      name: 'Bill Items', title: `Cafe Control — Bill Items (${fromDate} to ${toDate})`,
      columns: [
        { header: 'Bill No', key: 'billNo' }, { header: 'Date', key: 'date', width: 14 }, { header: 'Item Name', key: 'itemName', width: 28 },
        { header: 'Status', key: 'status' }, { header: 'Qty', key: 'qty' }, { header: 'Unit Price', key: 'unitPrice' }, { header: 'Line Total', key: 'lineTotal' },
      ],
      rows: cafeOrdersInRange.flatMap(o => o.items.map(i => ({
        billNo: o.orderNumber, status: o.status, date: fmtDate(o.createdAt), itemName: i.menuItem.name, qty: i.quantity,
        unitPrice: Number(i.menuItem.price || 0), lineTotal: Number(i.menuItem.price || 0) * Number(i.quantity || 0),
      }))),
    },
    { name: 'Unresolved Number Gaps', title: 'No saved Cafe bill found — amounts unknown and excluded from sales',
      columns: [{ header: 'Missing From', key: 'missing_from' }, { header: 'Missing To', key: 'missing_to' },
        { header: 'Previous Bill', key: 'previous_bill' }, { header: 'Next Bill', key: 'next_bill' },
        { header: 'Previous Bill Date (IST)', key: 'previous_date', width: 25 }, { header: 'Next Bill Date (IST)', key: 'next_date', width: 25 },
        { header: 'Finding', key: 'finding', width: 65 }],
      rows: cafeRegister.gaps.map(g => ({ ...g, previous_date: fmtDateTime(g.previous_date), next_date: fmtDateTime(g.next_date),
        finding: 'No saved bill exists for this number. Could be an unused allocation or failed save; amount unknown.' })) },
    { name: 'Cancelled Orders', title: 'Cancelled Cafe orders — excluded from sales', columns: [{ header: 'Bill No', key: 'billNo' }, { header: 'Date (IST)', key: 'date', width: 24 }, { header: 'Status', key: 'status' }, { header: 'Reason', key: 'reason', width: 32 }, { header: 'Items', key: 'items', width: 60 }], rows: cafeCancelledOrders.map(o => ({ billNo: o.orderNumber, date: fmtDateTime(o.createdAt), status: o.status, reason: o.cancelReason || 'Not recorded', items: o.items.map(i => `${i.menuItem.name} x ${i.quantity}`).join('; ') })) },
    {
      name: 'GST Details', title: 'New GST addition — paid and credit portions at billing',
      columns: [
        { header: 'Bill No', key: 'billNo' }, { header: 'Date (IST)', key: 'date', width: 24 },
        { header: 'Payment', key: 'payment' }, { header: 'Taxable Amount', key: 'taxableAmount' },
        { header: 'GST Charged', key: 'gst' }, { header: 'CGST Collected', key: 'cgst' },
        { header: 'SGST Collected', key: 'sgst' }, { header: 'GST Collected', key: 'collected' },
        { header: 'GST on Credit Portion', key: 'credit' }, { header: 'Extra Collected After Rounding', key: 'extraCollected' },
        { header: 'Bill Total Including GST', key: 'total' },
      ],
      rows: cafeOrdersInRange.filter(o => cafeGstCollection(o).billed > 0).map(o => ({
        billNo: o.orderNumber, date: fmtDateTime(o.createdAt), payment: o.paymentType,
        taxableAmount: o.taxableAmount || 0, gst: o.gstAmount || 0, total: o.total,
        ...cafeGstCollection(o),
      })),
    },
  ]);

  const exportCafePdf = () => exportReportPdf({
    filename: `Admin_Cafe_${fromDate}_${toDate}`,
    title: 'Cafe Control',
    subtitle: `${fromDate} to ${toDate}`,
    kpis: [
      { label: 'Total Sales', value: formatCurrency(cafeSalesTotal) },
      { label: 'GST Collected at Billing', value: '₹' + cafeGstTotals.collected.toFixed(2) },
      { label: 'Served Orders', value: String(cafeServedOrders.length) },
      { label: 'Cancelled', value: String(cafeCancelledOrders.length) },
      { label: 'Cash', value: formatCurrency(cafePaymentSplit.cash) },
      { label: 'UPI', value: formatCurrency(cafePaymentSplit.upi) },
      { label: 'Card', value: formatCurrency(cafePaymentSplit.card) },
    ],
    sections: [
      {
        heading: 'Orders', columns: [{ header: 'Order No', width: 30 }, { header: 'Customer', width: 45 }, { header: 'Items', width: 20, align: 'right' }, { header: 'Payment', width: 30 }, { header: 'Total', width: 30, align: 'right' }, { header: 'Status', width: 25 }, { header: 'Time', width: 40 }],
        rows: cafeOrdersInRange.map(o => [String(o.orderNumber), o.customerName || '-', String(o.items.reduce((s, i) => s + i.quantity, 0)), o.paymentType || '-', pdfMoney(o.total || 0), o.status, fmtDateTime(o.createdAt)]),
      },
    ],
  });

  // CHANGE 14: Removed top KPI grid from CafeTab. CHANGE 4/6: Added date presets + Excel download, no branch filter (cafe only)
  const CafeTab = (
    <div className="space-y-5">
      {/* TOP BAR: date presets + date range + excel (no branch filter - cafe only) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        
        <div className="flex flex-wrap items-center gap-2">
          <AdminReportDateRange fromDate={fromDate} toDate={toDate} setFromDate={setFromDate} setToDate={setToDate} thirtyDays />
          {/* AUDIT FIX (2026-09-04): Cafe Control's every figure derives
              from `orders` (useOrderStore), which only ever refreshes via
              its own 90s background poll — no way to force a fresh pull
              right now. loadOrders always does a real re-fetch (not a
              throttled/cached call). */}
          <button
            onClick={cafeRegister.refresh}
            disabled={cafeRegister.loading}
            className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            <RefreshCw className={cn('size-3.5', cafeRegister.loading && 'animate-spin')} />Refresh
          </button>
          <button disabled={cafeRegister.loading || !!cafeRegister.error} onClick={exportCafeExcel}
            className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-3 py-2 text-xs font-black text-white">
            <FileSpreadsheet className="size-3.5" /> Excel
          </button>
          <button disabled={cafeRegister.loading || !!cafeRegister.error} onClick={exportCafePdf}
            className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-3 py-2 text-xs font-black text-white">
            <FileDown className="size-3.5" /> PDF
          </button>
        </div>
      </div>

      {cafeRegister.gaps.length > 0 && <Panel title="Unresolved Cafe bill numbers" subtitle="These numbers have no saved bill in the database. They are included in the Excel exception sheet, not in sales totals.">
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <p className="font-bold">{cafeRegister.gaps.map(g => g.missing_from === g.missing_to ? String(g.missing_from) : `${g.missing_from}–${g.missing_to}`).join(', ')}</p>
          <p className="mt-1 text-sm">A number gap does not prove a sale or cancellation. Original receipts or payment records are needed to establish the amount.</p>
        </div>
      </Panel>}
      {!cafeRegister.loading && !cafeRegister.error && <p className="text-sm text-emerald-800">Complete register verified: {cafeOrdersInRange.length} saved records. Cancelled records are included; unresolved number gaps are listed separately.</p>}
      {/* KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Total Sales" value={formatCurrency(cafeSalesTotal)} icon={<IndianRupee className="size-5" />} tone="green" sub={`${cafeServedOrders.length} orders`} />
        <KpiCard label="Cancelled" value={cafeCancelledOrders.length} icon={<TrendingDown className="size-5" />} tone="red" sub="Cancelled orders" />
        <KpiCard label="Cash Collected" value={formatCurrency(cafePaymentSplit.cash)} icon={<Banknote className="size-5" />} tone="blue" />
        <KpiCard label="UPI Collected" value={formatCurrency(cafePaymentSplit.upi)} icon={<Smartphone className="size-5" />} tone="purple" />
      </div>

      <Panel title="New GST addition" subtitle="Amounts from bills created in the selected date range. Cancelled bills and GST-off bills are excluded. Credit collections made later are not included here.">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard label="GST collected at billing" value={'₹' + cafeGstTotals.collected.toFixed(2)} icon={<IndianRupee className="size-5" />} tone="green" sub="Cash, UPI, card and wallet portions" />
          <KpiCard label="CGST collected (2.5%)" value={'₹' + cafeGstTotals.cgst.toFixed(2)} icon={<IndianRupee className="size-5" />} tone="blue" />
          <KpiCard label="SGST collected (2.5%)" value={'₹' + cafeGstTotals.sgst.toFixed(2)} icon={<IndianRupee className="size-5" />} tone="purple" />
          <KpiCard label="GST on credit portion" value={'₹' + cafeGstTotals.credit.toFixed(2)} icon={<IndianRupee className="size-5" />} tone="amber" sub="Not collected at billing" />
        </div>
        <p className="mt-3 text-sm text-slate-600">GST charged: <b>₹{cafeGstTotals.billed.toFixed(2)}</b> · Extra collected after bill rounding: <b>₹{cafeGstTotals.extraCollected.toFixed(2)}</b>. GST is shown separately from sales income.</p>
      </Panel>

      {/* GUARDRAIL (2026-09-30): see cafeDataIntegrityIssues above. */}
      {cafeDataIntegrityIssues.length > 0 && (
        <div className="rounded-2xl border border-red-300 bg-red-100 px-4 py-3 text-sm font-semibold text-red-900">
          <AlertTriangle className="mr-2 inline size-4" />
          Data check failed on {cafeDataIntegrityIssues.length} advance order{cafeDataIntegrityIssues.length === 1 ? '' : 's'} — marked fully paid but total doesn't match the real order value: {cafeDataIntegrityIssues.map(o => `#${o.orderNumber}`).join(', ')}. Do not send this range's Excel/PDF to anyone until these are corrected.
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Cafe Sales Trend" subtitle="Cafe-only revenue trend">
          <ChartWrap>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dailySalesTrend}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={v => `₹${Number(v) / 1000}k`} width={72} />
                <Tooltip formatter={value => formatCurrency(Number(value))} />
                <Line dataKey="Cafe" stroke="#16a34a" strokeWidth={3} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </ChartWrap>
        </Panel>

        <Panel title="Cafe Payment Split" subtitle="Cash, UPI, Card and Credit breakdown">
          {Object.values(cafePaymentSplit).every(v => v === 0) ? <EmptyState label="No payment data for selected range." /> : (
            <ChartWrap>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={[{ name: 'Cash', value: cafePaymentSplit.cash }, { name: 'UPI', value: cafePaymentSplit.upi }, { name: 'Card', value: cafePaymentSplit.card }, { name: 'Credit', value: cafePaymentSplit.credit }].filter(d => d.value > 0)} dataKey="value" nameKey="name" innerRadius={55} outerRadius={95} paddingAngle={4}>
                    {PAYMENT_COLORS.map((color, i) => <Cell key={i} fill={color} />)}
                  </Pie>
                  <Tooltip formatter={value => formatCurrency(Number(value))} />
                </PieChart>
              </ResponsiveContainer>
            </ChartWrap>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            {[{ name: 'Cash', value: cafePaymentSplit.cash, color: PAYMENT_COLORS[0] }, { name: 'UPI', value: cafePaymentSplit.upi, color: PAYMENT_COLORS[1] }, { name: 'Card', value: cafePaymentSplit.card, color: PAYMENT_COLORS[2] }, { name: 'Credit', value: cafePaymentSplit.credit, color: PAYMENT_COLORS[3] }].filter(d => d.value > 0).map(d => (
              <div key={d.name} className="rounded-2xl bg-slate-50 p-3">
                <div className="flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: d.color }} /><p className="text-xs font-black text-slate-700">{d.name}</p></div>
                <p className="mt-1 text-sm font-black text-slate-950">{formatCurrency(d.value)}</p>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {cafeRegister.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700">Cafe register could not load: {cafeRegister.error}</p>}
      {cafeRegister.loading && <p>Loading the complete Cafe register…</p>}
      <Panel title="Cafe Bill Register" subtitle="All statuses in the selected range. Dates are India time; bill numbers can be assigned later for linked balance receipts.">
        <ReportPager count={sortedCafeOrders.length} page={cafePage} onPage={setCafePage} />
        {cafeOrdersInRange.length === 0 ? <EmptyState label="No cafe orders in this range." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead><tr className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                <SortableTh label="Order" sortKey="order" activeKey={cafeOrdersSortKey} dir={cafeOrdersSortDir} onSort={toggleCafeOrdersSort} />
                <SortableTh label="Customer" sortKey="customer" activeKey={cafeOrdersSortKey} dir={cafeOrdersSortDir} onSort={toggleCafeOrdersSort} />
                <SortableTh label="Items" sortKey="items" activeKey={cafeOrdersSortKey} dir={cafeOrdersSortDir} onSort={toggleCafeOrdersSort} />
                <SortableTh label="Payment" sortKey="payment" activeKey={cafeOrdersSortKey} dir={cafeOrdersSortDir} onSort={toggleCafeOrdersSort} />
                <SortableTh label="Total" sortKey="total" activeKey={cafeOrdersSortKey} dir={cafeOrdersSortDir} onSort={toggleCafeOrdersSort} align="right" />
                <th className="p-3 text-right">GST charged</th><th className="p-3 text-right">GST collected</th>
                <SortableTh label="Status" sortKey="status" activeKey={cafeOrdersSortKey} dir={cafeOrdersSortDir} onSort={toggleCafeOrdersSort} />
                <SortableTh label="Time" sortKey="date" activeKey={cafeOrdersSortKey} dir={cafeOrdersSortDir} onSort={toggleCafeOrdersSort} />
              </tr></thead>
              <tbody className="divide-y">
                {sortedCafeOrders.slice((Math.min(cafePage, Math.max(1, Math.ceil(sortedCafeOrders.length / 100))) - 1) * 100, Math.min(cafePage, Math.max(1, Math.ceil(sortedCafeOrders.length / 100))) * 100).map(o => (
                  <tr key={o.id} className="hover:bg-slate-50">
                    <td className="p-3 font-bold">#{String(o.orderNumber).padStart(3, '0')}{cafeOriginalBill.has(o.id) && <div className="mt-1 text-xs font-normal text-amber-700">Balance of #{cafeOriginalBill.get(o.id)}{o.fullyPaidAt && <div>Payment recorded: {fmtDateTime(o.fullyPaidAt)}</div>}</div>}</td>
                    <td className="p-3">{o.customerName || '-'}</td>
                    <td className="p-3 text-slate-500">{o.items.reduce((s, i) => s + i.quantity, 0)} item(s)</td>
                    <td className="p-3 uppercase">{o.paymentType || '-'}</td>
                    <td className="p-3 text-right font-black">{formatCurrency(o.total || 0)}</td>
                    <td className="p-3 text-right">₹{cafeGstCollection(o).billed.toFixed(2)}</td>
                    <td className="p-3 text-right">₹{cafeGstCollection(o).collected.toFixed(2)}</td>
                    <td className="p-3"><Badge tone={o.status === 'served' ? 'green' : o.status === 'cancelled' ? 'red' : 'amber'}>{o.status}</Badge></td>
                    <td className="p-3 text-slate-500">{fmtDateTime(o.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* FEATURE: "cafe cancelled details" — a dedicated view of just the
          cancelled orders (the KPI card above only showed a count), with
          full item and value detail per order. */}
      <Panel title="Cancelled Orders" subtitle={`${cafeCancelledOrders.length} cancelled order${cafeCancelledOrders.length === 1 ? '' : 's'} in selected range`}>
        {cafeCancelledOrders.length === 0 ? <EmptyState label="No cancelled orders in this range." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead><tr className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500"><th className="p-3">Order</th><th className="p-3">Customer</th><th className="p-3">Items</th><th className="p-3 text-right">Value</th><th className="p-3">Reason</th><th className="p-3">Time</th></tr></thead>
              <tbody className="divide-y">
                {cafeCancelledOrders.map(o => {
                  // BUG FIX: a cancelled order's `total` is never actually
                  // computed/stored (confirmed against the DB — cancellation
                  // happens before checkout totals the order), so every
                  // cancelled order showed a misleading ₹0 here even with
                  // real items attached. Compute the would-have-been value
                  // from the items themselves so this reflects real lost
                  // revenue, not a data gap.
                  const itemsValue = o.items.reduce((sum, i) => sum + Number(i.menuItem.price || 0) * Number(i.quantity || 0), 0);
                  return (
                    <tr key={o.id} className="hover:bg-red-50/40">
                      <td className="p-3 font-bold">#{String(o.orderNumber).padStart(3, '0')}{cafeOriginalBill.has(o.id) && <div className="mt-1 text-xs font-normal text-amber-700">Balance of #{cafeOriginalBill.get(o.id)}{o.fullyPaidAt && <div>Payment recorded: {fmtDateTime(o.fullyPaidAt)}</div>}</div>}</td>
                      <td className="p-3">{o.customerName || '-'}</td>
                      <td className="p-3 text-slate-500">{o.items.map(i => `${i.menuItem.name} × ${i.quantity}`).join(', ')}</td>
                      <td className="p-3 text-right font-black text-red-600">{formatCurrency(o.total || itemsValue)}</td><td className="p-3">{o.cancelReason || 'Not recorded'}</td>
                      <td className="p-3 text-slate-500">{fmtDateTime(o.createdAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-3 text-xs font-semibold text-slate-500">Total value cancelled: <span className="font-black text-red-600">{formatCurrency(cafeCancelledOrders.reduce((sum, o) => sum + (Number(o.total) || o.items.reduce((s, i) => s + Number(i.menuItem.price || 0) * Number(i.quantity || 0), 0)), 0))}</span></p>
          </div>
        )}
      </Panel>
    </div>
  );

  // CHANGE 7: Branch filter + date presets + Excel. CHANGE 14: Removed KPI grid. Cafe excluded from branch filter
  // FEATURE: "Branch Sales tab should show VRSNB/SNB only, Hosur gets its
  // own tab" — Hosur is a wholesale/shop-billing business with a completely
  // different flow (dispatch-then-bill, not counter billing), so mixing it
  // into the same branch comparison charts/table was more confusing than
  // useful. See the 'hosur' tab below for its dedicated view.
  const BRANCH_ONLY_OPTIONS: Branch[] = ['VRSNB', 'SNB'];
  const billReferences = useAdminBillReferences(fromDate, toDate, activeTab === 'branches');
  const branchOnlyFilter = (branchFilter === 'Cafe' || branchFilter === 'Hosur' ? 'all' : branchFilter) as Branch | 'all';
  const isSelectedBranch = (row: { branch: string }) => branchOnlyFilter === 'all' || row.branch === branchOnlyFilter;
  const earlierReserved = billReferences.earlierReserved.filter(isSelectedBranch);
  const reservedWithoutBill = billReferences.reservedWithoutBill.filter(isSelectedBranch);
  const unresolvedNumberRanges = billReferences.gaps.filter(isSelectedBranch);
  // Real bills for the "Branch Sales Transactions" drill-down below — see
  // realBillsInRange for why this replaced the old per-item branchTransactions list.
  const cancellations=cancelledBills.filter(isSelectedBranch);
  const filteredRealBills = useMemo(() => {
    const snbVrsnb = realBills.filter(b => !/cancel|void/i.test(b.status) && (b.branch === 'VRSNB' || b.branch === 'SNB'));
    const scoped = branchOnlyFilter === 'all' ? snbVrsnb : snbVrsnb.filter(b => b.branch === branchOnlyFilter);
    return [...scoped].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }, [realBills, branchOnlyFilter]);
  const branchBillSourceById = new Map(filteredRealBills.map(bill => [bill.id, bill]));
  const realBillItemsByBillId = useMemo(() => {
    const map = new Map<string, typeof realBillItems>();
    realBillItems.forEach(item => {
      const list = map.get(item.billId) ?? [];
      list.push(item);
      map.set(item.billId, list);
    });
    return map;
  }, [realBillItems]);
  const scopedReportReturns = useMemo(() => reportReturns.filter(r => !r.returnNo.includes('-ADV-REF-')
    && (branchOnlyFilter === 'all' || r.branch === branchOnlyFilter)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [reportReturns, branchOnlyFilter]);
  const advanceDepositRefunds = reportReturns.filter(r => r.returnNo.includes('-ADV-REF-') && isSelectedBranch(r));
  const branchNetReport = useMemo(() => branchNetSales(filteredRealBills, realBillItems, scopedReportReturns), [filteredRealBills, realBillItems, scopedReportReturns]);
  const branchNetById = new Map(branchNetReport.bills.map(b => [b.id, b]));
  const branchItemWiseSales = branchNetReport.items;

  const branchBillsForDisplay = useMemo(() => {
    const query = billSearch.trim().toLowerCase();
    return query ? filteredRealBills.filter(b => [b.billNo, b.biller, b.salesperson].join(' ').toLowerCase().includes(query)) : filteredRealBills;
  }, [filteredRealBills, billSearch]);
  const { sorted: sortedBranchBills, sortKey: branchBillsSortKey, sortDir: branchBillsSortDir, toggleSort: toggleBranchBillsSort } = useSortableRows(
    branchBillsForDisplay,
    (b, key) => {
      switch (key) {
        case 'branch': return b.branch;
        case 'billNo': return b.billNo;
        case 'items': return (realBillItemsByBillId.get(b.id) ?? []).length;
        case 'total': return branchNetById.get(b.id)?.netSales ?? 0;
        case 'biller': return b.biller || b.salesperson;
        default: return new Date(b.createdAt).getTime();
      }
    },
    'date',
    'asc',
  );
  const billPaidByMode = useMemo(() => {
    const map = new Map<string, { cash: number; upi: number; card: number; otherPayments: number }>();
    realPayments.forEach(p => {
      const row = map.get(p.billId) ?? { cash: 0, upi: 0, card: 0, otherPayments: 0 };
      if (p.mode === 'cash') row.cash += p.amount;
      else if (p.mode === 'upi') row.upi += p.amount;
      else if (p.mode === 'card') row.card += p.amount;
      else row.otherPayments += p.amount;
      map.set(p.billId, row);
    });
    return map;
  }, [realPayments]);
  const branchFinancialDetailScoped = useMemo(
    () => branchFinancialDetail.filter(row => (row.branch === 'VRSNB' || row.branch === 'SNB') && (branchOnlyFilter === 'all' || row.branch === branchOnlyFilter)),
    [branchFinancialDetail, branchOnlyFilter],
  );

  // FEATURE (2026-09-02): same 3-sheet restructure as Cafe Control above — Total Sales /
  // Item-wise Sales / Bill-wise Sales. The old "Bill Details" sheet mixed items and bills
  // into one row-per-item table; item-wise totals are now their own sheet, and bill-wise
  // is one row per real bill (with its own cash/upi/card split via billPaidByMode) instead
  // of repeating the bill total on every item line.

  const unmatchedBillReferences = useMemo(() => {
    const ledger = new Map(realBills.map(b => [`${b.branch}|${b.billNo}`, b]));
    return billReferences.rows.filter(r => branchOnlyFilter === 'all' || r.branch === branchOnlyFilter).map(r => {
      const saved = (r.sourceBillId ? realBills.find(b => b.id === r.sourceBillId && b.branch === r.branch) : undefined) ?? ledger.get(`${r.branch}|${r.recordNo || r.billNo}`) ?? ledger.get(`${r.branch}|${r.billNo}`);
      const check = !saved ? 'No matching main-ledger bill number' : saved.billNo !== r.billNo ? `Number differs from main ledger (${saved.billNo})` : Math.abs(saved.total - r.total) > 0.01 ? 'Amount differs from main ledger' : localDateKey(saved.createdAt) !== localDateKey(r.createdAt) ? 'Date differs from main ledger' : '';
      return { ...r, check, ledgerTotal: saved?.total ?? '', ledgerDate: saved ? fmtDateTime(saved.createdAt) : '' };
    }).filter(r => r.check);
  }, [billReferences.rows, realBills, branchOnlyFilter]);
  const branchNetDaily = useMemo(() => {
    const days = new Map<string, {date: string; SNB: number; VRSNB: number}>();
    for (const bill of branchNetReport.bills) {
      // Original sale and refund may fall on different days in this range.
      const date = localDateKey(bill.createdAt);
      const day = days.get(date) ?? {date, SNB: 0, VRSNB: 0};
      if (bill.branch === 'SNB' || bill.branch === 'VRSNB') day[bill.branch] += bill.grossSales;
      days.set(date, day);
    }
    for (const receipt of scopedReportReturns) {
      const date = localDateKey(receipt.createdAt);
      const day = days.get(date) ?? {date, SNB: 0, VRSNB: 0};
      if (receipt.branch === 'SNB' || receipt.branch === 'VRSNB') day[receipt.branch] -= receipt.amount;
      days.set(date, day);
    }
    return [...days.values()].sort((a,b) => a.date.localeCompare(b.date));
  }, [branchNetReport, scopedReportReturns]);
  const exportBranchSalesExcel = async () => {
    try {
      const netSales = reconcileBranchSalesExport(branchNetReport, branchFinancialDetailScoped, scopedReportReturns);
      const grossSales = sumSalesMoney(branchFinancialDetailScoped.map(b => b.totalSales));
      const returns = sumSalesMoney(scopedReportReturns.map(r => r.amount));
      const branchDetailTotals = Object.fromEntries(([
        'advanceCollected', 'advanceBalanceCollected', 'cash', 'upi', 'card', 'credit', 'expenses', 'purchases', 'orderCount',
      ] as const).map(key => [key, sumSalesMoney(branchFinancialDetailScoped.map(branch => branch[key]))]));
      await exportWorkbook(`Admin_BranchSales_${fromDate}_${toDate}`, [
      ...['Cancelled Bills','Cancelled Advances','Cancelled Credit'].map((name,index)=>({
        name,title:name+' — excluded from sales and returns',
        columns:['Status','Branch','Kind','Bill','Date','Amount','Refund','Mode','Receipt','Reason'].map(header=>({header:header==='Amount'?'Recorded value':header,key:header.toLowerCase(),width:header==='Reason'?45:22})),
        rows:cancellations.filter(c=>index===0 || c.kind===(index===1?'Advance':'Credit')).map(c=>({...c,date:fmtDateTime(c.date)})),
      })),
    {
      name: 'Returns', title: 'Separate return receipts — deducted once from net sales',
      columns: [{ header: 'Branch', key: 'branch' }, { header: 'Return No', key: 'returnNo' }, { header: 'Original Bill No', key: 'originalBillNo' }, { header: 'Date', key: 'date' }, { header: 'Amount', key: 'amount' }, { header: 'Refund Mode', key: 'paymentMode' }, { header: 'Reason', key: 'reason' }, { header: 'Items', key: 'items', width: 60 }],
      rows: scopedReportReturns.map(r => ({ ...r, date: fmtDateTime(r.createdAt), items: JSON.stringify(r.items || []) })),
      totals: { branch: 'TOTAL RETURNS', amount: returns },
    },
    ...(advanceDepositRefunds.length ? [{
      name: 'Advance Deposit Refunds', title: 'Excess deposits refunded after finalising an advance bill',
      columns: [{ header: 'Branch', key: 'branch' }, { header: 'Refund No', key: 'returnNo' },
        { header: 'Bill No', key: 'originalBillNo' }, { header: 'Date (IST)', key: 'date' },
        { header: 'Amount', key: 'amount' }, { header: 'Mode', key: 'paymentMode' }],
      rows: advanceDepositRefunds.map(r => ({ ...r, date: fmtDateTime(r.createdAt) })),
      totals: { branch: 'TOTAL DEPOSIT REFUNDS', amount: sumSalesMoney(advanceDepositRefunds.map(r => r.amount)) },
    }] : []),
    {
      name: 'Total Sales', title: `Branch Sales — ${fromDate} to ${toDate}; cash/UPI/card are collections within these dates after refunds`,
      columns: [
        { header: 'Branch', key: 'branch' }, { header: 'Sales Before Returns', key: 'totalSales' }, { header: 'Net Sales After Returns', key: 'netSales' }, { header: 'Advance Collected', key: 'advanceCollected' },
        { header: 'Advance Balance Collected', key: 'advanceBalanceCollected', width: 22 }, { header: 'Cash', key: 'cash' }, { header: 'UPI', key: 'upi' },
        { header: 'Card', key: 'card' }, { header: 'Credit', key: 'credit' }, { header: 'Expenses', key: 'expenses' }, { header: 'Purchases', key: 'purchases' },
        { header: 'Returns', key: 'returns' }, { header: 'Bills', key: 'orderCount' },
      ],
      rows: branchFinancialDetailScoped,
      totals: { branch: 'TOTAL', totalSales: grossSales, netSales, returns, ...branchDetailTotals },
    },
    {
      name: 'Item-wise Sales', title: `Branch Sales — Item-wise Sales (${fromDate} to ${toDate})`,
      columns: [{ header: 'Item Name', key: 'itemName', width: 28 }, { header: 'Net Qty After Returns', key: 'qty' }, { header: 'Unit', key: 'unit' }, { header: 'Net Sales After Returns', key: 'revenue' }],
      rows: branchItemWiseSales,
      totals: { itemName: 'TOTAL', revenue: netSales },
    },
    {
      name: 'Bill-wise Sales', title: `Branch Sales - Bills and return adjustments dated ${fromDate} to ${toDate}. Payments include linked collections from all dates.`,
      columns: [
        { header: 'Branch', key: 'branch' }, { header: 'Bill No', key: 'billNo' }, { header: 'Date', key: 'date', width: 14 }, { header: 'Time', key: 'time', width: 12 },
        { header: 'Net Sales After Returns', key: 'totalSales' }, {header: 'Sales Before Returns', key: 'grossSales'}, {header: 'Returns', key: 'returns'}, { header: 'Cash', key: 'cash' }, { header: 'UPI', key: 'upi' }, { header: 'Card', key: 'card' },
        { header: 'Other Payments', key: 'otherPayments' }, { header: 'Bill Status', key: 'saleStatus' },
        { header: 'Return No', key: 'returnNo' }, { header: 'Original Bill No', key: 'originalBillNo' },
        { header: 'Subtotal', key: 'subtotal' }, { header: 'Discount', key: 'discount' }, { header: 'Recorded Bill Amount', key: 'recordedAmount' }, { header: 'Salesperson', key: 'salesperson' }, { header: 'Biller', key: 'biller' },
      ],
      rows: [...branchNetReport.bills].sort((a,b) => a.branch.localeCompare(b.branch)
        || Number(!!a.returnNo) - Number(!!b.returnNo)
        || a.billNo.localeCompare(b.billNo, 'en-IN', { numeric: true }) || a.createdAt.localeCompare(b.createdAt)).map(b => {
        const source = branchBillSourceById.get(b.id);
        const paid = billPaidByMode.get(b.id) ?? {cash: 0, upi: 0, card: 0, otherPayments: 0};
        return {...b, ...branchSalesBillReference(b), date: fmtDate(b.createdAt), time: fmtTime(b.createdAt), totalSales: b.netSales, recordedAmount: b.total,
          subtotal: source?.subtotal ?? 0, discount: source?.discount ?? 0, salesperson: source?.salesperson ?? '', biller: source?.biller ?? '', ...paid};
      }),
      totals: { branch: 'TOTAL', totalSales: netSales, grossSales, returns },
    },
    {
      // FEATURE (2026-09-04): "extra sheet with bill number and what all
      // item was sold in that bill" — one row per item per bill.
      name: 'Bill Items', title: `Branch Sales — Bill Items (${fromDate} to ${toDate})`,
      columns: [
        { header: 'Branch', key: 'branch' }, { header: 'Bill No', key: 'billNo' }, { header: 'Date', key: 'date', width: 14 }, { header: 'Item Name', key: 'itemName', width: 28 },
        { header: 'Qty', key: 'qty' }, { header: 'Recorded Line Total', key: 'lineTotal' }, { header: 'Bill Adjustment', key: 'billAdjustment' }, { header: 'Net Sales After Returns', key: 'allocatedSales' }, {header: 'Unit', key: 'unit'}, {header: 'Return No', key: 'returnNo'},
      ],
      rows: branchNetReport.lines.map(i => ({...i, date: fmtDate(i.createdAt), qty: i.quantity, billAdjustment: i.allocatedSales - i.lineTotal})),
      totals: { branch: 'TOTAL', allocatedSales: netSales },
    },
      ]);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Could not download the Branch Sales workbook. Try again.');
    }
  };

  const exportBranchSalesPdf = () => {
    const PDF_BILL_CAP = 300;
    const cappedBills = filteredRealBills.slice(0, PDF_BILL_CAP);
    return exportReportPdf({
      filename: `Admin_BranchSales_${fromDate}_${toDate}`,
      title: 'Branch Sales',
      subtitle: `${fromDate} to ${toDate} · ${branchOnlyFilter === 'all' ? 'VRSNB & SNB' : BRANCH_LABELS[branchOnlyFilter]}`,
      kpis: [
        { label: 'Net Sales After Returns', value: formatCurrency(branchNetReport.netSales) },
        { label: 'Cash', value: formatCurrency(branchFinancialDetailScoped.reduce((s, r) => s + r.cash, 0)) },
        { label: 'UPI', value: formatCurrency(branchFinancialDetailScoped.reduce((s, r) => s + r.upi, 0)) },
        { label: 'Card', value: formatCurrency(branchFinancialDetailScoped.reduce((s, r) => s + r.card, 0)) },
        { label: 'Credit', value: formatCurrency(branchFinancialDetailScoped.reduce((s, r) => s + r.credit, 0)) },
        { label: 'Bills', value: String(filteredRealBills.length) },
      ],
      sections: [
        {
          heading: 'Branch Financial Detail',
          columns: [{ header: 'Branch', width: 25 }, { header: 'Net Sales', width: 28, align: 'right' }, { header: 'Advance', width: 25, align: 'right' }, { header: 'Cash', width: 25, align: 'right' }, { header: 'UPI', width: 25, align: 'right' }, { header: 'Card', width: 22, align: 'right' }, { header: 'Credit', width: 25, align: 'right' }, { header: 'Expenses', width: 25, align: 'right' }, { header: 'Purchases', width: 25, align: 'right' }, { header: 'Returns', width: 25, align: 'right' }, { header: 'Bills', width: 18, align: 'right' }],
          rows: branchFinancialDetailScoped.map(r => [BRANCH_LABELS[r.branch], pdfMoney(r.netSales), pdfMoney(r.advanceCollected), pdfMoney(r.cash), pdfMoney(r.upi), pdfMoney(r.card), pdfMoney(r.credit), pdfMoney(r.expenses), pdfMoney(r.purchases), pdfMoney(r.returns), String(r.orderCount)]),
        },
        {heading:'Cancelled Bills — excluded from sales and returns',
         columns:['Branch','Type','Bill','Recorded value','Refund','Date'].map(header=>({header,width:24})),
         rows:cancellations.map(c=>[c.branch,c.kind,c.bill,pdfMoney(c.amount),c.refund===''?'—':pdfMoney(Number(c.refund)),fmtDateTime(c.date)])},
        {
          heading: 'Return Receipts',
          columns: [{ header: 'Branch', width: 20 }, { header: 'Return No', width: 28 }, { header: 'Original Bill', width: 28 }, { header: 'Amount', width: 25, align: 'right' }, { header: 'Date', width: 40 }],
          rows: scopedReportReturns.map(r => [r.branch, r.returnNo, r.originalBillNo, pdfMoney(r.amount), fmtDateTime(r.createdAt)]),
        },
        {
          heading: filteredRealBills.length > PDF_BILL_CAP ? `Bills (first ${PDF_BILL_CAP} of ${filteredRealBills.length} — full list in Excel export)` : 'Bills',
          columns: [{ header: 'Branch', width: 20 }, { header: 'Bill No', width: 28 }, { header: 'Total', width: 25, align: 'right' }, { header: 'Salesperson', width: 35 }, { header: 'Biller', width: 35 }, { header: 'Time', width: 40 }],
          rows: cappedBills.map(b => [b.branch, b.billNo, pdfMoney(branchNetById.get(b.id)?.netSales ?? 0), b.salesperson, b.biller, fmtDateTime(b.createdAt)]),
        },
      ],
    });
  };

  const BranchesTab = (
    <div className="space-y-5">
      {/* TOP BAR: date presets + branch filter (no Cafe) + excel */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        
        <div className="flex flex-wrap items-center gap-2">
          <AdminReportDateRange fromDate={fromDate} toDate={toDate} setFromDate={setFromDate} setToDate={setToDate} thirtyDays />
          <select value={branchOnlyFilter} onChange={e => setBranchFilter(e.target.value as Branch | 'all')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none">
            <option value="all">All branches</option>
            {BRANCH_ONLY_OPTIONS.map(branch => <option key={branch} value={branch}>{BRANCH_LABELS[branch]}</option>)}
          </select>
          {/* AUDIT FIX (2026-09-04): "Bills" and "Branch Financial Detail"
              below (realBills/realBillItems/realPayments/adminLedger) only
              ever re-fetch on a fromDate/toDate change — no manual refresh. */}
          <button
            onClick={() => { void fetchRealSalesData(); billReferences.refresh(); adminLedger.refresh(); }}
            disabled={realSalesLoading}
            className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            <RefreshCw className={cn('size-3.5', realSalesLoading && 'animate-spin')} />Refresh
          </button>
          <button disabled={realSalesLoading || adminLedger.loading || !!realSalesError || !!adminLedger.error} onClick={exportBranchSalesExcel}
            className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-3 py-2 text-xs font-black text-white">
            <FileSpreadsheet className="size-3.5" /> Excel
          </button>
          <button disabled={realSalesLoading || billReferences.loading || adminLedger.loading || !!realSalesError || !!billReferences.error || !!adminLedger.error} onClick={exportBranchSalesPdf}
            className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-3 py-2 text-xs font-black text-white">
            <FileDown className="size-3.5" /> PDF
          </button>
        </div>
      </div>

      {/* Branch KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {branchFinancialDetailScoped.map((b, i) => (
          <KpiCard key={b.branch} label={BRANCH_LABELS[b.branch] + ' Net Sales After Returns'} value={formatCurrency(b.netSales)} icon={<Store className="size-5" />} tone={(['green', 'blue', 'purple'] as const)[i % 3]} sub={b.orderCount + ' transactions'} />
        ))}
        <KpiCard label="Net Sales After Returns" value={formatCurrency(branchNetReport.netSales)} icon={<TrendingUp className="size-5" />} tone="amber" />
      </div>

      <Panel title="Branch Financial Detail" subtitle="Bill and item totals show net sales after returns. Cash, UPI and card here are collections during the selected dates after refunds, including actual money movements on cancelled transactions. Bill rows include linked payments from all dates.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] text-sm">
            <thead>
              <tr className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                <th className="p-3">Branch</th>
                <th className="p-3 text-right">Sales Before Returns</th>
                <th className="p-3 text-right">Net Sales After Returns</th>
                <th className="p-3 text-right">Advance Collected</th>
                <th className="p-3 text-right">Advance Balance Collected</th>
                <th className="p-3 text-right">Cash</th>
                <th className="p-3 text-right">UPI</th>
                <th className="p-3 text-right">Card</th>
                <th className="p-3 text-right">Credit</th>
                <th className="p-3 text-right">Expenses</th>
                <th className="p-3 text-right">Purchases</th>
                <th className="p-3 text-right">Returns</th>
                <th className="p-3 text-right">Bills</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {branchFinancialDetailScoped.map(row => (
                <tr key={row.branch} className="hover:bg-slate-50">
                  <td className="p-3"><BranchPill branch={row.branch} /></td>
                  <td className="p-3 text-right font-black">{formatCurrency(row.totalSales)}</td>
                  <td className="p-3 text-right tabular-nums">{formatCurrency(row.netSales)}</td>
                  <td className="p-3 text-right tabular-nums">{formatCurrency(row.advanceCollected)}</td>
                  <td className="p-3 text-right tabular-nums">{formatCurrency(row.advanceBalanceCollected)}</td>
                  <td className="p-3 text-right tabular-nums">{formatCurrency(row.cash)}</td>
                  <td className="p-3 text-right tabular-nums">{formatCurrency(row.upi)}</td>
                  <td className="p-3 text-right tabular-nums">{formatCurrency(row.card)}</td>
                  <td className="p-3 text-right tabular-nums">{formatCurrency(row.credit)}</td>
                  <td className="p-3 text-right tabular-nums text-red-600">{formatCurrency(row.expenses)}</td>
                  <td className="p-3 text-right tabular-nums text-red-600">{formatCurrency(row.purchases)}</td>
                  <td className="p-3 text-right tabular-nums text-red-600">{formatCurrency(row.returns)}</td>
                  <td className="p-3 text-right tabular-nums text-slate-500">{row.orderCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Branch Sales Comparison" subtitle="Revenue by branch for selected range">
          <ChartWrap>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={branchFinancialDetailScoped.map(b => ({label: BRANCH_LABELS[b.branch], sales: b.netSales}))}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={v => `₹${Number(v) / 1000}k`} width={72} />
                <Tooltip formatter={value => formatCurrency(Number(value))} />
                <Bar dataKey="sales" radius={[10, 10, 0, 0]} fill="#2563eb" />
              </BarChart>
            </ResponsiveContainer>
          </ChartWrap>
        </Panel>

        <Panel title="Daily Branch Sales Trend" subtitle="Day-by-day net sales after returns">
          <ChartWrap>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={branchNetDaily}>
                <defs>
                  <linearGradient id="snbFill" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#2563eb" stopOpacity={0.25} /><stop offset="95%" stopColor="#2563eb" stopOpacity={0} /></linearGradient>
                  <linearGradient id="vrsnbFill" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#7c3aed" stopOpacity={0.25} /><stop offset="95%" stopColor="#7c3aed" stopOpacity={0} /></linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={v => `₹${Number(v) / 1000}k`} width={72} />
                <Tooltip formatter={value => formatCurrency(Number(value))} />
                {(branchOnlyFilter === 'all' || branchOnlyFilter === 'SNB') && <Area type="monotone" dataKey="SNB" stroke="#2563eb" fill="url(#snbFill)" strokeWidth={2} />}
                {(branchOnlyFilter === 'all' || branchOnlyFilter === 'VRSNB') && <Area type="monotone" dataKey="VRSNB" stroke="#7c3aed" fill="url(#vrsnbFill)" strokeWidth={2} />}
              </AreaChart>
            </ResponsiveContainer>
          </ChartWrap>
        </Panel>
      </div>
      <Panel title={'Cancelled Bills ('+cancellations.length+')'} subtitle="Excluded from sales and returns. Includes cancellations of bills issued in this period and cancellation receipts recorded in this period.">
        <div className="overflow-auto max-h-96"><table className="w-full text-left text-sm"><thead><tr>{['Status','Branch','Type','Bill / order','Recorded date','Recorded value','Refund','Reason'].map(h=><th className="p-2" key={h}>{h}</th>)}</tr></thead>
        <tbody>{cancellations.map(c=><tr key={billKey(c.branch,c.bill)} className="border-t"><td className="p-2 font-bold text-red-700">Cancelled</td><td>{c.branch}</td><td>{c.kind}</td><td>{c.bill}</td><td>{fmtDateTime(c.date)}</td><td>{formatCurrency(c.amount)}</td><td>{c.refund===''?'—':formatCurrency(Number(c.refund))} {c.mode}</td><td>{c.reason}</td></tr>)}</tbody></table></div>
      </Panel>

      <Panel title="Bill reference reconciliation" subtitle="These secondary register entries have a missing bill number or a different amount/date in the main ledger. They are not added to sales totals, to avoid counting the same sale twice. Final ledger amounts include packing and delivery charges. Review before treating a difference as missing sales. Known numbers used by older returns are excluded from unresolved gaps.">
        {earlierReserved.length > 0 && <p className="mb-3 text-sm">{earlierReserved.length} sales used bill numbers reserved before this period. Each sale is included once in Bill-wise Sales.</p>}
        {reservedWithoutBill.length > 0 && <p className="mb-3 text-sm">{reservedWithoutBill.length} number ranges were reserved without a posted sale.</p>}
        {unresolvedNumberRanges.length > 0 && <div className="mb-4 rounded-xl bg-amber-50 p-4 text-amber-950">
          <p className="font-bold">Unaccounted numbers in the selected sales sequence</p>
          <p>{unresolvedNumberRanges.map(g => g.branch + '-' + g.missing_from + (g.missing_to !== g.missing_from ? ' to ' + g.missing_to : '')).join(', ')}</p>
        </div>}
        {billReferences.loading ? <p>Checking bill references…</p> : billReferences.error ? <p role="alert">{billReferences.error}</p> : <details open><summary className="cursor-pointer font-bold">{unmatchedBillReferences.length} references to review</summary><div className="max-h-96 overflow-auto"><table className="w-full text-sm"><thead><tr><th>Branch</th><th>Bill No</th><th>Recorded date (IST)</th><th>Register amount</th><th>Final ledger amount</th><th>Status</th><th>Check</th><th>Items</th></tr></thead><tbody>{unmatchedBillReferences.map(r => <tr key={r.id}><td>{r.branch}</td><td>{r.billNo}</td><td>{fmtDateTime(r.createdAt)}</td><td>{formatCurrency(r.total)}</td><td>{typeof r.ledgerTotal === 'number' ? formatCurrency(r.ledgerTotal) : 'No matching bill'}</td><td>{r.status}</td><td>{r.check}</td><td>{r.items}</td></tr>)}</tbody></table></div></details>}
      </Panel>
      <Panel title="Return Receipts" subtitle="Separate return numbers linked to the original sales bill; deducted once from net sales.">
        <div className="max-h-96 overflow-auto"><table className="w-full text-sm"><thead><tr className="text-left"><th className="p-3">Branch</th><th className="p-3">Return No</th><th className="p-3">Original Bill</th><th className="p-3">Date</th><th className="p-3">Amount</th><th className="p-3">Reason</th></tr></thead><tbody>{scopedReportReturns.map(r => <tr key={`${r.branch}|${r.returnNo}`} className="border-t"><td className="p-3">{r.branch}</td><td className="p-3">{r.returnNo}</td><td className="p-3">{r.originalBillNo}</td><td className="p-3">{fmtDateTime(r.createdAt)}</td><td className="p-3">{formatCurrency(r.amount)}</td><td className="p-3">{r.reason}</td></tr>)}</tbody></table></div>
        {!scopedReportReturns.length && <EmptyState label="No returns in this range." />}
      </Panel>
      <Panel title="Item Sales After Returns" subtitle="Returns are deducted on their return date, including returns from earlier sale dates.">
        <div className="max-h-96 overflow-auto"><table className="w-full text-sm"><thead><tr className="text-left"><th className="p-3">Item</th><th>Unit</th><th>Net Qty</th><th>Net Sales After Returns</th></tr></thead><tbody>{branchItemWiseSales.map(i => <tr key={i.itemName + '|' + i.unit}><td className="p-3">{i.itemName}</td><td>{i.unit}</td><td>{i.qty}</td><td>{formatCurrency(i.revenue)}</td></tr>)}</tbody><tfoot><tr><th colSpan={3} className="p-3 text-left">Net Sales After Returns</th><th className="text-left">{formatCurrency(branchNetReport.netSales)}</th></tr></tfoot></table></div>
      </Panel>
      {branchNetReport.bills.filter(b => b.id.startsWith('return:')).map(b => <div key={b.id} className="rounded-xl bg-amber-50 p-3 text-sm">{b.branch} · {b.status} · Original bill {b.billNo} (outside active sales in this range): {formatCurrency(b.netSales)}</div>)}
      <Panel title="Bills" subtitle={`SNB and VRSNB sales bills — returns appear in their separate register${realSalesLoading ? ' (loading…)' : ''}`}>
        <ReportPager count={sortedBranchBills.length} page={branchPage} onPage={setBranchPage} />
        <div className="mb-3 flex items-center gap-2">
          <Search className="size-4 text-slate-400" />
          <input value={billSearch} onChange={e => setBillSearch(e.target.value)} placeholder="Search bill no, biller or salesperson…"
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none" />
          <span className="ml-auto text-xs font-semibold text-slate-500">{sortedBranchBills.length} bill{sortedBranchBills.length === 1 ? '' : 's'}</span>
        </div>
        {realSalesError && !realSalesFailures.length && <p role="alert">{realSalesError}</p>}
        <ReportSourceFailures failures={realSalesFailures} busy={realSalesLoading} onRetry={id=>void fetchRealSalesData(id)} />
        {sortedBranchBills.length === 0 ? <EmptyState label={realSalesLoading ? 'Loading bills…' : 'No bills in this range.'} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead><tr className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                <th className="p-3 w-8" />
                <SortableTh label="Branch" sortKey="branch" activeKey={branchBillsSortKey} dir={branchBillsSortDir} onSort={toggleBranchBillsSort} />
                <SortableTh label="Bill No" sortKey="billNo" activeKey={branchBillsSortKey} dir={branchBillsSortDir} onSort={toggleBranchBillsSort} />
                <SortableTh label="Items" sortKey="items" activeKey={branchBillsSortKey} dir={branchBillsSortDir} onSort={toggleBranchBillsSort} align="right" />
                <SortableTh label="Net Sales After Returns" sortKey="total" activeKey={branchBillsSortKey} dir={branchBillsSortDir} onSort={toggleBranchBillsSort} align="right" />
                <SortableTh label="Biller / Salesperson" sortKey="biller" activeKey={branchBillsSortKey} dir={branchBillsSortDir} onSort={toggleBranchBillsSort} />
                <SortableTh label="Time" sortKey="date" activeKey={branchBillsSortKey} dir={branchBillsSortDir} onSort={toggleBranchBillsSort} />
              </tr></thead>
              <tbody className="divide-y">
                {sortedBranchBills.slice((Math.min(branchPage, Math.max(1, Math.ceil(sortedBranchBills.length / 100))) - 1) * 100, Math.min(branchPage, Math.max(1, Math.ceil(sortedBranchBills.length / 100))) * 100).map(b => {
                  const items = branchNetReport.lines.filter(i => i.billId === b.id);
                  const paid = billPaidByMode.get(b.id);
                  const expanded = expandedBillId === b.id;
                  return (
                    <Fragment key={b.id}>
                      <tr onClick={() => setExpandedBillId(expanded ? null : b.id)} className="cursor-pointer hover:bg-slate-50">
                        <td className="p-3"><ChevronDown className={cn('size-4 text-slate-400 transition-transform', expanded && 'rotate-180')} /></td>
                        <td className="p-3"><BranchPill branch={b.branch} /></td>
                        <td className="p-3 font-semibold">{b.billNo || '—'}{/returned|cancelled|void|deleted/i.test(b.status) && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-black uppercase text-red-700">{b.status} — excluded from sales</span>}</td>
                        <td className="p-3 text-right tabular-nums text-slate-500">{items.length}</td>
                        <td className="p-3 text-right font-black">{formatCurrency(branchNetById.get(b.id)?.netSales ?? 0)}</td>
                        <td className="p-3 text-slate-500">{b.biller || b.salesperson || '—'}</td>
                        <td className="p-3 text-slate-500">{fmtDateTime(b.createdAt)}</td>
                      </tr>
                      {expanded && (
                        <tr key={`${b.id}-detail`}>
                          <td colSpan={7} className="bg-slate-50/70 p-4">
                            {items.length === 0 ? <p className="text-xs text-slate-500">No line items recorded for this bill.</p> : (
                              <table className="w-full text-xs">
                                <thead><tr className="text-left uppercase text-slate-400"><th className="py-1.5">Item</th><th className="py-1.5 text-right">Qty</th><th className="py-1.5">Unit</th><th className="py-1.5 text-right">Unit Price</th><th className="py-1.5 text-right">Line Total</th></tr></thead>
                                <tbody className="divide-y divide-slate-200">
                                  {items.map((i, idx) => (
                                    <tr key={idx}>
                                      <td className="py-1.5 font-semibold text-slate-700">{i.itemName}</td>
                                      <td className="py-1.5 text-right tabular-nums">{i.quantity}</td>
                                      <td className="py-1.5 text-slate-500">{i.unit}</td>
                                      <td className="py-1.5 text-right tabular-nums">{formatCurrency(i.quantity ? Math.abs(i.lineTotal / i.quantity) : 0)}</td>
                                      <td className="py-1.5 text-right font-bold">{formatCurrency(i.allocatedSales)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                            <div className="mt-3 flex flex-wrap gap-4 border-t border-slate-200 pt-3 text-xs font-semibold text-slate-500">
                              <span>Subtotal: <b className="text-slate-800">{formatCurrency(b.subtotal)}</b></span>
                              <span>Discount: <b className="text-slate-800">{formatCurrency(b.discount)}</b></span>
                              <span>Cash paid: <b className="text-slate-800">{formatCurrency(paid?.cash || 0)}</b></span>
                              <span>UPI paid: <b className="text-slate-800">{formatCurrency(paid?.upi || 0)}</b></span>
                              <span>Card paid: <b className="text-slate-800">{formatCurrency(paid?.card || 0)}</b></span>
                              <span>Net sales after returns: <b className="text-slate-800">{formatCurrency(branchNetById.get(b.id)?.netSales ?? 0)}</b></span>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot><tr className="border-t bg-slate-50"><th colSpan={4} className="p-3 text-left">Net Sales After Returns (selected dates and branch, including earlier-bill returns)</th><th className="p-3 text-right">{formatCurrency(branchNetReport.netSales)}</th><td colSpan={2} /></tr></tfoot>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );

  // FEATURE: dedicated "Hosur Sales" tab — Hosur is wholesale shop billing
  // (dispatch first, bill later), not counter billing like SNB/VRSNB, so it
  // never belonged in the same comparison charts. Shows real confirmed
  // billing (hosur_bills, same source Owner Dashboard's Hosur card already
  // uses) AND, just as importantly, the dispatched-but-never-billed backlog
  // — the real reason Hosur revenue always looked like ₹0 elsewhere.
  // BUG FIX (2026-09-28): "bill numbers should come in sequence, in Excel
  // also" — this used to keep whatever order realBillsInRange happened to
  // be in (created_at), which both the default table view AND the Excel/
  // PDF exports below read directly (exports use hosurBillsInRange itself,
  // not the interactively-sorted `sortedHosurBills`). Sorting once here by
  // invoiceNo (natural/numeric compare, so ".../9" sorts before ".../90")
  // fixes the default view and both exports in one place, same fix as
  // Admin Dispatch Details' `rows` useMemo.
  const [hosurGstOnly, setHosurGstOnly] = useState(false);
  const [hosurSearch,setHosurSearch]=useState('');
  const [hosurShop,setHosurShop]=useState('All');
  const [hosurPayment,setHosurPayment]=useState('All');
  const [hosurBalance,setHosurBalance]=useState('All');
  const [taxInvoiceRefresh, setTaxInvoiceRefresh] = useState(0);
  const [taxInvoicePage, setTaxInvoicePage] = useState(1);
  const [taxInvoiceReport, setTaxInvoiceReport] = useState<{
    key: string;
    error?: string;
    rows: Array<{id: string; invoiceNo: string; invoiceDate: string; issuedAt: string; buyer: string; gstin: string;
      reference: string; taxableValue: number; cgst: number; sgst: number; igst: number; roundOff: number; invoiceValue: number; status: string}>;
  }>({key: '', rows: []});
  const taxInvoiceKey = `${fromDate}|${toDate}|${taxInvoiceRefresh}`;
  const taxInvoicesLoading = taxInvoiceReport.key !== taxInvoiceKey;
  const taxInvoiceError = taxInvoicesLoading ? undefined : taxInvoiceReport.error;
  useEffect(() => {
    if (activeTab !== 'hosur' || !fromDate || !toDate) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const {data, error} = await fetchAllRows<Record<string, unknown>>('gst_tax_invoices', q => q
          .select('id,invoice_no,invoice_date,created_at,buyer_name,buyer_gstin,reference_no,taxable_value,cgst_amount,sgst_amount,igst_amount,round_off,total')
          .gte('invoice_date', fromDate).lte('invoice_date', toDate)
          .order('invoice_date', {ascending: false}).order('created_at', {ascending: false}).order('id')
          .abortSignal(controller.signal));
        if (error) throw Error(error);
        if (controller.signal.aborted) return;
        setTaxInvoiceReport({key: taxInvoiceKey, rows: data.map(row => ({
          id: String(row.id), invoiceNo: String(row.invoice_no), invoiceDate: String(row.invoice_date),
          issuedAt: String(row.created_at), buyer: String(row.buyer_name ?? ''), gstin: String(row.buyer_gstin ?? ''),
          reference: String(row.reference_no ?? ''), taxableValue: Number(row.taxable_value), cgst: Number(row.cgst_amount),
          sgst: Number(row.sgst_amount), igst: Number(row.igst_amount), roundOff: Number(row.round_off),
          invoiceValue: Number(row.total), status: 'Issued',
        }))});
      } catch (error) {
        if (!controller.signal.aborted) setTaxInvoiceReport({key: taxInvoiceKey, rows: [], error: error instanceof Error ? error.message : 'Could not load Planner tax invoices.'});
      }
    })();
    return () => controller.abort();
  }, [activeTab, fromDate, toDate, taxInvoiceKey]);
  useEffect(() => { setTaxInvoicePage(1); }, [taxInvoiceKey, hosurSearch, hosurShop]);
  const issuedTaxInvoices = taxInvoicesLoading ? [] : taxInvoiceReport.rows.filter(invoice => {
    const search = hosurSearch.trim().toLowerCase();
    return (hosurShop === 'All' || invoice.buyer === hosurShop) &&
      `${invoice.invoiceNo} ${invoice.buyer} ${invoice.gstin} ${invoice.reference}`.toLowerCase().includes(search);
  });
  const currentTaxInvoicePage = Math.min(taxInvoicePage, Math.max(1, Math.ceil(issuedTaxInvoices.length / 100)));
  const allHosurBillsInRange = useMemo(() => realBillsInRange.filter(b => b.branch === 'Hosur')
    .sort((a, b) => (b.invoiceNo || b.billNo || '').localeCompare(a.invoiceNo || a.billNo || '', undefined, { numeric: true, sensitivity: 'base' })), [realBillsInRange]);
  const hosurShopOptions = Array.from(new Set([
    ...allHosurBillsInRange.map(b => b.biller),
    ...(taxInvoicesLoading ? [] : taxInvoiceReport.rows.map(invoice => invoice.buyer)),
  ].filter(Boolean))).sort();
  const hosurBillsInRange = useMemo(()=>allHosurBillsInRange.filter(b=>{
    const paid=billPaidByMode.get(b.id)||{cash:0,upi:0,card:0};const balance=b.total-paid.cash-paid.upi-paid.card;
    return (!hosurGstOnly||isGstCheckedBill(b))&&(hosurShop==='All'||b.biller===hosurShop)&&(!hosurSearch.trim()||`${b.invoiceNo||''} ${b.billNo} ${b.biller}`.toLowerCase().includes(hosurSearch.trim().toLowerCase()))&&(hosurPayment==='All'||paid[hosurPayment as keyof typeof paid]>0)&&(hosurBalance==='All'||(hosurBalance==='Outstanding'?balance>.01:balance<=.01));
  }),[allHosurBillsInRange,hosurGstOnly,hosurShop,hosurSearch,hosurPayment,hosurBalance,billPaidByMode]);
  const hosurReviewInvoices=unconfirmedSalesInvoices.filter(r=>r.status.toLowerCase()==='cancelled'&&(hosurShop==='All'||r.who===hosurShop)&&(!hosurSearch.trim()||`${r.invoiceNo} ${r.who}`.toLowerCase().includes(hosurSearch.trim().toLowerCase())));
  // GUARDRAIL (2026-09-30): see the dataCheckOk comment above — bills that
  // fail this check in the CURRENT date range, surfaced as a banner so an
  // admin sees it before exporting/sending anything, not after a client
  // complains.
  const hosurDataIntegrityIssues = useMemo(
    () => hosurBillsInRange.filter(b => b.dataCheckOk === false),
    [hosurBillsInRange],
  );
  const hosurItemReconciliation=useMemo(()=>{
    const rows: Array<(typeof realBillItems)[number]&{savedItemValue:number;allocation:number}>=[];const errors:string[]=[];
    for(const bill of hosurBillsInRange){try{if(bill.invoiceReconciliationError)throw Error(bill.invoiceReconciliationError);if(bill.tax&&Math.abs(bill.tax.invoiceValue-bill.total)>.011)throw Error('Invoice value differs from the shop ledger. Review before export.');rows.push(...reconcileHosurItems(bill,realBillItems.filter(i=>i.branch==='Hosur'&&i.billId===bill.id)));}catch(e){errors.push(`${bill.invoiceNo||bill.billNo}: ${(e as Error).message}`);}}
    return {rows,errors};
  },[hosurBillsInRange,realBillItems]);
  const hosurBillItemsInRange = hosurItemReconciliation.rows;
  // FEATURE (2026-09-28): "I need both to show as different rows" — replaces
  // the earlier "stack invoice numbers on separate lines, same row" fix the
  // user explicitly rejected. A comma-joined invoice_no now becomes N real
  // rows, one per dispatch batch, with the bill's total split PROPORTIONALLY
  // by each batch's own dispatch_invoices total (ratio only — see
  // hosurDispatchTotalsByInvoiceNo above for why the raw dispatch figure
  // can't be used as the row amount directly). Rows sum back to exactly the
  // bill's real total (largest-remainder rounding, never off by a paisa).
  // Known limitation: Items/Date/Shop are shared across a bill's split rows
  // (per-batch item attribution isn't reliably preserved in the data) —
  // only Invoice Number and Bill Price are split; the expanded item list
  // says so explicitly for a split row.
  const splitAmountByRatio = useCallback((total: number, ratios: number[]): number[] => {
    const n = ratios.length;
    if (n <= 1) return [Math.round(total * 100) / 100];
    const positive = ratios.map(r => (r > 0 ? r : 0));
    const sum = positive.reduce((s, r) => s + r, 0);
    const effective = sum > 0 ? positive : ratios.map(() => 1);
    const effectiveSum = sum > 0 ? sum : n;
    const raw = effective.map(r => (total * r) / effectiveSum);
    const floors = raw.map(v => Math.floor(v * 100) / 100);
    let remainderPaise = Math.round(total * 100) - Math.round(floors.reduce((s, v) => s + v, 0) * 100);
    const order = raw.map((v, i) => ({ i, frac: v - floors[i] })).sort((a, b) => b.frac - a.frac);
    const result = [...floors];
    for (let k = 0; k < order.length && remainderPaise > 0; k++) {
      result[order[k].i] = Math.round((result[order[k].i] + 0.01) * 100) / 100;
      remainderPaise -= 1;
    }
    return result;
  }, []);
  const hosurBillsSplitForDisplay = useMemo(() => hosurBillsInRange.flatMap(b => {
    const invoiceNos = (b.invoiceNo || b.billNo || '—').split(',').map(s => s.trim()).filter(Boolean);
    if (invoiceNos.length <= 1) {
      return [{ ...b, rowKey: b.id, splitInvoiceNo: invoiceNos[0] || b.invoiceNo || b.billNo || '—', splitTotal: b.total, splitIndex: 0, splitCount: 1 }];
    }
    const ratios = invoiceNos.map(no => b.invoiceTaxes?.[no]?.invoiceValue ?? hosurDispatchTotalsByInvoiceNo.get(no) ?? 0);
    const amounts = splitAmountByRatio(b.total, ratios);
    return invoiceNos.map((no, idx) => ({
      ...b, rowKey: `${b.id}-${idx}`, splitInvoiceNo: no, splitTotal: amounts[idx], splitIndex: idx, splitCount: invoiceNos.length,
    }));
  }).sort((a, b) => b.splitInvoiceNo.localeCompare(a.splitInvoiceNo, undefined, { numeric: true, sensitivity: 'base' })), [hosurBillsInRange, hosurDispatchTotalsByInvoiceNo, splitAmountByRatio]);
  const { sorted: sortedHosurBills, sortKey: hosurBillsSortKey, sortDir: hosurBillsSortDir, toggleSort: toggleHosurBillsSort } = useSortableRows(
    hosurBillsSplitForDisplay,
    (b, key) => {
      switch (key) {
        case 'invoiceNo': return b.splitInvoiceNo;
        case 'biller': return b.biller;
        case 'items': return hosurBillItemsInRange.filter(i => i.billId === b.id).length;
        case 'total': return b.splitTotal;
        default: return new Date(b.createdAt).getTime();
      }
    },
    'invoiceNo',
    'desc',
  );
  const hosurTotalBilled = useMemo(() => hosurBillsInRange.reduce((sum, b) => sum + b.total, 0), [hosurBillsInRange]);
  const hosurUnbilledTotal = useMemo(() => hosurUnbilledDispatched.reduce((sum, o) => sum + o.subtotal, 0), [hosurUnbilledDispatched]);
  const hosurPaidByMode = useMemo(() => {
    const totals = { cash: 0, upi: 0, card: 0 };
    const hosurBillIds = new Set(hosurBillsInRange.map(b => b.id));
    realPayments.filter(p => hosurBillIds.has(p.billId)).forEach(p => {
      if (p.mode === 'cash') totals.cash += p.amount;
      else if (p.mode === 'upi') totals.upi += p.amount;
      else totals.card += p.amount;
    });
    return totals;
  }, [realPayments, hosurBillsInRange]);

  // FEATURE (2026-09-02): Hosur Sales had no Excel export at all, only PDF — added the
  // same 3-sheet Total Sales / Item-wise Sales / Bill-wise Sales structure as Cafe
  // Control and Branch Sales above. Item-wise is aggregated from hosurBillItemsInRange,
  // scoped to bills actually confirmed in this range (the dispatched-but-unbilled
  // backlog has no items resolved to it yet — that stays its own KPI/section, not a
  // sales line, since nothing has actually been billed for it).
  const hosurItemWiseSales = useMemo(() => {
    const map = new Map<string, { itemName: string; unit:string; qty: number; revenue: number; bills: number }>();
    hosurBillsInRange.forEach(b => hosurBillItemsInRange.filter(i => i.billId === b.id).forEach(i => {
      const key=JSON.stringify([i.itemName,i.unit]);
      const row = map.get(key) ?? { itemName: i.itemName, unit:i.unit, qty: 0, revenue: 0, bills: 0 };
      row.qty += i.quantity;
      row.revenue += i.lineTotal;
      row.bills += 1;
      map.set(key, row);
    }));
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [hosurBillsInRange, hosurBillItemsInRange]);

  const hosurTaxColumns=['Taxable Value','CGST','SGST','IGST','Invoice Value','Printed Invoice Value','Shop Ledger Adjustment'].map((header,i)=>({header,key:['taxableValue','cgst','sgst','igst','invoiceValue','printedInvoiceValue','ledgerAdjustment'][i]}));
  const hosurTaxValues=(bill:(typeof hosurBillsInRange)[number],splitIndex?:number)=>{
    const tax=bill.tax||{taxableValue:bill.total,cgst:0,sgst:0,igst:0,invoiceValue:bill.total,printedInvoiceValue:bill.total,ledgerAdjustment:0};
    const numbers=(bill.invoiceNo||bill.billNo).split(',').map(n=>n.trim()).filter(Boolean);
    const ratios=numbers.map(n=>hosurDispatchTotalsByInvoiceNo.get(n)||0);
    if(splitIndex!==undefined&&bill.invoiceTaxes?.[numbers[splitIndex]])return bill.invoiceTaxes[numbers[splitIndex]];
    return Object.fromEntries(['taxableValue','cgst','sgst','igst','invoiceValue','printedInvoiceValue','ledgerAdjustment'].map(k=>[k,splitIndex===undefined?tax[k as keyof typeof tax]:splitAmountByRatio(tax[k as keyof typeof tax],ratios)[splitIndex]]));
  };
  const plannerTaxInvoiceSheet = {
    name: 'Planner Tax Invoices',
    title: `Issued Planner tax invoices (${fromDate} to ${toDate})`,
    columns: [
      {header: 'Invoice Number', key: 'invoiceNo'}, {header: 'Invoice Date', key: 'invoiceDate'},
      {header: 'Issued At (IST)', key: 'issuedAt'}, {header: 'Customer', key: 'buyer', width: 34},
      {header: 'GSTIN', key: 'gstin', width: 20}, {header: 'Reference', key: 'reference'},
      {header: 'Status', key: 'status'}, ...hosurTaxColumns.slice(0, 5), {header: 'Round Off', key: 'roundOff'},
    ],
    rows: issuedTaxInvoices.map(invoice => ({...invoice, issuedAt: fmtDateTime(invoice.issuedAt)})),
  };
  const exportHosurExcel = () => { if(taxInvoicesLoading || taxInvoiceError || realSalesLoading || realSalesError)return; if(hosurItemReconciliation.errors.length){window.alert('Export blocked: '+hosurItemReconciliation.errors.join('; '));return;} return exportWorkbook(`Admin_Hosur_${fromDate}_${toDate}`, [
    plannerTaxInvoiceSheet,
    {name:'Cancelled Bills',title:'Cancelled bills excluded from sales totals',columns:[{header:'Invoice Number',key:'invoiceNo'},{header:'Branch',key:'scope'},{header:'Customer / Shop',key:'who'},{header:'Status',key:'status'},{header:'Recorded Value (not sales)',key:'total'},{header:'Date',key:'createdAt'}],rows:hosurGstOnly?[]:hosurReviewInvoices},
    {name:'GST Checked Bills', title:`GST checked bills (${fromDate} to ${toDate})`, columns:[{header:'Invoice Number',key:'invoiceNo',width:24},{header:'Customer / Shop',key:'biller',width:26},{header:'Date',key:'date'},...hosurTaxColumns], rows:hosurBillsInRange.filter(isGstCheckedBill).map(b=>({invoiceNo:b.invoiceNo||b.billNo,biller:b.biller,date:fmtDate(b.createdAt),...hosurTaxValues(b)}))},
    {
      name: 'Total Sales', title: `Hosur Sales — Total Sales (${fromDate} to ${toDate})`,
      columns: [{ header: 'Metric', key: 'metric' }, { header: 'Amount', key: 'amount' }],
      rows: [
        { metric: 'Billed Sales', amount: hosurTotalBilled },
        { metric: 'Cash', amount: hosurPaidByMode.cash },
        { metric: 'UPI', amount: hosurPaidByMode.upi },
        { metric: 'Card', amount: hosurPaidByMode.card },
        { metric: 'Confirmed Bills', amount: hosurBillsInRange.length },
      ],
    },
    {
      name: 'Item-wise Sales', title: `Hosur Sales — Item-wise Sales (${fromDate} to ${toDate})`,
      columns: [{ header: 'Item Name', key: 'itemName', width: 28 }, {header:'Unit',key:'unit'}, { header: 'Qty Sold', key: 'qty' }, { header: 'Revenue', key: 'revenue' }, { header: 'Bills', key: 'bills' }],
      rows: hosurItemWiseSales,
    },
    {
      // FEATURE (2026-09-04): standardized bill-wise column set across
      // Cafe Control / Branch Sales / Hosur Sales / Dispatch Details. Hosur
      // bills go through the same realPayments table as branch bills, so
      // billPaidByMode (built above from realPayments) covers these too.
      // FEATURE (2026-09-05): "the Bill No should not come this one it
      // should come invoice number" — see the invoiceNoByBillId matching
      // comment in fetchRealSalesData above for how this is derived.
      name: 'Bill-wise Sales', title: `Hosur Sales — Bill-wise Sales (${fromDate} to ${toDate})`,
      columns: [
        { header: 'Branch', key: 'branch' }, { header: 'Invoice Number', key: 'invoiceNo', width: 18 }, { header: 'Status', key: 'status', width: 14 }, { header: 'Date', key: 'date', width: 14 }, { header: 'Time', key: 'time', width: 12 },
        { header: 'Total Sales', key: 'totalSales' }, {header: 'Cancelled Recorded Value (not sales)', key: 'recordedCancelledValue'}, { header: 'Cash', key: 'cash' }, { header: 'UPI', key: 'upi' }, { header: 'Card', key: 'card' },
        { header: 'Salesperson', key: 'salesperson', width: 18 }, { header: 'Biller', key: 'biller' },
        ...hosurTaxColumns,
        // GUARDRAIL (2026-09-30): travels with the file itself, not just the
        // on-screen banner — see hosurDataIntegrityIssues above.
        { header: 'Data Check', key: 'dataCheck', width: 34 }, { header: 'Status', key: 'status' }, { header: 'Original Advance Bill', key: 'originalBill' }, { header: 'Payment Recorded At (IST)', key: 'paidAt', width: 24 }, { header: 'Cancellation Reason', key: 'cancelReason', width: 32 },
      ],
      // FEATURE (2026-09-28): same batch-split as the table (see
      // hosurBillsSplitForDisplay) — a multi-batch bill is now N rows here
      // too, each with its own invoice number and proportional Total Sales,
      // "in sequence" per the earlier Excel-ordering request.
      // SELF-REVIEW FIX (2026-09-28): billPaidByMode is keyed by the
      // underlying bill id, which BOTH split rows of a multi-batch bill
      // share — a payment recorded against the bill would show as the full
      // amount on every split row, double-counting it if the Cash/UPI/Card
      // columns are ever summed. No live bill hits this today (checked live:
      // zero multi-invoice Hosur bills currently have paid_amount > 0), but
      // it's a real latent bug for the first one that does. Only the first
      // split row carries the real payment breakdown; later rows show 0,
      // same convention as Bill Price would need if payment ever needed
      // splitting too.
      // BUG FIX (2026-09-29): "SALES/26-27/57 ... it should show even if its
      // cancelled" — this sheet only ever listed hosurBillsInRange (confirmed
      // bills), so a cancelled/unpaid/test invoice from the same SALES/
      // sequence (already shown on-screen in "Other SALES/ Invoices — Needs
      // Review") silently broke the number sequence in the export with no
      // trace. Folded in here, sorted back into sequence, with its own
      // amount and a Status column so it's clearly not counted in the
      // confirmed totals above — matches the Total Sales/Cash/UPI/Card
      // figures, which are still computed from hosurBillsInRange only.
      // BUG FIX (2026-09-29, cont'd): "/74, /73 are not showing" — those two
      // were still missing after the fix above because they were filtered to
      // scope==='Hosur' here, but they're bakery_walkin_bills rows (a
      // Planner walk-in sale, not Hosur), which draw from the exact same
      // SALES/26-27/N series (see the "isn't Hosur-exclusive" comment on
      // salesInvoicesRes above) — the on-screen "Other SALES/ Invoices"
      // panel this data already comes from never filtered by scope either.
      // Dropped the scope filter so the sequence is genuinely gap-free;
      // each merged-in row now shows its real scope instead of a hardcoded
      // 'Hosur', since some of these aren't Hosur transactions at all.
      rows: [
        ...hosurBillsSplitForDisplay.map(b => {
          const paid = b.splitIndex === 0 ? (billPaidByMode.get(b.id) ?? { cash: 0, upi: 0, card: 0 }) : { cash: 0, upi: 0, card: 0 };
          return { ...hosurTaxValues(b,b.splitIndex), branch: 'Hosur', invoiceNo: b.splitInvoiceNo, status: 'Billed', date: fmtDate(b.createdAt), time: fmtTime(b.createdAt), totalSales: b.splitTotal, cash: paid.cash, upi: paid.upi, card: paid.card, salesperson: b.salesperson || '—', biller: b.biller || '—', dataCheck: b.dataCheckOk === false ? 'MISMATCH — verify before use' : 'OK' };
        }),
        ...(hosurGstOnly ? [] : hosurReviewInvoices).map(r => ({branch: r.scope, invoiceNo: r.invoiceNo, status: 'Cancelled', date: fmtDate(r.createdAt), time: fmtTime(r.createdAt), totalSales: 0, recordedCancelledValue: r.total, cash: 0, upi: 0, card: 0, salesperson: '', biller: r.who, dataCheck: 'Cancelled - excluded from sales'})),

      ].sort((a, b) => b.invoiceNo.localeCompare(a.invoiceNo, undefined, { numeric: true, sensitivity: 'base' })),
    },
    {
      // FEATURE (2026-09-04): "extra sheet with bill number and what all
      // item was sold in that bill" — one row per item per bill.
      name: 'Bill Items', title: `Hosur Sales — Bill Items (${fromDate} to ${toDate})`,
      columns: [
        { header: 'Invoice Number', key: 'invoiceNo', width: 18 }, { header: 'Party / Shop Name', key: 'partyName', width: 26 }, { header: 'Date', key: 'date', width: 14 }, { header: 'Item Name', key: 'itemName', width: 28 },
        {header:'Unit',key:'unit'}, { header: 'Qty', key: 'qty' }, { header: 'Saved Item Value', key: 'savedItemValue' }, { header: 'Tax / Discount / Rounding Allocation', key: 'allocation' }, { header: 'Line Total (Invoice Contribution)', key: 'lineTotal' },
      ],
      rows: hosurBillsInRange.flatMap(b => hosurBillItemsInRange.filter(i => i.billId === b.id).map(i => ({
        invoiceNo: b.invoiceNo || b.billNo || '—', partyName:b.biller, date: fmtDate(b.createdAt), itemName: i.itemName, unit:i.unit, qty: i.quantity, savedItemValue:i.savedItemValue,allocation:i.allocation,lineTotal: i.lineTotal,
      }))),
    },
  ]); };

  const exportHosurPdf = () => {
    const PDF_BILL_CAP = 300;
    return exportReportPdf({
      filename: `Admin_Hosur_${fromDate}_${toDate}`,
      title: 'Hosur Sales',
      subtitle: `${fromDate} to ${toDate}`,
      kpis: [
        { label: 'Billed Sales', value: formatCurrency(hosurTotalBilled) },
        { label: 'Cash Collected', value: formatCurrency(hosurPaidByMode.cash) },
        { label: 'UPI Collected', value: formatCurrency(hosurPaidByMode.upi) },
      ],
      sections: [
        {
          heading: hosurBillsSplitForDisplay.length > PDF_BILL_CAP ? `Confirmed Bills (first ${PDF_BILL_CAP} of ${hosurBillsSplitForDisplay.length})` : 'Confirmed Bills',
          columns: [{ header: 'Invoice Number', width: 30 }, { header: 'Items', width: 20, align: 'right' }, { header: 'Total', width: 30, align: 'right' }, { header: 'Biller', width: 40 }, { header: 'Time', width: 40 }],
          // FEATURE (2026-09-28): same batch-split as the table/Excel — each
          // dispatch batch of a multi-invoice bill is its own row here too.
          rows: hosurBillsSplitForDisplay.slice(0, PDF_BILL_CAP).map(b => [b.splitInvoiceNo, String((realBillItemsByBillId.get(b.id) ?? []).length), pdfMoney(b.splitTotal), b.biller || b.salesperson || '—', fmtDateTime(b.createdAt)]),
        },
      ],
    });
  };

  const HosurTab = (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        
        <div className="flex flex-wrap items-center gap-2">
          <AdminReportDateRange fromDate={fromDate} toDate={toDate} setFromDate={setFromDate} setToDate={setToDate} thirtyDays />
          {/* AUDIT FIX (2026-09-04): "Dispatched, Not Yet Billed" and
              "Confirmed Bills" below (hosurUnbilledDispatched/realBills) —
              same fetchRealSalesData source as Branches Sales, only ever
              re-fetching on a fromDate/toDate change with no manual refresh. */}
          <button
            onClick={() => { setTaxInvoiceRefresh(value => value + 1); void fetchRealSalesData(); }}
            disabled={realSalesLoading || taxInvoicesLoading}
            className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            <RefreshCw className={cn('size-3.5', realSalesLoading && 'animate-spin')} />Refresh
          </button>
          <div className="flex flex-wrap gap-3"><select aria-label="Filter Hosur payment" value={hosurPayment} onChange={e=>setHosurPayment(e.target.value)} className="rounded-lg border p-2 text-sm"><option value="All">All payment methods</option><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option></select><select aria-label="Filter Hosur balance" value={hosurBalance} onChange={e=>setHosurBalance(e.target.value)} className="rounded-lg border p-2 text-sm"><option value="All">All balances</option><option value="Outstanding">Credit / outstanding</option><option value="Settled">Settled</option></select><input aria-label="Search Hosur bill or shop" value={hosurSearch} onChange={e=>setHosurSearch(e.target.value)} placeholder="Search bill number or shop name" className="rounded-lg border p-2 text-sm"/><select aria-label="Filter Hosur shop" value={hosurShop} onChange={e=>setHosurShop(e.target.value)} className="rounded-lg border p-2 text-sm"><option value="All">All shops</option>{hosurShopOptions.map(shop=><option key={shop} value={shop}>{shop}</option>)}</select><label className="inline-flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={hosurGstOnly} onChange={e=>setHosurGstOnly(e.target.checked)} /> GST checked bills only</label></div>
          <button onClick={exportHosurExcel} disabled={taxInvoicesLoading || !!taxInvoiceError || realSalesLoading || !!realSalesError}
            className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-3 py-2 text-xs font-black text-white disabled:opacity-50">
            <FileSpreadsheet className="size-3.5" /> Excel
          </button>
          <button onClick={exportHosurPdf}
            className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-3 py-2 text-xs font-black text-white">
            <FileDown className="size-3.5" /> PDF
          </button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Billed Sales" value={formatCurrency(hosurTotalBilled)} icon={<IndianRupee className="size-5" />} tone="green" sub={`${hosurBillsInRange.length} confirmed bills`} />
        <KpiCard label="Cancelled Bills" value={String(hosurReviewInvoices.length)} icon={<AlertTriangle className="size-5" />} tone="red" sub="Excluded from sales" />
        <KpiCard label="Cash Collected" value={formatCurrency(hosurPaidByMode.cash)} icon={<Banknote className="size-5" />} tone="blue" />
        <KpiCard label="UPI Collected" value={formatCurrency(hosurPaidByMode.upi)} icon={<Smartphone className="size-5" />} tone="purple" />
      </div>

      {/* GUARDRAIL (2026-09-30): "make sure this issue won't occur in
          future" — a client complained about wrong totals in this exact
          export, traced to a bill whose stored total silently disagreed
          with its own credit+paid figures. This catches that class of
          problem for every bill in range, regardless of what causes it,
          before it ever reaches an export or a client again. */}
      {hosurDataIntegrityIssues.length > 0 && (
        <div className="rounded-2xl border border-red-300 bg-red-100 px-4 py-3 text-sm font-semibold text-red-900">
          <AlertTriangle className="mr-2 inline size-4" />
          Data check failed on {hosurDataIntegrityIssues.length} bill{hosurDataIntegrityIssues.length === 1 ? '' : 's'} — stored total doesn't match credit + paid: {hosurDataIntegrityIssues.map(b => b.invoiceNo || b.billNo).join(', ')}. Do not send this range's Excel/PDF to anyone until these are corrected — the figures below and in the export may be wrong for these bills specifically.
        </div>
      )}

      <Panel title="Planner Tax Invoices" subtitle="Issued invoices from Planner Sales → Invoice, filtered by invoice date. Payment and balance filters apply to confirmed shop bills.">
        {taxInvoiceError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-700">
            <span>Planner tax invoices could not load. {taxInvoiceError}</span>
            <button className="rounded-lg border px-3 py-1 font-semibold" onClick={() => setTaxInvoiceRefresh(value => value + 1)}>Retry</button>
          </div>
        ) : taxInvoicesLoading || !issuedTaxInvoices.length ? (
          <EmptyState label={taxInvoicesLoading ? 'Loading Planner tax invoices…' : 'No issued tax invoices match this range and search.'} />
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
              <button className="inline-flex items-center gap-2 rounded-lg border px-3 py-1 font-semibold" onClick={() => void exportWorkbook('Planner_Tax_Invoices_' + fromDate + '_' + toDate, [plannerTaxInvoiceSheet])}>
                <FileSpreadsheet className="size-3.5" /> Tax Invoice Excel
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b bg-slate-50 text-xs text-slate-600">
                  <tr>{['Invoice Number', 'Invoice Date', 'Issued At (IST)', 'Customer', 'GSTIN', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Invoice Value', 'Status'].map(label => <th key={label} className="whitespace-nowrap px-3 py-2">{label}</th>)}</tr>
                </thead>
                <tbody className="divide-y">
                  {issuedTaxInvoices.slice((currentTaxInvoicePage - 1) * 100, currentTaxInvoicePage * 100).map(invoice => (
                    <tr key={invoice.id}>
                      <td className="whitespace-nowrap px-3 py-2 font-semibold">{invoice.invoiceNo}</td>
                      <td className="whitespace-nowrap px-3 py-2">{fmtDate(invoice.invoiceDate)}</td>
                      <td className="whitespace-nowrap px-3 py-2">{fmtDateTime(invoice.issuedAt)}</td>
                      <td className="px-3 py-2">{invoice.buyer}</td>
                      <td className="px-3 py-2">{invoice.gstin || '—'}</td>
                      {[invoice.taxableValue, invoice.cgst, invoice.sgst, invoice.igst, invoice.invoiceValue].map((value, index) => <td key={index} className="whitespace-nowrap px-3 py-2 tabular-nums">{value.toLocaleString('en-IN', {style: 'currency', currency: 'INR'})}</td>)}
                      <td className="px-3 py-2">{invoice.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ReportPager count={issuedTaxInvoices.length} page={currentTaxInvoicePage} onPage={setTaxInvoicePage} />
          </>
        )}
      </Panel>

      <Panel title="Confirmed Bills" subtitle={`Hosur bills actually confirmed and collected in this range${realSalesLoading ? ' (loading…)' : hosurBillsInRange.length > 200 ? ` — showing the latest 200 of ${hosurBillsInRange.length} (use Excel/PDF export for the full list)` : ''}`}>
        {realSalesError && !realSalesFailures.length && <p role="alert">{realSalesError}</p>}
        <ReportSourceFailures failures={realSalesFailures} busy={realSalesLoading} onRetry={id=>void fetchRealSalesData(id)} />
        {hosurBillsInRange.length === 0 ? <EmptyState label={realSalesLoading ? 'Loading bills…' : 'No confirmed Hosur bills in this range.'} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead><tr className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                <th className="p-3 w-8" />
                <SortableTh label="Invoice Number" sortKey="invoiceNo" activeKey={hosurBillsSortKey} dir={hosurBillsSortDir} onSort={toggleHosurBillsSort} />
                {/* BUG FIX (2026-09-05): "still unable to see the date column" —
                    Date/Time were the LAST two columns, pushed past the right edge
                    of the viewport on this wide table (confirmed live: Bill Price
                    itself was already clipped). Moved right after Invoice Number
                    so they're visible without needing to scroll right. */}
                <SortableTh label="Date" sortKey="date" activeKey={hosurBillsSortKey} dir={hosurBillsSortDir} onSort={toggleHosurBillsSort} />
                <SortableTh label="Time" sortKey="date" activeKey={hosurBillsSortKey} dir={hosurBillsSortDir} onSort={toggleHosurBillsSort} />
                <SortableTh label="Shop" sortKey="biller" activeKey={hosurBillsSortKey} dir={hosurBillsSortDir} onSort={toggleHosurBillsSort} />
                <SortableTh label="Items" sortKey="items" activeKey={hosurBillsSortKey} dir={hosurBillsSortDir} onSort={toggleHosurBillsSort} align="right" />
                <SortableTh label="Bill Price" sortKey="total" activeKey={hosurBillsSortKey} dir={hosurBillsSortDir} onSort={toggleHosurBillsSort} align="right" />
              </tr></thead>
              <tbody className="divide-y">
                {sortedHosurBills.slice(0, 200).map(b => {
                  const items = hosurBillItemsInRange.filter(i => i.billId === b.id);
                  const expanded = expandedBillId === b.rowKey;
                  return (
                    <Fragment key={b.rowKey}>
                      <tr onClick={() => setExpandedBillId(expanded ? null : b.rowKey)} className="cursor-pointer hover:bg-slate-50">
                        <td className="p-3"><ChevronDown className={cn('size-4 text-slate-400 transition-transform', expanded && 'rotate-180')} /></td>
                        <td className="p-3 font-semibold">
                          {/* BUG FIX (2026-09-28): a Hosur bill's own invoice_no is
                              genuinely a comma-joined list when it spans more than
                              one dispatch batch (see hosurBillingBridge.ts — real,
                              intentional data: one confirmed bill CAN cover goods
                              from 2+ separate dispatch invoices). User explicitly
                              rejected an earlier "stack on separate lines, same
                              row" fix and asked for real separate rows — each batch
                              is now its own row, with Bill Price split
                              proportionally by that batch's own dispatch total
                              (see hosurBillsSplitForDisplay above). */}
                          {b.splitInvoiceNo}
                          {b.splitCount > 1 && <span className="ml-1.5 text-[10px] font-normal text-slate-400">(batch {b.splitIndex + 1}/{b.splitCount})</span>}
                        </td>
                        <td className="p-3 text-slate-500">{fmtDate(b.createdAt)}</td>
                        <td className="p-3 text-slate-500">{fmtTime(b.createdAt)}</td>
                        <td className="p-3">{b.biller || '—'}</td>
                        <td className="p-3 text-right tabular-nums text-slate-500">{items.length}</td>
                        <td className="p-3 text-right font-black">{formatCurrency(b.splitTotal)}</td>
                      </tr>
                      {expanded && (
                        <tr>
                          <td colSpan={7} className="bg-slate-50/70 p-4">
                            {b.splitCount > 1 && (
                              <p className="mb-2 text-[11px] font-semibold text-amber-600">
                                Showing all items for the combined bill ({b.splitCount} batches) — Bill Price above ({formatCurrency(b.splitTotal)}) is only this batch's proportional share.
                              </p>
                            )}
                            {items.length === 0 ? <p className="text-xs text-slate-500">No line items recorded for this bill.</p> : (
                              <table className="w-full text-xs">
                                <thead><tr className="text-left uppercase text-slate-400"><th className="py-1.5">Item</th><th className="py-1.5 text-right">Qty</th><th className="py-1.5">Unit</th><th className="py-1.5 text-right">Unit Price</th><th className="py-1.5 text-right">Line Total</th></tr></thead>
                                <tbody className="divide-y divide-slate-200">
                                  {items.map((i, idx) => (
                                    <tr key={idx}>
                                      <td className="py-1.5 font-semibold text-slate-700">{i.itemName}</td>
                                      <td className="py-1.5 text-right tabular-nums">{i.quantity}</td>
                                      <td className="py-1.5 text-slate-500">{i.unit}</td>
                                      <td className="py-1.5 text-right tabular-nums">{formatCurrency(i.unitPrice)}</td>
                                      <td className="py-1.5 text-right font-bold">{formatCurrency(i.lineTotal)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* FEATURE: "All the invoices that start with Sales I need them in
          Hosur sales tab" — the SALES/26-27/N sequence is shared with VRSNB
          "Custom" dispatches and Planner walk-in sales, not Hosur-exclusive.
          Paid/active ones are already folded into Confirmed Bills + Billed
          Sales above (via realBills, tagged branch:'Hosur'); anything not
          paid/active (unpaid, cancelled, or plain test data — found live: a
          VRSNB "Sample Bill" with fake customer details) stays out of the
          money totals but is still listed here so nothing is hidden. */}
      {!hosurGstOnly && hosurReviewInvoices.length > 0 && (
        <Panel title="Cancelled Bills" subtitle="Cancelled SALES invoices are shown for reference and contribute zero to sales.">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                <th className="p-3">Invoice Number</th><th className="p-3">Source</th><th className="p-3">Status</th>
                <th className="p-3">Customer / Shop</th><th className="p-3">Date</th><th className="p-3 text-right">Amount</th>
              </tr></thead>
              <tbody className="divide-y">
                {hosurReviewInvoices.slice(0, 200).map((r) => (
                  <tr key={r.id}>
                    <td className="p-3 font-semibold">{r.invoiceNo}</td>
                    <td className="p-3 text-slate-500">{r.scope}</td>
                    <td className="p-3"><span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold uppercase text-amber-800">{r.status}</span></td>
                    <td className="p-3">{r.who || '—'}</td>
                    <td className="p-3 text-slate-500">{fmtDate(r.createdAt)}</td>
                    <td className="p-3 text-right font-black">{formatCurrency(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {/* FEATURE (2026-09-02): "Admin should see the credit details and they
          should only clear the Credit and payment collections. The payment
          collection is totally done by the Admin." — Hosur Sales previously
          had zero credit visibility; the collect-payment action lived only
          in Planner's Hosur dashboard, reachable by planner/owner/branch_hosur
          with no restriction. That action has been removed from Planner (now
          a read-only Credit Ledger there) and moved here, admin-only —
          reusing AdminCreditTab (already proven for Cafe/SNB/VRSNB) scoped to
          just Hosur so this stays one component, not a second implementation. */}
      <Panel title="Hosur Credit & Payment Collection" subtitle="Outstanding shop credit and payment collection — Admin is the only role that can clear these.">
        <AdminCreditTab branches={['Hosur']} accentColor="text-teal-700" />
      </Panel>
    </div>
  );

  const ItemsTab = (
    <div className="space-y-5">
      <Panel title="Item Controls" subtitle="Items without stock are marked unavailable and cannot be billed from the branch billing flow.">
        <div className="mb-4 grid gap-2 sm:grid-cols-3">
          <button onClick={() => setItemsSection('cafe')} className={cn('rounded-2xl border p-4 text-left transition', itemsSection === 'cafe' ? 'border-slate-950 bg-slate-950 text-white' : 'border-slate-200 bg-white hover:bg-slate-50')}>
            <p className="font-black">Cafe Items</p>
            <p className={cn('mt-1 text-xs', itemsSection === 'cafe' ? 'text-white/70' : 'text-slate-500')}>Price and item GST controls for Cafe billing</p>
          </button>
          <button onClick={() => setItemsSection('snb')} className={cn('rounded-2xl border p-4 text-left transition', itemsSection === 'snb' ? 'border-slate-950 bg-slate-950 text-white' : 'border-slate-200 bg-white hover:bg-slate-50')}>
            <p className="font-black">SNB Items</p>
            <p className={cn('mt-1 text-xs', itemsSection === 'snb' ? 'text-white/70' : 'text-slate-500')}>Shared SNB and Hosur bakery price list with stock badges</p>
          </button>
          <button onClick={() => setItemsSection('vrsnb')} className={cn('rounded-2xl border p-4 text-left transition', itemsSection === 'vrsnb' ? 'border-slate-950 bg-slate-950 text-white' : 'border-slate-200 bg-white hover:bg-slate-50')}>
            <p className="font-black">VRSNB Items</p>
            <p className={cn('mt-1 text-xs', itemsSection === 'vrsnb' ? 'text-white/70' : 'text-slate-500')}>VRSNB item list with stock validation visibility</p>
          </button>
        </div>
        {itemsSection === 'cafe' ? <MenuManagement embedded /> : itemsSection === 'snb' ? <SnbItemsTab /> : <VrsnbItemsTab />}
      </Panel>
    </div>
  );

  const [disputeQtyById, setDisputeQtyById] = useState<Record<string, string>>({});
  // BUG FIX (2026-09-08): "the planner mistakenly sent samosa as 10 Kgs
  // instead of 10pcs, they raised the dispute but were not able to clear
  // it" — resolution only ever let the admin correct the QUANTITY; the unit
  // (and therefore which catalogue item/barcode the stock actually credits)
  // was permanently stuck at whatever the mis-dispatch used. This catalog
  // (SNB/VRSNB only — Hosur shares SNB's) + per-row unit selector lets the
  // admin pick the correct unit, which re-points item_barcode to the right
  // catalogue entry so confirm_incoming_stock_canonical credits the right
  // item instead of silently mis-crediting or leaving the dispute stuck.
  const [disputeUnitById, setDisputeUnitById] = useState<Record<string, 'kg' | 'pcs'>>({});
  const [savingDisputeId, setSavingDisputeId] = useState('');
  const [disputeMessage, setDisputeMessage] = useState('');
  const { loadCatalog: loadDisputeCatalog, items: catalogItemsByBranch } = useBranchCatalogStore();
  useEffect(() => {
    void loadDisputeCatalog('SNB');
    void loadDisputeCatalog('VRSNB');
  }, [loadDisputeCatalog]);
  const stockDisputes = useMemo(() => ADMIN_BRANCHES.flatMap(branch =>
    (incoming[branch] || [])
      .filter(item => item.disputed && !item.confirmed)
      .map(item => ({ ...item, branch })),
  ).sort((a, b) => new Date(b.disputedAt || b.receivedAt).getTime() - new Date(a.disputedAt || a.receivedAt).getTime()), [incoming]);

  // BUG FIX (2026-09-11): "if I raise the dispute for 20kgs the admin gets
  // multiple dispute by splitting the kgs". Planner's dispatch step fragments
  // one delivery of an item into several branch_incoming rows; the branch UI
  // merges them into one row and (now) raises ONE grouped dispute, but the
  // admin still saw one queue row per underlying batch. Collapse the batches
  // back into a single dispute here — same key the branch's StockTab uses —
  // so the admin corrects one quantity for the whole item.
  type StockDisputeGroup = {
    key: string;
    branch: Branch;
    itemName: string;
    unit: string;
    advanceOrderNo: string | null;
    rows: (typeof stockDisputes)[number][];
    dispatchedTotal: number;
    receivedTotal: number;
    disputeReason: string | null;
    disputedBy: string | null;
    disputedAt: string | null;
    receivedAt: string;
  };
  const stockDisputeGroups = useMemo<StockDisputeGroup[]>(() => {
    const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const map = new Map<string, StockDisputeGroup>();
    for (const row of stockDisputes) {
      const key = `${row.branch}|${norm(row.itemName)}|${row.unit}|${row.advanceOrderNo ?? ''}`;
      const existing = map.get(key);
      const received = row.disputedReceivedQuantity ?? row.quantity;
      if (existing) {
        existing.rows.push(row);
        existing.dispatchedTotal += row.quantity;
        existing.receivedTotal += received;
        if (new Date(row.disputedAt || row.receivedAt) > new Date(existing.disputedAt || existing.receivedAt)) {
          existing.disputedAt = row.disputedAt ?? existing.disputedAt;
          existing.receivedAt = row.receivedAt;
        }
      } else {
        map.set(key, {
          key, branch: row.branch, itemName: row.itemName, unit: row.unit,
          advanceOrderNo: row.advanceOrderNo ?? null, rows: [row],
          dispatchedTotal: row.quantity, receivedTotal: received,
          disputeReason: row.disputeReason ?? null, disputedBy: row.disputedBy ?? null,
          disputedAt: row.disputedAt ?? null, receivedAt: row.receivedAt,
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.disputedAt || b.receivedAt).getTime() - new Date(a.disputedAt || a.receivedAt).getTime(),
    );
  }, [stockDisputes]);

  useEffect(() => {
    setDisputeQtyById(prev => {
      const next = { ...prev };
      let changed = false;
      stockDisputeGroups.forEach(g => {
        // Default the correction to what the branch says they actually received
        // (the whole merged total), not the dispatched figure.
        if (next[g.key] === undefined) {
          next[g.key] = String(g.receivedTotal);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    setDisputeUnitById(prev => {
      const next = { ...prev };
      let changed = false;
      stockDisputeGroups.forEach(g => {
        if (next[g.key] === undefined) {
          next[g.key] = g.unit === 'pcs' ? 'pcs' : 'kg';
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [stockDisputeGroups]);

  const normalizeItemNameForCatalogMatch = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '');

  // Looks up the branch's own catalogue for an item entry matching this
  // name in the requested unit — same fuzzy-name-match rule
  // confirm_incoming_stock_canonical itself uses server-side, so a unit
  // correction resolves to exactly the catalogue item that RPC would find.
  const findCatalogEntryForUnit = (branch: Branch, itemName: string, unit: 'kg' | 'pcs') => {
    const catalogBranch = branch === 'Hosur' ? 'SNB' : branch;
    if (catalogBranch !== 'SNB' && catalogBranch !== 'VRSNB') return null;
    const targetUom = unit === 'kg' ? 'Kgs' : 'Pcs';
    const targetName = normalizeItemNameForCatalogMatch(itemName);
    return (catalogItemsByBranch[catalogBranch] || []).find(
      entry => entry.active && entry.uom === targetUom && normalizeItemNameForCatalogMatch(entry.name) === targetName,
    ) || null;
  };

  // BUG FIX (2026-09-11): the admin's resolution used to update the quantity
  // AND immediately confirmIncoming() — syncing straight into branch stock, so
  // the branch never saw the admin's corrected figure. Now the admin only
  // corrects + clears the dispute; the row drops back into the branch's own
  // Incoming list and the branch's confirm is the single thing that syncs
  // stock. Also resolves the whole merged group (all fragmented batches for
  // one item) in one action instead of one row at a time.
  const resolveStockDisputeGroup = async (group: StockDisputeGroup) => {
    const { branch, key, rows } = group;
    const correctedQty = Number(disputeQtyById[key] ?? group.receivedTotal);
    if (!Number.isFinite(correctedQty) || correctedQty < 0) {
      setDisputeMessage('Enter a valid corrected quantity before sending it back.');
      return;
    }
    const correctedUnit = disputeUnitById[key] ?? (group.unit === 'pcs' ? 'pcs' : 'kg');
    setSavingDisputeId(key);
    setDisputeMessage('');
    // pcs items stay whole numbers (see project_pcs_decimal_fix_gaps).
    const roundQ = (n: number) => (correctedUnit === 'pcs' ? Math.round(n) : Math.round(n * 1000) / 1000);
    const correctedTotal = roundQ(correctedQty);

    // Split the corrected total back across the merged batches, weighted by
    // each batch's dispatched quantity; the last batch absorbs the rounding
    // remainder so the parts sum to exactly correctedTotal (mirrors the group
    // dispute RPC on the branch side).
    const shares: number[] = [];
    let running = 0;
    rows.forEach((r, i) => {
      let share: number;
      if (i === rows.length - 1) {
        share = roundQ(correctedTotal - running);
      } else if (group.dispatchedTotal > 0) {
        share = roundQ((correctedTotal * r.quantity) / group.dispatchedTotal);
      } else {
        share = roundQ(correctedTotal / rows.length);
      }
      running += share;
      shares.push(share);
    });

    // Unit changed from what the mis-dispatch used — re-point every batch at
    // the correct catalogue item/barcode for that unit so the branch's confirm
    // credits the right item.
    let unitPatch: Record<string, unknown> = {};
    if (correctedUnit !== group.unit) {
      const catalogEntry = findCatalogEntryForUnit(branch, group.itemName, correctedUnit);
      if (!catalogEntry) {
        setDisputeMessage(`No ${BRANCH_LABELS[branch]} catalogue item named "${group.itemName}" in ${correctedUnit} — add/fix the catalogue item first, then resolve this dispute.`);
        setSavingDisputeId('');
        return;
      }
      unitPatch = { unit: correctedUnit, item_barcode: catalogEntry.barcode };
    }

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const { error } = await supabase
        .from('branch_incoming')
        .update({
          quantity: shares[i],
          disputed: false,
          dispute_reason: `${r.disputeReason || 'Dispute'} | Admin set ${correctedTotal} ${correctedUnit} total — sent back to ${BRANCH_LABELS[branch]} for confirmation (${adminName})`,
          ...unitPatch,
        })
        .eq('id', r.id)
        .eq('branch', branch);
      if (error) {
        setDisputeMessage(`Could not update disputed stock: ${error.message}`);
        setSavingDisputeId('');
        await fetchBranchData(branch, false, ['incoming']);
        return;
      }
    }

    // Deliberately NOT calling confirmIncoming — clearing the dispute drops the
    // row back into the branch's Incoming list as a normal actionable row. The
    // branch reviews the corrected quantity and confirms; only that confirm
    // syncs it into branch stock.
    await fetchBranchData(branch, false, ['incoming']); // EGRESS FIX: resolving a dispute only touches incoming
    notifications
      .filter(n => n.branch === branch && n.type === 'Stock Dispute' && n.status !== 'Resolved' && n.details.includes(group.itemName))
      .forEach(n => updateNotificationStatus(n.id, 'Resolved', adminName));
    setDisputeMessage(`${BRANCH_LABELS[branch]} ${group.itemName}: corrected to ${correctedTotal} ${correctedUnit} and sent back to ${BRANCH_LABELS[branch]} — they confirm it to sync stock.`);
    setSavingDisputeId('');
  };

  const StockDisputesTab = (
    <div className="space-y-5">
      <Panel
        title="Incoming Stock Disputes"
        subtitle="Correct the quantity and send it back — the branch confirms the corrected figure, and that confirm is what syncs it into branch stock."
        action={<Badge tone={stockDisputeGroups.length > 0 ? 'amber' : 'green'}>{stockDisputeGroups.length} pending</Badge>}
      >
        {disputeMessage && (
          <p className="mb-3 rounded-2xl bg-blue-50 px-3 py-2 text-sm font-black text-blue-700">{disputeMessage}</p>
        )}
        {stockDisputeGroups.length === 0 ? <EmptyState label="No incoming stock disputes pending." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-sm">
              <thead>
                <tr className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <th className="p-3">Branch</th>
                  <th className="p-3">Item</th>
                  <th className="p-3 text-right">Dispatched</th>
                  <th className="p-3">Correct Qty</th>
                  <th className="p-3">Correct Unit</th>
                  <th className="p-3">Reason</th>
                  <th className="p-3">Raised By</th>
                  <th className="p-3">Date</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {stockDisputeGroups.map(group => (
                  <tr key={group.key} className="hover:bg-slate-50">
                    <td className="p-3"><BranchPill branch={group.branch} /></td>
                    <td className="p-3 font-black">
                      {group.itemName}
                      {group.rows.length > 1 && (
                        <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-black text-slate-500">
                          {group.rows.length} batches merged
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-right font-black tabular-nums">{group.dispatchedTotal} {group.unit}</td>
                    <td className="p-3">
                      <input
                        type="number"
                        min="0"
                        step={(disputeUnitById[group.key] ?? group.unit) === 'kg' ? '0.001' : '1'}
                        value={disputeQtyById[group.key] ?? String(group.receivedTotal)}
                        onChange={event => setDisputeQtyById(prev => ({ ...prev, [group.key]: event.target.value }))}
                        className="h-10 w-28 rounded-2xl border border-slate-200 px-3 text-sm font-black tabular-nums"
                      />
                    </td>
                    <td className="p-3">
                      <select
                        value={disputeUnitById[group.key] ?? (group.unit === 'pcs' ? 'pcs' : 'kg')}
                        onChange={event => setDisputeUnitById(prev => ({ ...prev, [group.key]: event.target.value as 'kg' | 'pcs' }))}
                        className="h-10 w-24 rounded-2xl border border-slate-200 px-2 text-sm font-black"
                      >
                        <option value="kg">kg</option>
                        <option value="pcs">pcs</option>
                      </select>
                      {(disputeUnitById[group.key] ?? group.unit) !== group.unit && (
                        <p className="mt-1 text-[10px] font-bold text-amber-600">Was {group.unit} — will re-link to the {disputeUnitById[group.key]} catalogue item.</p>
                      )}
                    </td>
                    <td className="p-3 text-slate-600">{group.disputeReason || '-'}</td>
                    <td className="p-3 text-slate-600">{group.disputedBy || '-'}</td>
                    <td className="p-3 text-slate-500">{fmtDateTime(group.disputedAt || group.receivedAt)}</td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        disabled={savingDisputeId === group.key}
                        onClick={() => void resolveStockDisputeGroup(group)}
                        className="rounded-2xl bg-orange-500 px-4 py-2 text-xs font-black text-white shadow-lg shadow-orange-200 disabled:opacity-50"
                      >
                        {savingDisputeId === group.key ? 'Saving...' : 'Send back to branch'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );

  // CHANGE 9: Improved DailyClosureTab with presets, better layout, summary totals. CHANGE 14: Removed KPI grid
  const DailyClosureTab = (
    <div className="space-y-5">
      {/* GUARDRAIL (2026-09-30): see voidSessionsWithBills above. */}
      {voidSessionsWithBills.length > 0 && (
        <div className="rounded-2xl border border-red-300 bg-red-100 px-4 py-3 text-sm font-semibold text-red-900">
          <AlertTriangle className="mr-2 inline size-4" />
          {voidSessionsWithBills.length} counter session{voidSessionsWithBills.length === 1 ? '' : 's'} marked void still {voidSessionsWithBills.length === 1 ? 'has' : 'have'} real bills attached — {formatCurrency(voidSessionsWithBills.reduce((s, r) => s + r.revenue, 0))} invisible to Daily Closure and every branch report right now: {voidSessionsWithBills.map(r => `${r.branch} ${r.businessDate} (${r.billCount} bills)`).join(', ')}. This is the exact pattern that hid ~₹4.78L of real revenue for a month until 2026-09-30 — don't let it sit, finalize or investigate these sessions.
        </div>
      )}
      {/* CHANGE 9c: closure date presets (Today/Yesterday only) */}
      <div className="flex gap-1.5">
        {[{ label: 'Today', days: 0 }, { label: 'Yesterday', days: 1 }].map(p => (
          <button key={p.label} onClick={() => { const d = new Date(); d.setDate(d.getDate() - p.days); setClosureDate(todayInput(d)); }}
            className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-black text-slate-600 hover:bg-slate-950 hover:text-white transition">
            {p.label}
          </button>
        ))}
      </div>
      <Panel title="Daily Closure Verification" subtitle="Cafe, SNB Branch, VRSNB Branch and Hosur Branch"
        action={<div className="flex flex-wrap gap-2"><button onClick={() => { closureLedger.refresh(); closureCafeRegister.refresh(); }} disabled={closureLedger.loading} className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black disabled:opacity-60"><RefreshCw className={cn('size-3.5', closureLedger.loading && 'animate-spin')} />Refresh</button><button disabled={!closureReady} onClick={printDailyClosure} className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black"><Printer className="size-3.5" />Print</button><button disabled={!closureReady} onClick={exportDailyClosure} className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-3 py-2 text-xs font-black text-white"><FileSpreadsheet className="size-3.5" />Excel</button><button disabled={!closureReady} onClick={exportDailyClosurePdf} className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-3 py-2 text-xs font-black text-white"><FileDown className="size-3.5" />PDF</button></div>}>
        <div className="mb-4 grid gap-2 lg:grid-cols-[180px_220px_1fr]">
          <label className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600">
            Date<input type="date" value={closureDate} onChange={e => setClosureDate(e.target.value)} className="bg-transparent font-bold text-slate-900 outline-none" />
          </label>
          <select value={branchFilter} onChange={e => setBranchFilter(e.target.value as Branch | 'all')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none">
            <option value="all">All branches</option>
            {BRANCHES.map(branch => <option key={branch} value={branch}>{BRANCH_LABELS[branch]}</option>)}
          </select>
          <div className="flex items-center gap-2 rounded-2xl bg-slate-50 px-3 py-2 text-xs text-slate-500"><Filter className="size-4" />Verify sales, collections, expenses, deposits and closing differences before approving.</div>
        </div>

        <ReportSourceFailures failures={closureLedger.failedSources} busy={closureLedger.loading} onRetry={closureLedger.retrySource} />
        {closureCafeRegister.error && <p role="alert">Cafe closure register: {closureCafeRegister.error} <button onClick={closureCafeRegister.refresh}>Retry Cafe only</button></p>}
        {!closureReady && <p role="status">Closure data is incomplete. Printing and exports are blocked until the required sources load.</p>}
        {/* CHANGE 9a: Better visual layout per branch card */}
        <div className="grid gap-4">
          {filteredClosureRows.map(row => (
            <div key={row.branch} className="rounded-3xl border border-slate-200 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <div className={cn('grid size-12 place-items-center rounded-2xl', BRANCH_COLORS[row.branch].bg)}><Store className={cn('size-5', BRANCH_COLORS[row.branch].text)} /></div>
                  <div><h4 className="font-display text-lg font-black text-slate-950">{BRANCH_LABELS[row.branch]}</h4><p className="text-xs text-slate-500">Closed by {row.closedBy} · {row.closedAt}</p></div>
                </div>
                <Badge tone={row.status === 'Closed' ? 'green' : row.status === 'Review' ? 'red' : 'amber'}>{row.status}</Badge>
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="mb-2 text-[10px] font-black uppercase text-slate-500">Cash Flow</p>
                  <div className="space-y-1.5">
                    {[['Opening', row.openingBalance, 'text-slate-700'], ['Cash Sales', row.cashSales, 'text-emerald-700'], ['Returns', -row.returns, row.returns > 0 ? 'text-red-600' : 'text-slate-500'], ['Expenses', -row.expenses, row.expenses > 0 ? 'text-red-600' : 'text-slate-500'], ['Purchase Payments', -row.purchasePayments, row.purchasePayments > 0 ? 'text-red-600' : 'text-slate-500'], ['Bank Deposits', -row.bankDeposits, row.bankDeposits > 0 ? 'text-red-600' : 'text-slate-500'], ['Closing Balance', row.closingBalance, 'text-slate-900 font-black'], ['Difference', row.differenceAmount, Math.abs(row.differenceAmount) >= 10 ? 'text-red-600 font-black' : 'text-emerald-600']].map(([label, value, cls]) => (
                      <div key={String(label)} className="flex justify-between text-xs"><span className="text-slate-500">{label}</span><span className={cn('tabular-nums', String(cls))}>{formatCurrency(Number(value))}</span></div>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="mb-2 text-[10px] font-black uppercase text-slate-500">Digital & Credit</p>
                  <div className="space-y-1.5">
                    {[['Total Sales', row.totalSales, 'text-slate-900 font-black'], ['UPI Sales', row.upiSales, 'text-blue-700'], ['Card Sales', row.cardSales, 'text-purple-700'], ['Credit Sales', row.creditSales, 'text-amber-700'], ['Net Sales', row.netSales, 'text-emerald-700 font-black']].map(([label, value, cls]) => (
                      <div key={String(label)} className="flex justify-between text-xs"><span className="text-slate-500">{label}</span><span className={cn('tabular-nums', String(cls))}>{formatCurrency(Number(value))}</span></div>
                    ))}
                  </div>
                </div>
              </div>
              {row.remarks && <p className="mt-3 rounded-2xl bg-slate-50 px-3 py-2 text-xs text-slate-600"><b>Remarks:</b> {row.remarks}</p>}
            </div>
          ))}
        </div>

        {/* CHANGE 9d: Summary totals row */}
        {filteredClosureRows.length > 1 && (
          <div className="mt-4 rounded-3xl border border-slate-200 bg-slate-50 p-4">
            <p className="mb-3 text-[10px] font-black uppercase text-slate-500">Totals — All Branches</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {[['Total Sales', closureTotals.sales], ['Cash', closureTotals.cash], ['UPI', closureTotals.upi], ['Card', closureTotals.card], ['Credit', closureTotals.credit], ['Difference', closureTotals.diff]].map(([label, value]) => (
                <div key={String(label)} className="rounded-2xl bg-white border border-slate-200 p-3">
                  <p className="text-[10px] font-black uppercase text-slate-500">{label}</p>
                  <p className="mt-1 text-sm font-black text-slate-950 tabular-nums">{formatCurrency(Number(value))}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );

  // CreditsTab KPI data
  const { creditSales: allCreditSalesMap, advanceOrders: allAdvanceOrdersMap } = useBranchStore(useShallow(s => ({ creditSales: s.creditSales, advanceOrders: s.advanceOrders })));
  const allCredits = useMemo(() => ADMIN_BRANCHES.flatMap(branch => (allCreditSalesMap[branch] || []).map(c => ({ ...c, branch }))), [allCreditSalesMap]);
  const pendingCredits = useMemo(() => allCredits.filter(c => c.status === 'pending'), [allCredits]);
  const partialCredits = useMemo(() => allCredits.filter(c => c.status === 'partial'), [allCredits]);
  const settledCredits = useMemo(() => allCredits.filter(c => c.status === 'settled'), [allCredits]);
  const totalPending = useMemo(() => pendingCredits.reduce((s, c) => s + Number(c.creditAmount || 0), 0), [pendingCredits]);

  // AdvanceTab KPI data
  const allAdvances = useMemo(() => ADMIN_BRANCHES.flatMap(branch => (allAdvanceOrdersMap[branch] || []).map(a => ({ ...a, branch }))), [allAdvanceOrdersMap]);
  const pendingAdvances = useMemo(() => allAdvances.filter(a => a.status === 'pending'), [allAdvances]);
  const deliveredAdvances = useMemo(() => allAdvances.filter(a => a.status === 'completed'), [allAdvances]);
  const totalAdvanceValue = useMemo(() => allAdvances.reduce((s, a) => s + Number(a.subtotal || 0), 0), [allAdvances]);
  const advanceBalanceDue = useMemo(() => allAdvances.reduce((s, a) => s + Number(a.balanceDue || 0), 0), [allAdvances]);

  const CreditsTab = (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        
        <div className="flex flex-wrap gap-2">
          <AdminReportDateRange fromDate={fromDate} toDate={toDate} setFromDate={setFromDate} setToDate={setToDate} thirtyDays />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Total Credits" value={allCredits.length} icon={<WalletCards className="size-5" />} tone="slate" />
        <KpiCard label="Pending" value={pendingCredits.length} icon={<AlertTriangle className="size-5" />} tone={pendingCredits.length > 0 ? 'red' : 'slate'} sub={formatCurrency(totalPending)} />
        <KpiCard label="Partial" value={partialCredits.length} icon={<CreditCard className="size-5" />} tone="amber" />
        <KpiCard label="Settled" value={settledCredits.length} icon={<TrendingUp className="size-5" />} tone="green" />
      </div>
      <Panel title="Credit Management" subtitle="All branches — pending, partial and settled credit sales">
        <AdminCreditTab branches={ADMIN_BRANCHES} />
      </Panel>
    </div>
  );

  const exportAdvanceExcel = () => exportWorkbook(`Admin_AdvanceOrders_${fromDate}_${toDate}`, [{
    name: 'Advance Orders', title: `Advance Orders (${fromDate} to ${toDate})`,
    columns: [{ header: 'Branch', key: 'Branch' }, { header: 'Customer', key: 'Customer' }, { header: 'Delivery Date', key: 'Delivery Date' }, { header: 'Subtotal', key: 'Subtotal' }, { header: 'Advance Paid', key: 'Advance Paid' }, { header: 'Balance Due', key: 'Balance Due' }, { header: 'Status', key: 'Status' }],
    rows: allAdvances.map(a => ({ Branch: a.branch, Customer: a.customerName || '-', 'Delivery Date': a.deliveryDate || '-', Subtotal: a.subtotal || 0, 'Advance Paid': a.advanceAmount || 0, 'Balance Due': a.balanceDue || 0, Status: a.status })),
  }]);

  const exportAdvancePdf = () => exportReportPdf({
    filename: `Admin_AdvanceOrders_${fromDate}_${toDate}`,
    title: 'Advance Orders',
    subtitle: `${fromDate} to ${toDate}`,
    kpis: [
      { label: 'Total Orders', value: String(allAdvances.length) },
      { label: 'Active', value: String(pendingAdvances.length) },
      { label: 'Delivered', value: String(deliveredAdvances.length) },
      { label: 'Balance Due', value: formatCurrency(advanceBalanceDue) },
      { label: 'Total Value', value: formatCurrency(totalAdvanceValue) },
    ],
    sections: [{
      heading: 'Advance Orders',
      columns: [{ header: 'Branch', width: 20 }, { header: 'Customer', width: 40 }, { header: 'Delivery Date', width: 25 }, { header: 'Subtotal', width: 25, align: 'right' }, { header: 'Advance Paid', width: 25, align: 'right' }, { header: 'Balance Due', width: 25, align: 'right' }, { header: 'Status', width: 20 }],
      rows: allAdvances.map(a => [a.branch, a.customerName || '-', a.deliveryDate || '-', pdfMoney(a.subtotal || 0), pdfMoney(a.advanceAmount || 0), pdfMoney(a.balanceDue || 0), a.status]),
    }],
  });

  // AdvanceTab — improved with top bar + KPI summary
  const AdvanceTab = (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        
        <div className="flex flex-wrap gap-2">
          <AdminReportDateRange fromDate={fromDate} toDate={toDate} setFromDate={setFromDate} setToDate={setToDate} thirtyDays />
          <button onClick={exportAdvanceExcel}
            className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-3 py-2 text-xs font-black text-white">
            <FileSpreadsheet className="size-3.5" /> Excel
          </button>
          <button onClick={exportAdvancePdf}
            className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-3 py-2 text-xs font-black text-white">
            <FileDown className="size-3.5" /> PDF
          </button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Total Orders" value={allAdvances.length} icon={<ClipboardList className="size-5" />} tone="slate" />
        <KpiCard label="Active Orders" value={pendingAdvances.length} icon={<AlertTriangle className="size-5" />} tone={pendingAdvances.length > 0 ? 'amber' : 'slate'} />
        <KpiCard label="Delivered" value={deliveredAdvances.length} icon={<TrendingUp className="size-5" />} tone="green" />
        <KpiCard label="Balance Due" value={formatCurrency(advanceBalanceDue)} icon={<IndianRupee className="size-5" />} tone={advanceBalanceDue > 0 ? 'red' : 'slate'} sub={`of ${formatCurrency(totalAdvanceValue)} total`} />
      </div>
      <Panel title="Advance Order Management" subtitle="Advance bookings and balance verification across all branches">
        <AdminAdvanceTab branches={ADMIN_BRANCHES} />
      </Panel>
    </div>
  );

  const [varianceBranchFilter, setVarianceBranchFilter] = useState<Branch | 'all'>('all');
  const [varianceSearch, setVarianceSearch] = useState('');
  const filteredVarianceRecords = useMemo(() => {
    return stockVarianceRecords
      .filter(r => varianceBranchFilter === 'all' || r.branch === varianceBranchFilter)
      .filter(r => !varianceSearch || r.itemName.toLowerCase().includes(varianceSearch.toLowerCase()) || r.reportNo?.toLowerCase().includes(varianceSearch.toLowerCase()));
  }, [stockVarianceRecords, varianceBranchFilter, varianceSearch]);
  const excessVariance = filteredVarianceRecords.filter(r => r.difference > 0);
  const shortVariance = filteredVarianceRecords.filter(r => r.difference < 0);

  const exportStockVarianceExcel = () => exportWorkbook('Admin_StockVariance', [{
    name: 'Stock Variance', title: 'Stock Variance Records',
    columns: [{ header: 'Date', key: 'Date', width: 18 }, { header: 'Branch', key: 'Branch' }, { header: 'Report', key: 'Report' }, { header: 'Item', key: 'Item' }, { header: 'Unit', key: 'Unit' }, { header: 'System Qty', key: 'System Qty' }, { header: 'Physical Qty', key: 'Physical Qty' }, { header: 'Difference', key: 'Difference' }, { header: 'Reported By', key: 'Reported By' }, { header: 'Confirmed By', key: 'Confirmed By' }],
    rows: filteredVarianceRecords.map(r => ({ Date: fmtDateTime(r.createdAt), Branch: r.branch, Report: r.reportNo, Item: r.itemName, Unit: r.unit || '', 'System Qty': r.systemQty, 'Physical Qty': r.physicalQty, Difference: r.difference, 'Reported By': r.reportedBy, 'Confirmed By': r.confirmedBy })),
  }]);

  const exportStockVariancePdf = () => exportReportPdf({
    filename: 'Admin_StockVariance',
    title: 'Stock Variance Records',
    subtitle: 'Physical stock-count differences confirmed by branch admin',
    kpis: [
      { label: 'Total Variances', value: String(filteredVarianceRecords.length) },
      { label: 'Excess', value: String(excessVariance.length) },
      { label: 'Short', value: String(shortVariance.length) },
    ],
    sections: [{
      heading: 'Stock Variance Records',
      columns: [{ header: 'Date', width: 30 }, { header: 'Branch', width: 20 }, { header: 'Report', width: 25 }, { header: 'Item', width: 40 }, { header: 'System', width: 20, align: 'right' }, { header: 'Physical', width: 20, align: 'right' }, { header: 'Difference', width: 20, align: 'right' }, { header: 'Reported By', width: 30 }],
      rows: filteredVarianceRecords.map(r => [fmtDateTime(r.createdAt), r.branch, r.reportNo || '-', `${r.itemName}${r.unit ? ` (${r.unit})` : ''}`, String(r.systemQty), String(r.physicalQty), String(r.difference), r.reportedBy || '-']),
    }],
  });

  const StockVarianceTab = (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap gap-2">
          <select value={varianceBranchFilter} onChange={e => setVarianceBranchFilter(e.target.value as Branch | 'all')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none">
            <option value="all">All branches</option>
            {BRANCHES.map(b => <option key={b} value={b}>{BRANCH_LABELS[b]}</option>)}
          </select>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input value={varianceSearch} onChange={e => setVarianceSearch(e.target.value)} placeholder="Search item or report" className="rounded-2xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none" />
          </div>
        </div>
        {/* AUDIT FIX (2026-09-04): stockVarianceRecords is a useBranchOpsStore
            field hydrated from branch_stock_variance_records via Zustand's
            persist storage — it only ever loads once, at store creation.
            persist.rehydrate() re-runs that same Supabase-backed hydration
            on demand. */}
        <button onClick={() => void useBranchOpsStore.persist.rehydrate()}
          className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50">
          <RefreshCw className="size-3.5" />Refresh
        </button>
        <button onClick={exportStockVarianceExcel}
          className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-3 py-2 text-xs font-black text-white">
          <FileSpreadsheet className="size-3.5" /> Excel
        </button>
        <button onClick={exportStockVariancePdf}
          className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-3 py-2 text-xs font-black text-white">
          <FileDown className="size-3.5" /> PDF
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard label="Total Variances" value={filteredVarianceRecords.length} icon={<AlertTriangle className="size-5" />} tone="slate" />
        <KpiCard label="Excess (Physical > System)" value={excessVariance.length} icon={<TrendingUp className="size-5" />} tone="blue" />
        <KpiCard label="Short (Physical < System)" value={shortVariance.length} icon={<TrendingDown className="size-5" />} tone={shortVariance.length > 0 ? 'red' : 'slate'} />
      </div>
      <Panel title="Stock Variance Records" subtitle="Physical stock-count differences confirmed by branch admin">
        {filteredVarianceRecords.length === 0 ? (
          <EmptyState label={stockVarianceRecords.length === 0 ? "No stock variance records yet. Differences appear after SNB Admin confirms a stock-count report." : "No records match current filters."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead>
                <tr className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <th className="p-3">Date</th><th className="p-3">Branch</th><th className="p-3">Report</th><th className="p-3">Item</th>
                  <th className="p-3 text-right">System</th><th className="p-3 text-right">Physical</th><th className="p-3 text-right">Difference</th>
                  <th className="p-3">Reported By</th><th className="p-3">Confirmed By</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredVarianceRecords.slice(0, 300).map(row => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="p-3 text-slate-500">{fmtDateTime(row.createdAt)}</td>
                    <td className="p-3"><BranchPill branch={row.branch} /></td>
                    <td className="p-3 font-bold">{row.reportNo}</td>
                    <td className="p-3 font-semibold">{row.itemName}</td>
                    <td className="p-3 text-right tabular-nums">{roundQty(row.systemQty)} {row.unit}</td>
                    <td className="p-3 text-right tabular-nums">{roundQty(row.physicalQty)} {row.unit}</td>
                    {/* BUG FIX (2026-09-08): raw computed difference floated to JSX unrounded ("0.042...") — see roundQty in @/lib/utils */}
                    <td className="p-3 text-right"><Badge tone={row.difference > 0 ? 'blue' : row.difference < 0 ? 'red' : 'slate'}>{row.difference > 0 ? `+${roundQty(row.difference)}` : roundQty(row.difference)}</Badge></td>
                    <td className="p-3 text-slate-500">{row.reportedBy}</td>
                    <td className="p-3 text-slate-500">{row.confirmedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );

  // CHANGE 12: Simplified AuditTab — shows only main details
  const AuditTab = (
    <div className="space-y-5">
      <Panel title="Admin Audit Logs" subtitle="Sensitive edits, stock changes, duplicate prints and closure actions"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              // AUDIT FIX (2026-09-04): this used to call the same
              // fetchBranchData/fetchStockMismatches pair as the page
              // header's own Refresh — neither one touches auditLogs at all
              // (it's a useBranchOpsStore field, hydrated from
              // branch_operation_records via Zustand's persist storage, not
              // fetchBranchData). The button looked like it refreshed this
              // tab's own data but never actually did. persist.rehydrate()
              // re-runs that same Supabase-backed hydration on demand — the
              // real "force a fresh pull" for audit logs.
              onClick={() => { refreshBranchAndStock(); void useBranchOpsStore.persist.rehydrate(); }}
              className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50">
              <RefreshCw className="size-3.5" />Refresh
            </button>
            <button onClick={() => exportWorkbook('Admin_AuditLogs', [{ name: 'Audit Logs', title: 'Admin Audit Logs', columns: [{ header: 'Time', key: 'Time', width: 18 }, { header: 'Branch', key: 'Branch' }, { header: 'User', key: 'User', width: 22 }, { header: 'Action', key: 'Action', width: 28 }], rows: filteredAuditLogs.map(l => ({ Time: fmtDateTime(l.createdAt), Branch: l.branch, User: l.user, Action: l.action })) }])}
              className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-3 py-2 text-xs font-black text-white">
              <FileSpreadsheet className="size-3.5" />Excel
            </button>
          </div>
        }>
        <div className="mb-4 grid gap-2 lg:grid-cols-[1fr_180px_200px]">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input value={auditSearch} onChange={e => setAuditSearch(e.target.value)} placeholder="Search action, user or branch" className="w-full rounded-2xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-slate-300" />
          </div>
          <select value={auditBranchFilter} onChange={e => setAuditBranchFilter(e.target.value as Branch | 'all')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none">
            <option value="all">All branches</option>
            {BRANCHES.map(branch => <option key={branch} value={branch}>{BRANCH_LABELS[branch]}</option>)}
          </select>
          <div className="flex gap-2">
            <AdminReportDateRange fromDate={fromDate} toDate={toDate} setFromDate={setFromDate} setToDate={setToDate} thirtyDays />
          </div>
        </div>
        {filteredAuditLogs.length === 0 ? (
          <EmptyState label={auditLogs.length === 0 ? "Audit logs are written when stock edits, duplicate prints, and closure actions occur in branch dashboards." : "No audit logs match the current filters."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead><tr className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500"><th className="p-3">Time</th><th className="p-3">Branch</th><th className="p-3">User</th><th className="p-3">Action</th></tr></thead>
              <tbody className="divide-y">
                {filteredAuditLogs.slice(0, 150).map(log => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="p-3 text-slate-500">{fmtDateTime(log.createdAt)}</td>
                    <td className="p-3"><BranchPill branch={log.branch} /></td>
                    <td className="p-3 font-semibold">{log.user}</td>
                    <td className="p-3">{log.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );

  // Invoices Tab — uses the full AdminInvoicesTab so admin can view, approve and reject
  // Alerts Tab — no low stock
  const nonLowStockNotifications = useMemo(() =>
    adminNotifications.filter(n => n.type !== 'low_stock'),
    [adminNotifications]
  );
  const AlertsTab = (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard label="Total Alerts" value={nonLowStockNotifications.length} icon={<Bell className="size-5" />} tone="slate" />
        <KpiCard label="Unread" value={nonLowStockNotifications.filter(n => !n.isRead).length} icon={<AlertTriangle className="size-5" />} tone={nonLowStockNotifications.filter(n => !n.isRead).length > 0 ? 'red' : 'slate'} />
        <KpiCard label="Credit Alerts" value={nonLowStockNotifications.filter(n => n.type === 'credit_sale').length} icon={<WalletCards className="size-5" />} tone="amber" />
      </div>
      <Panel title="Business Alerts" subtitle="Credit, packing, invoice and operational alerts — low stock excluded"
        // AUDIT FIX (2026-09-04): adminNotifications only ever loads once, on
        // mount (loadAdminNotifications) — no manual refresh anywhere on this tab.
        action={
          <button onClick={() => void loadAdminNotifications()}
            className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50">
            <RefreshCw className="size-3.5" />Refresh
          </button>
        }>
        {nonLowStockNotifications.length === 0 ? <EmptyState label="No alerts. Credit sales, invoice and packing alerts will appear here." /> : (
          <div className="space-y-3">
            {nonLowStockNotifications.slice(0, 50).map(n => (
              <button type="button" key={n.id} onClick={() => { if (!n.isRead) void markRead(n.id); }} className={cn('w-full rounded-2xl border p-4 text-left transition', n.isRead ? 'border-slate-100 bg-slate-50' : 'border-amber-200 bg-amber-50 hover:bg-amber-100')}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-black text-slate-900">{n.title}</p>
                    <p className="mt-1 text-xs text-slate-600">{n.body}</p>
                    <p className="mt-2 text-[10px] text-slate-400">{fmtDateTime(n.createdAt)}</p>
                  </div>
                  <Badge tone={n.isRead ? 'slate' : 'amber'}>{n.isRead ? 'Read' : 'Unread'}</Badge>
                </div>
              </button>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );

  // Complaints Tab — from VRSNB and SNB admins
  const adminComplaints = useMemo(() =>
    (complaints || []).filter(c => ['VRSNB', 'SNB'].includes(c.branch))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [complaints]
  );
  const [complaintStatusUpdate, setComplaintStatusUpdate] = useState<Record<string, string>>({});
  const ComplaintsTab = (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard label="Total Complaints" value={adminComplaints.length} icon={<ClipboardList className="size-5" />} tone="slate" />
        <KpiCard label="Open" value={adminComplaints.filter(c => c.status === 'Open').length} icon={<AlertTriangle className="size-5" />} tone={adminComplaints.filter(c => c.status === 'Open').length > 0 ? 'red' : 'slate'} />
        <KpiCard label="In Review" value={adminComplaints.filter(c => c.status === 'In Review').length} icon={<ShieldCheck className="size-5" />} tone="amber" />
      </div>
      <Panel title="Branch Admin Complaints" subtitle="Complaints raised by VRSNB and SNB admins"
        action={
          <div className="flex flex-wrap items-center gap-2">
            {/* AUDIT FIX (2026-09-04): complaints is a useBranchOpsStore field
                hydrated from branch_complaint_tickets via Zustand's persist
                storage — it only ever loads once, at store creation.
                persist.rehydrate() re-runs that same Supabase-backed
                hydration on demand. */}
            <button onClick={() => void useBranchOpsStore.persist.rehydrate()}
              className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50">
              <RefreshCw className="size-3.5" />Refresh
            </button>
            <button onClick={() => exportWorkbook('Admin_Complaints', [{ name: 'Complaints', title: 'Branch Admin Complaints', columns: [{ header: 'Branch', key: 'Branch' }, { header: 'Area', key: 'Area', width: 20 }, { header: 'Title', key: 'Title', width: 24 }, { header: 'Details', key: 'Details', width: 40 }, { header: 'Raised By', key: 'Raised By', width: 22 }, { header: 'Status', key: 'Status' }, { header: 'Date', key: 'Date', width: 14 }], rows: adminComplaints.map(c => ({ Branch: c.branch, Area: c.complaintArea, Title: c.title, Details: c.details, 'Raised By': c.raisedBy, Status: c.status, Date: fmtDate(c.createdAt) })) }])}
              className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-3 py-2 text-xs font-black text-white">
              <FileSpreadsheet className="size-3.5" /> Excel
            </button>
          </div>
        }>
        {adminComplaints.length === 0 ? <EmptyState label="No complaints from VRSNB or SNB admins yet." /> : (
          <div className="space-y-4">
            {adminComplaints.slice(0, 50).map(c => (
              <div key={c.id} className={cn('rounded-3xl border p-4', c.status === 'Open' ? 'border-red-200 bg-red-50' : c.status === 'In Review' ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white')}>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-center gap-3">
                    <BranchPill branch={c.branch} />
                    <div>
                      <p className="text-sm font-black text-slate-900">{c.title}</p>
                      <p className="text-xs text-slate-500">{c.complaintArea} · Raised by {c.raisedBy} · {fmtDate(c.createdAt)}</p>
                    </div>
                  </div>
                  <Badge tone={c.status === 'Open' ? 'red' : c.status === 'In Review' ? 'amber' : 'green'}>{c.status}</Badge>
                </div>
                <p className="mt-3 text-sm text-slate-700">{c.details}</p>
                <div className="mt-3 flex items-center gap-2">
                  <select
                    value={complaintStatusUpdate[c.id] || c.status}
                    onChange={e => setComplaintStatusUpdate(prev => ({ ...prev, [c.id]: e.target.value }))}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold outline-none">
                    <option value="Open">Open</option>
                    <option value="In Review">In Review</option>
                    <option value="Resolved">Resolved</option>
                  </select>
                  <button
                    onClick={() => {
                      const newStatus = complaintStatusUpdate[c.id] || c.status;
                      if (newStatus !== c.status) {
                        updateComplaintStatus(c.id, newStatus as 'Open' | 'In Review' | 'Resolved', adminName);
                      }
                    }}
                    className="rounded-xl bg-slate-950 px-3 py-1.5 text-xs font-black text-white">
                    Update
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );

  const filteredWasteLogs = useMemo(() => wasteLogs.filter(row => inRange(row.createdAt, fromDate, toDate)), [wasteLogs, fromDate, toDate]);

  const exportWastePdf = () => exportReportPdf({
    filename: `Admin_WasteLoss_${fromDate}_${toDate}`,
    title: 'Branch Waste & Loss',
    subtitle: `${fromDate} to ${toDate} · Confirmed dump, damage and transfer-out entries from all branches`,
    kpis: [{ label: 'Total Entries', value: String(filteredWasteLogs.length) }],
    sections: [{
      heading: 'Waste & Loss Log',
      columns: [{ header: 'Date', width: 35 }, { header: 'Branch', width: 20 }, { header: 'Type', width: 25 }, { header: 'Item', width: 40 }, { header: 'Quantity', width: 25, align: 'right' }, { header: 'Reason', width: 45 }, { header: 'Verified By', width: 30 }],
      rows: filteredWasteLogs.map(row => [fmtDateTime(row.createdAt), row.branch, row.logType, row.itemName, `${row.quantity} ${row.unit}`, row.reason || '-', row.verifiedBy || '-']),
    }],
  });

  const WasteTab = (
    <Panel title="Branch Waste & Loss" subtitle="Confirmed dump, damage and transfer-out entries from all branches"
      action={
        <div className="flex flex-wrap items-center gap-2">
          {/* AUDIT FIX (2026-09-04): wasteLogs only ever re-fetched on a
              fromDate/toDate change — no manual refresh. */}
          <button
            onClick={() => void fetchWasteLogsNow()}
            disabled={wasteLogsLoading}
            className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            <RefreshCw className={cn('size-3.5', wasteLogsLoading && 'animate-spin')} />Refresh
          </button>
          <button onClick={exportWastePdf} className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-3 py-2 text-xs font-black text-white"><FileDown className="size-3.5" /> PDF</button>
        </div>
      }>
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs font-black uppercase text-slate-500">
            <tr>{['Date', 'Branch', 'Type', 'Item', 'Quantity', 'Reason', 'Verified By'].map(label => <th key={label} className="px-3 py-3">{label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredWasteLogs.map(row => (
              <tr key={row.id} className="hover:bg-amber-50/50">
                <td className="whitespace-nowrap px-3 py-3 font-bold text-slate-600">{fmtDateTime(row.createdAt)}</td>
                <td className="px-3 py-3"><BranchPill branch={row.branch as Branch} /></td>
                <td className="px-3 py-3 font-black text-slate-800">{row.logType}</td>
                <td className="px-3 py-3 font-black text-slate-950">{row.itemName}</td>
                <td className="whitespace-nowrap px-3 py-3 font-black tabular-nums">{row.quantity} {row.unit}</td>
                <td className="px-3 py-3 text-slate-600">{row.reason}</td>
                <td className="px-3 py-3 font-bold text-slate-700">{row.verifiedBy}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {filteredWasteLogs.length === 0 && <p className="p-8 text-center text-sm font-bold text-slate-500">No branch waste recorded for this period.</p>}
      </div>
    </Panel>
  );

  // Attendance Tab — embeds the full AttendanceSalary page
  const AttendanceTab = (
    <div className="space-y-5">
      <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-blue-50"><CalendarClock className="size-5 text-blue-600" /></div>
          <div>
            <p className="font-black text-slate-900">Staff Attendance & Payroll</p>
            <p className="text-xs text-slate-500">Manage attendance, calculate salaries and track advances for all staff</p>
          </div>
        </div>
      </div>
      <AttendanceSalary />
    </div>
  );

  // MOVED (2026-09-08): PublicOrdersTab ("Online Orders") relocated to
  // PlannerDashboard.tsx's IncomingOrdersTab — see the note near NAV_ITEMS.

  const activeContent: Record<AdminTab, ReactNode> = {
    wallet: <AdminWalletTab />,
    promotions: <AdminPromotionsTab />,
    overview: OverviewTab,
    cafe: CafeTab,
    branches: BranchesTab,
    hosur: HosurTab,
    'dispatch-details': <AdminDispatchDetailsTab />,
    items: ItemsTab,
    'daily-closure': DailyClosureTab,
    credits: CreditsTab,
    advance: AdvanceTab,
    'stock-disputes': StockDisputesTab,
    'stock-variance': StockVarianceTab,
    waste: WasteTab,
    audit: AuditTab,
    invoices: <AdminInvoicesTab />,
    'purchase-orders': <AdminPurchaseOrdersTab />,
    alerts: AlertsTab,
    complaints: ComplaintsTab,
    attendance: AttendanceTab,
    testimonials: <AdminTestimonialsTab />,
    'cake-gallery': <AdminCakeGalleryTab />,
    'promo-banners': <AdminPromoBannersTab />,
    leads: <AdminLeadsTab />,
  };

  const activeMeta = NAV_ITEMS.find(item => item.id === activeTab) || NAV_ITEMS[0];

  return (
    <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 md:px-5 xl:px-8">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="blue">Server reports</Badge>
          </div>
          <h2 className="mt-1 font-display text-2xl font-black text-slate-950 sm:text-3xl">{activeMeta.label}</h2>
          <p className="mt-1 text-sm text-slate-500">{activeMeta.description}</p>
        </div>
        <button onClick={refreshBranchAndStock} className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50"><RefreshCw className="size-3.5" />Refresh</button>
      </div>

      {!isAdmin && (
        <div className="mb-5 flex items-center gap-3 rounded-3xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <Lock className="size-5 shrink-0" /> Admin-only actions are locked for this role. View-only monitoring remains available.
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

      {activeContent[activeTab]}
    </main>
  );
}

export default AdminDashboard;
