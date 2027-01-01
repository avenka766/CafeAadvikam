import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {it,expect,vi} from 'vitest';
import {fetchAllRows} from '@/lib/fetchAllRows';
import CakeMasterDashboard from './CakeMasterDashboard';

const state=vi.hoisted(()=>({
  rows:Array.from({length:1003},(_,i)=>({
    id:String(i),branch:'SNB',order_no:i<1000?'old-'+i:'SNB-ADV-'+[876,878,879][i-1000],
    delivery_date:i<1000?'2026-12-31':'2027-01-01',delivery_time:'17:00',
    status:i<1000?'Dispatched':'New',cake_kg:'1',prepared_quantity:null,quantity:1,
    slip_number:i<1000?null:String([146,148,149][i-1000]),
  })),
}));
vi.mock('@/lib/businessDate',()=>({businessDate:()=> '2027-01-01'}));
vi.mock('@/stores/authStore',()=>({useAuthStore:()=>({currentUser:{displayName:'Test'}})}));
vi.mock('@/lib/supabase',async()=>({
  fetchAllRows:async (table:string,build:(q:any)=>any)=>fetchAllRows(table,build),
  supabase:{
    from:()=>{let rows=state.rows;return {
      select(){return this},order(){return this},
      eq(key:string,value:string){rows=rows.filter(r=>r[key as 'status'|'delivery_date']===value);return this},
      not(key:string,op:string,values:string){
        expect([key,op,values]).toEqual(['status','in','(Dispatched,Cancelled)']);
        rows=rows.filter(r=>!['Dispatched','Cancelled'].includes(r.status));return this
      },
      range(start:number,end:number){return {data:rows.slice(start,end+1),error:null}},
    }},
    channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:vi.fn(),
    rpc:async(_name:string,args:any)=>{state.rows[Number(args.p_id)].status=args.p_new_status;return {error:null}},
  }
}));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
it.each(['today','all'])('retains new orders after 1000 historical rows in %s and after actions',async view=>{
  state.rows.slice(1000).forEach(row=>{row.status='New'});
  const host=document.createElement('div'),root=createRoot(host);
  const click=async(label:string)=>act(async()=>{[...host.querySelectorAll('button')].find(b=>b.textContent?.includes(label))!.click()});
  try {
    await act(async()=>root.render(<MemoryRouter initialEntries={['/bakery/cake-master?tab='+view]}><CakeMasterDashboard/></MemoryRouter>));
    for(const n of [876,878,879])expect(host.textContent).toContain('SNB-ADV-'+n);
    expect(host.textContent).not.toContain('old-0');
    await click('Slip 146');
    await click('Accept Order');
    expect(host.textContent).toContain('Baking');
    await click('Slip 146');
    await click('Send to Packing');
    expect(state.rows[1000].status).toBe('Ready for Packing');
    await click('Refresh');
    for(const slip of [146,148,149])expect(host.textContent).toContain('Slip '+slip);
  }finally{act(()=>root.unmount())}
});



it('defaults to all unfinished work from both branches and refreshes after reconnect',async()=>{
 const host=document.createElement('div'),root=createRoot(host);
 const click=async(label:string)=>act(async()=>{[...host.querySelectorAll('button')].find(b=>b.textContent?.includes(label))!.click()});
 const row=state.rows[1001];
 state.rows.push(
   {...row,id:'1003',branch:'VRSNB',order_no:'VRSNB-OLD',delivery_date:'2026-11-02',status:'Baking'},
   {...row,id:'1004',branch:'VRSNB',order_no:'VRSNB-FUTURE',delivery_date:'2027-01-03',status:'New'},
   {...row,id:'1005',branch:'SNB',order_no:'SNB-CORRECT',delivery_date:'',status:'Correction Required'},
   {...row,id:'1006',branch:'VRSNB',order_no:'VRSNB-VOID',status:'Cancelled'},
 );
 try {
  await act(async()=>root.render(<MemoryRouter initialEntries={['/bakery/cake-master']}><CakeMasterDashboard/></MemoryRouter>));
  for(const id of ['VRSNB-OLD','VRSNB-FUTURE','SNB-CORRECT','SNB-ADV-878'])expect(host.textContent).toContain(id);
  expect(host.textContent).not.toContain('VRSNB-VOID');
  state.rows.push({...row,id:'1007',branch:'VRSNB',order_no:'VRSNB-NEW',status:'New'});
  await act(async()=>{window.dispatchEvent(new Event('online'))});
  expect(host.textContent).toContain('VRSNB-NEW');
  await click('Today only');
  expect(host.textContent).not.toContain('VRSNB-OLD');
  expect(host.textContent).toContain('VRSNB-NEW');
  await click('All dates');
  await click('Cancelled');
  expect(host.textContent).toContain('VRSNB-VOID');
  await click('Active');
  expect(host.textContent).toContain('VRSNB-OLD');
 }finally{act(()=>root.unmount());state.rows.splice(1003)}
});
