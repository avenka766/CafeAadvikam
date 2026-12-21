import {Blob as NodeBlob} from 'node:buffer';
import {expect, it, vi} from 'vitest';
import * as XLSX from 'xlsx';
import {branchNetSales} from './branchNetSales';
import {branchSalesBillReference, reconcileBranchSalesExport} from './branchSalesExport';
import {exportWorkbook} from './exportAdminReport';
const bill = {id:'1', branch:'SNB', billNo:'SNB-1', status:'original', total:90, createdAt:'2026-11-07'};
const items = [{billId:'1', itemName:'Bun', unit:'pcs', quantity:10, lineTotal:100}];
const receipt = {branch:'SNB', originalBillNo:'SNB-1', returnNo:'RET-1', createdAt:'2026-11-07', amount:18, items:[{itemName:'Bun',unit:'pcs',quantity:2,lineTotal:18}]};
it('counts the original value of a reprinted sale exactly once in every sales sheet', () => {
 const reprinted = {...bill, id:'2', billNo:'SNB-49125', status:'duplicate_printed', total:50};
 const report = branchNetSales([bill,reprinted], [...items,{...items[0],billId:'2',lineTotal:50}], []);
 expect(report.bills.map(row=>row.grossSales)).toEqual([90,50]);
 expect(report.netSales).toBe(140);
 expect(report.items.reduce((sum,row)=>sum+row.revenue,0)).toBe(140);
 expect(report.lines.reduce((sum,row)=>sum+row.allocatedSales,0)).toBe(140);
});
it('reconciles discounted bills, partial returns and earlier-date returns across every sales sheet',()=>{
 const report=branchNetSales([bill],items,[receipt,{...receipt,originalBillNo:'OLD',returnNo:'RET-2',amount:9,items:[{itemName:'Bun',unit:'pcs',quantity:1,lineTotal:9}]}]);
 expect(report.netSales).toBe(63);expect(report.bills[0].netSales).toBe(72);
 expect(report.lines.reduce((s,i)=>s+i.allocatedSales,0)).toBe(63);
 expect(report.items).toEqual([{itemName:'Bun',unit:'pcs',qty:7,revenue:63}]);
 expect(report.bills[1]).toMatchObject({grossSales:0,returns:9,netSales:-9});
});
it('keeps cancelled bills at zero and makes missing item data explicit without dropping money',()=>{
 const report=branchNetSales([bill,{...bill,id:'2',billNo:'CANCEL',status:'cancelled'}],[],[{...receipt,items:[]}]);
 expect(report.bills[1].netSales).toBe(0);expect(report.netSales).toBe(72);
 expect(report.lines.reduce((s,i)=>s+i.allocatedSales,0)).toBe(72);
 expect(report.items.every(i=>i.itemName.includes('unavailable'))).toBe(true);
});
it('keeps unlike units separate and preserves return-only negative totals',()=>{
 const report=branchNetSales([],[],[receipt,{...receipt,returnNo:'RET-2',items:[{itemName:'Bun',unit:'kg',quantity:.5,price:36}]}]);
 expect(report.netSales).toBe(-36);expect(report.items).toHaveLength(2);
 expect(report.items.reduce((s,i)=>s+i.revenue,0)).toBe(-36);
});

it('exports reprinted originals once and reconciles each branch to the paise', () => {
 const reprinted = {...bill, status:'duplicate_printed'};
 const otherBranch = {...bill, id:'2', branch:'VRSNB', billNo:'VRSNB-1', total:27.25};
 const olderBillReturn = {...receipt, originalBillNo:'SNB-0', returnNo:'RET-2', amount:1.99};
 const returns = [receipt, olderBillReturn];
 const report = branchNetSales([reprinted, otherBranch], items, returns);
 const summary = [
   {branch:'SNB', totalSales:90, returns:19.99, netSales:70.01},
   {branch:'VRSNB', totalSales:27.25, returns:0, netSales:27.25},
 ];
 expect(reconcileBranchSalesExport(report, summary, returns)).toBe(97.26);
 expect(report.bills.map(branchSalesBillReference)).toEqual([
   {billNo:'SNB-1', returnNo:'', originalBillNo:'', saleStatus:'Posted sale'},
   {billNo:'VRSNB-1', returnNo:'', originalBillNo:'', saleStatus:'Posted sale'},
   {billNo:'', returnNo:'RET-2', originalBillNo:'SNB-0', saleStatus:'Return adjustment'},
 ]);
 report.items[0].revenue += 0.01;
 expect(() => reconcileBranchSalesExport(report, summary, returns)).toThrow('sales sheets do not match');
});

it('flags repeated ledger bill numbers instead of silently double-counting them', () => {
 const report = branchNetSales([bill, {...bill, id:'2'}], items, []);
 expect(() => reconcileBranchSalesExport(report, [], [])).toThrow('more than one sale for SNB-1');
});

it('writes a single, numeric, reconciled footer to each sales sheet in the downloaded Excel', async () => {
 const report = branchNetSales([{...bill, status:'duplicate_printed'}], items, [receipt]);
 const summary = [{branch:'SNB', totalSales:90, returns:18, netSales:72}];
 const total = reconcileBranchSalesExport(report, summary, [receipt]);
 const sheets = [
   {name:'Total Sales', rows:summary.map(b => ({label:b.branch, net:b.netSales}))},
   {name:'Bill-wise Sales', rows:report.bills.map(b => ({label:branchSalesBillReference(b).billNo, net:b.netSales}))},
   {name:'Item-wise Sales', rows:report.items.map(i => ({label:i.itemName, net:i.revenue}))},
   {name:'Bill Items', rows:report.lines.map(i => ({label:i.itemName, net:i.allocatedSales}))},
 ];
 let download: NodeBlob | undefined;
 vi.stubGlobal('Blob', NodeBlob);
 vi.stubGlobal('URL', class extends URL {
   static createObjectURL(blob: Blob | MediaSource | NodeBlob) {
     if (!(blob instanceof NodeBlob)) throw new Error('Expected a workbook Blob');
     download = blob;
     return 'blob:test';
   }
   static revokeObjectURL() {}
 });
 const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
 vi.useFakeTimers();
 try {
   await exportWorkbook('branch-sales', sheets.map(sheet => ({
     ...sheet, title:sheet.name,
     columns:[{header:'Reference', key:'label'}, {header:'Net Sales After Returns', key:'net'}],
     totals:{label:'TOTAL', net:total},
   })));
   expect(click).toHaveBeenCalledOnce();
   const workbook = XLSX.read(new Uint8Array(await download!.arrayBuffer()), {type:'array'});
   expect(workbook.SheetNames).toEqual(sheets.map(s => s.name));
   for (const name of workbook.SheetNames) {
     const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], {header:1});
     expect(rows.filter(row => row[0] === 'TOTAL')).toEqual([['TOTAL', 72]]);
   }
 } finally {
   vi.runOnlyPendingTimers();
   vi.useRealTimers();
   vi.unstubAllGlobals();
   click.mockRestore();
 }
});
