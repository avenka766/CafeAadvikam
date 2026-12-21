import {act} from 'react';import {createRoot,type Root} from 'react-dom/client';import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({download:vi.fn()}));
vi.mock('@/lib/excelDownload',async original=>({...await original<any>(),downloadExcelWorkbook:m.download}));
import {HistoryTab} from './AdminSNBDashboard';
(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;let host:HTMLDivElement,root:Root;
beforeEach(()=>{m.download.mockReset();host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();});
const report=(bills:any[],loading=false)=>({operationBills:bills,operationReturns:[],loading,error:'',refreshedAt:loading?null:'loaded',refresh:vi.fn()});
it('paginates visible history while exporting every bill and its full item contribution',async()=>{
 const bills=Array.from({length:205},(_,i)=>({billNo:`SNB-${i+1}`,createdAt:'2026-10-16T10:00:00Z',salesperson:'Fixture',biller:'Cashier',total:10,discount:0,paymentMode:'cash',items:[{itemName:'Bun',unit:'pcs',quantity:1,lineTotal:10,price:10}]}));
 await act(async()=>root.render(<HistoryTab fromDate="2026-10-16" toDate="2026-10-16" dbReports={report(bills)}/>));
 expect(host.querySelector('table tbody')?.querySelectorAll('tr')).toHaveLength(100);expect(host.textContent).toContain('205 bills · Page 1 of 3');
 await act(async()=>{[...host.querySelectorAll('button')].find(b=>b.textContent==='Next')!.click();});expect(host.textContent).toContain('Page 2 of 3');
 await act(async()=>{[...host.querySelectorAll('button')].find(b=>b.textContent?.includes('Export Excel'))!.click();});
 const sheets=m.download.mock.calls[0][1];expect(sheets.find((s:any)=>s.name==='Branch History').rows).toHaveLength(205);const items=sheets.find((s:any)=>s.name==='Bill Items').rows;expect(items).toHaveLength(205);expect(items.reduce((n:number,r:any)=>n+r.SalesContribution,0)).toBe(2050);
});
it('distinguishes loading live data from a genuinely empty date range',async()=>{
 await act(async()=>root.render(<HistoryTab fromDate="2026-10-16" toDate="2026-10-16" dbReports={report([],true)}/>));expect(host.textContent).toContain('Loading live history');expect(host.textContent).not.toContain('No history records');
});

it('exports one line per split and counts the item and sale just once',async()=>{
 const bill={billNo:'SNB-42',createdAt:'2026-10-16T10:00:00Z',salesperson:'Fixture',biller:'Cashier',total:100,discount:0,paymentMode:'split',split:{cash:40,upi:60},items:[{itemName:'Bun',unit:'pcs',quantity:1,lineTotal:100,price:100}]};
 const cashierPayments=['cash','card'].map((payment_mode,index)=>({bill_no:'SNB-ADV-2',created_at:bill.createdAt,payment_mode,payment_purpose:'advance_paid',amount:10+index}));
 await act(async()=>root.render(<HistoryTab fromDate="2026-10-16" toDate="2026-10-16" dbReports={{...report([bill]),cashierPayments}}/>));
 expect(host.querySelector('table tbody')?.querySelectorAll('tr')).toHaveLength(4);
 await act(async()=>{[...host.querySelectorAll('button')].find(b=>b.textContent?.includes('Export Excel'))!.click();});
 const sheet=(name:string)=>m.download.mock.calls[0][1].find((s:any)=>s.name===name).rows;
 expect(sheet('Branch History').map((r:any)=>r.AmountByMode)).toEqual([40,60,10,11]);
 expect(sheet('Sales Summary')[0].NetSales).toBe(100);
 expect(sheet('Bill Items')).toHaveLength(1);
});
