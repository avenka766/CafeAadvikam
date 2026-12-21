import { useMemo, useState } from 'react';
import { BAKERY_ITEMS } from './types';
import type { DispatchInvoiceRecord } from './dispatchInvoice';

const catalog = new Map(BAKERY_ITEMS.map(i => [i.name.trim().toLowerCase(), i.category]));
export const categoryOf = (name:string) => catalog.get(name.trim().toLowerCase()) || 'Other';
type Invoice = { invoiceNo:string; date:string; scopeLabel:string; party:string; total:number; status:string; record?:DispatchInvoiceRecord; printRecord?:DispatchInvoiceRecord };

export function categoryLines(row:Invoice) {
  const items = (row.record ?? row.printRecord)!.items;
  const lines = items.length ? items : [{itemName:'Unallocated',quantity:0,unit:'',lineTotal:0}];
  const weight = lines.reduce((sum,i)=>sum + Number(i.lineTotal),0);
  const cents = row.status === 'cancelled' ? 0 : Math.round(row.total*100);
  let cumulative=0, used=0;
  return lines.map((item,index)=>{
    cumulative += Number(item.lineTotal);
    const next = index===lines.length-1 ? cents : weight ? Math.round(cents*cumulative/weight) : 0;
    const value=(next-used)/100;
    used=next;
    return { invoice:row.invoiceNo, date:row.date, branch:row.scopeLabel, party:row.party,
      category:categoryOf(item.itemName), item:item.itemName, qty:item.quantity, unit:item.unit, value, status:row.status };
  });
}

export function useDispatchCategories<T extends Invoice>(input:T[]) {
  const [category,setCategory]=useState('');
  const [branch,setBranch]=useState('');
  const report=useMemo(()=>{
    const groups=new Map<string,{branch:string;category:string;value:number}>();
    const detail:ReturnType<typeof categoryLines>=[];
    const rows=input.flatMap(row=>{
      if(branch && row.scopeLabel!==branch) return [];
      const lines=categoryLines(row).filter(i=>!category || i.category===category);
      if(!lines.length) return [];
      detail.push(...lines);
      for(const line of lines){
        const key=JSON.stringify([line.branch,line.category]);
        const group=groups.get(key) ?? {branch:line.branch,category:line.category,value:0};
        group.value=Math.round((group.value+line.value)*100)/100;
        groups.set(key,group);
      }
      return [category ? {...row,total:Math.round(lines.reduce((s,i)=>s+i.value,0)*100)/100,itemCount:lines.length}:row];
    });
    return {rows,detail,summary:[...groups.values()].sort((a,b)=>a.branch.localeCompare(b.branch)||a.category.localeCompare(b.category))};
  },[input,category,branch]);
  const columns=(keys:string[])=>keys.map(key=>({key,header:key==='value'?'Net value (INR)':key[0].toUpperCase()+key.slice(1),width:key==='item'?32:20}));
  const sheets=[
    {name:'Branch by category',title:'Dispatch value after discounts and returns (cancelled = 0)',columns:columns(['branch','category','value']),rows:report.summary},
    {name:'Category details',title:'Net value allocated by item',columns:columns(['invoice','date','branch','party','category','item','qty','unit','value','status']),rows:report.detail},
  ];
  const controls=<section className="rounded-2xl border bg-white p-4 space-y-3">
    <div className="flex flex-wrap items-center gap-3"><strong>Dispatch by category</strong>
    <select className="rounded-lg border p-2" aria-label="Dispatch category" value={category} onChange={e=>setCategory(e.target.value)}>
      <option value="">All categories</option>{[...new Set([...catalog.values(),'Other'])].map(c=><option key={c}>{c}</option>)}
    </select>
    <select className="rounded-lg border p-2" aria-label="Dispatch branch" value={branch} onChange={e=>setBranch(e.target.value)}>
      <option value="">All branches</option>{[...new Set([...input.map(r=>r.scopeLabel),branch])].filter(Boolean).sort().map(c=><option key={c}>{c}</option>)}
    </select></div>
    <div className="flex flex-wrap gap-2">{report.summary.map(g=><div key={g.branch+'-'+g.category} className="rounded-xl bg-slate-50 px-3 py-2 text-xs">{g.branch} · {g.category}<strong className="block text-base">{g.value.toLocaleString('en-IN',{style:'currency',currency:'INR'})}</strong></div>)}</div>
    <p className="text-xs text-slate-600">Totals and Excel follow the filters. Values reflect discounts and returns. Cancelled invoices contribute zero. Printing keeps the full invoice.</p>
  </section>;
  return {...report,controls,sheets,category};
}
