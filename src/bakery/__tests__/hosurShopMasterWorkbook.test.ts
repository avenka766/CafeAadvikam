import { Blob as NodeBlob } from 'node:buffer';
import { strFromU8, unzipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { downloadHosurShopMaster } from '../hosurShopMasterWorkbook';

it('downloads a filterable XLSX with the saved prices grouped by shop and sorted by item', async () => {
  let download: NodeBlob | undefined;
  vi.stubGlobal('Blob', NodeBlob);
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
    download = blob as unknown as NodeBlob;
    return 'blob:shop-master';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe('Hosur_Shop_Master_2026-12-06.xlsx');
  });
  vi.useFakeTimers();
  try {
    const shop = { isActive: true, whatsappNumber: '01234567890', address: 'First Street\nHosur', discountPercent: 10 };
    const price = { isActive: true, itemUnit: 'pcs', unitPrice: 22.5 };
    downloadHosurShopMaster([
      { ...shop, id: 'b', shopName: 'B Bakery' },
      { ...shop, id: 'a', shopName: 'A & Sons' },
      { ...shop, id: 'c', shopName: 'C Shop' },
    ], [
      { ...price, shopId: 'b', itemName: 'Milk Bread', unitPrice: 29 },
      { ...price, shopId: 'a', itemName: 'Milk Bread' },
      { ...price, shopId: 'a', itemName: 'Khara Mixture', itemUnit: 'kg', unitPrice: 340 },
      { ...price, shopId: 'a', itemName: 'Removed Item', isActive: false },
      { ...price, shopId: 'hidden', itemName: 'Orphan Item' },
    ], '2026-12-06');

    expect(click).toHaveBeenCalledOnce();
    const bytes = new Uint8Array(await download!.arrayBuffer());
    const book = XLSX.read(bytes, { type: 'array', cellNF: true });
    expect(book.SheetNames).toEqual(['Shop-wise Item Prices', 'Shop Directory']);
    const prices = book.Sheets['Shop-wise Item Prices'];
    expect(XLSX.utils.sheet_to_json(prices, { range: 3, header: 1 })).toEqual([
      ['Shop Name', 'Item Name', 'Unit', 'Unit Price (INR)'],
      ['A & Sons', 'Khara Mixture', 'kg', 340],
      ['A & Sons', 'Milk Bread', 'pcs', 22.5],
      ['B Bakery', 'Milk Bread', 'pcs', 29],
    ]);
    expect(prices.D6).toMatchObject({ t: 'n', v: 22.5, z: '#,##0.00' });
    expect(prices['!autofilter']?.ref).toBe('A4:D7');
    const directory = book.Sheets['Shop Directory'];
    expect(directory.B5.v).toBe('01234567890');
    expect(directory.C5.v).toBe('First Street\nHosur');
    expect(directory.A7.v).toBe('C Shop');
    expect(directory.E7.v).toBe(0);
    const xml = strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']);
    expect(xml).toContain('topLeftCell="B5" activePane="bottomRight" state="frozen"');
  } finally {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
