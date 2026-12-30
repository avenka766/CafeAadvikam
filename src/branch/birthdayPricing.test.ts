import {it, expect} from 'vitest';
import {birthdayPricing} from './birthdayPricing';
import {calculateCakePrice, CAKE_TYPE_PRICES, snbCakeTotal} from './cakePricing';
import {financialLineTotal} from '@/lib/financialRounding';

const item={price:1000,category:'Birthday Cakes',uom:'Kgs'};
it.each([[0.001,51],[0.5,550],[0.599,649],[0.6,650],[0.601,601],[1,1000],[0.6,650]])('prices %s kg at %s including the flat fee only once',(kg,expected)=>{
  const line=birthdayPricing('SNB',item,kg)!;
  expect(line.lineTotal).toBe(expected);
  expect(financialLineTotal(kg,line.price)).toBe(expected);
  expect(calculateCakePrice({branch:'SNB',cakeTypeId:'butter-fondant',weightKg:kg,design:'Normal'}).total).toBe(expected);
});
it('excludes other branches, other categories and pieces',()=>{
  for(const branch of ['VRSNB','Hosur'])expect(birthdayPricing(branch,item,0.6)).toBeUndefined();
  expect(birthdayPricing('SNB',{...item,category:'Cakes'},0.6)).toBeUndefined();
  expect(birthdayPricing('SNB',{...item,uom:'Nos'},0.6)).toBeUndefined();
  expect(birthdayPricing('SNB',item,0)?.birthdayFee).toBe(0);
  expect(calculateCakePrice({branch:'VRSNB',cakeTypeId:'butter-fondant',weightKg:0.6,design:'Normal'}).total).toBe(600);
});
it('matches checkout and advance pricing at every gram through the boundary',()=>{
  for(const cake of CAKE_TYPE_PRICES)for(let g=1;g<=601;g++){
    const kg=g/1000;
    const line=birthdayPricing('SNB',{...item,price:cake.perKg},kg)!;
    expect(financialLineTotal(kg,Number(line.price.toFixed(2)))).toEqual(line.lineTotal);
    expect(calculateCakePrice({branch:'SNB',cakeTypeId:cake.id,weightKg:kg,design:'Normal'}).total).toBe(Math.round(line.lineTotal));
  }
});
it('does not scale the flat fee with design or revised weight',()=>{
 const order={branch:'SNB',cakeTypeId:'butter-fondant',baseRate:1000,designType:'Custom 20%' as const,topperCharge:10};
 expect(snbCakeTotal(order,0.6)).toBe(780);
 expect(snbCakeTotal(order,1)).toBe(1210);
 expect(snbCakeTotal(order,0.5)).toBe(660);
});
