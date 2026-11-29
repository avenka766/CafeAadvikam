import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import { CafeGstControl } from './CafeGstControl';
import Receipt from './Receipt';
import { calculateCafeGst } from '@/lib/cafeGst';
import type { Order } from '@/types';

describe('Cafe GST display and receipts', () => {
  it('shows an enabled switch and recalculates the payable when switched off and on', async () => {
    function Checkout() {
      const [enabled, setEnabled] = useState(true);
      const tax = calculateCafeGst(100, 0, 0, enabled);
      return <><CafeGstControl enabled={enabled} onChange={setEnabled} tax={tax} /><output>{tax.total}</output></>;
    }
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => root.render(<Checkout />));
      const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      expect(host.querySelector('output')?.textContent).toBe('105');
      expect(host.textContent).toContain('CGST (2.5%)₹2.50');
      await act(async () => toggle.click());
      expect(toggle.getAttribute('aria-checked')).toBe('false');
      expect(host.querySelector('output')?.textContent).toBe('100');
      expect(host.textContent).toContain('GST is off for this bill.');
      await act(async () => toggle.click());
      expect(host.querySelector('output')?.textContent).toBe('105');
    } finally {
      await act(async () => root.unmount());
      host.remove();
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = false;
    }
  });
  const order: Order = {
    id: 'bill', orderNumber: 123, orderType: 'takeaway',
    items: [{ menuItem: { id: 'food', name: 'Test food', price: 100, category: 'food', timing: 'all', enabled: true }, quantity: 1 }],
    subtotal: 100, discount: 0, discountType: 'flat', discountValue: 0,
    status: 'served', paymentType: 'cash', createdBy: 'Biller',
    createdAt: '2026-10-04T06:00:00Z', updatedAt: '2026-10-04T06:00:00Z',
    ...calculateCafeGst(100),
  };
  it('sends the preview markup and divider styles together to the print frame', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Receipt order={order} onClose={() => {}} />));
      const receipt = host.querySelector('.cafe-receipt')!;
      const printButton = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('Print Receipt'))!;
      await act(async () => printButton.click());
      const frame = document.querySelector('iframe')!;
      const printed = frame.contentDocument!;
      expect(printed.querySelector('.cafe-receipt')?.outerHTML).toBe(receipt.outerHTML);
      const styles = printed.querySelector('style')?.textContent;
      expect(styles).toContain(host.querySelector('style')?.textContent);
      expect(styles).toContain('border-top-style: dashed');
      expect(styles).toContain('border-top: 2px solid');
      expect(styles).toContain('@container (max-width: 60mm)');
      expect(printed.querySelector('.receipt-ending')?.textContent).toContain('Thank You');
      expect(styles).toContain('grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)');
      expect(printed.querySelectorAll('.receipt-strong-rule')).toHaveLength(2);
      expect(printed.querySelectorAll('thead th')).toHaveLength(7);
      vi.spyOn(frame.contentWindow!, 'focus').mockImplementation(() => {});
      const print = vi.spyOn(frame.contentWindow!, 'print').mockImplementation(() => {});
      await vi.advanceTimersByTimeAsync(350);
      expect(print).toHaveBeenCalledOnce();
      frame.contentWindow!.onafterprint?.(new Event('afterprint'));
      expect(frame.isConnected).toBe(false);
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.clearAllTimers();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
  it('prints the saved 5% split and total without dividing the item price by 1.05', () => {
    const html = renderToStaticMarkup(<Receipt order={order} onClose={() => {}} />);
    expect(html).toContain('CGST (2.5%)');
    expect(html).toContain('SGST (2.5%)');
    expect(html).not.toMatch(/(?:Additional|Total) GST/);
    expect(html).not.toContain('>5.00<');
    expect(html).toContain('>2.50<');
    expect(html).toContain('₹105');
    expect(html).not.toContain('>95<');
  });
  it('shows only the split tax and the stored payable for the reported bill', () => {
    const html = renderToStaticMarkup(<Receipt order={{
      ...order, orderNumber: 13245, subtotal: 1050, total: 1103,
      items: [{ ...order.items[0], menuItem: { ...order.items[0].menuItem, price: 1050 } }],
      gstAmount: 52.5, cgstAmount: 26.25, sgstAmount: 26.25,
    }} onClose={() => {}} />);
    expect(html.match(/>26\.25</g)).toHaveLength(2);
    expect(html).not.toMatch(/(?:Additional|Total) GST|>52\.50</);
    expect(html).toMatch(/1,?103/);
  });
  it('prints parcel charges separately without adding GST to them', () => {
    const html = renderToStaticMarkup(<Receipt order={{ ...order, parcelCharges: 10, ...calculateCafeGst(100, 0, 10) }} onClose={() => {}} />);
    expect(html).toContain('₹115');
    expect(html).not.toContain('>5.00<');
    expect(html).toContain('>2.50<');
    expect(html).not.toContain('>5.50<');
  });
  it('does not print tax on disabled or historical bills', () => {
    const off = renderToStaticMarkup(<Receipt order={{ ...order, ...calculateCafeGst(100, 0, 0, false) }} onClose={() => {}} />);
    expect(off).not.toContain('CGST (2.5%)');
    expect(off).not.toContain('SGST (2.5%)');
    expect(off).toContain('₹100');
    const old = renderToStaticMarkup(<Receipt order={{ ...order, total: 100, gstEnabled: undefined, gstRate: undefined, gstAmount: undefined, cgstAmount: undefined, sgstAmount: undefined }} onClose={() => {}} />);
    expect(old).not.toContain('CGST (2.5%)');
    expect(old).toContain('₹100');
  });
});

