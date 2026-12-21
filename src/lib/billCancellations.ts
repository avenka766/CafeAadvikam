export function cancellationKind(no:unknown, reason:unknown) {
  const text=String(reason??'').trim();
  if (/-ADV-CANCEL-/i.test(String(no)) || /^(advance order cancelled|cancelled advance order):/i.test(text)) return 'Advance';
  if (/-CREDIT-CANCEL-/i.test(String(no)) || /^credit bill cancellation:/i.test(text)) return 'Credit';
  if (/-CANCEL-/i.test(String(no)) || /^bill (cancellation|cancelled):/i.test(text)) return 'Sale';
  return '';
}
export type Cancellation={branch:string;bill:string;kind:string;date:string;reason:string;amount:number;refund:number|string;mode:string;receipt:string;status:string};
export const billKey=(branch:unknown,no:unknown)=>String(branch)+'|'+String(no);
type Raw=Record<string,any>;
export function separateCancellations(headers:Raw[],receipts:Raw[],orders:Raw[]=[]) {
  const entries=new Map<string,Cancellation>();
  const put=(r:Cancellation)=>entries.set(billKey(r.branch,r.bill),r);
  for(const h of headers){
    if(h.bill_type==='return'||!/cancel|void/i.test(h.status))continue;
    put({branch:h.branch,bill:h.bill_no,kind:h.bill_type==='credit'?'Credit':/advance/.test(h.bill_type)?'Advance final':'Sale',
      date:h.cancelled_at||h.created_at,amount:Number(h.total),reason:h.cancellation_reason||h.notes||'',receipt:'',refund:'',mode:'',status:'Cancelled'});
  }
  const returns=receipts.filter(r=>{
    const kind=cancellationKind(r.return_no,r.reason);
    if(!kind)return true;
    put({branch:r.branch,bill:r.bill_no,kind,date:r.created_at,amount:Number(r.amount),reason:r.reason,receipt:r.return_no,
      refund:r.payment_mode==='credit_adjustment'?0:r.refund_amount!=null?Number(r.refund_amount):kind==='Advance'?Number(r.amount):'',
      mode:r.payment_mode,status:'Cancelled'});
    return false;
  });
  for(const o of orders){
    const p=o.payload||{};
    const bill=o.record_no||p.orderNo;
    if(!bill)continue;
    const old=entries.get(billKey(o.branch,bill));
    put({branch:o.branch,bill,kind:'Advance',date:p.cancelledAt||o.updated_at,amount:Number(o.amount??old?.amount??0),
      reason:p.cancellationReason||old?.reason||'',receipt:p.refundNo||old?.receipt||'',refund:p.refundAmount??old?.refund??'',
      mode:p.refundMode||old?.mode||'',status:'Cancelled'});
  }
  return {entries,returns};
}
