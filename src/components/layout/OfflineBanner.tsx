import {CONNECTIVITY_EVENT,connectionIsOnline,reportConnection} from '@/lib/connectionStatus';
import {isElectronApp} from '@/lib/platform';
// src/components/layout/OfflineBanner.tsx
// FIX: no-offline-UX — shows a sticky banner at the top of the screen when
// the device loses network connectivity, and hides it automatically on reconnect.
//
// OFFLINE FIX (2026-09-01): this used to be purely cosmetic — it only ever
// reflected navigator.onLine, with no idea whether anything the user did
// while offline was actually waiting to sync. Now also shows how many
// changes are queued (src/lib/offlineQueue.ts) and switches to a "syncing"
// state once the connection comes back but the queue hasn't drained yet, so
// staff get a clear signal that a screen isn't done syncing rather than
// assuming everything they did offline made it to the server the instant
// the banner disappears.
//
// Failure view added the same day once real business-logic RPCs (stock
// decrements, credit settlement) started going through the queue, not just
// simple idempotent upserts — a queued write can now genuinely fail on
// replay for a real reason (e.g. two offline tills both sold the last unit
// of an item; whichever syncs second gets a real "insufficient stock"
// rejection), and flush() stops at the first failure to preserve ordering.
// Silently stuck forever with no visibility would be worse than the
// original "some features may be unavailable" gap this component started
// from — staff need to see exactly what failed and why, and be able to
// clear a genuinely unrecoverable one so the rest of the queue can proceed.
import { useEffect, useState } from 'react';
import { Wifi, WifiOff, RefreshCw, AlertTriangle, ChevronDown, ChevronUp, UserCog } from 'lucide-react';
import { useOfflineQueueStore } from '@/lib/offlineQueue';
import { useAuthStore } from '@/stores/authStore';

// Human-readable labels for the `kind` strings registered via
// registerReplayHandler across the app — kept here (not in offlineQueue.ts)
// so that module stays generic/dependency-free of any particular store.
const KIND_LABELS: Record<string, string> = {
  cafe_order_submit: 'Cafe order',
  cafe_advance_order_submit: 'Cafe advance order',
  branch_operation_record: 'Branch record',
  branch_threshold_update: 'Stock threshold update',
  branch_record_sale: 'Sale',
  branch_record_snb_sale: 'SNB sale',
  branch_manual_stock_delta: 'Manual stock update',
  branch_record_advance_order: 'Advance order',
  branch_collect_advance_balance: 'Advance balance collection',
  branch_confirm_incoming: 'Incoming stock confirmation',
  branch_record_credit_sale: 'Credit sale',
  branch_settle_credit_sale: 'Credit settlement',
  branch_checkout: 'SNB/VRSNB bill',
  branch_apply_credit_discount: 'Credit discount',
  hosur_dispatch_and_bill: 'Hosur dispatch & bill',
  hosur_leftover_dispatch: 'Hosur leftover dispatch & bill',
  hosur_confirm_bill: 'Hosur bill confirmation',
  planner_dispatch_and_invoice: 'Planner dispatch & invoice',
  cake_dispatch_and_invoice: 'Cake dispatch & invoice',
  store_create_invoice: 'Store GRN (goods receipt)',
  store_stock_edit: 'Store raw-material stock edit',
};

export default function OfflineBanner({showStaffQueue = true, showOtherStaffQueue = true}: {showStaffQueue?: boolean; showOtherStaffQueue?: boolean}) {
  const [offline, setOffline] = useState(!connectionIsOnline());
  const [backOnline,setBackOnline]=useState(false);
  const [expanded, setExpanded] = useState(false);
  const [archiveError,setArchiveError]=useState('');
  const pending = useOfflineQueueStore((s) => s.pending);
  const storageError = useOfflineQueueStore((s) => s.storageError);
  const flushing = useOfflineQueueStore((s) => s.flushing);
  const flush = useOfflineQueueStore((s) => s.flush);
  const discard = useOfflineQueueStore((s) => s.discard);
  const currentUserId = useAuthStore((s) => s.currentUser?.id);

  useEffect(() => {
    let notice:ReturnType<typeof setTimeout>|undefined;
    const changed=(event:Event)=>{const online=(event as CustomEvent<{online:boolean}>).detail.online;setOffline(!online);clearTimeout(notice);setBackOnline(online);if(online){void useOfflineQueueStore.getState().flush();notice=setTimeout(()=>setBackOnline(false),4000);}};
    const goOffline=()=>reportConnection(false);const goOnline=()=>reportConnection(true);
    window.addEventListener('offline',goOffline);window.addEventListener('online',goOnline);window.addEventListener(CONNECTIVITY_EVENT,changed);
    // Probe only while the API is unreachable despite an active Wi-Fi/Ethernet connection.
    let controller:AbortController|undefined;let timeout:ReturnType<typeof setTimeout>|undefined;
    const retry=setInterval(()=>{if(connectionIsOnline()||!navigator.onLine||controller)return;controller=new AbortController();timeout=setTimeout(()=>controller?.abort(),5000);
      const url=import.meta.env.VITE_SUPABASE_URL;const key=import.meta.env.VITE_SUPABASE_ANON_KEY;if(!url||!key){clearTimeout(timeout);controller=undefined;return;}
      void fetch(url+'/auth/v1/health',{headers:{apikey:key},signal:controller.signal,cache:'no-store'}).then(response=>{if(response.ok)reportConnection(true);}).catch(()=>{}).finally(()=>{clearTimeout(timeout);controller=undefined;});
    },15000);
    return()=>{clearTimeout(notice);clearTimeout(timeout);clearInterval(retry);controller?.abort();window.removeEventListener('offline',goOffline);window.removeEventListener('online',goOnline);window.removeEventListener(CONNECTIVITY_EVENT,changed);};
  }, []);

  const visible = pending.filter(entry => entry.anonymous ? !currentUserId : Boolean(
    showStaffQueue && currentUserId && (showOtherStaffQueue || !entry.staffId || entry.staffId === currentUserId)
  ));
  const eligible = visible.filter(entry => !entry.staffId || entry.staffId === currentUserId);
  const pendingCount = visible.length;
  const failed = eligible.filter((e) => e.attempts > 0);
  // AUDIT FIX (2026-09-09): entries queued by a DIFFERENT staff member than
  // whoever's logged in right now — flush() deliberately leaves these alone
  // rather than replaying them under the wrong session (see
  // offlineQueue.ts). Surfaced separately so it doesn't just look like a
  // stuck sync with no explanation.
  const waitingForOwner = visible.filter((e) => e.staffId && e.staffId !== currentUserId);

  if (!offline && pendingCount === 0 && !backOnline && !storageError) return null;

  const syncingWhileOnline = !offline && eligible.length > 0;
  const hasFailure = failed.length > 0;
  const hasWaitingForOwner = !offline && !storageError && eligible.length === 0 && waitingForOwner.length > 0;

  return (
    <div className={hasWaitingForOwner
      ? "fixed right-2 top-2 z-[9999] max-w-[calc(100%-1rem)] sm:max-w-sm"
      : "fixed top-0 left-0 right-0 z-[9999]"}>
      <div
        role={hasWaitingForOwner ? "status" : "alert"}
        className={hasWaitingForOwner
          ? "flex justify-end rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm"
          : "flex items-center justify-center gap-2 px-4 py-2 text-sm font-body font-semibold text-white"}
        style={{ background: storageError?'#B91C1C':offline?'#854F0B':!offline&&pendingCount===0&&backOnline?'#047857':hasFailure&&!offline ? '#B91C1C' : hasWaitingForOwner ? '#7C3AED' : syncingWhileOnline ? '#1D4ED8' : '#854F0B' }}
      >
        {storageError ? (<><AlertTriangle className="size-4 shrink-0" /><span>{storageError}</span></>) : hasFailure && !offline ? (
          <button onClick={() => setExpanded((v) => !v)} className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0" />
            {failed.length} change{failed.length === 1 ? '' : 's'} failed to sync — needs attention
            {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>
        ) : hasWaitingForOwner && !offline ? (
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)} className="flex items-center gap-2">
            <UserCog className="size-4 shrink-0" />
            {waitingForOwner.length} queued by another staff member
            {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>
        ) : syncingWhileOnline ? (
          <>
            <RefreshCw className={`size-4 shrink-0 ${flushing ? 'animate-spin' : ''}`} />
            {flushing ? 'Syncing' : 'Waiting to sync'} {eligible.length} change{eligible.length === 1 ? '' : 's'} from your session.
          </>
        ) : backOnline && !offline ? (
          <><Wifi className="size-4 shrink-0" />Back online</>
        ) : (
          <>
            <WifiOff className="size-4 shrink-0" />
            Working offline — {isElectronApp()?'bills are being saved on this computer':'changes will sync automatically when you reconnect'}
          </>
        )}
      </div>

      {hasWaitingForOwner && expanded && (
        <div className="max-h-[50vh] overflow-y-auto bg-white border-b-2 border-violet-700 shadow-lg">
          {waitingForOwner.map((entry) => (
            <div key={entry.id} className="flex items-start justify-between gap-3 border-b border-violet-100 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900">{KIND_LABELS[entry.kind] || entry.kind}</p>
                <p className="mt-0.5 text-xs text-violet-700">Billing can continue. To sync this change, the staff member who saved it needs to sign in again on this device.</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Queued {new Date(entry.createdAt).toLocaleString('en-IN')}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {hasFailure && expanded && (
        <div className="max-h-[50vh] overflow-y-auto bg-white border-b-2 border-red-700 shadow-lg">
          {archiveError&&<p role="alert" className="p-3 text-red-800">{archiveError}</p>}
          {failed.map((entry) => (
            <div key={entry.id} className="flex items-start justify-between gap-3 border-b border-red-100 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900">{KIND_LABELS[entry.kind] || entry.kind}</p>
                <p className="mt-0.5 text-xs text-red-700">{entry.lastError || 'Unknown error'}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Queued {new Date(entry.createdAt).toLocaleString('en-IN')} · {entry.attempts} attempt{entry.attempts === 1 ? '' : 's'}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  onClick={() => void flush(true)}
                  disabled={flushing || !navigator.onLine}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40"
                >
                  Retry
                </button>
                <button data-delete-confirmation="Are you sure you want to delete or remove this item? Choose Cancel to keep it."
                  onClick={() => {
                    if (window.confirm(`Archive this queued ${KIND_LABELS[entry.kind] || entry.kind} for review? This stops automatic synchronization. It does not cancel a sale or refund money. The original details remain saved on this computer.`)) {
                      setArchiveError('');void discard(entry.id).catch(failure=>setArchiveError(failure instanceof Error?failure.message:'Unable to archive the saved action.'));
                    }
                  }}
                  disabled={flushing}
                  className="rounded-lg bg-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700"
                >
                  Archive for review
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
