import { lazy, Suspense, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ClipboardCheck, Download, Plus, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { grnWorkspaceTabs as tabs } from '@/lib/routing';
import { useAuthStore } from '@/stores/authStore';
import { DateFilter, Field, MaterialTable, WorkbookImport, WorkspaceHeader, panelClass,
  ReportSection, useMaterialWorkspace } from './MaterialWorkspaceControls';
import { PurchaseOrderForm, ReceiptForm, ReviewForm } from './GrnWorkspaceForms';
import { displayDate, poNumber, statusLabel, type PurchaseData, type PurchaseOrder } from './materialWorkspace';
import { downloadMaterialWorkbook, purchaseSheets, supplierHeadings } from './materialWorkspaceExcel';

const GrnAnalyticsTab = lazy(() => import('./GrnAnalyticsTab'));
type Tab = typeof tabs[number];
type Editor = { kind: 'po'; order: PurchaseOrder | null; suggestion?: { stockId: string; quantity: number } }
  | { kind: 'receive' | 'review'; order: PurchaseOrder };

function SupplierCatalogue({ data }: { data: PurchaseData }) {
  const [filter, setFilter] = useState('');
  const materials = new Map(data.materials.map(item => [item.id, item]));
  const rows = data.suppliers.map(supplier => {
    const entries = data.catalogue.filter(entry => entry.supplier_id === supplier.id);
    return { supplier, supplied: entries.flatMap(entry => {
      const material = materials.get(entry.stock_id);
      return material ? [material.name + ' (' + material.unit + ')' + (entry.preferred ? ' · Preferred' : '')] : [];
    }).join(', ') };
  }).filter(({ supplier, supplied }) => (supplier.business_name + ' ' + supplier.items_supplied + ' ' + supplied).toLowerCase().includes(filter.trim().toLowerCase()));
  return <section className={panelClass + ' space-y-3'}>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h2 className="font-semibold">Supplier directory</h2>
      <Field label="Find supplier or material"><Input type="search" value={filter} onChange={event => setFilter(event.target.value)} /></Field>
    </div>
    <MaterialTable key={filter} label="Suppliers" headings={['Supplier', 'Contact', 'Materials on file', 'GRN catalogue']}
      rows={rows.map(({ supplier, supplied }) => [supplier.business_name,
        [supplier.contact_name, supplier.phone, supplier.email].filter(Boolean).join(' · ') || '—',
        supplier.items_supplied || '—', supplied || '—'])} empty="No suppliers match your search." />
  </section>;
}

export default function GrnWorkspace({ ownerApprovals = false }: { ownerApprovals?: boolean }) {
  const canPurchase = useAuthStore(state => state.currentUser?.role === 'grn');
  const workspace = useMaterialWorkspace<PurchaseData>('purchase_read');
  const [params] = useSearchParams();
  const tab = ownerApprovals ? 'Approved Status' : tabs.find(item => item === params.get('tab')) ?? (canPurchase ? tabs[0] : 'Approved Status');
  const [editorTab, setEditorTab] = useState<Tab>(tab);
  const [editor, setEditor] = useState<Editor>();
  if (tab !== editorTab) {
    setEditorTab(tab);
    setEditor(undefined);
  }
  const { data, dates, loading, busy, readError } = workspace;
  const sheets = data && purchaseSheets(data, dates.from, dates.through);
  const openOrders = data?.orders.filter(order => order.status !== 'received') ?? [];
  const pending = data?.orders.filter(order => order.status === 'submitted') ?? [];
  const approved = data?.orders.filter(order => order.status === 'approved') ?? [];
  const coveringOrder = new Map(openOrders.filter(order => order.status !== 'rejected')
    .flatMap(order => order.lines.map(line => [line.stock_id, order] as const)));
  const suggestions = data?.materials.filter(item => item.quantity <= (item.minimum ?? 0)).map(item => {
    const shortage = Number((Math.max(item.minimum ?? 0, item.maximum ?? 0) - item.quantity).toFixed(6));
    const quantity = /^(pcs?|pieces?|nos?|numbers?)$/i.test(item.unit.trim()) ? Math.ceil(shortage) : shortage;
    const level = item.quantity <= 0 ? 'Out of stock' : item.quantity === item.minimum ? 'At minimum' : 'Below minimum';
    return { item, quantity: quantity > 0 ? quantity : 1, level, order: coveringOrder.get(item.id) };
  }).sort((a, b) => Number(b.item.quantity <= 0) - Number(a.item.quantity <= 0) || a.item.name.localeCompare(b.item.name)) ?? [];
  const close = () => setEditor(undefined);
  const open = (next: Editor) => { workspace.clearError(); setEditor(next); };
  const currentReview = editor?.kind === 'review' && !canPurchase && <ReviewForm key={editor.order.id}
    order={editor.order} busy={busy || !!readError}
    close={close} save={payload => workspace.save('review', payload, 'Purchase order reviewed.')} />;
  const orderItems = (order: PurchaseOrder) => <details className={ownerApprovals ? 'min-w-0 break-words' : 'min-w-32'}>
    <summary className="cursor-pointer font-medium">{order.lines.length} {order.lines.length === 1 ? 'item' : 'items'}{order.automatic && ' · Low stock'}</summary>
    <ul className="mt-2 space-y-1">
      {order.lines.map(line => <li key={line.stock_id}>{line.name} · {line.quantity} {line.unit} × ₹{line.price}</li>)}
    </ul>
    {order.notes && <p className="mt-2 text-muted-foreground">{order.notes}</p>}
    {order.review_note && <p className="mt-2 text-muted-foreground">Owner note · {order.review_note}</p>}
  </details>;
  const orderQueue = (queue: PurchaseOrder[], action: (order: PurchaseOrder) => React.ReactNode, title: string, empty: string) =>
    <section className={panelClass + ' min-w-0 space-y-3'}>
      <h2 className="font-semibold">{title}</h2>
      {ownerApprovals && queue.length > 0 ? <ul className="space-y-3">
        {queue.map(order => <li key={order.id} className="min-w-0 space-y-3 rounded-xl border p-3 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 break-words">
              <p className="font-semibold">{poNumber(order.number)}</p>
              <p className="text-sm text-muted-foreground">{order.supplier}</p>
            </div>
            <div className="text-sm">{action(order)}</div>
          </div>
          <p className="text-sm text-muted-foreground">{statusLabel[order.status]} · {displayDate(order.created_at)}</p>
          {orderItems(order)}
          {editor?.kind === 'review' && editor.order.id === order.id && currentReview}
        </li>)}
      </ul> : <MaterialTable key={title} label={title} headings={['PO number', 'Supplier', 'Items', 'Status', 'PO date', 'Action']}
        sortValues={queue.map(order => [order.number, order.supplier, order.lines.length, statusLabel[order.status], new Date(order.created_at),
          order.status === 'submitted' ? canPurchase ? 'Awaiting Owner' : 'Review'
            : order.status === 'approved' ? canPurchase ? 'Convert to GRN' : 'Ready to receive'
            : order.status === 'rejected' ? 'Edit and resubmit' : 'Edit draft'])}
        rows={queue.map(order => [poNumber(order.number), order.supplier, orderItems(order),
          statusLabel[order.status], displayDate(order.created_at), action(order)])} empty={empty} />}
    </section>;
  const pendingQueue = data && tab === 'Approved Status' && orderQueue(pending, order => canPurchase ? 'Awaiting Owner'
    : <Button type="button" size="sm" variant={ownerApprovals ? 'default' : 'outline'} disabled={busy || !!readError}
        onClick={() => open({ kind: 'review', order })}><ClipboardCheck className="size-4" /> Review</Button>,
    'Pending approval', 'No purchase orders are waiting for approval.');

  const Container = ownerApprovals ? 'section' : 'main';
  const receiveAction = (order: PurchaseOrder) => canPurchase
    ? <Button type="button" size="sm" variant="outline" disabled={busy || !!readError}
        onClick={() => open({ kind: 'receive', order })}>Convert to GRN</Button>
    : 'Ready to receive';

  return <Container className={ownerApprovals ? 'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4' : 'mx-auto grid min-w-0 max-w-[1500px] grid-cols-[minmax(0,1fr)] gap-4 px-3 py-4 sm:px-6'}>
    <WorkspaceHeader title={ownerApprovals ? "GRN purchase order approvals" : "GRN"} subtitle={ownerApprovals ? "Review purchase orders submitted by the GRN team" : "Purchase & GRN tracking"} icon={<Truck className="size-6" />}
      tools={<>
        {tab !== 'Analytics' && <Button variant="secondary" disabled={!sheets || busy || loading || !!readError}
          onClick={() => sheets && void workspace.run(() => downloadMaterialWorkbook('Purchases-' + dates.from + '-to-' + dates.through + '.xlsx', sheets))}>
          <Download className="size-4" /> Download Excel report
        </Button>}
        {canPurchase && tab === 'Daily PO Report' && <Button disabled={busy || !data || !!readError}
          onClick={() => open({ kind: 'po', order: null })}><Plus className="size-4" /> New PO</Button>}
      </>} />
    {workspace.message && <p role="status" className="rounded-lg border border-teal-400/50 bg-teal-500/10 p-3 text-sm">{workspace.message}</p>}
    {(workspace.writeError || readError) && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">{workspace.writeError || readError}</p>}
    {ownerApprovals && pendingQueue}
    {tab !== 'Analytics' && (tab !== 'Suppliers' || !data) && <section className={panelClass}>
      <DateFilter dates={dates} change={workspace.setDates} refresh={() => void workspace.reload()} loading={loading} />
    </section>}
    {loading && <p role="status" className="text-sm text-muted-foreground">Loading purchase records…</p>}
    {data && editor?.kind === 'po' && canPurchase && <PurchaseOrderForm key={editor.order?.id ?? editor.suggestion?.stockId ?? 'new'} data={data} order={editor.order}
      suggestion={editor.suggestion} busy={busy || !!readError}
      close={close} save={payload => workspace.save('po_save', payload, payload.status === 'submitted'
        ? 'Purchase order submitted to the Owner for approval.' : 'Purchase order saved as a draft.')} />}
    {data && editor?.kind === 'receive' && canPurchase && <ReceiptForm key={editor.order.id} data={data} order={editor.order} busy={busy || !!readError}
      close={close} save={payload => workspace.save('receive', payload, 'GRN recorded and raw material stock updated.')} />}
    {!ownerApprovals && currentReview}

    {data && tab === 'Daily PO Report' && canPurchase && <>
      <section className={panelClass + ' space-y-3'}>
        <h2 className="font-semibold">Low-stock PO suggestions</h2>
        <MaterialTable label="Materials needing replenishment" empty="No materials are out of stock or at or below minimum."
          headings={['Material', 'Available', 'Minimum', 'Stock level', 'Suggested Qty', 'UOM', 'Action']}
          sortValues={suggestions.map(({ item, quantity, level, order }) => [item.name, item.quantity, item.minimum ?? 0,
            level, quantity, item.unit, order ? poNumber(order.number) : 'Create PO'])}
          rows={suggestions.map(({ item, quantity, level, order }) => [item.name, item.quantity, item.minimum ?? 0, level, quantity, item.unit,
            order && order.status !== 'draft' ? poNumber(order.number) + ' · ' + statusLabel[order.status]
              : <Button key={item.id} variant="outline" size="sm" disabled={busy || !!readError}
                  onClick={() => open(order ? { kind: 'po', order }
                    : { kind: 'po', order: null, suggestion: { stockId: item.id, quantity } })}>
                  {order ? 'Review ' + poNumber(order.number) : 'Create PO'}
                </Button>])} />
      </section>
      {orderQueue(openOrders, order => {
        if (order.status === 'approved') return receiveAction(order);
        if (order.status === 'submitted') return 'Awaiting Owner';
        return <Button type="button" size="sm" variant="outline" disabled={busy || !!readError}
          onClick={() => open({ kind: 'po', order })}>{order.status === 'rejected' ? 'Edit and resubmit' : 'Edit draft'}</Button>;
      }, 'Open purchase orders', 'No open purchase orders.')}
    </>}
    {!ownerApprovals && pendingQueue}
    {data && (tab === 'Approved Status' || tab === 'GRN Report') && orderQueue(approved, receiveAction,
      'Approved POs with stock outstanding', 'No approved purchase orders have outstanding items.')}
    {data && tab === 'Suppliers' && <>
      {canPurchase && <WorkbookImport kind="supplier" busy={busy || !!readError}
        instruction="Use one row per supplier and material. Enter the unit and unit price. Mark one supplier Yes per material to allow automatic POs."
        download={() => void workspace.run(() => downloadMaterialWorkbook('Supplier-Import-Template.xlsx', [{
          name: 'Supplier Import', headings: supplierHeadings, currency: [3],
          rows: data.catalogue.flatMap(entry => {
            const supplier = data.suppliers.find(item => item.id === entry.supplier_id);
            const material = data.materials.find(item => item.id === entry.stock_id);
            return supplier && material ? [[supplier.business_name, material.name, material.unit, entry.price, entry.preferred ? 'Yes' : 'No',
              supplier.contact_name, supplier.phone, supplier.email, supplier.address]] : [];
          }),
        }]))}
        upload={rows => workspace.save('supplier_import', { rows }, 'Supplier catalogue imported and raw materials synced.')} />}
      <SupplierCatalogue data={data} />
    </>}
    {data && tab === 'Analytics' && <Suspense fallback={<p role="status">Loading purchase analytics.</p>}>
      <GrnAnalyticsTab stockItems={data.materials} />
    </Suspense>}
    {!loading && !readError && sheets && tab !== 'Suppliers' && tab !== 'Analytics' && <ReportSection key={tab} sheet={sheets[tabs.indexOf(tab)]} empty="No report rows fall within this date range." />}
  </Container>;
}

