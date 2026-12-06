import type { branchNetSales } from './branchNetSales';

type SalesReport = ReturnType<typeof branchNetSales>;
type BranchSummary = { branch: string; totalSales: number; netSales: number; returns: number };

export function branchSalesBillReference(bill: SalesReport['bills'][number]) {
  if (bill.returnNo) {
    return { billNo: '', returnNo: bill.returnNo, originalBillNo: bill.billNo, saleStatus: 'Return adjustment' };
  }
  return {
    billNo: bill.billNo, returnNo: '', originalBillNo: '',
    saleStatus: /^(original|duplicate_printed)$/i.test(bill.status) ? 'Posted sale' : bill.status,
  };
}

export function sumSalesMoney(values: number[]) {
  return values.reduce((paise, value) => paise + Math.round(value * 100), 0) / 100;
}

export function reconcileBranchSalesExport(report: SalesReport, summary: BranchSummary[], receipts: Array<{ branch: string; amount: number }>) {
  const numbers = new Set<string>();
  for (const bill of report.bills) {
    const { billNo } = branchSalesBillReference(bill);
    if (!billNo) continue;
    const key = JSON.stringify([bill.branch, billNo]);
    if (numbers.has(key)) throw new Error(`The sales ledger contains more than one sale for ${billNo}.`);
    numbers.add(key);
  }

  for (const branch of summary) {
    const bills = report.bills.filter(bill => bill.branch === branch.branch);
    const lines = report.lines.filter(line => line.branch === branch.branch);
    const refunds = receipts.filter(receipt => receipt.branch === branch.branch);
    if (sumSalesMoney(bills.map(bill => bill.grossSales)) !== sumSalesMoney([branch.totalSales])
      || sumSalesMoney(bills.map(bill => bill.returns)) !== sumSalesMoney([branch.returns])
      || sumSalesMoney(refunds.map(receipt => receipt.amount)) !== sumSalesMoney([branch.returns])
      || sumSalesMoney(bills.map(bill => bill.netSales)) !== sumSalesMoney([branch.netSales])
      || sumSalesMoney(lines.map(line => line.allocatedSales)) !== sumSalesMoney([branch.netSales])) {
      throw new Error(`${branch.branch} sales and returns do not reconcile. Refresh the report and try again.`);
    }
  }

  const net = sumSalesMoney(summary.map(branch => branch.netSales));
  if (net !== report.netSales || net !== sumSalesMoney(report.items.map(item => item.revenue))
    || net !== sumSalesMoney(report.lines.map(line => line.allocatedSales))) {
    throw new Error('The sales sheets do not match the final net sales total. Refresh the report and try again.');
  }
  return net;
}
