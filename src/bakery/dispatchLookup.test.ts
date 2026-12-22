import {expect,it} from 'vitest';
import {dispatchLookup} from './dispatchLookup';

it('prefers Admin Items over branch names, then checks branch records and unambiguous variants',()=>{
  const {categoryOf}=dispatchLookup([
    {name:'DILPASAND',category:'Bakery'},{name:'EGG PUFF',category:'Puffs'},
    {name:'Oats Biscuit',category:'Cookies'},{name:'Bombay Mixture',category:'Savouries'},
    {name:'Spl sweets mix 250g',category:'Sweets'},{name:'Banana Cake',category:'Bakery'},
  ],[{name:'Dilpasand',category:'Others',branch:'SNB'},{name:'Honey Cake',category:'CAKE',branch:'VRSNB'}]);
  expect(categoryOf(' Dil Pasand ','SNB')).toBe('Bakery');
  expect(categoryOf('DILPASAND','SNB')).toBe('Bakery');
  expect(categoryOf('Egg Puffs (pcs)','Hosur')).toBe('Puffs');
  expect(categoryOf('OATS BISCUITS','SNB')).toBe('Cookies');
  expect(categoryOf('Bombay Mixture 500G','Sales')).toBe('Savouries');
  expect(categoryOf('SPL SWEET MIX 250G','Sales')).toBe('Sweets');
  expect(categoryOf('Banana Cake (kg)','SNB')).toBe('Bakery');
  expect(categoryOf('Honey Cake','VRSNB')).toBe('Cakes');
  expect(categoryOf('DILPASAND','Cake')).toBe('Cakes');
  expect(categoryOf('Custom','Cake')).toBe('Cakes');
  expect(categoryOf('Custom','SNB')).toBe('Other');
});
it('keeps exact categories for different packs and avoids guessing ambiguous matches',()=>{
  const {categoryOf}=dispatchLookup([{name:'Mix 1kg',category:'Bakery'},{name:'Mix 500G',category:'Sweets'}]);
  expect(categoryOf('Mix 1kg','Sales')).toBe('Bakery');
  expect(categoryOf('Mix 500g','Sales')).toBe('Sweets');
  expect(categoryOf('Mix 250g','Sales')).toBe('Other');
});
