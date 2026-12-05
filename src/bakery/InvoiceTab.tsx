// src/bakery/InvoiceTab.tsx
// Store Invoice Tab – create supplier delivery invoices, sync stock, send to admin.

import { useState, useEffect, useMemo, useRef } from 'react';
import { businessDate } from '@/lib/businessDate'; // BUG #14 FIX: needed for synced_to_stock update after invoice created
import {
  FileText, Plus, Trash2, Printer, Send, ChevronDown,
  ChevronUp, CheckCircle2, X, Check, Loader2, AlertTriangle,
  Search, IndianRupee, Package,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSupplierStore } from './supplierStore';
import { useInvoiceStore, queueStoreCreateInvoice, type StoreInvoice, type InvoiceLineItem } from './invoiceStore';
import { useStoreStockStore, type StockUnit } from './storeStockStore';
import { useNotificationStore } from './notificationStore';
import { searchItems } from './storeItemMaster';

// ─── Print helper ─────────────────────────────────────────────────────────────
// GRN print layout (2026-08-06): rebuilt to match the "GOODS RECEIPT NOTE"
// paper format exactly — Consignee (fixed, this business) / Supplier block,
// GRN No./Date, Supplier Inv No./Date, PO No./Date, Vehicle No., an item
// table of Sl.No/Item Code/Material Description/UOM/Recd./Acc./Rej. Qty/
// Remarks, and a Prepared/Checked/Approved By signature footer. Exported so
// AdminInvoicesTab.tsx's Admin copy uses the exact same layout instead of a
// second, drifting copy.
//
// FEATURE (2026-08-09 / #282): "include price on GRN print/admin view" —
// this used to deliberately omit Rate/Amount (matching the blank physical
// GRN pad, which is filled by hand without pricing). Owner wants the price
// on the printed copy too, same as the on-screen Store/Admin card already
// shows — added Rate + Amount columns and a Grand Total line, everything
// else about the physical layout stays exactly as before.
//
// BUG FIX carried over: uses the off-screen aria-hidden iframe pattern
// (src/branch/printUtils.ts) instead of a visible window.open() popup.
const fmtDate = (value?: string | null) => value
  ? new Date(`${value}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  : '—';

// AUDIT FIX (2026-09-02): printInvoice below builds the print document via
// raw template-literal HTML + win.document.write — every field interpolated
// into it (supplier name/address, item code/name/remarks, PO/vehicle/invoice
// numbers, notes) is staff-entered free text with no prior sanitization
// anywhere in the write path. Without escaping, a value like
// `<img src=x onerror=...>` in e.g. a supplier name or item remark would
// execute as real script in this same-origin iframe the moment anyone
// prints/reprints that invoice — a genuine stored-XSS path, not sandboxed by
// the iframe (same document, just off-screen). Escape every such field.
function escapeHtml(value: unknown): string {
  const s = value == null ? '' : String(value);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function printInvoice(invoice: StoreInvoice) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.left = '-10000px';
  frame.style.bottom = '0';
  frame.style.width = '1px';
  frame.style.height = '1px';
  frame.style.border = '0';
  frame.style.opacity = '0';
  frame.style.pointerEvents = 'none';
  document.body.appendChild(frame);

  const win = frame.contentWindow;
  if (!win) { frame.remove(); return; }
  let cleaned = false;
  const cleanup = () => { if (cleaned) return; cleaned = true; frame.remove(); };
  win.onafterprint = cleanup;
  window.setTimeout(cleanup, 60_000);

  const rows = invoice.lineItems.map((li, i) => `
    <tr>
      <td class="c">${i + 1}</td>
      <td>${escapeHtml(li.itemCode) || '—'}</td>
      <td class="desc">${escapeHtml(li.itemName)}</td>
      <td class="c">${escapeHtml(li.unit)}</td>
      <td class="r">${li.quantity}</td>
      <td class="r">${li.acceptedQty ?? li.quantity}</td>
      <td class="r">${li.rejectedQty ?? 0}</td>
      <td class="r">₹${Math.round(li.pricePerUnit)}</td>
      <td class="r">₹${Math.round(li.totalPrice)}</td>
      <td>${escapeHtml(li.remarks)}</td>
    </tr>
  `).join('');

  const statusColor = invoice.status === 'approved'
    ? '#16a34a' : invoice.status === 'rejected' ? '#dc2626' : '#d97706';
  const statusLabel = invoice.status === 'approved'
    ? 'Approved' : invoice.status === 'rejected' ? 'Rejected' : 'Pending Review';

  win.document.open();
  win.document.write(`
    <!DOCTYPE html><html><head>
    <title>${escapeHtml(invoice.invoiceNumber)}</title>
    <style>
      @page { size: auto; margin: 8mm; }
      @media print { html, body { height: auto !important; } }
      * { margin:0; padding:0; box-sizing:border-box; }
      html, body { width: fit-content; height: fit-content; }
      body { font-family:'Segoe UI',Arial,sans-serif; font-size:12px; color:#1a1a1a; padding:10px; width:190mm; }
      .title { text-align:center; font-size:17px; font-weight:800; letter-spacing:.04em; margin-bottom:10px; }
      .status { float:right; display:inline-block; padding:2px 9px; border-radius:100px; font-size:10px;
                font-weight:700; background:${statusColor}22; color:${statusColor}; border:1px solid ${statusColor}44; }
      .parties { display:flex; border:1px solid #ccc; margin-bottom:10px; }
      .parties > div { flex:1; padding:8px 10px; font-size:11.5px; line-height:1.5; }
      .parties > div:first-child { border-right:1px solid #ccc; }
      .parties b.lbl { display:block; font-size:9px; text-transform:uppercase; letter-spacing:.05em; color:#888; margin-bottom:3px; }
      .parties .name { font-weight:700; font-size:12.5px; }
      .meta { border:1px solid #ccc; border-top:none; margin-bottom:14px; }
      .meta-row { display:flex; border-top:1px solid #eee; }
      .meta-row:first-child { border-top:none; }
      .meta-cell { flex:1; display:flex; padding:5px 10px; font-size:11.5px; }
      .meta-cell:first-child { border-right:1px solid #eee; }
      .meta-cell b { font-weight:700; min-width:120px; display:inline-block; }
      table.items { width:100%; border-collapse:collapse; margin-bottom:22px; }
      table.items th { background:#f2f2f2; border:1px solid #ccc; padding:6px 7px; text-align:left; font-size:10px;
                        text-transform:uppercase; letter-spacing:.03em; }
      table.items td { border:1px solid #ccc; padding:6px 7px; font-size:11.5px; vertical-align:top; }
      table.items td.c, table.items th.c { text-align:center; }
      table.items td.r, table.items th.r { text-align:right; }
      table.items td.desc { font-weight:600; }
      .sign { display:flex; margin-top:38px; }
      .sign > div { flex:1; padding-top:8px; border-top:1px solid #333; margin-right:24px; font-size:11px; font-weight:700; }
      .sign > div:last-child { margin-right:0; }
      .notes { background:#f9fafb; border:1px solid #e5e7eb; border-radius:6px;
               padding:8px 12px; font-size:11.5px; color:#555; margin-bottom:12px; }
      .footer { margin-top:16px; padding-top:8px; border-top:1px solid #e5e7eb;
                font-size:9px; color:#aaa; text-align:center; }
    </style>
    </head><body>
    <div class="title">GOODS RECEIPT NOTE <span class="status">${statusLabel}</span></div>

    <div class="parties">
      <div>
        <b class="lbl">Consignee</b>
        <div class="name">VRSNB FOODS LLP</div>
        <div># 109/1C, Bagalure to Berigai Main Road,</div>
        <div>Berigai, Shoolagiri TK, Krishnagiri Dt - 635105</div>
      </div>
      <div>
        <b class="lbl">Supplier</b>
        <div class="name">${escapeHtml(invoice.supplierName)}</div>
        <div>${escapeHtml(invoice.supplierAddress)}</div>
      </div>
    </div>

    <div class="meta">
      <div class="meta-row">
        <div class="meta-cell"><b>GRN No.</b> ${escapeHtml(invoice.invoiceNumber)}</div>
        <div class="meta-cell"><b>GRN Date</b> ${fmtDate(invoice.createdAt.slice(0, 10))}</div>
      </div>
      <div class="meta-row">
        <div class="meta-cell"><b>Supplier Inv No.</b> ${escapeHtml(invoice.supplierInvoiceNumber) || '—'}</div>
        <div class="meta-cell"><b>Inv Date</b> ${fmtDate(invoice.supplierInvoiceDate)}</div>
      </div>
      <div class="meta-row">
        <div class="meta-cell"><b>Purchase Order No.</b> ${escapeHtml(invoice.poNumber) || '—'}</div>
        <div class="meta-cell"><b>PO Date</b> ${fmtDate(invoice.poDate)}</div>
      </div>
      <div class="meta-row">
        <div class="meta-cell"><b>Vehicle No.</b> ${escapeHtml(invoice.vehicleNumber) || '—'}</div>
        <div class="meta-cell"><b>Delivery Date</b> ${fmtDate(invoice.deliveryDate)}</div>
      </div>
    </div>

    <table class="items">
      <thead>
        <tr>
          <th class="c">Sl.No</th><th>Item Code</th><th>Material Description</th><th class="c">UOM</th>
          <th class="r">Recd. Qty</th><th class="r">Acc. Qty</th><th class="r">Rej. Qty</th><th class="r">Rate</th><th class="r">Amount</th><th>Remarks</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr><td colspan="8" class="r" style="font-weight:700; border-top:2px solid #999;">Grand Total</td><td class="r" style="font-weight:700; border-top:2px solid #999;">₹${Math.round(invoice.grandTotal)}</td><td style="border-top:2px solid #999;"></td></tr>
      </tfoot>
    </table>

    ${invoice.notes ? `<div class="notes"><b>Notes:</b> ${escapeHtml(invoice.notes)}</div>` : ''}
    ${invoice.reviewNote ? `<div class="notes" style="border-color:${statusColor}44;"><b>Admin Note:</b> ${escapeHtml(invoice.reviewNote)}</div>` : ''}

    <div class="sign">
      <div>Prepared By</div>
      <div>Checked By</div>
      <div>Approved By</div>
    </div>

    <div class="footer">
      Cafe Aadvikam · ${invoice.syncedToStock ? 'Stock Synced ✓' : 'Stock not synced'}
    </div>
    </body></html>
  `);
  win.document.close();
  setTimeout(() => { try { win.focus(); win.print(); } catch { cleanup(); } }, 300);
}

// ─── Invoice Card (list view) ─────────────────────────────────────────────────
function InvoiceCard({ invoice, onPrint, onEdit }: { invoice: StoreInvoice; onPrint: (inv: StoreInvoice) => void; onEdit?: (inv: StoreInvoice) => void }) {
  const [expanded, setExpanded] = useState(false);

  const statusMeta = {
    pending_review: { label: 'Pending Review', color: 'bg-amber-50 text-amber-700 border-amber-200', dot: 'bg-amber-500' },
    approved:       { label: 'Approved',       color: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
    rejected:       { label: 'Rejected',       color: 'bg-red-50 text-red-700 border-red-200', dot: 'bg-red-500' },
  }[invoice.status];

  return (
    <div className="rounded-2xl border border-border bg-card overflow-hidden">
      <button
        className="w-full px-4 py-3.5 flex items-center gap-3 text-left active:bg-muted/20"
        onClick={() => setExpanded(v => !v)}
      >
        <div className={cn(
          'size-9 rounded-xl flex items-center justify-center shrink-0',
          invoice.status === 'pending_review' ? 'bg-amber-50' : invoice.status === 'approved' ? 'bg-emerald-50' : 'bg-red-50'
        )}>
          <FileText className={cn('size-4', invoice.status === 'pending_review' ? 'text-amber-600' : invoice.status === 'approved' ? 'text-emerald-600' : 'text-red-600')} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-display font-bold text-sm text-foreground">{invoice.invoiceNumber}</span>
            <span className={cn('text-[9px] font-body font-bold px-2 py-0.5 rounded-full border flex items-center gap-1', statusMeta.color)}>
              <span className={cn('size-1.5 rounded-full', statusMeta.dot)} />
              {statusMeta.label}
            </span>
            {invoice.syncedToStock && (
              <span className="text-[9px] font-body font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                Stock Synced ✓
              </span>
            )}
            {invoice.editedAt && (
              <span className="text-[9px] font-body font-bold px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200 flex items-center gap-1">
                ✎ Edited {invoice.editCount && invoice.editCount > 1 ? `(×${invoice.editCount})` : ''}
              </span>
            )}
          </div>
          <p className="text-[11px] font-body text-muted-foreground mt-0.5 truncate">
            {invoice.supplierName} · ₹{Math.round(invoice.grandTotal)}
          </p>
        </div>
        {expanded ? <ChevronUp className="size-4 text-muted-foreground shrink-0" /> : <ChevronDown className="size-4 text-muted-foreground shrink-0" />}
      </button>

      {expanded && (
        <div className="border-t border-border/50 px-4 pb-4 pt-3 space-y-3">
          <div className="flex justify-between text-xs font-body text-muted-foreground">
            <span>Delivery: {new Date(invoice.deliveryDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
            <span>Created: {new Date(invoice.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</span>
          </div>

          <div className="rounded-xl border border-border overflow-hidden">
            <div className="grid grid-cols-12 gap-1 px-3 py-2 bg-muted/50 text-[9px] font-body font-bold text-muted-foreground uppercase">
              <span className="col-span-5">Item</span>
              <span className="col-span-3 text-right">Qty</span>
              <span className="col-span-2 text-right">Rate</span>
              <span className="col-span-2 text-right">Total</span>
            </div>
            {invoice.lineItems.map((li, i) => (
              <div key={i} className="grid grid-cols-12 gap-1 px-3 py-2 border-t border-border/50 text-xs font-body">
                <span className="col-span-5 font-semibold text-foreground truncate">{li.itemName}</span>
                <span className="col-span-3 text-right text-muted-foreground">{li.quantity} {li.unit}</span>
                <span className="col-span-2 text-right text-muted-foreground">₹{li.pricePerUnit}</span>
                <span className="col-span-2 text-right font-bold text-foreground">₹{Math.round(li.totalPrice)}</span>
              </div>
            ))}
            <div className="flex justify-between px-3 py-2.5 bg-primary/5 border-t border-primary/20">
              <span className="text-xs font-body font-bold text-foreground">Grand Total</span>
              <span className="text-sm font-display font-bold text-primary">₹{Math.round(invoice.grandTotal)}</span>
            </div>
          </div>

          {invoice.notes && (
            <p className="text-xs font-body text-muted-foreground bg-muted/40 rounded-xl px-3 py-2">
              <span className="font-bold text-foreground">Notes: </span>{invoice.notes}
            </p>
          )}
          {invoice.reviewNote && (
            <p className={cn('text-xs font-body rounded-xl px-3 py-2',
              invoice.status === 'approved' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
            )}>
              <span className="font-bold">Admin: </span>{invoice.reviewNote}
            </p>
          )}
          {invoice.editedAt && (
            <p className="text-[11px] font-body text-orange-600 bg-orange-50 border border-orange-200 rounded-xl px-3 py-2">
              ✎ Last edited {new Date(invoice.editedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
              {invoice.editCount && invoice.editCount > 1 && ` · ${invoice.editCount} edits total`}
            </p>
          )}

          <div className="flex gap-2">
            <button
              onClick={() => onPrint(invoice)}
              className="flex-1 h-10 rounded-xl border border-primary/30 bg-primary/5 text-primary text-sm font-body font-semibold flex items-center justify-center gap-2 active:scale-[0.98]"
            >
              <Printer className="size-4" /> Print
            </button>
            {
              // FIX (2026-09-01): the GRN redesign made Admin's review screen
              // pure read-only, so `status` never moves away from
              // 'pending_review' — this button used to be gated on that
              // alone, meaning a GRN stayed editable forever. The RPC now
              // enforces a real 48-hour window server-side; this mirrors it
              // client-side so the button simply isn't offered past that
              // point instead of a cashier hitting a surprise rejection.
              invoice.status === 'pending_review' && onEdit && (Date.now() - new Date(invoice.createdAt).getTime() < 48 * 60 * 60 * 1000) && (
                <button
                  onClick={() => onEdit(invoice)}
                  className="flex-1 h-10 rounded-xl border border-amber-300 bg-amber-50 text-amber-700 text-sm font-body font-semibold flex items-center justify-center gap-2 active:scale-[0.98]"
                >
                  ✎ Edit & Resubmit
                </button>
              )
            }
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Create / Edit Invoice ────────────────────────────────────────────────────
const INVOICE_UNIT_OPTIONS: { value: StockUnit; label: string }[] = [
  { value: 'kg', label: 'KG' },
  { value: 'ltr', label: 'Ltr' },
  { value: 'pcs', label: 'Pcs' },
  { value: 'nos', label: 'Nos' },
  { value: 'bunch', label: 'Bunch' },
];

interface InvoiceLineDraft {
  rowId: string;
  itemName: string;
  quantity: string;
  unit: StockUnit;
  pricePerUnit: string;
  // GRN receiving fields — itemCode is free text; acceptedQty/rejectedQty
  // default to "everything received was accepted" until the store person
  // marks some quantity as rejected (short delivery, damaged goods, etc).
  itemCode: string;
  acceptedQty: string;
  rejectedQty: string;
  remarks: string;
}

interface InvoiceItemSuggestion {
  name: string;
  unit: StockUnit;
  category: string;
  stockQuantity?: number;
}

function invoiceUnit(raw?: string): StockUnit {
  const unit = (raw ?? '').trim().toLowerCase();
  if (['l', 'lt', 'lts', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters'].includes(unit)) return 'ltr';
  if (['pc', 'pcs', 'piece', 'pieces', 'pkt', 'pkts', 'packet', 'packets'].includes(unit)) return 'pcs';
  if (['no', 'nos', 'number', 'numbers'].includes(unit)) return 'nos';
  if (['bunch', 'bunches'].includes(unit)) return 'bunch';
  return 'kg';
}

function createLineDraft(line?: InvoiceLineItem): InvoiceLineDraft {
  const quantity = line ? String(line.quantity) : '1';
  return {
    rowId: crypto.randomUUID(),
    itemName: line?.itemName ?? '',
    quantity,
    unit: invoiceUnit(line?.unit),
    pricePerUnit: line ? String(line.pricePerUnit) : '',
    itemCode: line?.itemCode ?? '',
    acceptedQty: line ? String(line.acceptedQty ?? line.quantity) : '',
    rejectedQty: line ? String(line.rejectedQty ?? 0) : '',
    remarks: line?.remarks ?? '',
  };
}

// Used when seeding an Invoice/GRN draft from a Purchase Order line. The PO
// now carries its own price/item code (2026-08-30) so those pre-fill here as
// a starting point — Store can still correct them against what actually
// arrived. Accept/reject-qty and remarks stay GRN-only concepts (nothing's
// been delivered yet at PO time), so those always start fresh here.
function createLineDraftFromPO(item: { itemName: string; quantity: number; unit: string; pricePerUnit?: number; itemCode?: string }): InvoiceLineDraft {
  return {
    rowId: crypto.randomUUID(),
    itemName: item.itemName,
    quantity: String(item.quantity),
    unit: invoiceUnit(item.unit),
    pricePerUnit: item.pricePerUnit ? String(item.pricePerUnit) : '',
    itemCode: item.itemCode ?? '',
    acceptedQty: String(item.quantity),
    rejectedQty: '0',
    remarks: '',
  };
}

function draftNumber(value: string): number {
  if (!value.trim()) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeItemName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function formatStockQuantity(value: number): string {
  return value.toLocaleString('en-IN', { maximumFractionDigits: 3 });
}

function InvoiceItemPicker({
  value,
  rowId,
  stockItems,
  selectedItemNames,
  onChange,
  onSelect,
}: {
  value: string;
  rowId: string;
  stockItems: ReturnType<typeof useStoreStockStore.getState>['items'];
  selectedItemNames: string[];
  onChange: (value: string) => void;
  onSelect: (suggestion: InvoiceItemSuggestion) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const suggestions = useMemo<InvoiceItemSuggestion[]>(() => {
    const query = normalizeItemName(value);
    const selected = new Set(selectedItemNames.map(normalizeItemName));
    const byName = new Map<string, InvoiceItemSuggestion>();

    for (const stockItem of stockItems) {
      const key = normalizeItemName(stockItem.name);
      if (query && !key.includes(query)) continue;
      byName.set(key, {
        name: stockItem.name,
        unit: invoiceUnit(stockItem.unit),
        category: 'Inventory',
        stockQuantity: stockItem.quantity,
      });
    }

    for (const masterItem of searchItems(value)) {
      const key = normalizeItemName(masterItem.item);
      if (!byName.has(key)) {
        byName.set(key, {
          name: masterItem.item,
          unit: invoiceUnit(masterItem.uom),
          category: masterItem.category || 'Item Master',
        });
      }
    }

    return Array.from(byName.values())
      .filter(item => !selected.has(normalizeItemName(item.name)) || normalizeItemName(item.name) === normalizeItemName(value))
      .slice(0, 16);
  }, [selectedItemNames, stockItems, value]);

  useEffect(() => {
    setActiveIndex(0);
  }, [value, suggestions.length]);

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <input
        id={`inv-item-${rowId}`}
        value={value}
        onChange={event => { onChange(event.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' && suggestions.length > 0) {
            event.preventDefault();
            setActiveIndex(index => Math.min(index + 1, suggestions.length - 1));
          } else if (event.key === 'ArrowUp' && suggestions.length > 0) {
            event.preventDefault();
            setActiveIndex(index => Math.max(index - 1, 0));
          } else if (event.key === 'Enter' && open && suggestions[activeIndex]) {
            event.preventDefault();
            onSelect(suggestions[activeIndex]);
            setOpen(false);
            requestAnimationFrame(() => document.getElementById(`inv-qty-${rowId}`)?.focus());
          } else if (event.key === 'Escape') {
            setOpen(false);
          }
        }}
        placeholder="Search item name…"
        autoComplete="off"
        className="h-10 w-full rounded-xl border border-border bg-background pl-9 pr-3 text-sm font-body focus:outline-none focus:ring-2 focus:ring-primary/30"
      />

      {open && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1.5 max-h-64 overflow-y-auto rounded-xl border border-border bg-background shadow-xl">
          {suggestions.length > 0 ? suggestions.map((item, index) => (
            <button
              type="button"
              key={normalizeItemName(item.name)}
              onMouseDown={event => event.preventDefault()}
              onClick={() => { onSelect(item); setOpen(false); requestAnimationFrame(() => document.getElementById(`inv-qty-${rowId}`)?.focus()); }}
              className={cn(
                'flex w-full items-center justify-between gap-3 border-b border-border/50 px-3 py-2.5 text-left last:border-0',
                activeIndex === index ? 'bg-primary/5' : 'hover:bg-muted/60',
              )}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-body font-semibold text-foreground">{item.name}</p>
                <p className="text-[10px] font-body text-muted-foreground">
                  {item.category}
                  {item.stockQuantity !== undefined ? ` · Stock ${formatStockQuantity(item.stockQuantity)} ${INVOICE_UNIT_OPTIONS.find(option => option.value === item.unit)?.label ?? item.unit}` : ' · Item master'}
                </p>
              </div>
              <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-[10px] font-body font-bold text-muted-foreground">
                {INVOICE_UNIT_OPTIONS.find(option => option.value === item.unit)?.label ?? item.unit}
              </span>
            </button>
          )) : (
            <div className="px-3 py-4 text-center text-xs font-body text-muted-foreground">
              No matching item found. The typed name can still be saved as a new inventory item.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// BUG FIX: supplier used to be a plain native <select> — no substring
// search (only first-letter typeahead), and there was no way to make Enter
// jump straight into item search since a native <select> doesn't expose a
// meaningful "confirm and move on" keystroke. Rebuilt as a searchable,
// keyboard-navigable combobox using the exact same pattern already proven
// for item search just above (InvoiceItemPicker) — type to filter, Arrow
// Up/Down to move through matches, Enter to select and jump focus straight
// into the first item's search box.
function SupplierPicker({
  value,
  supplierId,
  suppliers,
  onChange,
  onSelect,
  firstItemInputId,
}: {
  value: string;
  supplierId: string;
  suppliers: { id: string; businessName: string; contactName: string }[];
  onChange: (value: string) => void;
  onSelect: (supplier: { id: string; businessName: string; contactName: string }) => void;
  firstItemInputId: string;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const suggestions = useMemo(() => {
    const query = value.trim().toLowerCase();
    if (!query) return suppliers.slice(0, 20);
    return suppliers
      .filter(supplier => supplier.businessName.toLowerCase().includes(query) || supplier.contactName.toLowerCase().includes(query))
      .slice(0, 20);
  }, [value, suppliers]);

  useEffect(() => { setActiveIndex(0); }, [value, suggestions.length]);

  const selectSupplier = (supplier: { id: string; businessName: string; contactName: string }) => {
    onSelect(supplier);
    setOpen(false);
    requestAnimationFrame(() => document.getElementById(firstItemInputId)?.focus());
  };

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <input
        id="inv-supplier-search"
        value={value}
        onChange={event => { onChange(event.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' && suggestions.length > 0) {
            event.preventDefault();
            setActiveIndex(index => Math.min(index + 1, suggestions.length - 1));
          } else if (event.key === 'ArrowUp' && suggestions.length > 0) {
            event.preventDefault();
            setActiveIndex(index => Math.max(index - 1, 0));
          } else if (event.key === 'Enter' && open && suggestions[activeIndex]) {
            event.preventDefault();
            selectSupplier(suggestions[activeIndex]);
          } else if (event.key === 'Escape') {
            setOpen(false);
          }
        }}
        placeholder="Search supplier name…"
        autoComplete="off"
        className="h-11 w-full rounded-xl border border-border bg-background pl-9 pr-3 text-sm font-body focus:outline-none focus:ring-2 focus:ring-primary/30"
      />
      {open && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1.5 max-h-64 overflow-y-auto rounded-xl border border-border bg-background shadow-xl">
          {suggestions.length > 0 ? suggestions.map((supplier, index) => (
            <button
              type="button"
              key={supplier.id}
              onMouseDown={event => event.preventDefault()}
              onClick={() => selectSupplier(supplier)}
              className={cn(
                'flex w-full items-center justify-between gap-3 border-b border-border/50 px-3 py-2.5 text-left last:border-0',
                activeIndex === index ? 'bg-primary/5' : 'hover:bg-muted/60',
                supplierId === supplier.id && 'bg-primary/10',
              )}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-body font-semibold text-foreground">{supplier.businessName}</p>
                <p className="text-[10px] font-body text-muted-foreground">{supplier.contactName}</p>
              </div>
              {supplierId === supplier.id && <Check className="size-4 shrink-0 text-primary" />}
            </button>
          )) : (
            <div className="px-3 py-4 text-center text-xs font-body text-muted-foreground">No matching supplier found.</div>
          )}
        </div>
      )}
    </div>
  );
}

function InvoiceLineEditor({
  line,
  index,
  isLast,
  stockItems,
  selectedItemNames,
  errors,
  canRemove,
  onUpdate,
  onSelectItem,
  onRemove,
  onAddLine,
}: {
  line: InvoiceLineDraft;
  index: number;
  isLast: boolean;
  stockItems: ReturnType<typeof useStoreStockStore.getState>['items'];
  selectedItemNames: string[];
  errors: string[];
  canRemove: boolean;
  onUpdate: (patch: Partial<InvoiceLineDraft>) => void;
  onSelectItem: (suggestion: InvoiceItemSuggestion) => void;
  onRemove: () => void;
  onAddLine: () => void;
}) {
  const quantity = draftNumber(line.quantity);
  const rate = draftNumber(line.pricePerUnit);
  const total = Number((quantity * rate).toFixed(2));

  return (
    <div className={cn(
      'rounded-2xl border bg-card p-3 md:grid md:grid-cols-[minmax(230px,2.4fr)_minmax(90px,.7fr)_minmax(105px,.8fr)_minmax(110px,.85fr)_minmax(105px,.85fr)_40px] md:items-start md:gap-2 md:rounded-none md:border-x-0 md:border-t-0 md:p-2.5',
      errors.length > 0 ? 'border-red-300 bg-red-50/30' : 'border-border',
    )}>
      <div>
        <label className="mb-1 block text-[9px] font-body font-bold uppercase text-muted-foreground md:hidden">Item {index + 1}</label>
        <InvoiceItemPicker
          value={line.itemName}
          rowId={line.rowId}
          stockItems={stockItems}
          selectedItemNames={selectedItemNames}
          onChange={itemName => onUpdate({ itemName })}
          onSelect={onSelectItem}
        />
      </div>

      <div className="mt-2 md:mt-0">
        <label className="mb-1 block text-[9px] font-body font-bold uppercase text-muted-foreground md:hidden">Quantity</label>
        <input
          id={`inv-qty-${line.rowId}`}
          type="number"
          min="0"
          step="any"
          value={line.quantity}
          onChange={event => onUpdate({ quantity: event.target.value })}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              document.getElementById(`inv-unit-${line.rowId}`)?.focus();
            }
          }}
          placeholder="0"
          inputMode="decimal"
          className="h-10 w-full rounded-xl border border-border bg-background px-2 text-right text-sm font-body tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
        />
      </div>

      <div className="mt-2 md:mt-0">
        <label className="mb-1 block text-[9px] font-body font-bold uppercase text-muted-foreground md:hidden">Unit</label>
        <select
          id={`inv-unit-${line.rowId}`}
          value={line.unit}
          onChange={event => onUpdate({ unit: event.target.value as StockUnit })}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              document.getElementById(`inv-rate-${line.rowId}`)?.focus();
            }
          }}
          className="h-10 w-full rounded-xl border border-border bg-background px-2 text-sm font-body focus:outline-none focus:ring-2 focus:ring-primary/30"
        >
          {INVOICE_UNIT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>

      <div className="mt-2 md:mt-0">
        <label className="mb-1 block text-[9px] font-body font-bold uppercase text-muted-foreground md:hidden">Rate</label>
        <div className="relative">
          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-body text-muted-foreground">₹</span>
          <input
            id={`inv-rate-${line.rowId}`}
            type="number"
            min="0"
            step="any"
            value={line.pricePerUnit}
            onChange={event => onUpdate({ pricePerUnit: event.target.value })}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                if (isLast) {
                  onAddLine();
                } else {
                  requestAnimationFrame(() => document.getElementById(`inv-item-${index + 1}`)?.focus());
                }
              }
            }}
            placeholder="0.00"
            inputMode="decimal"
            className="h-10 w-full rounded-xl border border-border bg-background pl-6 pr-2 text-right text-sm font-body tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>
      </div>

      <div className="mt-2 flex h-10 items-center justify-between rounded-xl bg-primary/5 px-3 md:mt-0 md:justify-end">
        <span className="text-[9px] font-body font-bold uppercase text-muted-foreground md:hidden">Amount</span>
        <span className="text-sm font-body font-bold tabular-nums text-primary">₹{Math.round(total)}</span>
      </div>

      <div className="mt-2 flex justify-end md:mt-1">
        <button data-delete-confirmation="Are you sure you want to delete or remove this item? Choose Cancel to keep it."
          type="button"
          onClick={onRemove}
          disabled={!canRemove}
          className="flex size-9 items-center justify-center rounded-xl text-red-500 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-25"
          aria-label={`Remove item ${index + 1}`}
        >
          <Trash2 className="size-4" />
        </button>
      </div>

      {/* GRN receiving fields — Item Code, Accepted/Rejected Qty, Remarks.
          A second row under the main line so the primary item/qty/rate/amount
          grid above stays uncluttered. */}
      <div className="mt-2 grid grid-cols-2 gap-2 border-t border-dashed border-border/70 pt-2 md:col-span-6 md:mt-2 md:grid-cols-[minmax(120px,1fr)_minmax(90px,.7fr)_minmax(90px,.7fr)_minmax(160px,1.4fr)]">
        <div>
          <label className="mb-1 block text-[9px] font-body font-bold uppercase text-muted-foreground">Item Code</label>
          <input
            value={line.itemCode}
            onChange={event => onUpdate({ itemCode: event.target.value })}
            placeholder="Optional"
            className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs font-body focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>
        <div>
          <label className="mb-1 block text-[9px] font-body font-bold uppercase text-muted-foreground">Acc. Qty</label>
          <input
            type="number" min="0" step="any"
            value={line.acceptedQty}
            onChange={event => onUpdate({ acceptedQty: event.target.value })}
            placeholder={line.quantity || '0'}
            inputMode="decimal"
            className="h-9 w-full rounded-lg border border-border bg-background px-2 text-right text-xs font-body tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>
        <div>
          <label className="mb-1 block text-[9px] font-body font-bold uppercase text-muted-foreground">Rej. Qty</label>
          <input
            type="number" min="0" step="any"
            value={line.rejectedQty}
            onChange={event => onUpdate({ rejectedQty: event.target.value })}
            placeholder="0"
            inputMode="decimal"
            className="h-9 w-full rounded-lg border border-border bg-background px-2 text-right text-xs font-body tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>
        <div>
          <label className="mb-1 block text-[9px] font-body font-bold uppercase text-muted-foreground">Remarks</label>
          <input
            value={line.remarks}
            onChange={event => onUpdate({ remarks: event.target.value })}
            placeholder="e.g. 2 pcs damaged in transit"
            className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs font-body focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>
      </div>

      {errors.length > 0 && (
        <div className="mt-2 flex items-start gap-1.5 text-[11px] font-body text-red-700 md:col-span-6 md:mt-0">
          <AlertTriangle className="mt-0.5 size-3 shrink-0" />
          <span>{errors.join(' ')}</span>
        </div>
      )}
    </div>
  );
}

export interface SourcePurchaseOrder {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  lineItems: { itemName: string; quantity: number; unit: string; pricePerUnit?: number; itemCode?: string }[];
}

export function CreateInvoiceModal({
  onClose,
  onCreated,
  editingInvoice,
  sourcePO,
}: {
  onClose: () => void;
  onCreated: (invoiceNumber: string, mode: 'created' | 'updated') => void;
  editingInvoice?: StoreInvoice;
  // When set, this modal is in "convert an Owner-approved Purchase Order into
  // a GRN" mode: supplier is locked to the PO's supplier, items/quantities
  // are seeded from the PO (price/item code/accept-reject filled in here for
  // the first time), and saving calls convertPOToInvoice instead of
  // createInvoice.
  sourcePO?: SourcePurchaseOrder;
}) {
  const { suppliers, loaded: suppLoaded, load: loadSuppliers } = useSupplierStore();
  const { createInvoice, updateInvoice, convertPOToInvoice } = useInvoiceStore();
  const { items: stockItems, loaded: stockLoaded, load: loadStock } = useStoreStockStore();
  const { pushInvoicePending } = useNotificationStore();

  useEffect(() => { if (!suppLoaded) void loadSuppliers(); }, [suppLoaded, loadSuppliers]);
  useEffect(() => { if (!stockLoaded) void loadStock(); }, [stockLoaded, loadStock]);

  const [supplierId, setSupplierId] = useState(editingInvoice?.supplierId ?? sourcePO?.supplierId ?? '');
  const [supplierQuery, setSupplierQuery] = useState(editingInvoice?.supplierName ?? sourcePO?.supplierName ?? '');
  const [deliveryDate, setDeliveryDate] = useState(editingInvoice?.deliveryDate ?? businessDate());
  const [notes, setNotes] = useState(editingInvoice?.notes ?? '');
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState(editingInvoice?.supplierInvoiceNumber ?? '');
  const [supplierInvoiceDate, setSupplierInvoiceDate] = useState(editingInvoice?.supplierInvoiceDate ?? '');
  const [vehicleNumber, setVehicleNumber] = useState(editingInvoice?.vehicleNumber ?? '');
  const [lines, setLines] = useState<InvoiceLineDraft[]>(() => {
    const initialLines = editingInvoice?.lineItems.map(createLineDraft)
      ?? sourcePO?.lineItems.map(createLineDraftFromPO)
      ?? [createLineDraft()];
    return initialLines.length > 0 ? initialLines : [createLineDraft()];
  });
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false); // synchronous double-submit guard — see handleSave
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [lineErrors, setLineErrors] = useState<Record<string, string[]>>({});

  const selectedSupplier = suppliers.find(supplier => supplier.id === supplierId);
  const selectedItemNames = lines.map(line => line.itemName).filter(Boolean);
  const grandTotal = lines.reduce((sum, line) => sum + draftNumber(line.quantity) * draftNumber(line.pricePerUnit), 0);

  // FEATURE (2026-08-09 / #281): live preview of the same PO-vs-GRN
  // discrepancy check handleSave runs before saving — so Store sees what
  // will be flagged to Admin/Owner while they're still editing, not only
  // after the fact on a saved GRN they can no longer easily change.
  const poDiscrepancyPreview = useMemo(() => {
    if (!sourcePO) return [];
    const poByItem = new Map(sourcePO.lineItems.map(li => [normalizeItemName(li.itemName), li]));
    const grnByItem = new Map<string, { itemName: string; quantity: number; unit: string }>();
    for (const line of lines) {
      const itemName = line.itemName.trim();
      if (!itemName) continue;
      const qty = draftNumber(line.quantity);
      grnByItem.set(normalizeItemName(itemName), { itemName, quantity: qty, unit: line.unit });
    }
    const out: string[] = [];
    for (const [key, po] of poByItem) {
      const grn = grnByItem.get(key);
      if (!grn) { out.push(`${po.itemName}: ordered ${po.quantity} ${po.unit}, not on this GRN`); continue; }
      if (Math.abs(grn.quantity - po.quantity) > 0.001) {
        out.push(`${po.itemName}: ordered ${po.quantity} ${po.unit}, now ${grn.quantity} ${grn.unit}`);
      }
    }
    for (const [key, grn] of grnByItem) {
      if (!poByItem.has(key)) out.push(`${grn.itemName}: ${grn.quantity} ${grn.unit} — not on the original PO`);
    }
    return out;
  }, [sourcePO, lines]);

  const today = businessDate();
  const oldestDeliveryDate = useMemo(() => {
    const date = new Date(`${today}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - 4);
    return date.toISOString().slice(0, 10);
  }, [today]);
  const minimumDate = editingInvoice && editingInvoice.deliveryDate < oldestDeliveryDate
    ? editingInvoice.deliveryDate : oldestDeliveryDate;

  const updateLine = (rowId: string, patch: Partial<InvoiceLineDraft>) => {
    setLines(current => current.map(line => line.rowId === rowId ? { ...line, ...patch } : line));
    setLineErrors(current => {
      if (!current[rowId]) return current;
      const next = { ...current };
      delete next[rowId];
      return next;
    });
    setError('');
  };

  const selectItem = (rowId: string, suggestion: InvoiceItemSuggestion) => {
    const currentLine = lines.find(line => line.rowId === rowId);
    const duplicate = lines.find(line => line.rowId !== rowId && normalizeItemName(line.itemName) === normalizeItemName(suggestion.name));

    if (duplicate && currentLine) {
      const mergedQuantity = draftNumber(duplicate.quantity) + Math.max(1, draftNumber(currentLine.quantity));
      setLines(current => current
        .filter(line => line.rowId !== rowId)
        .map(line => line.rowId === duplicate.rowId ? { ...line, quantity: String(mergedQuantity) } : line));
      setInfo(`${suggestion.name} was already added. Its quantity has been increased instead of creating a duplicate row.`);
      return;
    }

    updateLine(rowId, { itemName: suggestion.name, unit: suggestion.unit });
    setInfo('');
  };

  const addLine = () => {
    setLines(current => {
      const next = [...current, createLineDraft()];
      requestAnimationFrame(() => document.getElementById(`inv-item-${next[next.length - 1].rowId}`)?.focus());
      return next;
    });
    setInfo('');
  };

  const removeLine = (rowId: string) => {
    setLines(current => current.length > 1 ? current.filter(line => line.rowId !== rowId) : current);
    setLineErrors(current => {
      const next = { ...current };
      delete next[rowId];
      return next;
    });
  };

  const validate = (): InvoiceLineItem[] | null => {
    setError('');
    setInfo('');
    const nextLineErrors: Record<string, string[]> = {};
    const seenNames = new Set<string>();
    const normalizedLines: InvoiceLineItem[] = [];

    for (const line of lines) {
      const errors: string[] = [];
      const itemName = line.itemName.trim();
      const quantity = Number(line.quantity);
      const pricePerUnit = Number(line.pricePerUnit || '0');
      const key = normalizeItemName(itemName);
      const acceptedQty = line.acceptedQty.trim() === '' ? quantity : Number(line.acceptedQty);
      const rejectedQty = line.rejectedQty.trim() === '' ? 0 : Number(line.rejectedQty);

      if (!itemName) errors.push('Select or enter an item name.');
      if (!Number.isFinite(quantity) || quantity <= 0) errors.push('Quantity must be greater than zero.');
      if (!Number.isFinite(pricePerUnit) || pricePerUnit < 0) errors.push('Rate cannot be negative.');
      if (itemName && seenNames.has(key)) errors.push('This item is already present in another row.');
      if (itemName) seenNames.add(key);
      if (!Number.isFinite(acceptedQty) || acceptedQty < 0) errors.push('Accepted quantity cannot be negative.');
      if (!Number.isFinite(rejectedQty) || rejectedQty < 0) errors.push('Rejected quantity cannot be negative.');
      if (Number.isFinite(quantity) && Number.isFinite(acceptedQty) && Number.isFinite(rejectedQty) && acceptedQty + rejectedQty > quantity + 0.001) {
        errors.push('Accepted + Rejected quantity cannot exceed the received quantity.');
      }
      // AUDIT FIX (2026-09-02): Quantity/Accepted/Rejected inputs use
      // step="any" with no unit-aware rounding — a pcs/nos item could be
      // saved with a fractional quantity, which create_store_invoice_secure/
      // update_store_invoice_secure then apply directly to real inventory
      // as a fractional delta (the same "pcs decimal ledger drift" bug
      // class fixed via sanitizeQtyForUnit elsewhere in this codebase).
      if ((line.unit === 'pcs' || line.unit === 'nos')) {
        if (Number.isFinite(quantity) && !Number.isInteger(quantity)) errors.push('Quantity must be a whole number for a pcs/nos item.');
        if (Number.isFinite(acceptedQty) && !Number.isInteger(acceptedQty)) errors.push('Accepted quantity must be a whole number for a pcs/nos item.');
        if (Number.isFinite(rejectedQty) && !Number.isInteger(rejectedQty)) errors.push('Rejected quantity must be a whole number for a pcs/nos item.');
      }

      if (errors.length > 0) nextLineErrors[line.rowId] = errors;
      normalizedLines.push({
        itemName,
        quantity: Number.isFinite(quantity) ? quantity : 0,
        unit: line.unit,
        pricePerUnit: Number.isFinite(pricePerUnit) ? pricePerUnit : 0,
        totalPrice: Number(((Number.isFinite(quantity) ? quantity : 0) * (Number.isFinite(pricePerUnit) ? pricePerUnit : 0)).toFixed(2)),
        itemCode: line.itemCode.trim() || undefined,
        acceptedQty: Number.isFinite(acceptedQty) ? acceptedQty : 0,
        rejectedQty: Number.isFinite(rejectedQty) ? rejectedQty : 0,
        remarks: line.remarks.trim() || undefined,
      });
    }

    setLineErrors(nextLineErrors);
    if (!supplierId) { setError('Select a supplier before saving the invoice.'); return null; }
    if (!deliveryDate) { setError('Select a delivery date.'); return null; }
    const originalOldDate = Boolean(editingInvoice && deliveryDate === editingInvoice.deliveryDate);
    if (deliveryDate > today) { setError('Delivery date cannot be in the future.'); return null; }
    if (deliveryDate < oldestDeliveryDate && !originalOldDate) {
      setError('Choose today or one of the previous four days (IST).');
      return null;
    }
    if (Object.keys(nextLineErrors).length > 0) { setError('Correct the highlighted invoice items before saving.'); return null; }
    return normalizedLines;
  };


  const handleSave = async () => {
    // AUDIT FIX (2026-09-03): `saving` is a useState flag, which only blocks a
    // second click after React commits the re-render that disables the Save
    // button — not guaranteed to beat a fast double-click/double-tap. This is
    // an invoice-number-generating, stock-syncing write (create_store_invoice_secure
    // / convert_store_purchase_order_to_invoice_secure), exactly the
    // highest-risk kind of flow for this bug class elsewhere in the
    // codebase — a double-fire here would create two GRNs and sync stock
    // twice for the same delivery. Guard synchronously with a ref, set
    // before any `await`, reset in `finally`.
    if (saving || savingRef.current) return;
    savingRef.current = true;
    const invoiceLines = validate();
    if (!invoiceLines) { savingRef.current = false; return; }

    const supplier = suppliers.find(item => item.id === supplierId);
    if (!supplier) { savingRef.current = false; setError('The selected supplier is no longer available. Refresh and select it again.'); return; }

    setSaving(true);
    setError('');
    const normalizedNotes = notes.trim();
    const normalizedGrandTotal = Number(invoiceLines.reduce((sum, line) => sum + line.totalPrice, 0).toFixed(2));

    // OFFLINE FIX (2026-10-01): "make Store/Bakery GRN work offline" — only
    // the plain new-GRN case below queues for real. Editing an existing
    // invoice and converting a purchase order into one both need this
    // modal's already-loaded server state (editingInvoice/sourcePO) to still
    // be correct by the time it eventually replays, which this modal can't
    // promise once it's long closed — blocked here with a clear message
    // instead of silently queuing something that might apply against stale
    // data later.
    if (!navigator.onLine && (editingInvoice || sourcePO)) {
      setError(editingInvoice
        ? 'No internet connection — editing an existing GRN needs a live connection. Try again once reconnected.'
        : 'No internet connection — converting a purchase order into a GRN needs a live connection. Try again once reconnected.');
      setSaving(false);
      savingRef.current = false;
      return;
    }
    if (!navigator.onLine) {
      try {
        await queueStoreCreateInvoice({
          supplierId,
          supplierName: supplier.businessName,
          deliveryDate,
          lineItems: invoiceLines,
          grandTotal: normalizedGrandTotal,
          notes: normalizedNotes,
          syncedToStock: false,
          supplierInvoiceNumber: supplierInvoiceNumber.trim() || undefined,
          supplierInvoiceDate: supplierInvoiceDate || undefined,
          vehicleNumber: vehicleNumber.trim() || undefined,
        });
        setInfo('No internet connection — this GRN is saved on this device and will sync with a real GRN number automatically once reconnected. Check the offline banner at the top of the screen for sync status.');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to queue this GRN.');
      } finally {
        setSaving(false);
        savingRef.current = false;
      }
      return;
    }

    try {
      if (editingInvoice) {
        const updateError = await updateInvoice(editingInvoice.id, {
          supplierId,
          supplierName: supplier.businessName,
          deliveryDate,
          lineItems: invoiceLines,
          grandTotal: normalizedGrandTotal,
          notes: normalizedNotes,
          syncedToStock: editingInvoice.syncedToStock,
          supplierInvoiceNumber: supplierInvoiceNumber.trim() || undefined,
          supplierInvoiceDate: supplierInvoiceDate || undefined,
          vehicleNumber: vehicleNumber.trim() || undefined,
        });
        if (updateError) { setError(updateError); return; }

        await loadStock();
        try {
          await pushInvoicePending(editingInvoice.id, editingInvoice.invoiceNumber, supplier.businessName, normalizedGrandTotal);
        } catch (notificationError) {
          console.warn('[InvoiceTab] Invoice updated, but the Admin notification refresh failed.', notificationError);
        }
        onCreated(editingInvoice.invoiceNumber, 'updated');
        onClose();
        return;
      }

      if (sourcePO) {
        // FEATURE (2026-08-09 / #281): "flag discrepancies to Admin/Owner" —
        // Store can freely change quantities/add items while converting a PO
        // to a GRN (that's the whole point of the conversion step), but any
        // difference from what was originally approved should never be
        // silent. Compare the PO's requested lines against what's actually
        // being received here and, if anything changed, prepend a clearly
        // marked note — this reuses the existing `notes` field, which Admin
        // already sees on every GRN review card and which prints on the GRN
        // itself, and Owner sees via the "Store invoices pending review"
        // alert + PO Approvals tab (same store_invoices.notes column).
        const poQtyByItem = new Map(sourcePO.lineItems.map(li => [normalizeItemName(li.itemName), li]));
        const grnQtyByItem = new Map(invoiceLines.map(li => [normalizeItemName(li.itemName), li]));
        const discrepancyLines: string[] = [];
        for (const [key, po] of poQtyByItem) {
          const grn = grnQtyByItem.get(key);
          if (!grn) { discrepancyLines.push(`${po.itemName}: ordered ${po.quantity} ${po.unit}, not received`); continue; }
          if (Math.abs(grn.quantity - po.quantity) > 0.001) {
            discrepancyLines.push(`${po.itemName}: ordered ${po.quantity} ${po.unit}, received ${grn.quantity} ${grn.unit}`);
          }
        }
        for (const [key, grn] of grnQtyByItem) {
          if (!poQtyByItem.has(key)) discrepancyLines.push(`${grn.itemName}: ${grn.quantity} ${grn.unit} received but not on the original PO`);
        }
        const discrepancyNote = discrepancyLines.length > 0 ? `⚠ PO DISCREPANCY vs ${sourcePO.poNumber}: ${discrepancyLines.join('; ')}` : '';
        const notesWithDiscrepancy = [discrepancyNote, normalizedNotes].filter(Boolean).join(discrepancyNote && normalizedNotes ? ' — ' : '');

        const convertResult = await convertPOToInvoice(sourcePO.id, {
          deliveryDate,
          lineItems: invoiceLines,
          grandTotal: normalizedGrandTotal,
          notes: notesWithDiscrepancy,
          supplierInvoiceNumber: supplierInvoiceNumber.trim() || undefined,
          supplierInvoiceDate: supplierInvoiceDate || undefined,
          vehicleNumber: vehicleNumber.trim() || undefined,
        });

        if (!convertResult.invoice) {
          setError(convertResult.error ?? 'Failed to convert this purchase order. Please try again.');
          return;
        }

        await loadStock();
        try {
          await pushInvoicePending(convertResult.invoice.id, convertResult.invoice.invoiceNumber, supplier.businessName, normalizedGrandTotal);
        } catch (notificationError) {
          console.warn('[InvoiceTab] PO converted, but the Admin notification refresh failed.', notificationError);
        }
        onCreated(convertResult.invoice.invoiceNumber, 'created');
        onClose();
        return;
      }

      const createResult = await createInvoice({
        supplierId,
        supplierName: supplier.businessName,
        deliveryDate,
        lineItems: invoiceLines,
        grandTotal: normalizedGrandTotal,
        notes: normalizedNotes,
        syncedToStock: false,
        supplierInvoiceNumber: supplierInvoiceNumber.trim() || undefined,
        supplierInvoiceDate: supplierInvoiceDate || undefined,
        vehicleNumber: vehicleNumber.trim() || undefined,
      });

      if (!createResult.invoice) {
        setError(createResult.error ?? 'Failed to save the invoice. Please try again.');
        return;
      }

      if (!createResult.invoice.syncedToStock) {
        setError('The invoice was not synchronized to inventory. Apply the latest database migration and retry.');
        return;
      }

      await loadStock();

      try {
        await pushInvoicePending(createResult.invoice.id, createResult.invoice.invoiceNumber, supplier.businessName, normalizedGrandTotal);
      } catch (notificationError) {
        console.warn('[InvoiceTab] Invoice created, but the Admin notification refresh failed.', notificationError);
      }
      onCreated(createResult.invoice.invoiceNumber, 'created');
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save the invoice. Please try again.');
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60 md:items-center md:justify-center md:p-4" onClick={() => { if (!saving) onClose(); }}>
      <div
        className="max-h-[94vh] w-full overflow-y-auto rounded-t-3xl bg-background md:max-w-6xl md:rounded-3xl"
        onClick={event => event.stopPropagation()}
      >
        {/* PERF FIX: sticky bar visible for the whole invoice session — dropped
            backdrop-blur (expensive on the branch terminals' old GPUs). */}
        <div className="sticky top-0 z-20 border-b border-border bg-background/95 px-4 py-4 md:px-6">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border md:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-bold text-foreground md:text-xl">{editingInvoice ? `Edit ${editingInvoice.invoiceNumber}` : sourcePO ? `Convert ${sourcePO.poNumber} to GRN` : 'New GRN'}</h3>
              <p className="text-[11px] font-body text-muted-foreground">
                {editingInvoice ? 'Changes update the pending GRN and adjust inventory only by the quantity difference.' : sourcePO ? 'Add pricing and receiving detail, then send this GRN to Admin.' : 'Add supplier delivery items, update inventory and send the GRN to Admin.'}
              </p>
            </div>
            <button type="button" onClick={onClose} disabled={saving} className="flex size-9 shrink-0 items-center justify-center rounded-xl hover:bg-muted disabled:opacity-50">
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="space-y-5 px-4 py-5 md:px-6">
          {sourcePO && (
            <div className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2.5 text-xs font-body text-primary">
              <CheckCircle2 className="size-3.5 shrink-0" />
              <span>Converting Owner-approved <strong>{sourcePO.poNumber}</strong> — supplier is locked to this purchase order.</span>
            </div>
          )}
          {sourcePO && poDiscrepancyPreview.length > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-body text-amber-800">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <div>
                <p className="font-bold">Differs from the approved PO — this will be flagged to Admin &amp; Owner on save:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {poDiscrepancyPreview.map((line, i) => <li key={i}>{line}</li>)}
                </ul>
              </div>
            </div>
          )}
          <section className="rounded-2xl border border-border bg-card p-4">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h4 className="text-sm font-body font-bold text-foreground">GRN details</h4>
                <p className="text-[10px] font-body text-muted-foreground">Choose the supplier and delivery date first.</p>
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-[10px] font-body font-bold uppercase text-muted-foreground">Supplier *</label>
                {sourcePO ? (
                  <p className="flex h-11 items-center gap-1.5 rounded-xl border border-border bg-muted/40 px-3 text-sm font-body font-semibold text-foreground">
                    <Check className="size-3.5 text-primary" /> {sourcePO.supplierName}
                  </p>
                ) : (
                  <>
                    <SupplierPicker
                      value={supplierQuery}
                      supplierId={supplierId}
                      suppliers={suppliers}
                      onChange={value => { setSupplierQuery(value); if (!value) setSupplierId(''); }}
                      onSelect={supplier => { setSupplierId(supplier.id); setSupplierQuery(supplier.businessName); setError(''); }}
                      firstItemInputId={`inv-item-${lines[0]?.rowId}`}
                    />
                    {supplierId && selectedSupplier && (
                      <p className="mt-1 flex items-center gap-1 text-[10px] font-body text-primary"><Check className="size-3" /> {selectedSupplier.businessName}</p>
                    )}
                  </>
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-[10px] font-body font-bold uppercase text-muted-foreground">Delivery Date *</label>
                <input
                  type="date"
                  value={deliveryDate}
                  min={minimumDate}
                  max={today}
                  onChange={event => { setDeliveryDate(event.target.value); setError(''); }}
                  className="h-11 w-full rounded-xl border border-border bg-background px-3 text-sm font-body focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <p className="mt-1 text-[10px] font-body text-muted-foreground">Choose today or one of the previous four days (IST).</p>
              </div>

              <div>
                <label className="mb-1.5 block text-[10px] font-body font-bold uppercase text-muted-foreground">Supplier Invoice No.</label>
                <input
                  value={supplierInvoiceNumber}
                  onChange={event => { setSupplierInvoiceNumber(event.target.value); setError(''); }}
                  placeholder="As printed on the supplier's bill"
                  className="h-11 w-full rounded-xl border border-border bg-background px-3 text-sm font-body focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[10px] font-body font-bold uppercase text-muted-foreground">Supplier Invoice Date</label>
                <input
                  type="date"
                  value={supplierInvoiceDate}
                  max={today}
                  onChange={event => { setSupplierInvoiceDate(event.target.value); setError(''); }}
                  className="h-11 w-full rounded-xl border border-border bg-background px-3 text-sm font-body focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[10px] font-body font-bold uppercase text-muted-foreground">Vehicle No.</label>
                <input
                  value={vehicleNumber}
                  onChange={event => { setVehicleNumber(event.target.value); setError(''); }}
                  placeholder="e.g. TN 34 AB 1234"
                  className="h-11 w-full rounded-xl border border-border bg-background px-3 text-sm font-body focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              {sourcePO && (
                <div>
                  <label className="mb-1.5 block text-[10px] font-body font-bold uppercase text-muted-foreground">Purchase Order No.</label>
                  <p className="flex h-11 items-center rounded-xl border border-border bg-muted/40 px-3 text-sm font-body font-semibold text-foreground">{sourcePO.poNumber}</p>
                </div>
              )}
            </div>
          </section>

          <section className="overflow-visible rounded-2xl border border-border bg-card">
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div>
                <h4 className="text-sm font-body font-bold text-foreground">Items delivered</h4>
                <p className="text-[10px] font-body text-muted-foreground">Search inventory or the item master. Unit is filled automatically.</p>
              </div>
              <button
                type="button"
                onClick={addLine}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-primary/25 bg-primary/5 px-3 text-xs font-body font-bold text-primary hover:bg-primary/10"
              >
                <Plus className="size-3.5" /> Add Item
              </button>
            </div>

            <div className="hidden grid-cols-[minmax(230px,2.4fr)_minmax(90px,.7fr)_minmax(105px,.8fr)_minmax(110px,.85fr)_minmax(105px,.85fr)_40px] gap-2 border-b border-border bg-muted/40 px-3 py-2 text-[9px] font-body font-bold uppercase text-muted-foreground md:grid">
              <span>Item</span><span className="text-right">Quantity</span><span>Unit</span><span className="text-right">Rate</span><span className="text-right">Amount</span><span />
            </div>

            <div className="space-y-3 p-3 md:space-y-0 md:p-0">
              {lines.map((line, index) => (
                <InvoiceLineEditor
                  key={line.rowId}
                  line={line}
                  index={index}
                  isLast={index === lines.length - 1}
                  stockItems={stockItems}
                  selectedItemNames={selectedItemNames.filter(name => normalizeItemName(name) !== normalizeItemName(line.itemName))}
                  errors={lineErrors[line.rowId] ?? []}
                  canRemove={lines.length > 1}
                  onUpdate={patch => updateLine(line.rowId, patch)}
                  onSelectItem={suggestion => selectItem(line.rowId, suggestion)}
                  onRemove={() => removeLine(line.rowId)}
                  onAddLine={addLine}
                />
              ))}
            </div>
          </section>

          {info && (
            <div className="flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs font-body text-blue-700">
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" /><span>{info}</span>
            </div>
          )}

          <section className="grid gap-4 md:grid-cols-[1fr_280px]">
            <div>
              <label className="mb-1.5 block text-[10px] font-body font-bold uppercase text-muted-foreground">Notes (optional)</label>
              <textarea
                value={notes}
                onChange={event => { setNotes(event.target.value); setError(''); }}
                placeholder="Remarks about this delivery…"
                rows={3}
                maxLength={1000}
                className="w-full resize-none rounded-xl border border-border bg-background px-3 py-2.5 text-sm font-body focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              <p className="mt-1 text-right text-[9px] font-body text-muted-foreground">{notes.length}/1000</p>
            </div>

            <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-sm font-body font-bold text-foreground"><IndianRupee className="size-4 text-primary" /> Grand Total</span>
                <span className="font-display text-2xl font-bold tabular-nums text-primary">₹{Math.round(grandTotal)}</span>
              </div>
              <div className="mt-3 flex items-start gap-2 border-t border-primary/15 pt-3 text-[11px] font-body text-blue-700">
                <Package className="mt-0.5 size-3.5 shrink-0" />
                <span>{editingInvoice ? 'Inventory will be changed only by the difference between the original and edited quantities.' : 'Inventory is synchronized with this GRN when it is saved.'}</span>
              </div>
            </div>
          </section>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-3 text-xs font-body text-red-700">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" /><span>{error}</span>
            </div>
          )}
        </div>

        <div className="sticky bottom-0 z-20 border-t border-border bg-background/95 px-4 py-4 md:px-6">
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={onClose} disabled={saving} className="h-11 rounded-xl border border-border px-5 text-sm font-body font-semibold text-foreground hover:bg-muted disabled:opacity-50">Cancel</button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="flex h-11 min-w-52 items-center justify-center gap-2 rounded-xl cafe-gradient px-5 text-sm font-body font-bold text-primary-foreground disabled:opacity-50 active:scale-[0.99]"
            >
              {saving ? <><Loader2 className="size-4 animate-spin" /> Saving safely…</> : editingInvoice ? <><Send className="size-4" /> Update & Resubmit</> : sourcePO ? <><Send className="size-4" /> Convert & Send to Admin</> : <><Send className="size-4" /> Save & Send to Admin</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Success Toast ────────────────────────────────────────────────────────────
function SuccessToast({ invoiceNumber, mode, onClose }: { invoiceNumber: string; mode: 'created' | 'updated'; onClose: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onClose, 5000);
    return () => clearTimeout(timer);
  }, [onClose]);
  return (
    <div className="fixed bottom-32 left-4 right-4 z-50 flex items-center gap-3 rounded-2xl bg-emerald-600 px-4 py-3 text-white shadow-xl md:left-auto md:right-6 md:w-[380px]">
      <CheckCircle2 className="size-5 shrink-0" />
      <div className="flex-1">
        <p className="text-sm font-body font-bold">{invoiceNumber} {mode === 'created' ? 'created' : 'updated'} successfully</p>
        <p className="text-xs font-body opacity-80">Inventory synchronized · Sent to Admin for review</p>
      </div>
      <button type="button" onClick={onClose}><X className="size-4 opacity-70" /></button>
    </div>
  );
}

// ─── Main Invoice Tab ─────────────────────────────────────────────────────────
export default function InvoiceTab() {
  const { invoices, loaded, loading, load, deleteInvoice } = useInvoiceStore();
  const [showCreate, setShowCreate] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<StoreInvoice | null>(null);
  const [search, setSearch]         = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'pending_review' | 'approved' | 'rejected'>('all');
  const [toast, setToast] = useState<{ invoiceNumber: string; mode: 'created' | 'updated' } | null>(null);

  useEffect(() => { if (!loaded) void load(); }, [loaded, load]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return invoices.filter(inv => {
      if (filterStatus !== 'all' && inv.status !== filterStatus) return false;
      if (q && !inv.invoiceNumber.toLowerCase().includes(q) && !inv.supplierName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [invoices, search, filterStatus]);

  const pending  = invoices.filter(i => i.status === 'pending_review').length;
  const approved = invoices.filter(i => i.status === 'approved').length;
  const total    = invoices.reduce((s, i) => s + i.grandTotal, 0);

  return (
    <div className="space-y-3">
      {/* Stats row */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: 'Pending',  value: pending,  color: pending > 0 ? 'text-amber-600' : 'text-muted-foreground', bg: pending > 0 ? 'bg-amber-50 border-amber-200' : '' },
          { label: 'Approved', value: approved, color: 'text-emerald-600', bg: '' },
          { label: 'Total ₹',  value: `₹${(total / 1000).toFixed(1)}k`, color: 'text-primary', bg: '' },
        ].map(s => (
          <div key={s.label} className={cn('bg-card border border-border rounded-xl p-2.5 text-center', s.bg)}>
            <p className={cn('font-display text-lg font-bold', s.color)}>{s.value}</p>
            <p className="text-[9px] font-body text-muted-foreground uppercase font-semibold mt-0.5">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Search + New */}
      <div className="flex gap-2">
        <div className="flex-1 relative">
          <Search className="size-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search GRNs…"
            className="w-full h-10 pl-9 pr-3 rounded-xl border border-border bg-background text-sm font-body focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="h-10 px-3 rounded-xl cafe-gradient text-primary-foreground text-xs font-body font-bold flex items-center gap-1.5 active:scale-95"
        >
          <Plus className="size-3.5" /> New
        </button>
      </div>

      {/* Status filter pills */}
      <div className="flex gap-1.5 overflow-x-auto pb-0.5">
        {([
          { id: 'all',            label: 'All' },
          { id: 'pending_review', label: '⏳ Pending' },
          { id: 'approved',       label: '✓ Approved' },
          { id: 'rejected',       label: '✗ Rejected' },
        ] as const).map(f => (
          <button
            key={f.id}
            onClick={() => setFilterStatus(f.id)}
            className={cn(
              'shrink-0 text-[11px] font-body font-semibold px-3 py-1.5 rounded-full border transition-all',
              filterStatus === f.id
                ? 'bg-primary text-primary-foreground border-primary'
                : 'border-border text-muted-foreground hover:border-primary/40'
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* List */}
      {loading && !loaded ? (
        <div className="flex justify-center py-12"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center py-16 gap-3 text-muted-foreground">
          <FileText className="size-10 opacity-20" />
          <p className="text-sm font-body">
            {invoices.length === 0 ? 'No GRNs yet — tap New to create one' : 'No matches'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map(inv => (
            <InvoiceCard key={inv.id} invoice={inv} onPrint={printInvoice} onEdit={setEditingInvoice} />
          ))}
        </div>
      )}

      {showCreate && (
        <CreateInvoiceModal
          onClose={() => setShowCreate(false)}
          onCreated={(invoiceNumber, mode) => { setToast({ invoiceNumber, mode }); void load(); }}
        />
      )}

      {editingInvoice && (
        <CreateInvoiceModal
          editingInvoice={editingInvoice}
          onClose={() => setEditingInvoice(null)}
          onCreated={(invoiceNumber, mode) => { setToast({ invoiceNumber, mode }); setEditingInvoice(null); void load(); }}
        />
      )}

      {toast && <SuccessToast invoiceNumber={toast.invoiceNumber} mode={toast.mode} onClose={() => setToast(null)} />}
    </div>
  );
}
