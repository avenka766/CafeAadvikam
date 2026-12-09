// src/App.tsx
import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/stores/authStore';
import Header from '@/components/layout/Header';
import BottomNav from '@/components/layout/BottomNav';
import ProtectedRoute from '@/components/layout/ProtectedRoute';
import ErrorBoundary from '@/components/layout/ErrorBoundary';
import OfflineBanner from '@/components/layout/OfflineBanner';
import DeleteConfirmationGuard from '@/components/layout/DeleteConfirmationGuard';
import DataHealthBanner from '@/components/layout/DataHealthBanner';
import ElectronRefreshButton from '@/components/layout/ElectronRefreshButton';
import DesktopSalesBootstrap from '@/components/layout/DesktopSalesBootstrap';
import WorkspaceChrome from '@/components/layout/WorkspaceChrome';
import { getRoleDefaultPath } from '@/lib/routing';
import { getOwnerApkGrant, isNativeApp, isElectronApp } from '@/lib/platform';
import { supabase } from '@/lib/supabase';
import type { UserRole } from '@/types';
import { useMenuStore } from '@/stores/menuStore';
import { useOfflineQueueStore } from '@/lib/offlineQueue';
// PERF FIX (2026-10-01): "SNB branch dashboard still slow to load" — Landing
// was the only top-level route imported eagerly (every other route below
// already uses lazy()), and it's the sole consumer of the three.js/GSAP/
// Lenis-heavy cinematic hero. Because of that one eager import, the main
// entry bundle statically pulled in the 684KB three-vendor chunk — verified
// directly in the built output (dist/assets/index-*.js references
// three-vendor-*.js) — meaning EVERY page load, including every branch/
// admin/owner dashboard that never renders Landing at all, paid to download
// and parse it. Landing is only ever rendered as a plain JSX element inside
// the already-Suspense-wrapped <Routes> below, so lazy-loading it here is a
// pure win with no behavior change for the one route that does use it.
const Landing = lazy(() => import('@/pages/Landing'));
import Login from '@/pages/Login';
const MenuPage = lazy(() => import('@/pages/MenuPage'));
const OrderPad = lazy(() => import('@/pages/OrderPad'));
const BillingDashboard = lazy(() => import('@/pages/BillingDashboard'));
const DailyClosure = lazy(() => import('@/pages/DailyClosure'));
const MenuManagement = lazy(() => import('@/pages/MenuManagement'));
const OrderHistory = lazy(() => import('@/pages/OrderHistory'));
const SalesReport = lazy(() => import('@/pages/SalesReport'));
const AuditDashboard = lazy(() => import('@/pages/AuditDashboard'));
const FinanceDashboard = lazy(() => import('@/pages/FinanceDashboard'));
const AdminDashboard = lazy(() => import('@/pages/AdminDashboard'));
const StaffManagement = lazy(() => import('@/pages/StaffManagement'));
const QRMenuPage = lazy(() => import('@/pages/QRMenuPage'));
const OurCraftPage = lazy(() => import('@/pages/OurCraftPage'));
const BakeryOrderPage = lazy(() => import('@/pages/BakeryOrderPage'));
const QROrderPage = lazy(() => import('@/pages/QROrderPage'));
const KitchenDashboard = lazy(() => import('@/pages/KitchenDashboard'));
const DigitalMenu = lazy(() => import('@/pages/DigitalMenu'));
const OrderTrackingPage = lazy(() => import('@/pages/OrderTrackingPage'));
const CafeOrderTrackingPage = lazy(() => import('@/pages/CafeOrderTrackingPage'));
const AttendanceSalary = lazy(() => import('@/pages/AttendanceSalary'));
const OrderReceiverDashboard = lazy(() => import('@/bakery/OrderReceiverDashboard'));
const StoreDashboard = lazy(() => import('@/bakery/StoreDashboard'));
const StockWorkspace = lazy(() => import('@/bakery/StockWorkspace'));
const GrnWorkspace = lazy(() => import('@/bakery/GrnWorkspace'));
const CakeMasterDashboard = lazy(() => import('@/bakery/CakeMasterDashboard'));
const PlannerDashboard = lazy(() => import('@/bakery/PlannerDashboard'));
const BakeryItemManagement = lazy(() => import('@/bakery/BakeryItemManagement'));
const RecipeManagement = lazy(() => import('@/bakery/RecipeManagement'));
const VRSNBDashboard = lazy(() => import('@/pages/VRSNBDashboard'));
const SNBDashboard = lazy(() => import('@/pages/SNBDashboard'));
const AdminVRSNBDashboard = lazy(() => import('@/pages/AdminVRSNBDashboard'));
const AdminSNBDashboard = lazy(() => import('@/pages/AdminSNBDashboard'));
const OwnerDashboard = lazy(() => import('@/pages/OwnerDashboard'));
const VRSNBItemsPage = lazy(() => import('@/pages/VRSNBItemsPage'));
const SNBItemsPage = lazy(() => import('@/pages/SNBItemsPage'));
const VRSNBHistoryPage = lazy(() => import('@/pages/VRSNBHistoryPage'));
const SNBHistoryPage = lazy(() => import('@/pages/SNBHistoryPage'));
const AdminInvoicesPage = lazy(() => import('@/pages/AdminInvoicesPage'));
const AdminAlertsPage = lazy(() => import('@/pages/AdminAlertsPage'));

// ── INFRASTRUCTURE NOTE (MD Bug #4) ──────────────────────────────────────────
// The following Supabase RPCs and tables are required for a clean deployment.
// Keep supabase/migrations/ in sync with the live project before staging/restore.
// A fresh deployment still needs the atomic checkout migration installed:
//   complete_branch_checkout, stock decrement, credit settlement, and sequence RPCs.
// Required RPCs: complete_branch_checkout, get_next_bill_number, get_next_order_number,
//   settle_branch_credit_sale, decrement_branch_stock_strict, decrement_branch_stock,
//   increment_branch_stock, confirm_incoming_stock, archive_old_branch_sales,
//   verify_staff_password
// Required tables: branch_bill_headers, branch_daily_closure_ledger, branch_daily_closures,
//   branch_operation_records, app_state, branch_credit_sales, branch_credit_payments,
//   branch_stock_mismatches, store_invoices, branch_stock_adjustments (new — Bug #13)
// TODO: Export full schema from live Supabase and reconcile with supabase/migrations/.
// ─────────────────────────────────────────────────────────────────────────────



// New builds require an individual login. Existing installed Owner builds remain
// unchanged until replacement; no shared account secret is bundled here.
// FEATURE (2026-09-08): "in planner apk only the planner should be able to
// login, others should not be able to login — same for the other 2 apk
// files." Each native build is single-purpose (see the 3 mobile-apps/*
// capacitor.config.ts files), but until now anyone's real login/password
// still worked in any of them — a branch_snb staff member's account, for
// instance, could log into the Planner app just fine. This is a hard
// allow-list per real installed appId (read the same way Owner's own
// auto-login check above already does — App.getInfo() reads the actual
// Android manifest, not anything baked into the shared JS bundle, so all
// four native apps compiling from this SAME dist/ can still tell each other
// apart). Not present in this map (e.g. Owner's or the web app) -> no gate.
const NATIVE_APP_ROLE_GATE: Record<string, UserRole[]> = {
  'com.cafeaadvikam.admin': ['admin', 'admin_snb', 'admin_vrsnb'],
  'com.cafeaadvikam.planner': ['planner'],
  'com.cafeaadvikam.store': ['store'],
  'com.cafeaadvikam.branchstaff': ['receiver_snb', 'receiver_vrsnb'],
};

function LiveMenuSync() {
  const { loadMenu, subscribe } = useMenuStore();
  const auditOnly = useAuthStore(state => ['audit','finance'].includes(state.currentUser?.role || ''));
  useEffect(() => {
    if (auditOnly) return;
    void loadMenu();
    return subscribe();
  }, [loadMenu, subscribe, auditOnly]);
  return null;
}

// OFFLINE FIX (2026-09-01): loads whatever was queued from a previous
// session (e.g. the app was closed mid-outage) and immediately attempts a
// flush — covers the case where the browser is already back online by the
// time this app reopens, so a queued write doesn't just sit there until the
// next `online` event or the 30s safety-retry fires.
function OfflineQueueBootstrap() {
  const hydrate = useOfflineQueueStore(state => state.hydrate);
  const flush = useOfflineQueueStore(state => state.flush);
  const staffId = useAuthStore(state => state.currentUser?.id);
  useEffect(() => {
    void (async () => {
      await hydrate();
      if (staffId && useOfflineQueueStore.getState().pending.some(entry => entry.kind === 'branch_operation_record' && entry.staffId === staffId)) {
        await import('@/branch/durableOperationMirror');
      }
      await flush();
    })();
  }, [hydrate, flush, staffId]);
  return null;
}

function AppRoutes() {
  const location = useLocation();
  const isLandingRoute = location.pathname === '/';
  const publicRoutes = ['/', '/login', '/menu', '/digital-menu', '/our-craft', '/order', '/order/track', '/cafe-order', '/cafe-order/track'];
  const isPublicRoute = publicRoutes.includes(location.pathname);
  const { currentUser } = useAuthStore();
  const native = isNativeApp();
  const useWorkspaceChrome = !native || import.meta.env.VITE_ANDROID_ADMIN_BUILD === 'true';
  // BUG FIX (2026-09-30): "the .exe should not show the landing page, only
  // the login page" — deliberately NOT folded into `native` itself (see
  // isElectronApp()'s own comment in platform.ts for why): the Windows app
  // should keep the normal desktop Header/WorkspaceChrome/BottomNav below
  // (WorkspaceChrome is explicitly built for a desktop, per the comment
  // above `rootElement`), it just also has no reason to show the public
  // marketing Landing page like Owner's/the branch-staff phone apps.
  const skipLandingPage = native || isElectronApp();
  const [hydrated, setHydrated] = useState(
    () => useAuthStore.persist.hasHydrated()
  );

  useEffect(() => {
    if (!hydrated) {
      const unsub = useAuthStore.persist.onFinishHydration(() => setHydrated(true));
      if (useAuthStore.persist.hasHydrated()) setHydrated(true);
      const fallback = setTimeout(() => setHydrated(true), 300);
      return () => { unsub(); clearTimeout(fallback); };
    }
  }, [hydrated]);

  // FEATURE (2026-09-08): per-app login role gate (see NATIVE_APP_ROLE_GATE
  // above) — resolved independently of the Owner auto-login effect above
  // (that one bails out immediately once `currentUser` exists, but this gate
  // needs to run AFTER a real login too, not just pre-login). Fetches the
  // real installed appId once per native session, then re-checks every time
  // `currentUser` changes — i.e. right after a login attempt succeeds.
  const [nativeAppId, setNativeAppId] = useState<string | null>(null);
  useEffect(() => {
    if (!native) return;
    void (async () => {
      try {
        const { App: NativeApp } = await import('@capacitor/app');
        const info = await NativeApp.getInfo();
        setNativeAppId(info.id);
      } catch {
        // @capacitor/app unavailable — no gate can be enforced; falls
        // through to normal login, same safety net used everywhere else
        // this pattern appears.
      }
    })();
  }, [native]);

  const [roleGateMessage, setRoleGateMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!native || !currentUser || !nativeAppId) return;
    const allowedRoles = NATIVE_APP_ROLE_GATE[nativeAppId];
    if (!allowedRoles || allowedRoles.includes(currentUser.role)) return;
    setRoleGateMessage(`This app is only for ${allowedRoles.join(' / ')} accounts. Your account (${currentUser.role}) can't log in here — please use the correct app for your role.`);
    void useAuthStore.getState().logout();
  }, [native, currentUser, nativeAppId]);

  if (roleGateMessage) return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="max-w-sm rounded-2xl border border-destructive/30 bg-destructive/5 p-6 text-center">
        <p className="text-sm font-body font-bold text-destructive">{roleGateMessage}</p>
        <button
          type="button"
          onClick={() => setRoleGateMessage(null)}
          className="mt-4 rounded-xl bg-destructive px-4 py-2 text-sm font-bold text-destructive-foreground"
        >
          Back to login
        </button>
      </div>
    </div>
  );

  if (!hydrated) return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="size-10 rounded-2xl bg-primary/10 animate-pulse" />
        <p className="text-sm font-body text-muted-foreground animate-pulse">Loading...</p>
      </div>
    </div>
  );

  const getDefaultRoute = () =>
    currentUser ? getRoleDefaultPath(currentUser.role) : '/';

  // NATIVE APP FIX (2026-09-03): a native build (Owner's, or the new branch
  // staff app) has no reason to ever show the public marketing Landing page
  // — it's a focused, single-purpose staff tool, not a storefront a customer
  // might land on. Owner's app never reaches this in practice (its silent
  // auto-login above resolves before this renders), but any OTHER native
  // app without that auto-login — e.g. the SNB/VRSNB staff app, which is
  // deliberately built to show a real login screen instead — would otherwise
  // open on the customer-facing Landing page on a fresh install. Scoped to
  // `native` only, so the real web deployment's `/` behavior is untouched.
  const rootElement = skipLandingPage ? <Navigate to={currentUser ? getDefaultRoute() : '/login'} replace /> : <Landing />;

  const routes = (
    <Suspense fallback={<div className="flex min-h-[40vh] items-center justify-center text-sm text-muted-foreground">Loading workspace…</div>}>
      <Routes>
        <Route path="/"             element={rootElement} />
        <Route path="/login"        element={<Login />} />
        <Route path="/menu"         element={<MenuPage />} />
        <Route path="/digital-menu" element={<DigitalMenu />} />
        <Route path="/our-craft" element={<OurCraftPage />} />
        <Route path="/order"             element={<BakeryOrderPage />} />
        <Route path="/order/track"       element={<OrderTrackingPage />} />
        <Route path="/cafe-order"        element={<QROrderPage />} />
        <Route path="/cafe-order/track"  element={<CafeOrderTrackingPage />} />

        <Route path="/order-pad"        element={<ProtectedRoute allowedRoles={['order_taker']}><OrderPad /></ProtectedRoute>} />
        <Route path="/billing"          element={<ProtectedRoute allowedRoles={['billing']}><BillingDashboard /></ProtectedRoute>} />
        <Route path="/daily-closure"    element={<ProtectedRoute allowedRoles={['billing', 'admin']}><DailyClosure /></ProtectedRoute>} />
        <Route path="/kitchen"          element={<ProtectedRoute allowedRoles={['kitchen']}><KitchenDashboard /></ProtectedRoute>} />
        <Route path="/menu-management"  element={<ProtectedRoute allowedRoles={['admin']}><MenuManagement /></ProtectedRoute>} />
        <Route path="/sales-report"     element={<ProtectedRoute allowedRoles={['admin']}><SalesReport /></ProtectedRoute>} />
        <Route path="/audit" element={<ProtectedRoute allowedRoles={['audit','admin','owner']}><AuditDashboard /></ProtectedRoute>} />
        <Route path="/finance" element={<ProtectedRoute allowedRoles={['finance','admin','owner']}><FinanceDashboard /></ProtectedRoute>} />
        <Route path="/admin-dashboard"  element={<ProtectedRoute allowedRoles={['admin']}><AdminDashboard /></ProtectedRoute>} />
        <Route path="/admin-dashboard/planning" element={<ProtectedRoute allowedRoles={['admin']}><AdminDashboard /></ProtectedRoute>} />
        <Route path="/staff-management" element={<ProtectedRoute allowedRoles={['admin']}><StaffManagement /></ProtectedRoute>} />
        <Route path="/qr-menu"          element={<ProtectedRoute allowedRoles={['admin']}><QRMenuPage /></ProtectedRoute>} />
        <Route path="/attendance-salary"element={<ProtectedRoute allowedRoles={['admin', 'admin_snb', 'admin_vrsnb', 'owner']}><AttendanceSalary /></ProtectedRoute>} />
        <Route path="/order-history"    element={<ProtectedRoute allowedRoles={['order_taker','billing','admin','kitchen']}><OrderHistory /></ProtectedRoute>} />

        <Route path="/bakery/receive/vrsnb" element={<ProtectedRoute allowedRoles={['receiver_vrsnb']}><OrderReceiverDashboard /></ProtectedRoute>} />
        <Route path="/bakery/receive/snb"   element={<ProtectedRoute allowedRoles={['receiver_snb']}><OrderReceiverDashboard /></ProtectedRoute>} />
        <Route path="/bakery/store"   element={<ProtectedRoute allowedRoles={['store']}><StoreDashboard /></ProtectedRoute>} />
        <Route path="/bakery/stock" element={<ProtectedRoute allowedRoles={['stock', 'owner']}><StockWorkspace /></ProtectedRoute>} />
        <Route path="/bakery/grn" element={<ProtectedRoute allowedRoles={['grn', 'owner']}><GrnWorkspace /></ProtectedRoute>} />
        <Route path="/bakery/cake-master" element={<ProtectedRoute allowedRoles={['cake_master']}><CakeMasterDashboard /></ProtectedRoute>} />
        {/* AUDIT FIX (2026-09-02): 'branch_hosur' added — see routing.ts's getRoleDefaultPath comment. */}
        <Route path="/bakery/planner" element={<ProtectedRoute allowedRoles={['planner', 'owner', 'branch_hosur']}><PlannerDashboard /></ProtectedRoute>} />
        <Route path="/bakery/items"   element={<ProtectedRoute allowedRoles={['admin']}><BakeryItemManagement /></ProtectedRoute>} />
        <Route path="/bakery/recipes" element={<ProtectedRoute allowedRoles={['admin']}><RecipeManagement /></ProtectedRoute>} />

        <Route path="/branch/vrsnb"  element={<ProtectedRoute allowedRoles={['branch_vrsnb','admin','admin_vrsnb','owner']}><VRSNBDashboard /></ProtectedRoute>} />
        <Route path="/branch/snb"    element={<ProtectedRoute allowedRoles={['branch_snb','admin','admin_snb','owner']}><SNBDashboard /></ProtectedRoute>} />
        {/* /branch/hosur retired — Hosur billing/shops now embedded in Planner */}

        <Route path="/admin-vrsnb"         element={<ProtectedRoute allowedRoles={['admin_vrsnb', 'admin', 'owner']}><AdminVRSNBDashboard /></ProtectedRoute>} />
        <Route path="/admin-vrsnb/items"   element={<ProtectedRoute allowedRoles={['admin_vrsnb', 'admin', 'owner']}><VRSNBItemsPage /></ProtectedRoute>} />
        <Route path="/admin-vrsnb/history" element={<ProtectedRoute allowedRoles={['admin_vrsnb', 'admin', 'owner']}><VRSNBHistoryPage /></ProtectedRoute>} />
        <Route path="/admin-snb"           element={<ProtectedRoute allowedRoles={['admin_snb', 'admin', 'owner']}><AdminSNBDashboard /></ProtectedRoute>} />
        <Route path="/admin-snb/items"     element={<ProtectedRoute allowedRoles={['admin_snb', 'admin', 'owner']}><SNBItemsPage /></ProtectedRoute>} />
        <Route path="/admin-snb/history"   element={<ProtectedRoute allowedRoles={['admin_snb', 'admin', 'owner']}><SNBHistoryPage /></ProtectedRoute>} />
        <Route path="/admin/invoices"      element={<ProtectedRoute allowedRoles={['admin']}><AdminInvoicesPage /></ProtectedRoute>} />
        <Route path="/admin/alerts"        element={<ProtectedRoute allowedRoles={['admin', 'admin_vrsnb', 'admin_snb']}><AdminAlertsPage /></ProtectedRoute>} />
        <Route path="/owner"               element={<ProtectedRoute allowedRoles={['owner']}><OwnerDashboard /></ProtectedRoute>} />
        <Route path="*" element={<Navigate to={getDefaultRoute()} replace />} />
      </Routes>
    </Suspense>
  );

  if (location.pathname === '/audit' || location.pathname === '/finance') return routes;

  // Owner Android app (2026-08-07): this build is single-purpose (Owner
  // only, appId com.cafeaadvikam.owner) — the public marketing Landing page
  // and the multi-app WorkspaceChrome sidebar (built for switching between
  // Cafe billing, Planner, Store, Admin, etc. on a desktop) don't belong in
  // it. Not logged in → straight to the login screen, no Landing detour.
  // Logged in → OwnerDashboard renders its own dedicated native top bar and
  // tab strip (see OwnerDashboard.tsx), so Header/WorkspaceChrome/BottomNav
  // are skipped entirely rather than stacking a second, desktop-oriented
  // layer of navigation on top. None of this touches the web build, which
  // keeps its existing Header/WorkspaceChrome/BottomNav exactly as before.
  if (skipLandingPage && !currentUser && location.pathname === '/') {
    return <Navigate to="/login" replace />;
  }

  return (
    <>
      {!['audit', 'finance'].includes(currentUser?.role || '') && <OfflineBanner
        showStaffQueue={!isPublicRoute}
        showOtherStaffQueue={!['/branch/snb', '/admin-snb', '/bakery/receive/snb'].includes(location.pathname)}
      />}
      {useWorkspaceChrome && !isLandingRoute && location.pathname !== '/order' && location.pathname !== '/our-craft' && <Header />}
      {useWorkspaceChrome && currentUser && !isPublicRoute ? (
        <WorkspaceChrome>{routes}</WorkspaceChrome>
      ) : routes}
      {useWorkspaceChrome && currentUser && !(native && import.meta.env.VITE_ANDROID_ADMIN_BUILD === 'true') && <BottomNav />}
    </>
  );
}

function OwnerApkRoutes() {
  const [access, setAccess] = useState<'loading' | 'ready' | 'failed'>('loading');
  const checkAccess = async () => {
    setAccess('loading');
    try {
      const { data, error } = await supabase.rpc('owner_apk_status_v1');
      if (error || !data || typeof data.id !== 'string') { setAccess('failed'); return; }
      useAuthStore.setState({ currentUser: { id: data.id, username: data.username, displayName: data.displayName, role: 'owner', password: '' } });
      setAccess('ready');
    } catch {
      setAccess('failed');
    }
  };

  useEffect(() => { void checkAccess(); }, []);

  if (access !== 'ready') return <main className="grid min-h-dvh place-content-center gap-3 p-6 text-center">
    <h1 className="font-display text-xl font-bold">Cafe Aadvikam Owner</h1>
    <p role={access === 'failed' ? 'alert' : 'status'}>
      {access === 'failed' ? 'Live dashboard unavailable. Check your connection and retry.' : 'Opening dashboard…'}
    </p>
    {access === 'failed' && <button type="button" className="rounded-xl border px-4 py-2" onClick={() => void checkAccess()}>Retry</button>}
  </main>;
  return <Suspense fallback={<p role="status">Loading Owner dashboard…</p>}>
    <Routes>
      <Route path="/owner" element={<OwnerDashboard />} />
      <Route path="*" element={<Navigate to="/owner" replace />} />
    </Routes>
  </Suspense>;
}

export default function App() {
  const auditOnly = useAuthStore(state => ['audit','finance'].includes(state.currentUser?.role || ''));
  if (getOwnerApkGrant()) return <ErrorBoundary><BrowserRouter><OwnerApkRoutes /></BrowserRouter></ErrorBoundary>;
  return (
    <ErrorBoundary>
      <DeleteConfirmationGuard />
      <DataHealthBanner />
      <ElectronRefreshButton />
        <DesktopSalesBootstrap />
      <BrowserRouter>
        {!auditOnly && <OfflineQueueBootstrap />}
        <LiveMenuSync />
        <AppRoutes />
      </BrowserRouter>
    </ErrorBoundary>
  );
}
