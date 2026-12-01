import IssueForm, { type StockDeductionTab } from './StockExtraIssueForm';
import { useSearchParams } from 'react-router-dom';
import { StockProductionOrders, useStockProduction } from './StockProductionOrders';
import { stockWorkspaceTabs } from '@/lib/routing';
import { useState } from 'react';
import { Download, Layers3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateFilter, Field, MaterialTable, WorkbookImport, WorkspaceHeader, fieldClass,
  panelClass, ReportSection, useMaterialWorkspace } from './MaterialWorkspaceControls';
import { materialRequest, stockStatus, type Material, type StockData } from './materialWorkspace';
import { downloadMaterialWorkbook, stockImportSheet, stockSheets } from './materialWorkspaceExcel';

export default function StockWorkspace() {
  const workspace = useMaterialWorkspace<StockData>('stock_read');
  const [params] = useSearchParams();
  const tab = stockWorkspaceTabs.find(item => item === params.get('tab')) ?? stockWorkspaceTabs[0];
  const [deductionTab, setDeductionTab] = useState<StockDeductionTab>('Recipe Materials');
  const productionTab = tab === 'Orders' || (tab === 'Custom Stock Deduction' && deductionTab === 'Recipe Materials');
  const production = useStockProduction(productionTab, tab === 'Orders' ? 'orders' : 'custom');
  const [releasedCard, setReleasedCard] = useState<string>();
  const saveProduction = (action: 'release_production' | 'production_extra', payload: object) => workspace.run(async () => {
    if (action === 'release_production') setReleasedCard(undefined);
    const result = await production.save(action, payload);
    if (action === 'release_production') setReleasedCard(result.card);
    await workspace.reload(true);
  }, action === 'production_extra' ? 'Extra deduction recorded against the root card.' : undefined);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [unit, setUnit] = useState('');
  const [level, setLevel] = useState('');
  const [availability, setAvailability] = useState('');
  const { data, dates, busy, loading, readError } = workspace;
  const sheets = data && stockSheets(data, dates.from);
  const categoryOf = (item: Pick<Material, 'category'>) => item.category || 'Uncategorized';
  const inventory = [...(data?.materials ?? []), ...(data?.opening ?? [])];
  const categories = [...new Set(inventory.map(categoryOf))].sort();
  const units = [...new Set(inventory.map(item => item.unit))].sort();
  const matches = (item: Omit<Material, 'id'>) => item.name.toLowerCase().includes(search.trim().toLowerCase())
    && (!category || categoryOf(item) === category) && (!unit || item.unit === unit)
    && (!level || stockStatus(item) === level)
    && (!availability || (availability === 'in' ? item.quantity > 0 : item.quantity <= 0));
  const visible = data?.materials.filter(matches) ?? [];
  const opening = data && stockSheets({ ...data, outward: [], materials: [],
    opening: data.opening.filter(matches).sort((a, b) => categoryOf(a).localeCompare(categoryOf(b)) || a.name.localeCompare(b.name)) }, dates.from)[0];
  const low = data?.materials.filter(item => stockStatus(item) === 'Below minimum').length ?? 0;
  const high = data?.materials.filter(item => stockStatus(item) === 'Above maximum').length ?? 0;

  return <main className="mx-auto grid min-w-0 max-w-[1500px] grid-cols-[minmax(0,1fr)] gap-4 px-3 py-4 sm:px-6">
    <WorkspaceHeader title="Stock" subtitle="Stock & material movement" icon={<Layers3 className="size-6" />}
      tools={<Button variant="secondary" disabled={!sheets || busy || loading || !!readError}
        onClick={() => void workspace.run(async () => {
          const latest = await materialRequest<StockData>('stock_read', dates);
          await downloadMaterialWorkbook('Stock-' + dates.from + '.xlsx', stockSheets(latest, dates.from));
        })}>
        <Download className="size-4" /> Download Excel report
      </Button>} />
    {tab === 'Orders' && releasedCard && <p role="status" className="rounded-lg border border-teal-400/50 bg-teal-500/10 p-3 text-sm">Sent to production. Raw materials deducted. Root Card {releasedCard}.</p>}
    {workspace.message && <p role="status" className="rounded-lg border border-teal-400/50 bg-teal-500/10 p-3 text-sm">{workspace.message}</p>}
    {(workspace.writeError || readError) && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">{workspace.writeError || readError}</p>}
    {(tab === 'Opening Stock' || tab === 'Outward Report' || !data) && <section className={panelClass}>
      <DateFilter dates={dates} change={workspace.setDates} refresh={() => void workspace.reload()} loading={loading} />
    </section>}
    {loading && <p role="status" className="text-sm text-muted-foreground">Loading stock records…</p>}
    {data && tab === 'Opening Stock' && <>
      <section className={panelClass + ' space-y-3'}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 className="font-semibold">Available now</h2><p className="text-sm text-muted-foreground">{data.materials.length} materials · {low} below minimum · {high} above maximum</p></div>
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Find raw material"><Input type="search" placeholder="Search by name" value={search} onChange={event => setSearch(event.target.value)} /></Field>
          <Field label="Category"><select className={fieldClass} value={category} onChange={event => setCategory(event.target.value)}>
            <option value="">All categories</option>{categories.map(value => <option key={value}>{value}</option>)}
          </select></Field>
          <Field label="Unit"><select className={fieldClass} value={unit} onChange={event => setUnit(event.target.value)}>
            <option value="">All units</option>{units.map(value => <option key={value}>{value}</option>)}
          </select></Field>
          <Field label="Stock level"><select className={fieldClass} value={level} onChange={event => setLevel(event.target.value)}>
            <option value="">All levels</option>{['Below minimum', 'Normal', 'Above maximum'].map(value => <option key={value}>{value}</option>)}
          </select></Field>
          <Field label="Availability"><select className={fieldClass} value={availability} onChange={event => setAvailability(event.target.value)}>
            <option value="">All materials</option><option value="in">In stock</option><option value="out">Out of stock</option>
          </select></Field>
        </div>
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">{visible.length} matching materials</p>
          {(search || category || unit || level || availability) && <Button variant="ghost" onClick={() => {
            setSearch(''); setCategory(''); setUnit(''); setLevel(''); setAvailability('');
          }}>Clear filters</Button>}
        </div>
        {categories.filter(value => visible.some(item => categoryOf(item) === value)).map(value => <details key={value} open className="rounded-lg border p-3">
          <summary className="cursor-pointer font-medium">{value}</summary>
          <MaterialTable label={value + ' stock'} empty="No raw materials match your filters."
            headings={['Raw material', 'Total', 'UOM', 'Packet size', 'Packet UOM', 'Minimum', 'Maximum', 'Stock level']}
            rows={visible.filter(item => categoryOf(item) === value).map(item => [item.name, item.quantity, item.unit,
              item.packet_size ?? '', item.packet_unit ?? '', item.minimum ?? 0, item.maximum ?? '-', stockStatus(item)])} />
        </details>)}
      </section>
      {!loading && !readError && opening && <ReportSection key="opening" sheet={opening} empty={data.opening.length
        ? 'No opening balances match your filters.' : 'No opening balance was captured for this date. Snapshots are recorded at midnight India time.'} />}
    </>}
    {!loading && !readError && sheets && tab === 'Outward Report' && <ReportSection key="outward" sheet={sheets[1]} groupColumn={0} empty="No material issues were recorded during this date range." />}
    {productionTab && production.error && <div role="alert" className={panelClass}>{production.error} <Button variant="outline" onClick={() => void production.refresh()}>Retry</Button></div>}
    {productionTab && !production.data && !production.error && <p role="status">Loading orders and root cards…</p>}
    {data && production.data && tab === 'Orders' && <StockProductionOrders orders={production.data.orders} materials={data.materials}
      busy={busy || !!readError || !!production.error} refresh={() => void production.refresh()} send={payload => saveProduction('release_production',payload)}/>}
    {data && tab === 'Custom Stock Deduction' && <IssueForm cards={production.error ? [] : production.data?.cards ?? []} materials={data.materials}
      tab={deductionTab} changeTab={setDeductionTab} busy={busy || !!readError}
      submitRecipe={payload => saveProduction('production_extra', payload)}
      submitCustom={payload => workspace.save('issue', { ...payload, section: 'Production', recipe: 'Custom deduction' }, 'Custom deduction recorded.')} />}
    {data && tab === 'Bulk Import' && <WorkbookImport kind="stock" busy={busy || !!readError}
      instruction="Edit Qty or enter Total in the stock UOM. Add Packet size, Packet UOM and Category when applicable. Leave Downloaded Qty unchanged for existing materials and blank for new rows."
      download={() => void workspace.run(async () => {
        const latest = await materialRequest<StockData>('stock_read', dates);
        await downloadMaterialWorkbook('Stock-Import-Template.xlsx', [stockImportSheet(latest.materials)]);
      })}
      upload={rows => workspace.save('stock_import', { rows }, 'Workbook applied. Raw material stock and thresholds are up to date.')} />}
  </main>;
}

