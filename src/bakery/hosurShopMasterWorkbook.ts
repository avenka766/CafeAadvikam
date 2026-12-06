import { utils, writeFile, type CellValue, type WorkSheet } from '@/lib/safeSpreadsheet';

type Shop = { id: string; shopName: string; whatsappNumber: string; address: string; discountPercent: number; isActive: boolean };
type Price = { shopId: string; itemName: string; itemUnit: string; unitPrice: number; isActive: boolean };

function shopMasterSheet(title: string, subtitle: string, headers: string[], rows: CellValue[][], columns: WorkSheet['!cols']) {
  const sheet = utils.aoa_to_sheet([[title], [subtitle], [], headers, ...rows]);
  sheet['!cols'] = columns;
  sheet['!bold'] = [0, 3];
  sheet['!freeze'] = { rows: 4, columns: 1 };
  sheet['!autofilter'] = { startRow: 3, endRow: 3 + rows.length, endColumn: headers.length - 1 };
  return sheet;
}

export function downloadHosurShopMaster(shops: Shop[], prices: Price[], exportDate: string) {
  const sortNames = new Intl.Collator('en-IN', { numeric: true, sensitivity: 'base' });
  const activeShops = shops.filter(shop => shop.isActive).sort((a, b) => sortNames.compare(a.shopName, b.shopName));
  const pricesByShop = new Map(activeShops.map(shop => [shop.id, [] as Price[]]));
  for (const price of prices) {
    if (price.isActive) pricesByShop.get(price.shopId)?.push(price);
  }

  const priceRows = activeShops.flatMap(shop => (pricesByShop.get(shop.id) ?? [])
    .sort((a, b) => sortNames.compare(a.itemName, b.itemName) || a.itemUnit.localeCompare(b.itemUnit))
    .map(price => [shop.shopName, price.itemName, price.itemUnit, price.unitPrice]));
  const shopRows = activeShops.map(shop => [
    shop.shopName, shop.whatsappNumber, shop.address, shop.discountPercent, pricesByShop.get(shop.id)?.length ?? 0,
  ]);
  const book = utils.book_new();
  utils.book_append_sheet(book, shopMasterSheet(
    'Hosur Shop Master | Shop-wise Item Prices',
    `Saved prices as of ${exportDate} | ${priceRows.length} item prices`,
    ['Shop Name', 'Item Name', 'Unit', 'Unit Price (INR)'],
    priceRows,
    [{ wch: 40, wrap: true }, { wch: 46, wrap: true }, { wch: 11 }, { wch: 20, decimal: true }],
  ), 'Shop-wise Item Prices');
  utils.book_append_sheet(book, shopMasterSheet(
    'Hosur Shop Master | Shop Directory',
    `Active shops as of ${exportDate} | ${activeShops.length} shops`,
    ['Shop Name', 'WhatsApp Number', 'Address', 'Default Discount %', 'Assigned Items'],
    shopRows,
    [{ wch: 40, wrap: true }, { wch: 22 }, { wch: 58, wrap: true }, { wch: 22 }, { wch: 19 }],
  ), 'Shop Directory');
  writeFile(book, `Hosur_Shop_Master_${exportDate}.xlsx`);
}
