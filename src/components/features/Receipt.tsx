import { useRef } from 'react';
import { savedCafeGst } from '@/lib/cafeGst';
import { X, Printer } from 'lucide-react';
import { formatTime } from '@/lib/utils';
import type { Order } from '@/types';

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Cash', upi: 'Paid via UPI', card: 'Card', part_payment: 'Split Payment', unpaid: 'Unpaid',
};

// Actual cafe details matching the physical receipt
const CAFE = {
  name: 'Café Aadvikam',
  address: '#109/1C, Hosur main Road, Berigai,\nSoolagiri TK, Krishnagiri DT,\nTamilnadu 635105',
  gst: '33AAZFV1266C1ZZ',
  fssai: '12425011000098',
};

function fmt(n: number) { return n.toFixed(2); }
// AUDIT FIX (2026-09-05): "the payment should be round off there should not
// be any decimal points" — applies to the actual amounts charged (item
// price/amount, Grand Total, Discount, payment split). Sub Total/CGST/SGST
// above keep `fmt`'s 2-decimal precision since those are the GST-compliance
// breakdown for this GST-registered receipt.
function rupee(n: number) { return String(Math.round(n)); }

const receiptStyles = `
.cafe-receipt {
  box-sizing: border-box; width: 100%; container-type: inline-size; padding: 16px 15px; color: #111827;
  background: white; font: 12px/1.4 'Courier New', monospace; overflow-wrap: anywhere;
}
.cafe-receipt p { margin: 0; }
.cafe-receipt .receipt-heading { margin-bottom: 8px; text-align: center; font-weight: bold; }
.cafe-receipt .receipt-title { font-size: 14px; }
.cafe-receipt .receipt-address { margin-top: 2px; white-space: pre-line; font-size: 10px; font-weight: normal; line-height: 1.25; }
.cafe-receipt .receipt-rule { margin: 7px 0; border-top: 1px solid #667085; }
.cafe-receipt .receipt-dashed { border-top-style: dashed; }
.cafe-receipt .receipt-kot-divider { border-top-width: 2px; margin: 12px 0; }
.cafe-receipt .receipt-strong-rule { border-top: 2px solid #111827; margin: 6px 0; }
.cafe-receipt table { border-collapse: collapse; width: 100%; }
.cafe-receipt th, .cafe-receipt td { padding: 2px 4px; vertical-align: top; }
.cafe-receipt th { text-align: left; text-transform: uppercase; letter-spacing: .04em; }
.cafe-receipt thead { border-bottom: 1px solid #667085; background: #f8f6f2; }
.cafe-receipt td:first-child, .cafe-receipt th:first-child { padding-left: 0; }
.cafe-receipt td:last-child, .cafe-receipt th:last-child { padding-right: 0; }
.cafe-receipt .receipt-center { text-align: center; }
.cafe-receipt .receipt-right { text-align: right; }
.cafe-receipt .receipt-number { white-space: nowrap; font-variant-numeric: tabular-nums; }
.cafe-receipt .receipt-bold, .cafe-receipt tbody { font-weight: bold; }
.cafe-receipt .receipt-small { font-size: 11px; }
.cafe-receipt .receipt-meta { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 4px; }
.cafe-receipt .receipt-meta, .cafe-receipt .receipt-meta-line { margin-bottom: 3px; }
.cafe-receipt .receipt-total { display: flex; justify-content: space-between; gap: 8px; font-size: 14px; font-weight: bold; }
.cafe-receipt .receipt-provisional { border: 1px dashed currentColor; padding: 4px; }
.cafe-receipt .receipt-footer { text-align: center; font-size: 11px; font-weight: bold; }
.cafe-receipt .receipt-payment-split { padding-left: 8px; }
@container (max-width: 60mm) {
  .cafe-receipt .receipt-sheet { font-size: 10px; line-height: 1.25; }
  .cafe-receipt .receipt-title, .cafe-receipt .receipt-total { font-size: 12px; }
  .cafe-receipt .receipt-small, .cafe-receipt .receipt-address, .cafe-receipt .receipt-footer { font-size: 9px; }
  .cafe-receipt .receipt-rule { margin: 5px 0; }
  .cafe-receipt .receipt-kot-divider { margin: 8px 0; }
  .cafe-receipt th, .cafe-receipt td { padding-top: 1px; padding-bottom: 1px; }
}
@media print {
  .cafe-receipt { padding: 0; color: black; }
  .cafe-receipt .receipt-rule, .cafe-receipt thead { border-color: black; }
  .cafe-receipt tr, .cafe-receipt .receipt-total, .cafe-receipt .receipt-ending { break-inside: avoid; }
}
`;

interface ReceiptProps {
  order: Order;
  onClose: () => void;
}

export default function Receipt({ order, onClose }: ReceiptProps) {
  // BUG FIX (audit): this used to open a real, visible `window.open(...)`
  // popup for every print — a whole separate browser window flashing on
  // screen. BillingDashboard.tsx's printCounterSlip already solved this for
  // every other Cafe print (KOT, bill, credit slip, advance slip) with an
  // off-screen, aria-hidden 1x1 iframe that's never visible at any point —
  // that fix never reached this component, which every "View Receipt" /
  // "Print Duplicate" action in OrderCard still routes through. Same silent
  // pattern here now.
  const receiptRef = useRef<HTMLDivElement>(null);
  const handlePrint = () => {
    const el = receiptRef.current;
    if (!el) return;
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

    win.document.open();
    win.document.write(`<!DOCTYPE html><html><head><title>Bill #${order.orderNumber}</title>
<style>
@page { margin: 3mm; }
body { margin: 0 auto; width: 74mm; max-width: 100%; }
${receiptStyles}
</style></head><body>${el.outerHTML}</body></html>`);
    win.document.close();

    let cleaned = false;
    const finish = () => { if (cleaned) return; cleaned = true; frame.remove(); };
    win.onafterprint = finish;
    window.setTimeout(finish, 60_000);
    setTimeout(() => { try { win.focus(); win.print(); } catch { finish(); } }, 350);
  };

  const dateObj = new Date(order.createdAt);
  const dd = String(dateObj.getDate()).padStart(2, '0');
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const yy = String(dateObj.getFullYear()).slice(2);
  const dateStr = `${dd}/${mm}/${yy}`;
  const timeStr = formatTime(order.createdAt);
  // OFFLINE FIX (2026-09-01): an order completed while offline doesn't have
  // a real, sequential bill number yet — orderNumber is a 0 placeholder
  // until it syncs (see orderStore.ts's submitOrder / Order.pendingSync).
  // Never print the placeholder as if it were a real number.
  const billNo  = order.pendingSync ? `OFFLINE-${order.id.slice(0, 8).toUpperCase()}` : String(order.orderNumber).padStart(4, '0');
  const kotNo   = String(order.orderNumber).padStart(2, '0');
  const orderLabel = order.orderType === 'dine_in' && order.tableNumber
    ? `Table ${order.tableNumber}` : 'Pick Up';

  const parcelCharges = order.parcelCharges ?? 0;
  const base = order.items.reduce((sum, ci) => sum + ci.menuItem.price * ci.quantity, 0);
  const tax = savedCafeGst(order);
  const roundOff = Math.round((order.total - base - parcelCharges + order.discount - tax.gstAmount) * 100) / 100;
  const totalQty = order.items.reduce((s, ci) => s + ci.quantity, 0);
  const cashierName = order.billedBy || order.createdBy || 'biller';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl w-[92vw] max-w-sm max-h-[90vh] overflow-y-auto shadow-2xl">

        {/* Action buttons */}
        <div className="flex justify-between p-3 print:hidden sticky top-0 bg-white z-10 border-b border-gray-100">
          <button onClick={handlePrint}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white text-sm font-bold active:scale-95 transition-all">
            <Printer className="size-4" /> Print Receipt
          </button>
          <button onClick={onClose} className="size-9 rounded-full bg-gray-100 flex items-center justify-center" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>

        {/* ── RECEIPT ── */}
        <style>{receiptStyles}</style>
        <div ref={receiptRef} className="cafe-receipt">
          <div className="receipt-sheet">

            {/* KOT SLIP */}
            <div className="receipt-heading">
              <p className="receipt-bold">{dateStr} {timeStr}</p>
              <p className="receipt-bold">KOT - {kotNo}</p>
              <p className="receipt-title">{orderLabel}</p>
            </div>
            <div className="receipt-rule receipt-dashed" />
            <table>
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col" className="receipt-center">Special Note</th>
                  <th scope="col" className="receipt-right receipt-number">Qty.</th>
                </tr>
              </thead>
              <tbody>
                {order.items.map(ci => (
                  <tr key={ci.menuItem.id} className="receipt-bold">
                    <td>{ci.menuItem.name}</td>
                    <td className="receipt-center receipt-small">{ci.notes || '--'}</td>
                    <td className="receipt-right">{ci.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Divider between KOT and Bill */}
            <div className="receipt-rule receipt-dashed receipt-kot-divider" />

            {/* PAID BILL */}
            {order.pendingSync && (
              <div className="receipt-heading receipt-provisional">
                <p className="receipt-small">PROVISIONAL - OFFLINE</p>
                <p className="receipt-small">Not a final GST bill</p>
              </div>
            )}
            <div className="receipt-heading">
              <p className="receipt-title">PAID</p>
              <p className="receipt-title">{CAFE.name}</p>
              <p className="receipt-address">{CAFE.address}</p>
              <p className="receipt-address">GST No: {CAFE.gst}</p>
              <p className="receipt-address">FSSAI No: {CAFE.fssai}</p>
            </div>

            <div className="receipt-rule" />

            <div className="receipt-small receipt-meta-line">
              <span className="receipt-bold">Name: </span>
              <span>{order.customerName || ''}</span>
            </div>

            <div className="receipt-rule" />

            <div className="receipt-meta receipt-small">
              <span>Date: {dateStr}</span>
              <span className="receipt-right receipt-bold">{orderLabel}</span>
            </div>
            <div className="receipt-small receipt-meta-line">{timeStr}</div>
            <div className="receipt-meta receipt-small">
              <span>Cashier: {cashierName}</span>
              <span className="receipt-right">Bill No.: {billNo}</span>
            </div>

            <div className="receipt-rule" />

            <table>
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col" className="receipt-center">Qty.</th>
                  <th scope="col" className="receipt-right receipt-number">Price</th>
                  <th scope="col" className="receipt-right receipt-number">Amount</th>
                </tr>
              </thead>
              <tbody>
                {order.items.map(ci => {
                  const unitBase = ci.menuItem.price;
                  return (
                    <tr key={ci.menuItem.id}>
                      <td>{ci.menuItem.name}</td>
                      <td className="receipt-center">{ci.quantity}</td>
                      <td className="receipt-right receipt-number">{rupee(unitBase)}</td>
                      <td className="receipt-right receipt-number">{rupee(unitBase * ci.quantity)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="receipt-rule" />

            <table>
              <tbody>
                <tr>
                  <td>Total Qty: {totalQty}</td>
                  <td className="receipt-right">Sub Total</td>
                  <td className="receipt-right receipt-number">{fmt(base)}</td>
                </tr>
                {tax.gstEnabled && <>
                  <tr><td /><td className="receipt-right">CGST (2.5%)</td><td className="receipt-right receipt-number">{fmt(tax.cgstAmount)}</td></tr>
                  <tr><td /><td className="receipt-right">SGST (2.5%)</td><td className="receipt-right receipt-number">{fmt(tax.sgstAmount)}</td></tr>
                </>}
                {order.discount > 0 && <tr><td /><td className="receipt-right">Discount</td><td className="receipt-right">-{fmt(order.discount)}</td></tr>}
                {Math.abs(roundOff) >= 0.005 && <tr><td /><td className="receipt-right">Round off</td><td className="receipt-right">{roundOff > 0 ? '+' : ''}{fmt(roundOff)}</td></tr>}
                {/* C-06 FIX: show parcel charges as a separate line item */}
                {parcelCharges > 0 && (
                  <tr>
                    <td />
                    <td className="receipt-right">Parcel Charges</td>
                    <td className="receipt-right receipt-number">{rupee(parcelCharges)}</td>
                  </tr>
                )}
              </tbody>
            </table>

            <div className="receipt-rule receipt-strong-rule" />
            <div className="receipt-total">
              <span>Grand Total</span>
              <span className="receipt-number">₹{rupee(order.total)}</span>
            </div>
            <div className="receipt-rule receipt-strong-rule" />

            {order.paymentType && order.paymentType !== 'unpaid' && (
              <p className="receipt-small">{PAYMENT_LABELS[order.paymentType] || order.paymentType}</p>
            )}
            {order.paymentType === 'part_payment' && order.paymentBreakdown && (
              <div className="receipt-small receipt-payment-split">
                {order.paymentBreakdown.cash > 0 && <p>Cash: ₹{rupee(order.paymentBreakdown.cash)}</p>}
                {order.paymentBreakdown.upi  > 0 && <p>UPI:  ₹{rupee(order.paymentBreakdown.upi)}</p>}
                {order.paymentBreakdown.card > 0 && <p>Card: ₹{rupee(order.paymentBreakdown.card)}</p>}
              </div>
            )}

            <footer className="receipt-ending">
              <div className="receipt-rule receipt-dashed" />
              <p className="receipt-footer">Thank You &amp; Visit Again...!!!</p>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
}

