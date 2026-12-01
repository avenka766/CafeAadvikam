import IssueForm, { type StockDeductionTab } from './StockExtraIssueForm';
import { useSearchParams } from 'react-router-dom';
import { StockProductionOrders, useStockProduction } from './StockProductionOrders';
import { stockWorkspaceTabs } from '@/lib/routing';
import { useState } from 'react';
import { Download, Layers3, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateFilter, Field, WorkbookImport, WorkspaceHeader, fieldClass,
  panelClass, ReportSection, useMaterialWorkspace } from './MaterialWorkspaceControls';
import { dateKey, materialRequest, type StockData } from './materialWorkspace';
import { downloadMaterialWorkbook, openingStockSheet, stockImportSheet, stockSheets } from './materialWorkspaceExcel';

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
  const [category, setCategory] = useState('');
  const { data, dates, busy, loading, readError } = workspace;
  const sheets = data && stockSheets(data);
  const categories = [...new Set(data?.opening.map(item => item.category || 'Uncategorized'))].sort();
  const selectedCategory = categories.includes(category) ? category : '';
  const opening = data && openingStockSheet(data.opening.filter(item => !selectedCategory
    || (item.category || 'Uncategorized') === selectedCategory));

  return <main className="mx-auto grid min-w-0 max-w-[1500px] grid-cols-[minmax(0,1fr)] gap-4 px-3 py-4 sm:px-6">
    <WorkspaceHeader title="Stock" subtitle="Stock & material movement" icon={<Layers3 className="size-6" />}
      tools={<Button variant="secondary" disabled={!sheets || busy || loading || !!readError}
        onClick={() => void workspace.run(async () => {
          const latest = await materialRequest<StockData>('stock_read', dates);
          await downloadMaterialWorkbook('Stock-' + dates.from + '.xlsx', stockSheets(latest));
        })}>
        <Download className="size-4" /> Download Excel report
      </Button>} />
    {tab === 'Orders' && releasedCard && <p role="status" className="rounded-lg border border-teal-400/50 bg-teal-500/10 p-3 text-sm">Sent to production. Raw materials deducted. Root Card {releasedCard}.</p>}
    {workspace.message && <p role="status" className="rounded-lg border border-teal-400/50 bg-teal-500/10 p-3 text-sm">{workspace.message}</p>}
    {(workspace.writeError || readError) && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">{workspace.writeError || readError}</p>}
    {tab === 'Outward Report' && <section className={panelClass}>
      <DateFilter dates={dates} change={workspace.setDates} refresh={() => void workspace.reload()} loading={loading} />
    </section>}
    {loading && <p role="status" className="text-sm text-muted-foreground">Loading stock records…</p>}
    {tab === 'Opening Stock' && <ReportSection key="opening" sheet={opening ?? openingStockSheet([])}
      searchLabel="Find material" empty={loading ? 'Loading opening balances.' : readError ? 'Opening stock could not be loaded.'
        : data?.opening.length ? 'No opening balances match this category.' : 'No opening balance was captured for this date.'}
      filters={<>
        <Field label="Item category"><select className={fieldClass} value={selectedCategory} disabled={loading}
          onChange={event => setCategory(event.target.value)}>
          <option value="">All categories</option>
          {categories.map(value => <option key={value}>{value}</option>)}
        </select></Field>
        <Field label="Snapshot date"><Input type="date" value={dates.from} max={dateKey()}
          onChange={event => {
            const day = event.target.value;
            if (day) workspace.setDates({ from: day, through: day });
          }} /></Field>
        <Button variant="outline" type="button" disabled={loading} onClick={() => void workspace.reload()}>
          <RefreshCw className="size-4" /> Refresh
        </Button>
      </>} />}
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

