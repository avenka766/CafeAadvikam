// Filter by the printed party name. Keep anonymous accounts distinct.
export function partyKey(credit:{customerName:string;id:string}) {
  return credit.customerName?.trim().replace(/\s+/g,' ').toLowerCase() || 'unnamed-'+credit.id;
}
