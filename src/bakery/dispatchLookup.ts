import { closingStockItemSlug } from './itemMatcher';

export type CatalogueItem = {name:string; category:string};
export type BranchItem = CatalogueItem & {branch:string};
const exact = (name:string) => name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
function variant(name:string) {
  // Keep flavour and other qualifiers. Ignore only units and pack sizes.
  const base = exact(name).replace(/\((\d+)\)(g|kg)$/,'$1$2').replace(/\s*\(?\s*\d+(?:\.\d+)?\s*(?:g|gm|gms|grams?|kgs?|ml|ltr?|litres?|pcs)\s*\)?$/i,'');
  return /^[\x00-\x7f]*$/.test(base) ? closingStockItemSlug(base).replaceAll('-','') : base;
}

// Older invoices and shop price lists use different names for these products.
const aliases = new Map(Object.entries({
  pannerpuff:'Paneer Puff', cutlert:'Cutlet', madhurvada:'Madur Vada',
  jangri:'Jangiri', mangloremix:'Mangalore Mixture', onionsamosa:'Samosa',
  splmotiladdu:'Spl Mothi Laadu', mothiladdu:'Spl Mothi Laadu',
  potatochip:'Chips', splmixture:'SNB Special Mixture',
}));
function bakeryAlias(key:string) {
  if (key==='spldonut' || key==='spldonutl') return 'Spl Doughnut';
  if (/^donut(chocolate|vanilla|vennila)$/.test(key)) return 'Donut';
  if (key==='eggpuffhalf') return 'Egg Puff';
  if (key==='splsweet') return 'Spl sweets mix';
  if (key==='mixture') return 'Regular Mixture';
  return aliases.get(key);
}

function index(items:CatalogueItem[]) {
  const names = new Map<string,string>();
  const packed = new Map<string,string>();
  const packKey = (value:string) => exact(value).replace(/[()\s-]/g,'').replace(/(\d)(grams?|gms?)$/, '$1g');
  const variants = new Map<string,string>();
  function add(map:Map<string,string>, key:string, category:string) {
    if (!key || !category) return;
    // Conflicting pack/branch categories must never depend on fetch order.
    map.set(key, map.has(key) && map.get(key)!==category ? 'Other' : category);
  }
  for (const item of items) {
    add(names,exact(item.name),item.category);
    add(packed,packKey(item.name),item.category);
    add(variants,variant(item.name),item.category);
  }
  return (name:string) => names.get(exact(name)) ?? packed.get(packKey(name)) ?? variants.get(variant(name));
}

const branchGroups:Record<string,string[]> = {
  Sweets:['sweets','spl sweets','spl sweet','reg sweet','halwa','jamun','mysore pak','cashew sweets','burfi','peda','laddu','cashew laddu'],
  Savouries:['savories','savouries','sevaries','muruku','muruk','chips','mixture','mixtures','pakoda','nippat','dal','vada'],
  Cakes:['cake','cakes','cakes (by kg)','birthday cakes','cake roll'],
  Cookies:['cookies','cashew biscuit'], Bakery:['bakery','baklava'], Other:['others','other'],
};
const groups = new Map(Object.entries(branchGroups).flatMap(([group,keys])=>keys.map(key=>[key,group] as const)));

// Free-text entries with no catalogue row. Keep unknown descriptions separate.
const legacyGroups = new Map(Object.entries({
  breakfast:'Meals', lunch:'Meals', dinner:'Meals', cooldrink:'Beverages',
  chocolate:'Chocolate', chocolatebox:'Chocolate', combopack:'Mix & Combo',
  giftboxcombo:'Mix & Combo', regsweet:'Sweets', regsweetmix:'Sweets',
  rasamalaimalaikulla:'Sweets', badusha:'Sweets', suryakala:'Sweets',
  cooky:'Cookies', cookie:'Cookies', springrole:'Snacks', springroll:'Snacks', hotdogbun:'Bakery', birthdaybutterstochbuttercream:'Cakes',
  delivercharge:'Charges', deliverycharge:'Charges', transportcharge:'Charges',
}));

export function dispatchLookup(items:CatalogueItem[], branches:BranchItem[]=[]) {
  const bakery = index(items);
  const normalized = branches.map(i=>({...i,category:groups.get(exact(i.category)) ?? i.category.trim()}));
  const shared = index(normalized);
  const local = new Map([...new Set(normalized.map(i=>i.branch))].map(branch=>
    [branch,index(normalized.filter(i=>i.branch===branch))] as const));
  const categoryOf = (name:string, scope:string) => {
    if (scope==='Cake') return 'Cakes';
    const admin = bakery(name);
    if (admin) return admin;
    const key = variant(name.replace(/\s*\u20b9\s*\d+$/, '').replace(/\s+\.\d+$/, ''));
    const alias = bakeryAlias(key);
    const matched = alias && bakery(alias);
    if (matched) return matched;
    if (/^birthday(prime|premium)?(flavour)?(pastry)?(cake)?[0-9]*$/.test(key)
        || key==='cake' || key==='doublechocolate') return 'Cakes';
    const branch = scope==='Hosur' ? 'SNB' : scope;
    return local.get(branch)?.(name) ?? shared(name) ?? legacyGroups.get(key) ?? 'Other';
  };
  return {categoryOf, options:[...new Set([...items.map(i=>i.category),'Cakes','Other'])].sort()};
}
