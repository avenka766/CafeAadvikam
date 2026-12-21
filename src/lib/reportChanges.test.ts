import {partyKey} from './creditParty';
import {it,expect} from 'vitest';
import {separateCancellations} from './billCancellations';
import {paymentHistory,buildCashierSalesRows} from './cashierSalesReport';
import {punchSummary,summarizeWorkHours} from './attendanceHours';
import {categoryLines} from '@/bakery/dispatchCategories';
import {buildReportSections} from '@/branch/reports/reportModel';

const header={id:'1',branch:'SNB',bill_no:'SNB-4',bill_type:'credit',status:'original',total:100};
const credit={branch:'SNB',bill_no:'SNB-4',return_no:'SNB-CREDIT-CANCEL-1',amount:100,refund_amount:25};
const advance={branch:'VRSNB',bill_no:'VRSNB-ADV-9',return_no:'VRSNB-ADV-CANCEL-9',amount:50};
const genuine={branch:'SNB',bill_no:'SNB-8',return_no:'SNB-RET-8',amount:15,reason:'Customer returned extra box'};
it('separates credit reversals, cancelled deposits and voided sales from real returns',()=>{
 const result=separateCancellations([header,{...header,branch:'VRSNB',bill_type:'cash',status:'cancelled'}],[credit,advance,genuine],
 [{branch:'VRSNB',record_no:advance.bill_no,amount:150,payload:{refundAmount:50}}]);
 expect(result.entries.size).toBe(3);
 expect(result.entries.get('SNB|SNB-4')).toMatchObject({kind:'Credit',refund:25});
 expect(result.entries.get('VRSNB|VRSNB-ADV-9')).toMatchObject({kind:'Advance',refund:50,amount:150});
 expect(result.returns).toEqual([genuine]);
});
it('excludes cancelled bills and reversals exactly once from the combined sales report',()=>{
 const snapshot=Object.fromEntries(['operations','bills','cafe','legacy','returns','credits'].map(key=>[key,{status:'ready',error:'',rows:key==='bills'?[header,{...header,id:'2',bill_no:'SNB-8',total:70}]:key==='returns'?[credit,advance,genuine]:[]}]));
 const sections=buildReportSections(snapshot as any,['SNB','VRSNB']);
 expect(sections[0].rows[0]['Sales less returns (INR)']).toBe(55);
 expect(sections[0].rows[1]['Sales less returns (INR)']).toBe(0);
 expect(sections.find(s=>s.id==='cancelled')?.rows).toHaveLength(2);
});
it('keeps split advances out of gross sales and shows the unpaid credit part',()=>{
 const bill={billNo:'1',createdAt:'2026-10-02',paymentMode:'credit',source:'advance-final',total:150,split:{cash:20,upi:80}};
 const rows=paymentHistory([bill] as any,['cash','upi'].map((payment_mode,i)=>({payment_mode,amount:i?80:20,id:String(i),bill_no:'A',payment_purpose:'advance_paid',created_at:'2026-10-01'})));
 expect(rows.map(r=>r.amount)).toEqual([20,80,20,80,50]);
 expect(rows.reduce((s,r)=>s+r.net,0)).toBe(150);
 expect(rows[rows.length-1].payment).toBe('credit');
 expect(buildCashierSalesRows([],[],[{id:'x',created_at:'today',payment_purpose:'credit_settlement',amount:10,payment_mode:'cash'}],[])).toEqual([]);
});
it('allocates discounts without losing paise and excludes cancellations in both dispatch reports',()=>{
 const record={items:[{itemName:'Mysore Pak',lineTotal:100},{itemName:'Custom',lineTotal:100}]};
 const row={total:175.55,record,status:'paid'} as any;
 const lines=categoryLines(row);
 expect(lines.map(l=>l.category)).toEqual(['Sweets','Other']);
 expect(lines.map(l=>l.value)).toEqual([87.78,87.77]);
 expect(categoryLines({...row,record:undefined,printRecord:record})).toEqual(lines);
 expect(categoryLines({...row,status:'cancelled'}).every(l=>l.value===0)).toBe(true);
});
it('sums multiple shifts, excludes breaks and accepts a final open or overnight shift',()=>{
 const first={in_time:'08:30',out_time:'12:00'};
 const last={in_time:'17:00',out_time:'01:00'};
 expect(summarizeWorkHours([{...first,present:true,half:false,extra_shifts:[last]}])).toMatchObject({minutes:690,shifts:2});
 expect(punchSummary([first,{...last,out_time:''}])).toMatchObject({minutes:210,open:true});
 expect(punchSummary([first,{...last,in_time:'11:59'}]).error).toBeTruthy();
});

it('filters by party despite different mobiles and separates different parties on a shared phone',()=>{
 const a={id:'1',customerName:' ABC Stores ',customerPhone:'1'};
 expect(partyKey(a)).toBe(partyKey({...a,customerName:'abc   stores',id:'2'}));
 const b={...a,customerPhone:'2'};
 expect(partyKey(a)).toBe(partyKey(b));
 expect(partyKey(a)).not.toBe(partyKey({...a,customerName:'ABC Hotel'}));
});
