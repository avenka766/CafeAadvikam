import {financialLineTotal} from '@/lib/financialRounding';

export const smallCakeFee = (kg:number) => kg > 0 && kg <= 0.600 ? 50 : 0;

// Checkout validates quantity × unit price. Keep the original rate alongside
// the effective rate so weight edits never scale or compound a flat charge.
export function birthdayPricing(branch:string, item:{category:string;uom:string;price:number}, kg:number) {
  if (branch !== 'SNB' || item.uom !== 'Kgs' || item.category.trim().toLowerCase() !== 'birthday cakes') return undefined;
  const fee = smallCakeFee(kg);
  const lineTotal = financialLineTotal(kg,item.price) + fee;
  return {
    birthdayRate: item.price, birthdayFee: fee,
    price: fee ? Number((lineTotal / kg).toFixed(8)) : item.price,
    lineTotal,
  };
}
