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
      eq(key:string,value:string){expect(key).toBe('delivery_date');rows=rows.filter(r=>r.delivery_date===value);return this},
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
    expect(host.textContent).toContain(view==='today'?'Dispatched (0)':'Dispatched (1000)');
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


