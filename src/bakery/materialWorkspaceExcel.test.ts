import { describe, expect, it, vi } from 'vitest';
import type { MaterialLine, PurchaseData, PurchaseOrder, Receipt, StockData } from './materialWorkspace';
import { purchaseSheets, readMaterialWorkbook, stockHeadings, stockImportSheet, stockSheets } from './materialWorkspaceExcel';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));

const baseLine: MaterialLine = { stock_id: 'sugar', name: 'Sugar', quantity: 100, unit: 'kg', price: 45 };
const purchase: PurchaseOrder = {
  id: 'po', number: 1, supplier_id: 'supplier', supplier: 'Supplier A', status: 'received',
  lines: [baseLine, { stock_id: 'flour', name: 'Flour', quantity: 20, unit: 'kg', price: 31 }],
  automatic: false, expected_date: null, notes: '', created_at: '2026-11-11T19:00:00Z',
  created_by: 'GRN', reviewed_at: '2026-11-12T08:00:00Z', reviewed_by: 'Owner', review_note: null, version: 4,
};
const receipt: Receipt = {
  id: 'receipt', number: 1, po_id: 'po', inward_date: '2026-11-13', supplier_invoice: 'INV-112',
  created_at: '2026-11-14T06:00:00Z', supplier_invoice_date: '2026-11-13', created_by: 'GRN',
  delivery_reference: '', notes: '', lines: [{ ...baseLine, quantity: 98, price: 46 }],
};
const data: PurchaseData = { orders: [purchase], receipts: [receipt], materials: [], suppliers: [], catalogue: [] };

describe('Stock and GRN Excel workbooks', () => {
  it('puts each item on its own PO row and uses the India calendar date', () => {
    const sheets = purchaseSheets(data, '2026-11-12', '2026-11-13');
    expect(sheets.map(sheet => sheet.name)).toEqual(['Daily PO Report', 'Approved Status', 'GRN']);
    expect(sheets[0].rows.map(row => row.slice(4, 8))).toEqual([['Sugar', 100, 'kg', 45], ['Flour', 20, 'kg', 31]]);
    expect(sheets[1].rows.map(row => row[8])).toEqual(['Approved', 'Approved']);
    expect(sheets[2].rows[0].slice(4, 13)).toEqual(['Sugar', 100, 'kg', 45, 'GRN-000001', '14 Nov 2026', '13 Nov 2026', 98, 46]);
  });

  it('filters the GRN by inward date even when its PO is older', () => {
    const [daily, approval, grn] = purchaseSheets(data, '2026-11-13', '2026-11-13');
    expect(daily.rows).toEqual([]);
    expect(approval.rows).toEqual([]);
    expect(grn.rows).toHaveLength(1);
  });

  it('shows stock limits and records a multi-material issue under a single recipe', () => {
    const stock: StockData = { materials: [], opening: [
      { name: 'Sugar', quantity: 3, unit: 'kg', minimum: 5, maximum: 10, captured_at: '2026-11-12T18:30:00Z' },
      { name: 'Flour', quantity: 15, unit: 'kg', minimum: 2, maximum: 12, captured_at: '2026-11-12T18:30:00Z' },
    ], outward: [{ id: 'issue', section: 'Sweets', recipe: 'Mysore Pak', reason: 'Production', created_at: receipt.created_at,
      created_by: 'Stock', lines: purchase.lines.map(({ name, unit }) => ({ name, unit, quantity: 1, before: 3, after: 2 })) }] };
    const [opening, outward] = stockSheets(stock);
    expect(opening.rows.map(row => row[4])).toEqual(['Above maximum', 'Below minimum']);
    expect(opening.headings).not.toContain('Opening Date');
    expect(opening.headings).not.toContain('Captured At');
    expect(outward.rows.map(row => row[0])).toEqual([1,1]);
    expect(outward.rows.map(row => row.slice(2, 7))).toEqual([
      ['Sweets', 'Mysore Pak', 'Sugar', 1, 'kg'], ['Sweets', 'Mysore Pak', 'Flour', 1, 'kg'],
    ]);
  });

  it('exports running stock and separately records card-based and inventory-only deductions', async () => {
    const stock: StockData = { materials: [
      { id: 'sugar', name: 'Sugar', unit: 'kg', quantity: 0, minimum: 4, maximum: 20 },
    ], opening: [], outward: [
      { id: 'from-cards', section: 'Production', recipe: 'Veg Puff', reason: 'Production release',
        created_at: '2026-11-14T06:00:00Z', created_by: 'Stock',
        lines: [{ name: 'Sugar', unit: 'kg', quantity: 2, before: 3, after: 1, combined_card: 'MC-PUFF', item_card: 'OC-PUFF' }] },
      { id: 'from-stock', section: 'Production', recipe: 'Custom deduction', reason: 'Kitchen use',
        created_at: '2026-11-14T06:01:00Z', created_by: 'Stock',
        lines: [{ name: 'Sugar', unit: 'kg', quantity: 1, before: 1, after: 0 }] },
    ] };
    const [,outward,current] = stockSheets(stock);
    expect(outward.headings).not.toContain('Issue Reference');
    expect(outward.rows.every(row => row.length === outward.headings.length)).toBe(true);
    expect(outward.rows[0][1]).toBe('MC-PUFF');
    expect(outward.rows[0].slice(10,13)).toEqual(['11:30 IST',3,1]);
    expect(outward.rows[1][1]).toBe('');
    expect(outward.rows[1].slice(10,13)).toEqual(['11:31 IST',1,0]);
    expect(current.rows).toEqual([[1,'Sugar',0,'kg',4,20,'Below minimum','','',0,'']]);

    const { utils, write } = await import('xlsx');
    const template = stockImportSheet(stock.materials);
    const book = utils.book_new();
    utils.book_append_sheet(book,utils.aoa_to_sheet([template.headings,...template.rows]),template.name);
    const bytes = write(book,{type:'array',bookType:'xlsx'}) as ArrayBuffer;
    const file = { name:'Stock-Import-Template.xlsx', size:bytes.byteLength, arrayBuffer:async () => bytes } as File;
    expect(await readMaterialWorkbook(file,'stock')).toEqual([
      { name:'Sugar',unit:'kg',quantity:0,minimum:4,maximum:20,expected:0,packet_size:null,packet_unit:null,category:null },
    ]);
  });

  it('keeps later extra materials under the original Root Card and serial', () => {
    const issue = { section: 'Production', recipe: 'Veg Puff', reason: 'Production release', created_by: 'Stock' };
    const material = { name: 'Sugar', quantity: 1, unit: 'kg', before: 3, after: 2 };
    const data: StockData = { materials: [], opening: [], outward: [
      { ...issue, id: 'extra', created_at: '2026-11-14T08:00:00Z', reason: 'Extra material',
        lines: [{ ...material, name: 'Flour', production_card: '1' }] },
      { ...issue, id: 'release-2', created_at: '2026-11-14T07:00:00Z',
        lines: [{ ...material, name: 'Salt', production_card: '2' }] },
      { ...issue, id: 'release-1', created_at: '2026-11-14T06:00:00Z',
        lines: [{ ...material, production_card: '1' }, { ...material, name: 'Butter', production_card: '1' }] },
    ] };
    const [,report] = stockSheets(data);
    expect(report.headings.slice(0,2)).toEqual(['Sl. No.','Root Card']);
    expect(report.rows.map(row => [row[0],row[1],row[4],row[8]])).toEqual([
      [1,'1','Sugar','Production release'],[1,'1','Butter','Production release'],[1,'1','Flour','Extra material'],
      [2,'2','Salt','Production release'],
    ]);
  });

  it('reads the edit baseline from the workbook and identifies bad rows', async () => {
    const { utils, write } = await import('xlsx');
    const file = (row: Array<string | number>) => {
      const book = utils.book_new();
      utils.book_append_sheet(book, utils.aoa_to_sheet([stockHeadings, row]), 'Raw Material Import');
      return { name: 'Stock.xlsx', size: 100, arrayBuffer: async () => write(book, { type: 'array', bookType: 'xlsx' }) } as File;
    };
    expect(await readMaterialWorkbook(file(['Sugar', 10, 'kg', 5, 25, 8]), 'stock')).toEqual([
      { name: 'Sugar', quantity: 10, unit: 'kg', minimum: 5, maximum: 25, expected: 8 },
    ]);
    await expect(readMaterialWorkbook(file(['Sugar', 'wrong', 'kg']), 'stock')).rejects.toThrow('Row 2 has an invalid Qty');
  });

  it('uses the entered stock total and retains the separate packet unit and category', async () => {
    const { utils, write } = await import('xlsx');
    const template = stockImportSheet([]);
    const book = utils.book_new();
    utils.book_append_sheet(book, utils.aoa_to_sheet([template.headings,
      ['Tea', 26, 'kg', 2, 20, 8, 500, 'grams', 13, 'Beverages']]), template.name);
    const file = { name: 'Stock.xlsx', size: 100, arrayBuffer: async () => write(book, { type: 'array', bookType: 'xlsx' }) } as File;
    expect(await readMaterialWorkbook(file, 'stock')).toEqual([
      { name: 'Tea', quantity: 13, unit: 'kg', minimum: 2, maximum: 20, expected: 8,
        packet_size: 500, packet_unit: 'grams', category: 'Beverages' },
    ]);
  });
});

