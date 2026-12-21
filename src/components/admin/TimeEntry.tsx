import { useState } from 'react';
import {dayPunches,punchSummary,formatWorkDuration,type AttendanceTimes,type Punch} from '@/lib/attendanceHours';

type Props={
  period:string; days:number; employees:{id:string;name:string;branch:string;paidSalary?:unknown}[];
  getDay:(id:string,day:number)=>AttendanceTimes;
  save:(id:string,day:number,value:AttendanceTimes)=>Promise<boolean>;
};

export default function TimeEntry({period,days,employees,getDay,save}:Props){
  const now=new Date(Date.now()+19800000).toISOString();
  const [day,setDay]=useState(now.startsWith(period)?Number(now.slice(8,10)):1);
  const [drafts,setDrafts]=useState<Record<string,Punch[]>>({});
  const [busy,setBusy]=useState('');
  const [message,setMessage]=useState('');
  return <section className="mx-4 rounded-2xl border bg-card p-4">
    <div className="flex flex-wrap items-center gap-3"><h2 className="font-bold">Employee time entries</h2>
      <select className="rounded-lg border p-2" aria-label="Work date" value={day} onChange={e=>{setDay(+e.target.value);setMessage('')}}>
        {Array.from({length:days},(_,i)=><option key={i} value={i+1}>{period}-{String(i+1).padStart(2,'0')}</option>)}
      </select>
      <span role="status" className="text-sm">{message}</span>
    </div>
    <p className="my-3 text-xs text-muted-foreground">Save each employee before leaving this tab. Leave the last OUT blank for an open shift. Earlier OUT means next day. Breaks and open shifts are excluded. Attendance and pay flags stay unchanged.</p>
    {employees.map(e=>{
      const key=e.id+'-'+day;
      const pairs=drafts[key]??dayPunches(getDay(e.id,day));
      const change=(next:Punch[])=>{setDrafts(d=>({...d,[key]:next}));setMessage('')};
      const total=punchSummary(pairs);
      return <fieldset key={key} disabled={!!busy||!!e.paidSalary} className="grid gap-3 border-t py-4 md:grid-cols-[1fr_2fr_1fr]">
        <div><strong>{e.name}</strong><p className="text-xs">{e.branch}{e.paidSalary?' · Payroll locked':''}</p></div>
        <div className="space-y-2">{pairs.map((pair,i)=><div className="flex flex-wrap gap-2 items-center" key={i}>
          {(['in_time','out_time'] as const).map(field=><label key={field} className="text-xs">{field==='in_time'?'IN':'OUT'} <input type="time" className="rounded-lg border p-2" value={pair[field]} onChange={ev=>change(pairs.map((p,j)=>j===i?{...p,[field]:ev.target.value}:p))}/></label>)}
          <button className="text-xs text-red-700" onClick={()=>change(pairs.length===1?[{in_time:'',out_time:''}]:pairs.filter((_,j)=>i!==j))}>Remove</button>
        </div>)}
        <button disabled={!!total.error||total.open||!total.shifts} className="text-sm text-blue-700 disabled:opacity-40" onClick={()=>change([...pairs,{in_time:'',out_time:''}])}>+ Add shift</button>
        {total.error&&<p className="text-xs text-red-700">{total.error}</p>}</div>
        <div className="flex gap-3 items-center"><strong>{total.error?'—':formatWorkDuration(total.minutes)}{total.open?' · Open':''}</strong>
        <button className="rounded-lg bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-40" disabled={!drafts[key]||!!total.error} onClick={async()=>{
          setBusy(key);
          const ok=await save(e.id,day,{in_time:pairs[0].in_time||null,out_time:pairs[0].out_time||null,extra_shifts:pairs.slice(1)});
          if(ok)setDrafts(d=>{const next={...d};delete next[key];return next});
          setMessage(e.name+(ok?' saved':' could not be saved. Retry.'));
          setBusy('');
        }}>{busy===key?'Saving…':'Save'}</button></div>
      </fieldset>
    })}
  </section>
}
