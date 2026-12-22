import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {it,expect,vi} from 'vitest';
import {useDispatchCategories} from '@/bakery/dispatchCategories';
import TimeEntry from './TimeEntry';

vi.mock('@/lib/supabase',()=>({
  fetchAllRows: async (table:string)=>({data:table==='bakery_items'
    ? [{name:'Mysore Pak',category:'Sweets'},{name:'DILPASAND',category:'Bakery'}]
    : [{name:'DILPASAND',branch:'SNB',category:'Others'}],error:null}),
}));

(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
it('filters both category sheets and branch values on a mixed dispatch',async()=>{
 const host=document.createElement('div');
 const root=createRoot(host);
 const items=[{itemName:'Mysore Pak',lineTotal:100},{itemName:'Special order',lineTotal:200}];
 const input=['SNB','VRSNB'].map(scopeLabel=>({invoiceNo:scopeLabel,date:'2026-12-22',scopeLabel,party:scopeLabel,total:270,status:'paid',record:{items} as any}));
 function Fixture(){
   const {controls,rows,sheets}=useDispatchCategories(input);
   return <>{controls}<output>{JSON.stringify([rows.map(r=>r.total),sheets.map(s=>s.rows.length)])}</output></>;
 }
 await act(async()=>root.render(<Fixture/>));
 const [category,branch]=host.querySelectorAll('select');
 await act(async()=>{category.value='Sweets';category.dispatchEvent(new Event('change',{bubbles:true}));});
 expect(host.querySelector('output')?.textContent).toBe('[[90,90],[2,2]]');
 await act(async()=>{branch.value='VRSNB';branch.dispatchEvent(new Event('change',{bubbles:true}));});
 expect(host.querySelector('output')?.textContent).toBe('[[90],[1,1]]');
 act(()=>root.unmount());
});
it('opens a saved split shift with the break excluded and allows adding a pair',async()=>{
 const host=document.createElement('div');
 const root=createRoot(host);
 await act(async()=>root.render(<TimeEntry period="2026-12" days={31} employees={[{id:'1',name:'Anu',branch:'SNB'}]}
   getDay={()=>({in_time:'08:00',out_time:'12:00',extra_shifts:[{in_time:'13:30',out_time:'17:00'}]})} save={vi.fn()}/>));
 expect(host.textContent).toContain('7h 30m');
 expect(host.querySelectorAll('input')).toHaveLength(4);
 await act(async()=>{[...host.querySelectorAll('button')].find(b=>b.textContent?.includes('Add shift'))!.click();});
 expect(host.querySelectorAll('input')).toHaveLength(6);
 expect(host.textContent).toContain('without overlapping');
 act(()=>root.unmount());
});

it.each(['record','printRecord'])('keeps Admin and Planner filters and both Excel sheets aligned for %s',async field=>{
 const host=document.createElement('div');
 const root=createRoot(host);
 const input=['SNB','Cake'].map(scopeLabel=>({
   invoiceNo:scopeLabel,date:'2026-12-22',scopeLabel,party:scopeLabel,total:60,status:'paid',
   [field]:{items:[{itemName:'DILPASAND',lineTotal:60}]},
 }));
 function Fixture(){
   const {controls,sheets,rows}=useDispatchCategories(input);
   return <>{controls}<output>{JSON.stringify([rows.map(r=>r.scopeLabel),sheets.map(s=>s.rows.map(i=>[i.category,i.value]))])}</output></>;
 }
 await act(async()=>root.render(<Fixture/>));
 const select=host.querySelector('select')!;
 for(const [category,branch] of [['Bakery','SNB'],['Cakes','Cake']]){
   await act(async()=>{select.value=category;select.dispatchEvent(new Event('change',{bubbles:true}));});
   expect(JSON.parse(host.querySelector('output')!.textContent!)).toEqual([[branch],[[[category,60]],[[category,60]]]]);
 }
 act(()=>root.unmount());
});
