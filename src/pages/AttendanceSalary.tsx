import type { ChangeEvent, FormEvent } from 'react';
import { downloadAttendanceTemplate, readAttendanceTemplate, sameAttendanceDay } from '@/lib/attendanceWorkbook';
import {payrollPf, visiblePayrollEmployee} from '@/lib/payrollPf';
import EmployeeExitDialog from '@/components/admin/EmployeeExitDialog';
import EmployeeExitsPanel from '@/components/admin/EmployeeExitsPanel';
import {savePayrollDay,savePayrollDeduction,savePayrollAttendanceImport,savePayrollTimes} from '@/lib/payrollPersistence';
import AttendanceHoursAnalytics from '@/components/admin/AttendanceHoursAnalytics';
import { foodOnlyPayroll, shiftMinutes, type AttendanceTimes } from '@/lib/attendanceHours';
import AdvanceDeductionPicker from '@/components/admin/AdvanceDeductionPicker';
import { advanceDeductionQuote, formatAdvanceAmount, type AdvanceDeductionChoice } from '@/lib/payrollAdvance';
import AdminPayrollGate from '@/components/admin/AdminPayrollGate';
import {payrollWeekOffLimit as weekOffLimit} from '@/lib/payrollWeekOff';
import ContractTeamsPanel, { type ContractTeam } from '@/components/admin/ContractTeamsPanel';
import { useAuthStore } from '@/stores/authStore';
import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Users, Building2, Search, ChevronDown, ChevronUp,
  IndianRupee, Calendar, TrendingDown, Plus, Trash2,
  Download, UserPlus, X, Pencil, Loader2,
  AlertCircle, CheckCircle2, BarChart3, CreditCard, RefreshCw, FileText,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { cn, formatCurrency } from '@/lib/utils';
import { supabase, fetchAllRows } from '@/lib/supabase';
import { businessDate } from '@/lib/businessDate';
import { useScrollLock } from '@/hooks/useScrollLock';
import LoadingSkeleton from '@/components/ui/LoadingSkeleton';
import EmptyState from '@/components/ui/EmptyState';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  PieChart, Pie, Cell, ResponsiveContainer, RadialBarChart, RadialBar,
} from 'recharts';
import * as XLSX from '@/lib/safeSpreadsheet';

// ─── Types ────────────────────────────────────────────────────────────────────
type Branch = 'VRSNB' | 'Cafe Aadvikam' | 'SNB' | 'Hosur';

interface Employee {
  id: string;
  name: string;
  branch: Branch;
  department: string;
  weekOffOverrides?: Record<string, number>;
  isActive?: boolean;
  leftOn?: string;
  recordedAdvanceDeduction?: number;
  paidSalary?: Record<string,number>;
  payrollYear?: number;
  payrollMonth?: number;
  grossSalary: number;
  currentGrossSalary?: number;
  salaryAdvance: number;
  uniformDeduction: number;
  otherDeduction: number;
  accountNumber?: string;
  bankName?: string;
  ifscCode?: string;
  // FEATURE (2026-08-20): contractor filter + fuller bank details, see the
  // add_employee_payment_mode_and_bank_details migration for column notes.
  paymentMode?: string;
  accountHolderName?: string;
  bankBranchLocation?: string;
}

interface DayAttendance extends AttendanceTimes {
  present: boolean;
  half: boolean;   // half day
  woff: boolean;
  // FEATURE (2026-09-06): "if they did not mark the attendance then it
  // should be blank, if the mark as absent then its should come as X in red
  // color" — before this field existed, "not yet marked" and "explicitly
  // marked absent" were the exact same shape ({present:false, half:false,
  // woff:false}), so a day nobody had touched yet was indistinguishable from
  // one deliberately marked absent, and both showed the same 'X'. This is
  // the explicit marker for the latter; a day with every flag false
  // (including this one) is genuinely untouched.
  absent: boolean;
  bf: boolean;
  lunch: boolean;
  dinner: boolean;
}

type MonthAttendance = Record<string, DayAttendance>;

interface SalaryAdvanceRecord {
  id: string;
  employeeId: string;
  amount: number;
  givenDate: string; // ISO date string e.g. "2025-05-15"
  note?: string;
  cleared: boolean;
}

interface DeductionDecision extends AdvanceDeductionChoice {
  deductOther: boolean;
  deductUniform: boolean;
  deductESI: boolean;
  deductPF: boolean;
}
type DeductionDecisions = Record<string, DeductionDecision>;

// ESI: 0.75% employee deduction (applicable if gross <= 21000); amount based on earned salary
// PF policy is shared with Owner and Finance; historical months retain their policy.
const ESI_RATE = 0.0075;
const ESI_WAGE_LIMIT = 21000;

// gross is used only for the eligibility threshold; earned is the actual base for calculation
function calcESI(earned: number, gross?: number) {
  const eligibilityBase = gross ?? earned;
  return eligibilityBase <= ESI_WAGE_LIMIT ? Math.round(earned * ESI_RATE) : 0;
}
const calcPF = payrollPf;
function attendanceEditable(emp:Employee,day:number){
 if(emp.paidSalary)return false;
 if(emp.isActive!==false)return true;
 return !!emp.leftOn&&`${emp.payrollYear}-${String(emp.payrollMonth).padStart(2,'0')}-${String(day).padStart(2,'0')}`<emp.leftOn;
}

// ─── Constants ────────────────────────────────────────────────────────────────
const BRANCHES: Branch[] = ['VRSNB', 'Cafe Aadvikam', 'SNB', 'Hosur'];
const BRANCH_COLORS: Record<Branch, string> = {
  VRSNB: 'bg-blue-100 text-blue-800 border-blue-200',
  'Cafe Aadvikam': 'bg-orange-100 text-orange-800 border-orange-200',
  SNB: 'bg-amber-100 text-amber-700 border-amber-200',
  Hosur: 'bg-emerald-100 text-emerald-800 border-emerald-200',
};
const BRANCH_SHORT: Record<Branch, string> = {
  VRSNB: 'VRSNB',
  'Cafe Aadvikam': 'Cafe',
  SNB: 'SNB',
  Hosur: 'Hosur',
};

const CHART_COLORS = ['#E07A3A', '#2563EB', '#059669', '#F59E0B', '#DC2626', '#7C3AED'];

// FEATURE (2026-09-06): "Arrange every name in Alphabetical order" — applied
// once wherever the roster is loaded/changed so the on-screen list, PDF
// export, and every Excel sheet all inherit the same order automatically.
const sortByName = (list: Employee[]) => [...list].sort((a, b) => a.name.localeCompare(b.name));
// FEATURE (2026-09-06): "the employees are not coming in dep wise — the
// excel should come properly dep wise" — every Excel export below groups by
// Department first (alphabetically), Name second, instead of whatever ad-hoc
// order the caller's current filter happened to produce.
const sortByDeptThenName = (list: Employee[]) =>
  [...list].sort((a, b) => a.department.trim().localeCompare(b.department.trim()) || a.name.localeCompare(b.name));

const ak = (eid: string, d: number) => `${eid}_${d}`;
const defaultDay = (): DayAttendance => ({ present: false, half: false, woff: false, absent: false, bf: false, lunch: false, dinner: false });
const defaultDecision = (): DeductionDecision => ({ deductAdvance: false, deductOther: true, deductUniform: true, deductESI: false, deductPF: false });
// BUG FIX (2026-09-04): two compounding bugs found from a live data check.
//
// 1. The department name changed again since the 2026-08-20 fix below —
//    live data now stores it as the bare "ADMIN" (5 employees), which does
//    NOT contain the substring "admin office" the old check required. Every
//    Admin employee was silently falling through to the generic 4-day cap,
//    the exact same class of bug the 2026-08-20 fix addressed for the
//    previous rename. Matched on startsWith('admin') instead of a fixed
//    phrase so "ADMIN", "ADMIN OFFICE", and "ADMIN OFFICE STAFFS" (the
//    department's three names on record across this dataset's history) all
//    match, without catching any other department in this dataset (none of
//    them start with "admin").
// 2. The cap was hardcoded to always 5 for Admin regardless of the actual
//    number of Sundays that month — a real week-off allowance should track
//    the calendar, not a flat number: 5 in a month that actually has 5
//    Sundays, 4 otherwise (every other department stays a flat 4 — that
//    part was correct and is untouched).
// ─── Month helpers ─────────────────────────────────────────────────────────────
function getMonthMeta(year: number, month: number) {
  const daysInMonth = new Date(year, month, 0).getDate();
  const label = new Date(year, month - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  return { daysInMonth, label };
}

function getRecentMonths() {
  const [year, month] = businessDate().split('-').map(Number);
  return Array.from({ length: 3 }, (_, offset) => {
    const date = new Date(Date.UTC(year, month - 1 - offset, 1));
    const period = { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
    return { ...period, ...getMonthMeta(period.year, period.month) };
  });
}

// ─── DB helpers ───────────────────────────────────────────────────────────────
function dbRowToEmployee(d: Record<string, unknown>): Employee {
  return {
    id: d.id as string,
    name: d.name as string,
    branch: d.branch as Branch,
    department: (d.department as string) || '',
    weekOffOverrides: (d.week_off_overrides as Record<string, number>) || {},
    grossSalary: Number(d.gross_salary),
    isActive: d.is_active !== false,
    leftOn: d.left_on ? String(d.left_on) : undefined,
    salaryAdvance: Number(d.salary_advance),
    uniformDeduction: Number(d.uniform_deduction),
    otherDeduction: Number(d.other_deduction),
    accountNumber: (d.account_number as string) || undefined,
    bankName: (d.bank_name as string) || undefined,
    ifscCode: (d.ifsc_code as string) || undefined,
    paymentMode: (d.payment_mode as string) || undefined,
    accountHolderName: (d.account_holder_name as string) || undefined,
    bankBranchLocation: (d.bank_branch_location as string) || undefined,
  };
}

async function fetchEmployees(): Promise<Employee[]> {
  const { data, error } = await fetchAllRows<Record<string, unknown>>('employees', q => q.select('id, name, branch, department, is_active, left_on, week_off_overrides, gross_salary, salary_advance, uniform_deduction, other_deduction, account_number, bank_name, ifsc_code, payment_mode, account_holder_name, bank_branch_location').order('id', { ascending: true }));
  if (error) throw error;
  return (data || []).map(dbRowToEmployee);
}

// BUG FIX (2026-09-20): "the attendance that was added is gone for many of the
// employees" — attendance is ONE ROW PER EMPLOYEE PER DAY (~105 employees x up to
// 31 days = 3,000+ rows a month; Sept 2026 already had 1,645). This was a plain
// query, and PostgREST silently caps any response at 1,000 rows with no error,
// so ~650 rows (whole employees, whichever the server returned last) simply never
// reached the screen and looked deleted. The data was never lost. Paged with
// fetchAllRows; ordered so page boundaries are deterministic.
async function fetchAttendance(year: number, month: number): Promise<MonthAttendance> {
  const { data, error } = await fetchAllRows<Record<string, unknown>>(
    'attendance',
    (q) => q.select('employee_id, day, present, half, woff, absent, bf, lunch, dinner, in_time, out_time').eq('year', year).eq('month', month).order('employee_id', { ascending: true }).order('day', { ascending: true }),
  );
  if (error) throw new Error(error);
  const result: MonthAttendance = {};
  for (const row of (data || [])) {
    const k = ak(row.employee_id as string, row.day as number);
    result[k] = { present: row.present as boolean, half: (row.half ?? false) as boolean, woff: row.woff as boolean, absent: (row.absent ?? false) as boolean, bf: row.bf as boolean, lunch: row.lunch as boolean, dinner: row.dinner as boolean, in_time: row.in_time as string | null, out_time: row.out_time as string | null };
  }
  return result;
}

async function fetchDeductionDecisions(year: number, month: number): Promise<DeductionDecisions> {
  const { data, error } = await supabase.from('deduction_decisions').select('employee_id, deduct_advance, advance_deduction_mode, advance_deduction_amount, deduct_other, deduct_uniform, deduct_esi, deduct_pf').eq('year', year).eq('month', month);
  if (error) throw new Error('Payroll deductions could not load: '+error.message);
  const result: DeductionDecisions = {};
  for (const row of (data || [])) {
    result[row.employee_id as string] = { deductAdvance: row.deduct_advance as boolean, advanceMode: row.advance_deduction_mode as AdvanceDeductionChoice['advanceMode'], advanceAmount: row.advance_deduction_amount == null ? null : Number(row.advance_deduction_amount), deductOther: row.deduct_other as boolean, deductUniform: row.deduct_uniform as boolean, deductESI: (row.deduct_esi ?? false) as boolean, deductPF: (row.deduct_pf ?? false) as boolean };
  }
  return result;
}

async function insertEmployee(emp: Omit<Employee, 'id'> & { id?: string }): Promise<Employee | null> {
  const id = emp.id || `emp_${Date.now()}`;
  const { data, error } = await supabase.from('employees').insert({ id, name: emp.name, branch: emp.branch, department: emp.department, gross_salary: emp.grossSalary, salary_advance: emp.salaryAdvance, uniform_deduction: emp.uniformDeduction, other_deduction: emp.otherDeduction, account_number: emp.accountNumber || null, bank_name: emp.bankName || null, ifsc_code: emp.ifscCode || null, payment_mode: emp.paymentMode || null, account_holder_name: emp.accountHolderName || null, bank_branch_location: emp.bankBranchLocation || null }).select().single();
  if (error || !data) { console.error('Insert employee failed:', error?.message); return null; }
  return dbRowToEmployee(data as Record<string, unknown>);
}

async function updateEmployee(emp: Employee, newSalary?: number): Promise<boolean> {
  const { error } = await supabase.from('employees').update({ name: emp.name, branch: emp.branch, department: emp.department,
    ...(newSalary === undefined ? {} : { gross_salary: newSalary }),
    salary_advance: emp.salaryAdvance, uniform_deduction: emp.uniformDeduction, other_deduction: emp.otherDeduction, account_number: emp.accountNumber || null, bank_name: emp.bankName || null, ifsc_code: emp.ifscCode || null, payment_mode: emp.paymentMode || null, account_holder_name: emp.accountHolderName || null, bank_branch_location: emp.bankBranchLocation || null }).eq('id', emp.id);
  if (error) { console.error('Update employee failed:', error.message); return false; }
  return true;
}

// ─── Advance Records DB helpers ───────────────────────────────────────────────
async function fetchAdvanceRecords(): Promise<{ records: SalaryAdvanceRecord[]; tableReady: boolean }> {
  const { data, error } = await fetchAllRows<Record<string, unknown>>(
    'salary_advances',
    q => q.select('id, employee_id, amount, given_date, note, cleared')
      .order('given_date', { ascending: false }).order('id', { ascending: false }),
  );
  if (error) {
    console.warn('salary_advances fetch:', error);
    return { records: [], tableReady: false };
  }
  const records = (data || []).map(r => ({
    id: r.id as string,
    employeeId: r.employee_id as string,
    amount: Number(r.amount),
    givenDate: r.given_date as string,
    note: (r.note as string) || undefined,
    cleared: r.cleared as boolean,
  }));
  return { records, tableReady: true };
}

async function insertAdvanceRecord(rec: Omit<SalaryAdvanceRecord, 'id' | 'cleared'>, requestId: string): Promise<{ ok: SalaryAdvanceRecord } | { err: string }> {
  const { data, error } = await supabase.rpc('give_salary_advance_atomic_v1', {
    p_request_id: requestId, p_employee_id: rec.employeeId, p_amount: rec.amount,
    p_given_date: rec.givenDate, p_note: rec.note || null,
  }).single();
  if (error || !data) return {err: error?.message || 'No saved advance returned'};
  const row = data as {id:string;employee_id:string;amount:number;given_date:string;note:string|null;cleared:boolean};
  return {ok:{id:row.id,employeeId:row.employee_id,amount:Number(row.amount),givenDate:row.given_date,note:row.note||undefined,cleared:row.cleared}};
}
async function markAdvanceRecordCleared(advanceId: string): Promise<void> {
  const {error}=await supabase.rpc('clear_salary_advance_record_v1',{p_advance_id:advanceId});
  if(error)throw error;
}

async function deleteOldAttendance(currentYear: number, currentMonth: number): Promise<void> {
  void currentYear;
  void currentMonth;
  // Payroll/attendance records are business records. Keep them in Supabase;
  // retention/archival should be a deliberate admin operation, not automatic deletion.
}

// ─── Salary Calc ──────────────────────────────────────────────────────────────
export function calcSalary(emp: Employee, att: MonthAttendance, daysInMonth: number, decision: DeductionDecision) {
  let presentDays = 0, halfDays = 0, woffDays = 0, absentDays = 0, canteenTotal = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const a = att[ak(emp.id, d)];
    if (!a) continue;
    if (a.present) presentDays++;
    if (a.half)    halfDays++;
    if (a.woff)    woffDays++;
    if (a.absent) absentDays++;
    // AUDIT FIX (2026-09-05): "even if they are absent the food deduction
    // should show B L D" — this used to ALSO require present/half, so a
    // meal ticked on an absent day silently never counted.
    // FEATURE (2026-09-06): "for Week off also the food deduction should
    // show" — week-off used to be excluded here too (staff can still eat at
    // the canteen on a week-off day); now counts the same as every other day.
    {
      const m = [a.bf, a.lunch, a.dinner].filter(Boolean).length;
      canteenTotal += m === 3 ? 30 : m * 10;
    }
  }
  const worked = presentDays + halfDays * 0.5 + woffDays;
  const wagePd = emp.grossSalary > 0 ? emp.grossSalary / daysInMonth : 0;
  const earned = Math.round(wagePd * worked);
  const foodOnly = foodOnlyPayroll(emp.payrollYear, emp.payrollMonth);
  const uniformDed  = !foodOnly && decision.deductUniform ? emp.uniformDeduction : 0;
  const otherDed    = !foodOnly && decision.deductOther   ? emp.otherDeduction : 0;
  // LOGIC FIX: ESI and PF must be calculated on the *earned* (pro-rated) salary, not on gross.
  // An employee who worked half the month should only have deductions for that half.
  // Note: ESI *eligibility* check (gross <= ESI_WAGE_LIMIT) still uses gross, which is correct —
  // the wage ceiling is based on the contracted gross, not the pro-rated amount.
  // BUG-C3 FIX: pass emp.grossSalary as second arg so the eligibility threshold is checked
  // against the contracted gross, not the prorated earned amount.
  const esiDed      = !foodOnly && decision.deductESI     ? calcESI(earned, emp.grossSalary) : 0;
  const pfDed       = !foodOnly && decision.deductPF      ? calcPF(earned, emp.payrollYear, emp.payrollMonth)  : 0;
  const advance = advanceDeductionQuote(decision, emp.salaryAdvance, earned - canteenTotal - uniformDed - otherDed - esiDed - pfDed, foodOnly);
  const advanceDed = foodOnly ? advance.amount : emp.recordedAdvanceDeduction ?? advance.amount;
  const advanceIssue = emp.recordedAdvanceDeduction || emp.paidSalary ? '' : advance.issue;
  const totalDed = advanceDed + canteenTotal + uniformDed + otherDed + esiDed + pfDed;
  const calculated={ presentDays, halfDays, woffDays, absentDays, worked, canteenTotal, earned, totalDed, advanceDed, advanceIssue, uniformDed, otherDed, esiDed, pfDed, net: Math.max(0, earned - totalDed) };
  if(!emp.paidSalary)return calculated;
  const p=emp.paidSalary;
  return {...calculated,presentDays:p.present,halfDays:p.half,woffDays:p.week_off,worked:p.present+p.half*.5+p.week_off,canteenTotal:p.canteen,earned:p.earned,totalDed:p.deductions,advanceDed:p.advance,uniformDed:p.uniform,otherDed:p.other,esiDed:p.esi,pfDed:p.pf,net:p.net};
}

// ─── Payslip PDF ──────────────────────────────────────────────────────────────
// FEATURE (2026-09-08): "add Payslip PDF button — Company name: VRSNB Foods
// LLP, Location: Berigai. Its should include pay days, deduction, net pay,
// gross pay all the things that a payslip should have." Hand-drawn with
// jsPDF (already a project dependency, same technique as the WhatsApp bill
// PDFs in HosurDashboard.tsx/dispatchInvoice.ts) rather than pulling in a
// table library just for this one document. Company details match the exact
// VRSNB FOODS LLP letterhead already used on dispatch invoices elsewhere in
// the app (dispatchInvoice.ts's VRSNB_FOODS_BUSINESS), so every printed
// document in the app agrees on the same registered address.
function generatePayslipPdf(emp: Employee, calc: ReturnType<typeof calcSalary>, monthLabel: string, daysInMonth: number) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const left = 15;
  const right = 195;
  const mid = (left + right) / 2;
  let y = 18;

  const centerText = (text: string, size: number, bold = false, gap = 6) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.text(text, pageW / 2, y, { align: 'center' });
    y += gap;
  };
  const hLine = (yPos = y) => { doc.setDrawColor(180); doc.line(left, yPos, right, yPos); };
  const money = (n: number) => `Rs. ${Math.round(n).toLocaleString('en-IN')}`;

  centerText('VRSNB FOODS LLP', 16, true, 6.5);
  centerText('109/1C, Bagalur Main Road, Berigai, Hosur - 635105, Tamil Nadu', 9, false, 4);
  centerText('GSTIN: 33AAZFV1266C1ZZ', 8, false, 6);
  hLine(); y += 6;
  centerText(`PAYSLIP FOR ${monthLabel.toUpperCase()}`, 12.5, true, 9);

  // Employee details — 2-column grid.
  const rowH = 6.2;
  const col1Label = left, col1Val = left + 34, col2Label = mid + 3, col2Val = mid + 33;
  const detailRow = (l1: string, v1: string, l2: string, v2: string) => {
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal'); doc.text(l1, col1Label, y);
    doc.setFont('helvetica', 'bold'); doc.text(v1 || '-', col1Val, y);
    doc.setFont('helvetica', 'normal'); doc.text(l2, col2Label, y);
    doc.setFont('helvetica', 'bold'); doc.text(v2 || '-', col2Val, y);
    y += rowH;
  };
  detailRow('Employee Name', emp.name, 'Branch', emp.branch);
  detailRow('Department', emp.department, 'Payment Mode', emp.paymentMode || '-');
  detailRow('Bank Name', emp.bankName || '-', 'Account No.', emp.accountNumber || '-');
  detailRow('IFSC Code', emp.ifscCode || '-', 'Account Holder', emp.accountHolderName || emp.name);
  y += 1;
  hLine(); y += 7;

  // Pay days / attendance summary.
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.text('Attendance & Pay Days', left, y); y += 6.5;
  detailRow('Days in Month', String(daysInMonth), 'Days Present', String(calc.presentDays));
  detailRow('Half Days', `${calc.halfDays} (= ${calc.halfDays * 0.5}d)`, 'Week Offs', String(calc.woffDays));
  detailRow('Days Absent', String(calc.absentDays), '', '');
  doc.setFontSize(9.5); doc.setFont('helvetica', 'normal'); doc.text('Total Days Paid', col1Label, y);
  doc.setFont('helvetica', 'bold'); doc.text(`${calc.worked} / ${daysInMonth}`, col1Val, y);
  y += rowH + 3;
  hLine(); y += 7;

  // Earnings | Deductions, side by side.
  const earningsRows: [string, number][] = [
    ['Gross Salary (Monthly)', emp.grossSalary],
    ['Gross Pay (This Period)', calc.earned],
  ];
  const deductionRows: [string, number][] = [
    ...(calc.canteenTotal > 0 ? [['Food / Canteen', calc.canteenTotal] as [string, number]] : []),
    ...(calc.advanceDed > 0 ? [['Salary Advance', calc.advanceDed] as [string, number]] : []),
    ...(calc.uniformDed > 0 ? [['Uniform Deduction', calc.uniformDed] as [string, number]] : []),
    ...(calc.otherDed > 0 ? [['Other Deduction', calc.otherDed] as [string, number]] : []),
    ...(calc.esiDed > 0 ? [['ESI (0.75%)', calc.esiDed] as [string, number]] : []),
    ...(calc.pfDed > 0 ? [['PF (12%)', calc.pfDed] as [string, number]] : []),
  ];
  if (deductionRows.length === 0) deductionRows.push(['No deductions this period', 0]);

  doc.setFontSize(9.5); doc.setFont('helvetica', 'bold');
  doc.text('EARNINGS', left + 1, y);
  doc.text('AMOUNT', mid - 3, y, { align: 'right' });
  doc.text('DEDUCTIONS', mid + 4, y);
  doc.text('AMOUNT', right - 1, y, { align: 'right' });
  y += 3;
  hLine();
  y += 5.5;

  const tableRowCount = Math.max(earningsRows.length, deductionRows.length);
  doc.setFont('helvetica', 'normal');
  for (let i = 0; i < tableRowCount; i++) {
    if (earningsRows[i]) { doc.text(earningsRows[i][0], left + 1, y); doc.text(money(earningsRows[i][1]), mid - 3, y, { align: 'right' }); }
    if (deductionRows[i]) { doc.text(deductionRows[i][0], mid + 4, y); doc.text(deductionRows[i][1] > 0 ? money(deductionRows[i][1]) : '-', right - 1, y, { align: 'right' }); }
    y += 6;
  }
  hLine(); y += 6;
  doc.setFont('helvetica', 'bold');
  doc.text('Gross Pay', left + 1, y); doc.text(money(calc.earned), mid - 3, y, { align: 'right' });
  doc.text('Total Deductions', mid + 4, y); doc.text(money(calc.totalDed), right - 1, y, { align: 'right' });
  y += 10;

  // Net pay — highlighted.
  doc.setFillColor(230, 246, 240);
  doc.rect(left, y - 6.5, right - left, 12.5, 'F');
  doc.setDrawColor(16, 130, 90);
  doc.rect(left, y - 6.5, right - left, 12.5);
  doc.setFontSize(12.5);
  doc.setTextColor(6, 90, 60);
  doc.text('NET PAY', left + 4, y + 1.5);
  doc.text(money(calc.net), right - 4, y + 1.5, { align: 'right' });
  doc.setTextColor(0, 0, 0);
  y += 18;

  const carry = emp.paidSalary ? emp.paidSalary.advance_carry_forward ?? 0
    : Math.max(0, emp.salaryAdvance - (emp.recordedAdvanceDeduction ? 0 : calc.advanceDed));
  if (carry > 0) {
    doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5);
    doc.text(`Advance balance carried forward: Rs. ${carry.toLocaleString('en-IN')}.`, left, y);
    y += 6;
  }

  doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(120);
  centerText('This is a computer-generated payslip and does not require a signature.', 8, false, 4.5);
  centerText(`Generated on ${new Date().toLocaleString('en-IN')}`, 8, false, 4);

  doc.save(`Payslip_${emp.name.replace(/[^a-z0-9]+/gi, '_')}_${monthLabel.replace(/[^a-z0-9]+/gi, '_')}.pdf`);
}

// ─── Excel Export ─────────────────────────────────────────────────────────────
const contractTeam = (e: Employee) => e.paymentMode?.trim() || 'Direct';
function teamSheet(sheet: XLSX.WorkSheet, headerRow: number, teams: string[]) {
  const column = sheet.rows[headerRow].length;
  sheet.rows[headerRow][column] = 'Contract Team';
  teams.forEach((team, index) => { sheet.rows[headerRow + 1 + index][column] = team; });
  sheet['!cols'] = Array.from({length:column}, (_,i) => sheet['!cols']?.[i] || {wch:14}).concat({wch:22});
  sheet['!autofilter'] = { startRow: headerRow, endRow: headerRow + teams.length, endColumn: column };
}
function appendContractTeams(wb: XLSX.WorkBook, employees: Employee[], monthLabel: string) {
  const sheet = XLSX.utils.aoa_to_sheet([
    [`CONTRACT TEAM ROSTER — ${monthLabel.toUpperCase()}`], [],
    ['#', 'Name', 'Branch', 'Department', 'Status', 'Gross Monthly Salary', 'Advance Balance'],
    ...employees.map((e,i) => [i+1,e.name,e.branch,e.department,e.isActive===false?'Archived':'Active',e.grossSalary,e.salaryAdvance]),
  ]);
  teamSheet(sheet, 2, employees.map(contractTeam));
  XLSX.utils.book_append_sheet(wb, sheet, 'Contract Teams');
}
export function exportExcel(
  employees: Employee[],
  att: MonthAttendance,
  decisions: DeductionDecisions,
  daysInMonth: number,
  monthLabel: string,
  getDecision: (id: string) => DeductionDecision
) {
  employees = sortByDeptThenName(employees);
  const wb = XLSX.utils.book_new();

  // ── Sheet 1: Salary Summary ──
  const salaryHeaders = [
    '#', 'Name', 'Branch', 'Department', 'Gross Salary', 'Days Present', 'Half Days',
    'Week Offs', 'Days Absent', 'Days Worked', 'Earned', 'Food Deduction', 'Advance Ded.',
    'Uniform Ded.', 'Other Ded.', 'ESI (0.75%)', 'PF (12%)', 'Total Deductions', 'Net Payable', 'Bank', 'Account No.', 'IFSC',
  ];
  const salaryRows = employees.map((e, i) => {
    const d = getDecision(e.id);
    const c = calcSalary(e, att, daysInMonth, d);
    return [
      i + 1, e.name, e.branch, e.department,
      e.grossSalary, c.presentDays, c.halfDays, c.woffDays, c.absentDays, c.worked,
      c.earned, c.canteenTotal, c.advanceDed, c.uniformDed, c.otherDed,
      c.esiDed, c.pfDed, c.totalDed, c.net,
      e.bankName || '', e.accountNumber || '', e.ifscCode || '',
    ];
  });

  // Totals row
  const totals = ['', 'TOTAL', '', '',
    employees.reduce((s, e) => s + e.grossSalary, 0), '', '', '',
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).absentDays, 0), '',
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).earned, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).canteenTotal, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).advanceDed, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).uniformDed, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).otherDed, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).esiDed, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).pfDed, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).totalDed, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).net, 0),
    '', '', '',
  ];

  const ws1 = XLSX.utils.aoa_to_sheet([
    [`SALARY REPORT — ${monthLabel.toUpperCase()}`],
    [`Cafe Aadvikam Group | Generated on ${new Date().toLocaleDateString('en-IN')} | Confidential`],
    [],
    salaryHeaders,
    ...salaryRows,
    totals,
  ]);

  // Column widths
  ws1['!cols'] = [4, 22, 16, 14, 14, 12, 10, 12, 14, 14, 13, 13, 13, 16, 14, 16, 18, 14].map(w => ({ wch: w }));
  ws1['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 17 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 17 } },
  ];
  teamSheet(ws1, 3, employees.map(contractTeam));
  XLSX.utils.book_append_sheet(wb, ws1, 'Salary Summary');

  // ── Sheet 2: Attendance Detail ──
  const attHeaders = ['#', 'Name', 'Branch', 'Dept',
    ...Array.from({ length: daysInMonth }, (_, i) => String(i + 1)),
    'Present', 'Week Off', 'Absent', 'Worked', 'Net Payable',
  ];

  const attRows = employees.map((e, i) => {
    const d = getDecision(e.id);
    const c = calcSalary(e, att, daysInMonth, d);
    const days = Array.from({ length: daysInMonth }, (_, di) => {
      const a = att[ak(e.id, di + 1)];
      if (!a) return '';
      if (a.present) return 'P';
      if (a.half)    return 'H';
      if (a.woff) return 'W';
      if (a.absent) return 'X';
      return '';
    });
    return [i + 1, e.name, e.branch, e.department, ...days, c.presentDays, c.woffDays, c.absentDays, c.worked, c.net];
  });

  const ws2 = XLSX.utils.aoa_to_sheet([
    [`ATTENDANCE REGISTER — ${monthLabel.toUpperCase()}`],
    ['P = Present   W = Week Off   X = Absent   blank = Not Marked'],
    [],
    attHeaders,
    ...attRows,
  ]);
  ws2['!cols'] = [4, 20, 14, 12, ...Array(daysInMonth).fill({ wch: 4 }), 10, 10, 10, 14];
  ws2['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: daysInMonth + 7 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: daysInMonth + 7 } },
  ];
  teamSheet(ws2, 3, employees.map(contractTeam));
  XLSX.utils.book_append_sheet(wb, ws2, 'Attendance Detail');

  // ── Sheet 3: BANK(SALARY) ──
  // Bank transfer statement — SL.NO, EMP.NO, NAME, BANK, ACCOUNT NUMBER, IFSC CODE, AMOUNT (Net Payable)
  const bankHeaders = ['SL.NO', 'EMP.NO', 'NAME', 'BANK', 'ACCOUNT NUMBER', 'IFSC CODE', 'AMOUNT'];
  const bankRows = employees.map((e, i) => {
    const d = getDecision(e.id);
    const c = calcSalary(e, att, daysInMonth, d);
    return [
      i + 1,
      String(i + 1).padStart(3, '0'),
      e.name,
      e.bankName || '',
      e.accountNumber || '',
      e.ifscCode || '',
      c.net,
    ];
  });

  const bankTotal = ['', '', '', '', '', 'TOTAL',
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).net, 0),
  ];

  const ws3 = XLSX.utils.aoa_to_sheet([
    [`BANK SALARY TRANSFER STATEMENT — ${monthLabel.toUpperCase()}`],
    [`Cafe Aadvikam Group | Generated on ${new Date().toLocaleDateString('en-IN')} | Confidential`],
    [],
    bankHeaders,
    ...bankRows,
    bankTotal,
  ]);

  ws3['!cols'] = [8, 10, 22, 16, 18, 14, 14].map(w => ({ wch: w }));
  ws3['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 6 } },
  ];
  teamSheet(ws3, 3, employees.map(contractTeam));
  XLSX.utils.book_append_sheet(wb, ws3, 'BANK(SALARY)');
  appendContractTeams(wb, employees, monthLabel);

  // Save
  XLSX.writeFile(wb, `CafeAadvikam_SalaryReport_${monthLabel.replace(' ', '_')}.xlsx`);
}

// ─── Attendance-only Excel Export ─────────────────────────────────────────────
export function exportAttendanceExcel(
  employees: Employee[],
  att: MonthAttendance,
  decisions: DeductionDecisions,
  daysInMonth: number,
  monthLabel: string,
  getDecision: (id: string) => DeductionDecision
) {
  employees = sortByDeptThenName(employees);
  const wb = XLSX.utils.book_new();

  // ── Sheet: Attendance Register ──
  const attHeaders = [
    '#', 'Name', 'Branch', 'Department',
    ...Array.from({ length: daysInMonth }, (_, i) => String(i + 1)),
    'Present', 'Half Days', 'Week Offs', 'Absent', 'Total Worked', 'Food Ded. (₹)', 'Net Payable (₹)',
  ];

  const attRows = employees.map((e, i) => {
    const d = getDecision(e.id);
    const c = calcSalary(e, att, daysInMonth, d);
    const days = Array.from({ length: daysInMonth }, (_, di) => {
      const a = att[ak(e.id, di + 1)];
      if (!a) return '';
      if (a.present) return 'P';
      if (a.half)    return 'H';
      if (a.woff)    return 'W';
      // BUG FIX (2026-09-06): "if they did not mark the attendance then it
      // should be blank" — this used to fall through to 'X' for ANY
      // unmatched day, including one nobody had marked at all, making a
      // genuinely blank day indistinguishable from a real Absent mark. Only
      // the explicit `absent` flag gets X now; everything else is blank.
      return a.absent ? 'X' : '';
    });
    return [i + 1, e.name, e.branch, e.department, ...days, c.presentDays, c.halfDays, c.woffDays, c.absentDays, c.worked, c.canteenTotal, c.net];
  });

  // Totals row
  const totals = [
    '', 'TOTAL', '', '',
    ...Array(daysInMonth).fill(''),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).presentDays, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).halfDays, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).woffDays, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).absentDays, 0),
    '',
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).canteenTotal, 0),
    employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).net, 0),
  ];

  const ws = XLSX.utils.aoa_to_sheet([
    [`ATTENDANCE REGISTER — ${monthLabel.toUpperCase()}`],
    [`Cafe Aadvikam Group | Generated on ${new Date().toLocaleDateString('en-IN')} | ${employees.length} employees`],
    ['P = Present   H = Half Day   W = Week Off   X = Absent'],
    [],
    attHeaders,
    ...attRows,
    totals,
  ]);

  ws['!cols'] = [
    { wch: 4 }, { wch: 22 }, { wch: 16 }, { wch: 14 },
    ...Array(daysInMonth).fill({ wch: 4 }),
    { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 13 }, { wch: 13 }, { wch: 14 },
  ];
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: daysInMonth + 11 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: daysInMonth + 11 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: daysInMonth + 11 } },
  ];

  teamSheet(ws, 4, employees.map(contractTeam));
  XLSX.utils.book_append_sheet(wb, ws, 'Attendance Register');

  // ── Sheet 2: Per-employee meal detail ──
  const mealHeaders = ['#', 'Name', 'Branch', 'Department', 'Day', 'Breakfast', 'Lunch', 'Dinner', 'Meal Cost (₹)'];
  const mealRows: (string | number)[][] = [];
  const mealTeams: string[] = [];
  let mealIdx = 1;
  employees.forEach(e => {
    for (let d = 1; d <= daysInMonth; d++) {
      const a = att[ak(e.id, d)];
      // FEATURE (2026-09-06): "for Week off also the food deduction should
      // show" — this used to require present/half, silently dropping any
      // meal ticked on a week-off or absent day from this log even though
      // calcSalary above already counts its cost. Any day with a real meal
      // ticked belongs here now, regardless of attendance status.
      if (!a) continue;
      if (!a.bf && !a.lunch && !a.dinner) continue;
      const cost = [a.bf, a.lunch, a.dinner].filter(Boolean).length * 10;
      mealRows.push([mealIdx++, e.name, e.branch, e.department, d, a.bf ? 'Yes' : '', a.lunch ? 'Yes' : '', a.dinner ? 'Yes' : '', cost]);
      mealTeams.push(contractTeam(e));
    }
  });
  const ws2 = XLSX.utils.aoa_to_sheet([
    [`MEAL / CANTEEN LOG — ${monthLabel.toUpperCase()}`],
    ['Each meal = ₹10 deducted from salary'],
    [],
    mealHeaders,
    ...mealRows,
    mealRows.length > 0
      ? ['', 'TOTAL', '', '', '', '', '', '',
          mealRows.reduce((s, r) => s + (r[8] as number), 0)]
      : ['No meal records for this period'],
  ]);
  ws2['!cols'] = [{ wch: 4 }, { wch: 22 }, { wch: 14 }, { wch: 14 }, { wch: 6 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 12 }];
  ws2['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 8 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 8 } },
  ];
  teamSheet(ws2, 3, mealTeams);
  XLSX.utils.book_append_sheet(wb, ws2, 'Meal Log');
  appendContractTeams(wb, employees, monthLabel);

  XLSX.writeFile(wb, `CafeAadvikam_Attendance_${monthLabel.replace(' ', '_')}.xlsx`);
}

// ─── Advance Excel Export ──────────────────────────────────────────────────────
export function exportAdvanceExcel(
  employees: Employee[],
  allAdvanceRecords: SalaryAdvanceRecord[],
  monthLabel: string
) {
  employees = sortByDeptThenName(employees);
  const wb = XLSX.utils.book_new();
  const empIds = new Set(employees.map(e => e.id));

  const empMap: Record<string, Employee> = {};
  employees.forEach(e => { empMap[e.id] = e; });

  // Filter advance records to the current employee list (dept/branch filter),
  // grouped department-wise same as `employees` above (this sheet iterates
  // records, not employees, so it needs its own explicit sort).
  const records = allAdvanceRecords
    .filter(r => empIds.has(r.employeeId))
    .sort((a, b) => {
      const ea = empMap[a.employeeId], eb = empMap[b.employeeId];
      return (ea?.department.trim() ?? '').localeCompare(eb?.department.trim() ?? '') || (ea?.name ?? '').localeCompare(eb?.name ?? '');
    });

  // ── Sheet 1: All Advance Records ──
  const headers = ['#', 'Employee', 'Branch', 'Department', 'Amount (₹)', 'Date Given', 'Note', 'Status', 'Outstanding (₹)'];
  const rows = records.map((r, i) => {
    const e = empMap[r.employeeId];
    return [
      i + 1,
      e?.name ?? r.employeeId,
      e?.branch ?? '',
      e?.department ?? '',
      r.amount,
      new Date(r.givenDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
      r.note ?? '',
      r.cleared ? 'Cleared' : 'Outstanding',
      r.cleared ? 0 : r.amount,
    ];
  });

  const totalOutstanding = records.filter(r => !r.cleared).reduce((s, r) => s + r.amount, 0);
  const totalCleared     = records.filter(r => r.cleared).reduce((s, r) => s + r.amount, 0);

  const ws1 = XLSX.utils.aoa_to_sheet([
    [`SALARY ADVANCE REPORT — ${monthLabel.toUpperCase()}`],
    [`Cafe Aadvikam Group | Generated on ${new Date().toLocaleDateString('en-IN')} | ${employees.length} employees`],
    [],
    headers,
    ...rows,
    [],
    ['', 'TOTAL OUTSTANDING', '', '', totalOutstanding, '', '', '', totalOutstanding],
    ['', 'TOTAL CLEARED',     '', '', totalCleared,     '', '', '', 0],
  ]);
  ws1['!cols'] = [
    { wch: 4 }, { wch: 22 }, { wch: 14 }, { wch: 14 },
    { wch: 13 }, { wch: 16 }, { wch: 24 }, { wch: 12 }, { wch: 15 },
  ];
  ws1['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 8 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 8 } },
  ];
  teamSheet(ws1, 3, records.map(r => contractTeam(empMap[r.employeeId])));
  XLSX.utils.book_append_sheet(wb, ws1, 'Advance Records');

  // ── Sheet 2: Per-employee Advance Summary ──
  const summaryHeaders = ['#', 'Employee', 'Branch', 'Department', 'Total Advanced (₹)', 'Total Cleared (₹)', 'Outstanding (₹)', 'No. of Records'];
  const summaryRows = employees
    .map((e, i) => {
      const empRecs = records.filter(r => r.employeeId === e.id);
      if (empRecs.length === 0 && e.salaryAdvance === 0) return null;
      const totalAdv     = empRecs.reduce((s, r) => s + r.amount, 0) || e.salaryAdvance;
      const totalClr     = empRecs.filter(r => r.cleared).reduce((s, r) => s + r.amount, 0);
      const outstanding  = empRecs.length > 0
        ? empRecs.filter(r => !r.cleared).reduce((s, r) => s + r.amount, 0)
        : e.salaryAdvance;
      return [i + 1, e.name, e.branch, e.department, totalAdv, totalClr, outstanding, empRecs.length];
    })
    .filter(Boolean) as (string | number)[][];

  const ws2 = XLSX.utils.aoa_to_sheet([
    [`ADVANCE SUMMARY BY EMPLOYEE — ${monthLabel.toUpperCase()}`],
    [],
    summaryHeaders,
    ...summaryRows,
    ['', 'TOTAL', '', '',
      summaryRows.reduce((s, r) => s + (r[4] as number), 0),
      summaryRows.reduce((s, r) => s + (r[5] as number), 0),
      summaryRows.reduce((s, r) => s + (r[6] as number), 0),
      '',
    ],
  ]);
  ws2['!cols'] = [
    { wch: 4 }, { wch: 22 }, { wch: 14 }, { wch: 14 },
    { wch: 18 }, { wch: 16 }, { wch: 15 }, { wch: 14 },
  ];
  ws2['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 7 } },
  ];
  teamSheet(ws2, 2, employees.filter(e => records.some(r => r.employeeId === e.id) || e.salaryAdvance !== 0).map(contractTeam));
  XLSX.utils.book_append_sheet(wb, ws2, 'Employee Summary');
  appendContractTeams(wb, employees, monthLabel);

  XLSX.writeFile(wb, `CafeAadvikam_Advances_${monthLabel.replace(' ', '_')}.xlsx`);
}

// ─── Sub-components ────────────────────────────────────────────────────────────
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[11px] font-body font-semibold text-muted-foreground uppercase mb-1">{label}</p>
      {children}
    </div>
  );
}

function InputCls(extra = '') {
  return `w-full h-10 px-3 rounded-xl border border-border bg-background text-sm font-body placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 ${extra}`;
}

function DeductToggle({ label, amount, checked, onChange }: { label: string; amount: number; checked: boolean; onChange: (v: boolean) => void; color?: string; }) {
  if (amount <= 0) return null;
  return (
    <div className={cn('flex items-center justify-between px-3 py-2 rounded-xl border', checked ? 'bg-destructive/5 border-destructive/30' : 'bg-muted/40 border-border/40')}>
      <div className="flex items-center gap-2">
        {checked ? <CheckCircle2 className="size-3.5 text-destructive shrink-0" /> : <AlertCircle className="size-3.5 text-muted-foreground/50 shrink-0" />}
        <div>
          <p className={cn('text-[11px] font-body font-semibold', checked ? 'text-destructive' : 'text-muted-foreground')}>{label}</p>
          <p className="text-[10px] font-body text-muted-foreground">{'₹'}{amount.toLocaleString('en-IN')}</p>
        </div>
      </div>
      <button onClick={() => onChange(!checked)} className={cn('relative h-5 w-9 rounded-full transition-colors shrink-0', checked ? 'bg-destructive' : 'bg-muted border border-border')}>
        <span className={cn('absolute top-0.5 size-4 rounded-full bg-white shadow transition-all', checked ? 'left-[18px]' : 'left-0.5')} />
      </button>
    </div>
  );
}

function AddEmpModal({ onAdd, onClose, teamNames, fixedTeam }: { onAdd: (e: Employee) => void; onClose: () => void; teamNames: string[]; fixedTeam?: string }) {
  useScrollLock(); // N-11: prevent background scroll bleed on iOS
  const [name, setName] = useState('');
  const [branch, setBranch] = useState<Branch>('VRSNB');
  const [dept, setDept] = useState('');
  const [salary, setSalary] = useState('');
  const [advance, setAdvance] = useState('');
  const [uniform, setUniform] = useState('');
  const [other, setOther] = useState('');
  const [bank, setBank] = useState('');
  const [acc, setAcc] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [paymentMode, setPaymentMode] = useState(fixedTeam || '');
  const [addError, setAddError] = useState('');
  const [acctHolder, setAcctHolder] = useState('');
  const [bankBranchLoc, setBankBranchLoc] = useState('');
  const [saving, setSaving] = useState(false);
  const valid = name.trim() && dept.trim();

  const handleAdd = async () => {
    if (!valid) return;
    setSaving(true);
    // AUDIT FIX (2026-09-02): no floor validation — a negative gross
    // salary/advance/deduction was accepted outright, unlike the Edit
    // Employee modal which at least sets min="0" on the same fields.
    const result = await insertEmployee({ name: name.trim(), branch, department: dept.trim(), grossSalary: Math.max(0, parseInt(salary) || 0), salaryAdvance: Math.max(0, parseInt(advance) || 0), uniformDeduction: Math.max(0, parseInt(uniform) || 0), otherDeduction: Math.max(0, parseInt(other) || 0), bankName: bank || undefined, accountNumber: acc || undefined, ifscCode: ifsc || undefined, paymentMode: paymentMode.trim() || undefined, accountHolderName: acctHolder.trim() || undefined, bankBranchLocation: bankBranchLoc.trim() || undefined });
    setSaving(false);
    if (result) onAdd(result); else setAddError('The person could not be saved. Please retry.');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-3" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-card border border-border rounded-2xl w-full max-w-sm max-h-[92vh] overflow-y-auto overscroll-contain">
        <div className="px-5 pt-4 flex items-center justify-end">
          <button onClick={onClose} className="size-8 rounded-lg bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground"><X className="size-4" /></button>
        </div>
        <div className="px-5 py-4 space-y-3">
          <Field label="Full Name *"><input className={InputCls()} placeholder="Employee name" value={name} onChange={e => setName(e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Branch *">
              <select className={InputCls()} value={branch} onChange={e => setBranch(e.target.value as Branch)}>
                {BRANCHES.map(b => <option key={b} value={b}>{b}</option>)}
              </select>
            </Field>
            <Field label="Department *"><input className={InputCls()} placeholder="e.g. Bakery" value={dept} onChange={e => setDept(e.target.value)} /></Field>
          </div>
          <Field label="Contract team / Payment Mode">
            <select disabled={!!fixedTeam} className={InputCls()} value={paymentMode} onChange={e => setPaymentMode(e.target.value)}>
              <option value="">Direct (paid normally)</option>
              {teamNames.map(team => <option key={team} value={team}>{team}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Gross Salary (₹)"><input type="number" min="0" className={InputCls()} placeholder="18000" value={salary} onChange={e => setSalary(e.target.value)} /></Field>
            <Field label="Salary Advance (₹)"><input type="number" min="0" className={InputCls()} placeholder="0" value={advance} onChange={e => setAdvance(e.target.value)} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Uniform Ded. (₹)"><input type="number" min="0" className={InputCls()} placeholder="0" value={uniform} onChange={e => setUniform(e.target.value)} /></Field>
            <Field label="Other Ded. (₹)"><input type="number" min="0" className={InputCls()} placeholder="0" value={other} onChange={e => setOther(e.target.value)} /></Field>
          </div>
          <div className="pt-2 border-t border-border space-y-2">
            <p className="text-[10px] font-body font-semibold text-muted-foreground uppercase">Bank Details (optional)</p>
            <Field label="Account Holder Name"><input className={InputCls()} placeholder="Usually matches employee name" value={acctHolder} onChange={e => setAcctHolder(e.target.value)} /></Field>
            <Field label="Bank Name"><input className={InputCls()} placeholder="e.g. INDIAN BANK" value={bank} onChange={e => setBank(e.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Account No."><input className={InputCls()} placeholder="Account" value={acc} onChange={e => setAcc(e.target.value)} /></Field>
              <Field label="IFSC Code"><input className={InputCls()} placeholder="IFSC" value={ifsc} onChange={e => setIfsc(e.target.value)} /></Field>
            </div>
            <Field label="Bank Branch (location)"><input className={InputCls()} placeholder="e.g. BERIGAI" value={bankBranchLoc} onChange={e => setBankBranchLoc(e.target.value)} /></Field>
          </div>
        </div>
        {addError && <p role="alert" className="px-5 pb-3 text-sm text-destructive">{addError}</p>}
        <div className="px-5 pb-5 flex gap-2">
          <button onClick={onClose} className="flex-1 h-11 rounded-xl border border-border text-sm font-body font-semibold hover:bg-muted transition-colors">Cancel</button>
          <button disabled={!valid || saving} onClick={handleAdd} className="flex-1 h-11 rounded-xl cafe-gradient text-primary-foreground text-sm font-body font-semibold disabled:opacity-40 active:scale-95 transition-all flex items-center justify-center gap-2">
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Add
          </button>
        </div>
      </div>
    </div>
  );
}

function EditEmpModal({ emp, mayEditSalary, onSave, onClose, teamNames }: {
  emp: Employee; mayEditSalary: boolean; onSave: (e: Employee) => void; onClose: () => void; teamNames: string[];
}) {
  useScrollLock(); // N-11: prevent background scroll bleed on iOS
  const [name, setName] = useState(emp.name);
  const [branch, setBranch] = useState<Branch>(emp.branch);
  const [dept, setDept] = useState(emp.department);
  const currentSalary = emp.currentGrossSalary ?? emp.grossSalary;
  const [salary, setSalary] = useState(String(mayEditSalary ? currentSalary : emp.grossSalary));
  const [advance, setAdvance] = useState(String(emp.salaryAdvance));
  const [uniform, setUniform] = useState(String(emp.uniformDeduction));
  const [other, setOther] = useState(String(emp.otherDeduction));
  const [bank, setBank] = useState(emp.bankName || '');
  const [acc, setAcc] = useState(emp.accountNumber || '');
  const [ifsc, setIfsc] = useState(emp.ifscCode || '');
  // FEATURE (2026-08-20): contractor filter + fuller bank details need an
  // actual data-entry point, or the filter above would have nothing to
  // filter by. '' represents a direct employee (no contractor).
  const [paymentMode, setPaymentMode] = useState(emp.paymentMode || '');
  const [acctHolder, setAcctHolder] = useState(emp.accountHolderName || '');
  const [bankBranchLoc, setBankBranchLoc] = useState(emp.bankBranchLocation || '');
  const [saving, setSaving] = useState(false);
  const valid = name.trim() && dept.trim();

  const [saveError, setSaveError] = useState('');

  const handleSave = async () => {
    if (!valid) return;
    const amount = Number(salary);
    if (mayEditSalary && (salary.trim() === '' || !Number.isFinite(amount) || amount < 0)) {
      setSaveError('Enter a valid gross salary.');
      return;
    }
    const newSalary = mayEditSalary && amount !== currentSalary ? amount : undefined;
    const updated: Employee = {
      ...emp,
      name: name.trim(),
      branch,
      department: dept.trim(),
      currentGrossSalary: newSalary ?? currentSalary,
      grossSalary: emp.paidSalary ? emp.grossSalary : newSalary ?? emp.grossSalary,
      salaryAdvance: Number(advance) || 0,
      uniformDeduction: Number(uniform) || 0,
      otherDeduction: Number(other) || 0,
      bankName: bank || undefined,
      accountNumber: acc || undefined,
      ifscCode: ifsc || undefined,
      paymentMode: paymentMode.trim() || undefined,
      accountHolderName: acctHolder.trim() || undefined,
      bankBranchLocation: bankBranchLoc.trim() || undefined,
    };
    setSaving(true); setSaveError('');
    const ok = await updateEmployee(updated, newSalary);
    setSaving(false);
    if (ok) { onSave(updated); } else { setSaveError('Failed to save — please try again.'); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-3" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-card border border-border rounded-2xl w-full max-w-sm max-h-[92vh] overflow-y-auto overscroll-contain" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 bg-card flex items-center justify-between px-5 py-4 border-b border-border">
          <h3 className="font-display font-bold text-lg">Edit Employee</h3>
          <button onClick={onClose} className="size-8 rounded-lg bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground"><X className="size-4" /></button>
        </div>
        <div className="px-5 py-4 space-y-3">
          <Field label="Full Name *"><input className={InputCls()} placeholder="Employee name" value={name} onChange={e => setName(e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Branch *">
              <select className={InputCls()} value={branch} onChange={e => setBranch(e.target.value as Branch)}>
                {BRANCHES.map(b => <option key={b} value={b}>{b}</option>)}
              </select>
            </Field>
            <Field label="Department *"><input className={InputCls()} placeholder="e.g. Bakery" value={dept} onChange={e => setDept(e.target.value)} /></Field>
          </div>
          <Field label="Payment Mode">
            <select className={InputCls()} value={paymentMode} onChange={e => setPaymentMode(e.target.value)}>
              <option value="">Direct (paid normally)</option>
              {teamNames.map(team => <option key={team} value={team}>{team}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Gross Salary (₹)"><input type="number" min="0" step="0.01" readOnly={!mayEditSalary}
              className={InputCls()} value={salary} onChange={e => setSalary(e.target.value)} />
              <span className="text-xs text-muted-foreground">{mayEditSalary
                ? 'Changes apply from the current month.' : 'Switch to the current month to change salary.'}</span>
            </Field>
            <Field label="Salary Advance (₹)"><input type="number" min="0" className={InputCls()} value={advance} onChange={e => setAdvance(e.target.value)} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Uniform Ded. (₹)"><input type="number" min="0" className={InputCls()} value={uniform} onChange={e => setUniform(e.target.value)} /></Field>
            <Field label="Other Ded. (₹)"><input type="number" min="0" className={InputCls()} value={other} onChange={e => setOther(e.target.value)} /></Field>
          </div>
          <div className="pt-2 border-t border-border space-y-2">
            <p className="text-[10px] font-body font-semibold text-muted-foreground uppercase">Bank Details</p>
            <Field label="Account Holder Name"><input className={InputCls()} placeholder="Usually matches employee name" value={acctHolder} onChange={e => setAcctHolder(e.target.value)} /></Field>
            <Field label="Bank Name"><input className={InputCls()} placeholder="e.g. INDIAN BANK" value={bank} onChange={e => setBank(e.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Account No."><input className={InputCls()} placeholder="Account" value={acc} onChange={e => setAcc(e.target.value)} /></Field>
              <Field label="IFSC Code"><input className={InputCls()} placeholder="IFSC" value={ifsc} onChange={e => setIfsc(e.target.value)} /></Field>
            </div>
            <Field label="Bank Branch (location)"><input className={InputCls()} placeholder="e.g. BERIGAI" value={bankBranchLoc} onChange={e => setBankBranchLoc(e.target.value)} /></Field>
          </div>
        </div>
        <div className="px-5 pb-5 space-y-2">
          {saveError && (
            <p className="text-xs text-destructive bg-destructive/10 px-3 py-2 rounded-lg">{saveError}</p>
          )}
          <div className="flex gap-2">
            <button onClick={onClose} className="flex-1 h-11 rounded-xl border border-border text-sm font-body font-semibold hover:bg-muted transition-colors">Cancel</button>
            <button disabled={!valid || saving} onClick={handleSave} className="flex-1 h-11 rounded-xl cafe-gradient text-primary-foreground text-sm font-body font-semibold disabled:opacity-40 active:scale-95 transition-all flex items-center justify-center gap-2">
              {saving ? <Loader2 className="size-4 animate-spin" /> : <Pencil className="size-4" />} Save Changes
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Attendance row ───────────────────────────────────────────────────────────
function AttRow({ emp, att, onUpdate, expanded, onToggle, decision, onDecisionChange, daysInMonth, year, month }: {
  emp: Employee; att: MonthAttendance; daysInMonth: number;
  onUpdate: (empId: string, day: number, v: DayAttendance, timesOnly?: boolean) => Promise<boolean>;
  expanded: boolean; onToggle: () => void;
  decision: DeductionDecision;
  onDecisionChange: (empId: string, d: DeductionDecision) => void;
  year: number; month: number;
}) {
  const { presentDays, halfDays, woffDays, absentDays, canteenTotal, net } = calcSalary(emp, att, daysInMonth, decision);

  const foodOnly = foodOnlyPayroll(year, month);
  const [timeEntry, setTimeEntry] = useState<{ day: number; inTime: string; outTime: string }>();
  const [savingTime, setSavingTime] = useState(false);
  const [timeError, setTimeError] = useState('');
  const editTimes = (day: number) => {
    const value = att[ak(emp.id, day)];
    setTimeError('');
    setTimeEntry({ day, inTime: value?.in_time?.slice(0, 5) ?? '', outTime: value?.out_time?.slice(0, 5) ?? '' });
  };
  const submitTimes = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!timeEntry || savingTime) return;
    const { day, inTime, outTime } = timeEntry;
    if (inTime && outTime && !shiftMinutes(inTime, outTime)) {
      setTimeError('Enter different IN and OUT times.');
      return;
    }
    setSavingTime(true);
    try {
      if (await onUpdate(emp.id, day, {
        ...(att[ak(emp.id, day)] ?? defaultDay()), in_time: inTime || null, out_time: outTime || null,
      }, true)) setTimeEntry(undefined);
    } finally { setSavingTime(false); }
  };

  const woffCount = useMemo(() =>
    Array.from({ length: daysInMonth }, (_, i) => i + 1).filter(d => att[ak(emp.id, d)]?.woff).length,
    [emp.id, att, daysInMonth]
  );
  const maxWeekOffs = weekOffLimit(emp, year, month);

  // FEATURE (2026-09-06): "if they did not mark the attendance then it
  // should be blank, if the mark as absent then its should come as X in red
  // color" — the cycle now has a real, distinct Absent step (before this,
  // cycling past Week Off just reset back to the exact same shape as
  // "never marked," so the two were indistinguishable once saved). Cycle:
  // blank → Present → Half → Week Off (or straight to Absent once week-off
  // slots are used up) → Absent → blank.
  const toggleDay = (day: number) => {
    const k = ak(emp.id, day);
    const cur = att[k] ?? defaultDay();
    let next: DayAttendance;
    if (!cur.present && !cur.half && !cur.woff && !cur.absent) {
      // blank → Present
      next = { ...cur, present: true, half: false, absent: false };
    } else if (cur.present) {
      // Present → Half day
      next = { ...cur, present: false, half: true, absent: false };
    } else if (cur.half) {
      // Half → Week Off (if slots remain) or straight to Absent
      if (woffCount < maxWeekOffs) {
        next = { ...cur, present: false, half: false, woff: true, absent: false };
      } else {
        next = { ...cur, present: false, half: false, woff: false, absent: true };
      }
    } else if (cur.woff) {
      // Week Off → Absent
      next = { ...cur, present: false, half: false, woff: false, absent: true };
    } else {
      // Absent → blank
      next = { ...cur, present: false, half: false, woff: false, absent: false };
    }
    onUpdate(emp.id, day, next);
  };

  const toggleMeal = (day: number, meal: 'bf' | 'lunch' | 'dinner') => {
    const k = ak(emp.id, day);
    const cur = att[k] ?? defaultDay();
    // AUDIT FIX (2026-09-05): used to no-op unless present/half — matches
    // the calcSalary fix above: meals can be marked on an absent day too.
    // FEATURE (2026-09-06): "for Week off also the food deduction should
    // show" — week-off used to be the one status that still blocked meals
    // entirely; now every status allows it.
    onUpdate(emp.id, day, { ...cur, [meal]: !cur[meal] });
  };

  const hasAdvance = emp.salaryAdvance > 0;
  const hasOther = emp.otherDeduction > 0;
  const hasUniform = emp.uniformDeduction > 0;

  return (
    <div className={cn('border-b border-border/40', expanded && 'bg-primary/[0.03]')}>
      <button type="button" aria-expanded={expanded} className="w-full flex items-center gap-2 px-3 py-2.5 text-left transition-colors active:bg-muted/40" onClick={onToggle}>
        <span className={cn('shrink-0 px-1.5 py-0.5 rounded text-[9px] font-body font-bold border', BRANCH_COLORS[emp.branch])}>{BRANCH_SHORT[emp.branch]}</span>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-body font-semibold text-foreground truncate">{emp.name}{emp.isActive === false ? ' (Left)' : ''}</p>
          <p className="text-[10px] font-body text-muted-foreground">
            {emp.department}
            {hasAdvance && <span className="ml-1 text-amber-600 font-semibold">· Adv {'₹'}{emp.salaryAdvance.toLocaleString('en-IN')}</span>}
          </p>
        </div>
        <div className="text-right shrink-0 mr-1">
          <p className="text-xs font-body font-bold tabular-nums">{presentDays + halfDays * 0.5 + woffDays}d</p><p className="text-[10px] text-muted-foreground">{absentDays} absent</p>
          <p className={cn('text-[10px] font-body font-semibold tabular-nums', net < 0 ? 'text-destructive' : 'text-primary')}>{'₹'}{net.toLocaleString('en-IN')}</p>
        </div>
        {expanded ? <ChevronUp className="size-3.5 text-muted-foreground shrink-0" /> : <ChevronDown className="size-3.5 text-muted-foreground shrink-0" />}
      </button>

      {expanded && (
        <div className="px-3 pb-3">
          <div className="overflow-x-auto pb-1">
            <div className="grid min-w-max gap-1" style={{ gridTemplateColumns: 'repeat(' + daysInMonth + ', minmax(76px, 1fr))' }}>
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map(day => {
                const a = att[ak(emp.id, day)] ?? defaultDay();
                return (
                  <div key={day} className="flex flex-col items-center gap-0.5" style={{ minWidth: 32 }}>
                    <span className="text-[9px] font-body font-semibold text-muted-foreground">{day}</span>
                    <button type="button" disabled={!attendanceEditable(emp,day)}
                      aria-label={emp.name + ' day ' + day + ' attendance'}
                      onClick={() => toggleDay(day)} className={cn('size-7 rounded-lg text-[9px] font-bold transition-all active:scale-90 border flex items-center justify-center disabled:opacity-40',
                      !a.present && !a.half && !a.woff && !a.absent && 'bg-muted border-border text-muted-foreground/60 hover:border-primary/40',
                      a.present && 'bg-emerald-500 border-emerald-600 text-white',
                      a.half    && 'bg-yellow-400 border-yellow-500 text-white',
                      a.woff    && 'bg-sky-100 border-sky-300 text-sky-700',
                      a.absent  && 'bg-red-100 border-red-400 text-red-600',
                    )}>
                      {/* FEATURE (2026-09-06): "if they did not mark the
                          attendance then it should be blank, if the mark as
                          absent then its should come as X in red color" —
                          a genuinely untouched day (see the `absent` field's
                          own comment) now renders nothing at all; only an
                          explicit Absent mark shows the red X. */}
                      {a.present ? '✓' : a.half ? '½' : a.woff ? 'W' : a.absent ? 'X' : ''}
                    </button>
                  </div>
                );
              })}
              {Array.from({ length: daysInMonth }, (_, index) => index + 1).map(day => {
                const a = att[ak(emp.id, day)] ?? defaultDay();
                return <div key={'extras-' + day} className="grid justify-items-center gap-1">
                    <button type="button" className="rounded border px-1 py-0.5 text-[10px] disabled:opacity-50"
                      disabled={!attendanceEditable(emp, day) || savingTime} onClick={() => editTimes(day)}
                      aria-label={emp.name + ' day ' + day + ' IN and OUT times'}>
                      {a.in_time || a.out_time ? (a.in_time?.slice(0, 5) ?? '—') + '–' + (a.out_time?.slice(0, 5) ?? '—') : 'IN / OUT'}
                    </button>
                    <div className="flex gap-[2px] mt-0.5">
                      {(['bf', 'lunch', 'dinner'] as const).map(m => (
                        <button type="button" key={m} aria-label={emp.name + ' day ' + day + ' ' + m} aria-pressed={a[m]} disabled={!attendanceEditable(emp,day)} onClick={e => { e.stopPropagation(); toggleMeal(day, m); }} title={m === 'bf' ? 'Breakfast ₹10' : m === 'lunch' ? 'Lunch ₹10' : 'Dinner ₹10'}
                          className={cn('w-[18px] h-[16px] rounded text-[7px] font-bold transition-all active:scale-90 border leading-none flex items-center justify-center', a[m] ? 'bg-orange-400 border-orange-500 text-white' : 'bg-muted border-border text-muted-foreground hover:border-orange-300')}>
                          {m === 'bf' ? 'B' : m === 'lunch' ? 'L' : 'D'}
                        </button>
                      ))}
                    </div>
                  </div>;
              })}
            </div>
          </div>
          {timeEntry && <form className="mt-3 space-y-2 rounded-lg border bg-card p-3" onSubmit={submitTimes}>
            <p className="text-sm font-semibold">{emp.name} · {new Date(year, month - 1, timeEntry.day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1 text-xs font-semibold">IN time
                <input autoFocus aria-label="IN time" type="time" className="rounded border bg-background p-2"
                  value={timeEntry.inTime} disabled={savingTime}
                  onChange={event => { setTimeError(''); setTimeEntry({ ...timeEntry, inTime: event.target.value }); }} />
              </label>
              <label className="grid gap-1 text-xs font-semibold">OUT time
                <input type="time" className="rounded border bg-background p-2" value={timeEntry.outTime} disabled={savingTime}
                  onChange={event => { setTimeError(''); setTimeEntry({ ...timeEntry, outTime: event.target.value }); }} />
              </label>
              <button type="submit" disabled={savingTime} className="rounded bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground">Save times</button>
              <button type="button" disabled={savingTime} className="rounded border px-3 py-2 text-xs font-semibold" onClick={() => setTimeEntry(undefined)}>Cancel</button>
            </div>
            <p className="text-xs text-muted-foreground">An earlier OUT time continues into the next day. Leave a time blank to clear it.</p>
            {timeError && <p role="alert" className="text-xs text-destructive">{timeError}</p>}
          </form>}
          <div className="flex items-center gap-3 mt-2 flex-wrap">
            <span className="flex items-center gap-1 text-[10px] font-body text-muted-foreground"><span className="size-2.5 rounded-sm bg-emerald-500 inline-block" /> Present</span>
            <span className="flex items-center gap-1 text-[10px] font-body text-muted-foreground"><span className="size-2.5 rounded-sm bg-yellow-400 inline-block" /> ½ Half Day</span>
            <span className="flex items-center gap-1 text-[10px] font-body text-muted-foreground"><span className="size-2.5 rounded-sm bg-sky-200 inline-block" /> W = Week Off ({woffCount}/{maxWeekOffs})</span>
            <span className="flex items-center gap-1 text-[10px] font-body text-muted-foreground"><span className="size-2.5 rounded-sm bg-red-100 border border-red-400 inline-block" /> X = Absent</span>
            <span className="flex items-center gap-1 text-[10px] font-body text-muted-foreground"><span className="size-2.5 rounded-sm bg-orange-400 inline-block" /> BF / Lunch / Dinner ₹10</span>
            <span className="ml-auto text-[10px] font-body font-bold text-orange-600">🍽 {'₹'}{canteenTotal}</span>
          </div>
          {!emp.paidSalary && !emp.recordedAdvanceDeduction && (hasAdvance || decision.advanceMode) &&
            <AdvanceDeductionPicker key={JSON.stringify(decision)} balance={emp.salaryAdvance} choice={decision}
              onSave={choice => onDecisionChange(emp.id, { ...decision, ...choice })} />}
          {!foodOnly && !emp.paidSalary && (hasOther || hasUniform) && (
            <div className="mb-3 space-y-1.5">
              <p className="text-[10px] font-body font-bold text-muted-foreground uppercase mb-1">Deductions this month</p>
              {hasUniform && <DeductToggle label="Uniform Deduction" amount={emp.uniformDeduction} checked={decision.deductUniform} onChange={v => onDecisionChange(emp.id, { ...decision, deductUniform: v })} />}
              {hasOther && <DeductToggle label="Other Deduction" amount={emp.otherDeduction} checked={decision.deductOther} onChange={v => onDecisionChange(emp.id, { ...decision, deductOther: v })} />}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Salary card ──────────────────────────────────────────────────────────────
function SalaryCard({ emp, att, decision, onDecisionChange, daysInMonth, monthLabel, saving }: {
  emp: Employee; att: MonthAttendance; daysInMonth: number; monthLabel: string;
  decision: DeductionDecision;
  onDecisionChange: (empId: string, d: DeductionDecision) => void;
  saving: boolean;
}) {
  const calc = calcSalary(emp, att, daysInMonth, decision);
  const { presentDays, halfDays, woffDays, absentDays, worked, canteenTotal, earned, advanceDed, advanceIssue, uniformDed, otherDed, esiDed, pfDed, net } = calc;
  // Preview amounts shown in toggle labels: use earned as base, gross for ESI eligibility check
  const esiAmount = calcESI(earned, emp.grossSalary);
  const pfAmount  = calcPF(earned, emp.payrollYear, emp.payrollMonth);
  const hasAdvance = emp.salaryAdvance > 0;
  const hasOther = emp.otherDeduction > 0;
  const hasUniform = emp.uniformDeduction > 0;

  const foodOnly = foodOnlyPayroll(emp.payrollYear, emp.payrollMonth);
  const carry = emp.paidSalary ? emp.paidSalary.advance_carry_forward ?? 0
    : Math.max(0, emp.salaryAdvance - (emp.recordedAdvanceDeduction ? 0 : advanceDed));

  return (
    <div className="bg-card border border-border rounded-2xl overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className={cn('px-1.5 py-0.5 rounded text-[9px] font-body font-bold border shrink-0', BRANCH_COLORS[emp.branch])}>{BRANCH_SHORT[emp.branch]}</span>
            <span className="text-[10px] font-body text-muted-foreground truncate">{emp.department}</span>
          </div>
          <p className="font-display font-bold text-base text-foreground">{emp.name}{emp.isActive === false ? ' (Left)' : ''}</p>
          {emp.accountNumber && <p className="text-[10px] font-body text-muted-foreground mt-0.5 truncate">{emp.bankName} · {emp.accountNumber}</p>}
        </div>
        <div className="shrink-0 text-right">
          <p className={cn('font-display font-bold text-xl tabular-nums', net < 0 ? 'text-destructive' : 'text-primary')}>{'₹'}{net.toLocaleString('en-IN')}</p>
          <p className="text-[10px] font-body text-muted-foreground">Net Salary</p>
          <button
            type="button"
            disabled={saving || !!advanceIssue}
            onClick={() => generatePayslipPdf(emp, calc, monthLabel, daysInMonth)}
            className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2 py-1 text-[10px] font-body font-bold text-primary hover:bg-primary/20"
          >
            <FileText className="size-3" /> Payslip PDF
          </button>
        </div>
      </div>

      {!emp.paidSalary && !emp.recordedAdvanceDeduction && (hasAdvance || decision.advanceMode) && <div className="px-4 pt-3">
        <AdvanceDeductionPicker key={JSON.stringify(decision)} balance={emp.salaryAdvance} choice={decision}
          disabled={saving} onSave={choice => onDecisionChange(emp.id, { ...decision, ...choice })} />
        {advanceIssue && <p role="alert" className="mt-2 text-xs text-destructive">{advanceIssue}</p>}
      </div>}
      {!foodOnly && !emp.paidSalary && <div className="px-4 pt-3 space-y-1.5">
          <p className="text-[10px] font-body font-bold text-muted-foreground uppercase">Deductions — select what to apply</p>
          {hasUniform && <DeductToggle label="Uniform Deduction" amount={emp.uniformDeduction} checked={decision.deductUniform} onChange={v => onDecisionChange(emp.id, { ...decision, deductUniform: v })} />}
          {hasOther && <DeductToggle label="Other Deduction" amount={emp.otherDeduction} checked={decision.deductOther} onChange={v => onDecisionChange(emp.id, { ...decision, deductOther: v })} />}
          <DeductToggle label={`ESI (0.75% of earned${emp.grossSalary > ESI_WAGE_LIMIT ? ' — not applicable, gross > ₹21k' : ''})`} amount={esiAmount} checked={decision.deductESI} onChange={v => onDecisionChange(emp.id, { ...decision, deductESI: v })} />
          <DeductToggle label={emp.paidSalary ? 'PF (recorded paid salary)' : 'PF (12% of 60% earned, max ₹1,800)'} amount={pfAmount} checked={decision.deductPF} onChange={v => onDecisionChange(emp.id, { ...decision, deductPF: v })} />
        </div>}

      <div className="px-4 py-3 grid grid-cols-2 gap-x-6 gap-y-1.5">
        <SalRow label="Gross Salary" value={`₹${emp.grossSalary.toLocaleString('en-IN')}`} />
        <SalRow label="Days Present" value={String(presentDays)} />
        {halfDays > 0 && <SalRow label="Half Days" value={`${halfDays} (= ${halfDays * 0.5}d)`} />}
        <SalRow label="Week Offs" value={String(woffDays)} />
        <SalRow label="Days Absent" value={String(absentDays)} />
        <SalRow label="Total Worked" value={`${worked} / ${daysInMonth}`} highlight />
        <SalRow label="Earned" value={`₹${earned.toLocaleString('en-IN')}`} highlight />
        <SalRow label="Food Deduction" value={canteenTotal > 0 ? `-₹${canteenTotal}` : '—'} neg={canteenTotal > 0} />
        {advanceDed > 0 && <SalRow label="Salary Advance" value={`-₹${advanceDed.toLocaleString('en-IN')}`} neg />}
        {carry > 0 && <SalRow label="Advance to carry forward" value={formatAdvanceAmount(carry)} />}
        {uniformDed > 0 && <SalRow label="Uniform Ded." value={`-₹${uniformDed}`} neg />}
        {otherDed > 0 && <SalRow label="Other Ded." value={`-₹${otherDed}`} neg />}
        {esiDed > 0 && <SalRow label="ESI (0.75%)" value={`-₹${esiDed}`} neg />}
        {pfDed > 0 && <SalRow label="PF (12%)" value={`-₹${pfDed.toLocaleString('en-IN')}`} neg />}
        <div className="col-span-2 border-t border-border pt-2 mt-0.5 flex justify-between items-center">
          <span className="text-sm font-body font-bold text-foreground">Net Payable</span>
          <span className={cn('font-display font-bold text-lg tabular-nums', net < 0 ? 'text-destructive' : 'text-primary')}>{'₹'}{net.toLocaleString('en-IN')}</span>
        </div>
      </div>


      {emp.ifscCode && (
        <div className="px-4 py-2 bg-muted/40 border-t border-border flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[9px] font-body font-semibold text-muted-foreground uppercase">IFSC</span>
          <span className="text-[10px] font-mono font-semibold text-foreground">{emp.ifscCode}</span>
          <span className="text-muted-foreground">·</span>
          <span className="text-[10px] font-body text-muted-foreground">{emp.bankName}</span>
        </div>
      )}
    </div>
  );
}

function SalRow({ label, value, highlight, neg }: { label: string; value: string; highlight?: boolean; neg?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[11px] font-body text-muted-foreground">{label}</span>
      <span className={cn('text-[11px] font-body font-semibold tabular-nums', highlight && 'text-primary', neg && 'text-destructive')}>{value}</span>
    </div>
  );
}

// ─── Analytics Tab ────────────────────────────────────────────────────────────
function AnalyticsTab({ employees, att, decisions, daysInMonth, monthLabel, getDecision }: {
  employees: Employee[];
  att: MonthAttendance;
  decisions: DeductionDecisions;
  daysInMonth: number;
  monthLabel: string;
  getDecision: (id: string) => DeductionDecision;
}) {
  // 1. Branch-wise salary comparison
  const branchSalaryData = useMemo(() => {
    return BRANCHES.map(branch => {
      const emps = employees.filter(e => e.branch === branch);
      const gross = emps.reduce((s, e) => s + e.grossSalary, 0);
      const net = emps.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).net, 0);
      const earned = emps.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).earned, 0);
      return { branch: branch === 'Cafe Aadvikam' ? 'Cafe' : branch, gross, earned, net, count: emps.length };
    }).filter(d => d.count > 0);
  }, [employees, att, daysInMonth, getDecision]);

  // 2. Deduction breakdown (pie)
  const deductionData = useMemo(() => {
    let canteen = 0, advance = 0, uniform = 0, other = 0, esi = 0, pf = 0;
    employees.forEach(e => {
      const c = calcSalary(e, att, daysInMonth, getDecision(e.id));
      canteen += c.canteenTotal;
      advance += c.advanceDed;
      uniform += c.uniformDed;
      other   += c.otherDed;
      esi     += c.esiDed;
      pf      += c.pfDed;
    });
    return [
      { name: 'Food',    value: canteen },
      { name: 'Advance', value: advance },
      { name: 'Uniform', value: uniform },
      { name: 'Other',   value: other },
      { name: 'ESI',     value: esi },
      { name: 'PF',      value: pf },
    ].filter(d => d.value > 0);
  }, [employees, att, daysInMonth, getDecision]);

  // 3. Net vs Gross per employee
  const netVsGrossData = useMemo(() => {
    return employees.map(e => {
      const c = calcSalary(e, att, daysInMonth, getDecision(e.id));
      return {
        name: e.name.split(' ')[0], // first name only for space
        gross: e.grossSalary,
        net: c.net,
        earned: c.earned,
      };
    });
  }, [employees, att, daysInMonth, getDecision]);

  // 4. Attendance % per employee
  const attendanceData = useMemo(() => {
    return employees.map(e => {
      const c = calcSalary(e, att, daysInMonth, getDecision(e.id));
      const pct = daysInMonth > 0 ? Math.round((c.presentDays / daysInMonth) * 100) : 0;
      return {
        name: e.name.split(' ')[0],
        present: c.presentDays,
        woff: c.woffDays,
        absent: c.absentDays,
        pct,
        fill: pct >= 90 ? '#059669' : pct >= 75 ? '#F59E0B' : '#DC2626',
      };
    });
  }, [employees, att, daysInMonth, getDecision]);

  const totalNet = employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).net, 0);
  const totalGross = employees.reduce((s, e) => s + e.grossSalary, 0);
  const totalDed   = employees.reduce((s, e) => s + calcSalary(e, att, daysInMonth, getDecision(e.id)).totalDed, 0);
  const avgAttPct = attendanceData.length > 0 ? Math.round(attendanceData.reduce((s, d) => s + d.pct, 0) / attendanceData.length) : 0;

  const fmt = (n: number) => n >= 100000 ? `₹${(n / 100000).toFixed(1)}L` : `₹${n.toLocaleString('en-IN')}`;

  return (
    <div className="px-4 space-y-4 pb-6">
      <AttendanceHoursAnalytics employees={employees} daysInMonth={daysInMonth} getDay={(id, day) => att[ak(id, day)]} />
      {/* Header KPIs */}
      <div className="bg-card border border-border rounded-2xl p-4">
        <div className="flex items-center gap-2 mb-3">
          <BarChart3 className="size-4 text-primary" />
          <h3 className="font-display font-bold text-foreground">Analytics — {monthLabel}</h3>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {[
            { label: 'Total Gross', value: fmt(totalGross), color: 'text-foreground' },
            { label: 'Total Net', value: fmt(totalNet), color: 'text-primary' },
            { label: 'Total Deductions', value: fmt(totalDed), color: 'text-destructive' },
            { label: 'Avg Attendance', value: `${avgAttPct}%`, color: avgAttPct >= 85 ? 'text-emerald-600' : 'text-amber-600' },
          ].map(({ label, value, color }) => (
            <div key={label} className="bg-muted/40 rounded-xl p-3">
              <p className={cn('font-display font-bold text-lg tabular-nums', color)}>{value}</p>
              <p className="text-[10px] font-body font-semibold text-muted-foreground uppercase mt-0.5">{label}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Chart 1: Branch-wise Salary Comparison */}
      <div className="bg-card border border-border rounded-2xl p-4">
        <h3 className="font-display font-bold text-sm text-foreground mb-1">Branch-wise Salary</h3>
        <p className="text-[10px] font-body text-muted-foreground mb-3">Gross vs Earned vs Net by branch</p>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={branchSalaryData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
            <XAxis dataKey="branch" tick={{ fontSize: 10, fontFamily: 'inherit' }} />
            <YAxis tick={{ fontSize: 9, fontFamily: 'inherit' }} tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
            <Tooltip formatter={(v: number) => [`₹${v.toLocaleString('en-IN')}`, '']} contentStyle={{ fontSize: 11, borderRadius: 8 }} />
            <Legend wrapperStyle={{ fontSize: 10 }} />
            <Bar dataKey="gross" name="Gross" fill="#E5E7EB" radius={[4, 4, 0, 0]} />
            <Bar dataKey="earned" name="Earned" fill="#2563EB" radius={[4, 4, 0, 0]} />
            <Bar dataKey="net" name="Net" fill="#E07A3A" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Chart 2: Deduction Breakdown Pie */}
      {deductionData.length > 0 && (
        <div className="bg-card border border-border rounded-2xl p-4">
          <h3 className="font-display font-bold text-sm text-foreground mb-1">Deduction Breakdown</h3>
          <p className="text-[10px] font-body text-muted-foreground mb-3">What's being deducted this month</p>
          <div className="flex items-center gap-4">
            <ResponsiveContainer width="50%" height={160}>
              <PieChart>
                <Pie data={deductionData} cx="50%" cy="50%" innerRadius={40} outerRadius={70} dataKey="value" paddingAngle={3}>
                  {deductionData.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(v: number) => [`₹${v.toLocaleString('en-IN')}`, '']} contentStyle={{ fontSize: 11, borderRadius: 8 }} />
              </PieChart>
            </ResponsiveContainer>
            <div className="flex-1 space-y-2">
              {deductionData.map((d, i) => (
                <div key={d.name} className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <div className="size-2.5 rounded-sm shrink-0" style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
                    <span className="text-[11px] font-body text-muted-foreground">{d.name}</span>
                  </div>
                  <span className="text-[11px] font-body font-bold tabular-nums">{'₹'}{d.value.toLocaleString('en-IN')}</span>
                </div>
              ))}
              <div className="border-t border-border pt-1.5 flex justify-between">
                <span className="text-[11px] font-body font-bold text-foreground">Total</span>
                <span className="text-[11px] font-body font-bold text-destructive tabular-nums">{'₹'}{deductionData.reduce((s, d) => s + d.value, 0).toLocaleString('en-IN')}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Chart 3: Net vs Gross per employee */}
      <div className="bg-card border border-border rounded-2xl p-4">
        <h3 className="font-display font-bold text-sm text-foreground mb-1">Net vs Gross — Per Employee</h3>
        <p className="text-[10px] font-body text-muted-foreground mb-3">Salary comparison across all staff</p>
        <div className="overflow-x-auto">
          <ResponsiveContainer width={Math.max(employees.length * 72, 320)} height={200}>
            <BarChart data={netVsGrossData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="name" tick={{ fontSize: 9, fontFamily: 'inherit' }} />
              <YAxis tick={{ fontSize: 9, fontFamily: 'inherit' }} tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
              <Tooltip formatter={(v: number) => [`₹${v.toLocaleString('en-IN')}`, '']} contentStyle={{ fontSize: 11, borderRadius: 8 }} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              <Bar dataKey="gross" name="Gross" fill="#E5E7EB" radius={[4, 4, 0, 0]} />
              <Bar dataKey="earned" name="Earned" fill="#2563EB" radius={[4, 4, 0, 0]} />
              <Bar dataKey="net" name="Net" fill="#059669" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Chart 4: Attendance % per employee */}
      <div className="bg-card border border-border rounded-2xl p-4">
        <h3 className="font-display font-bold text-sm text-foreground mb-1">Attendance % per Employee</h3>
        <p className="text-[10px] font-body text-muted-foreground mb-3">
          <span className="inline-flex items-center gap-1 mr-2"><span className="size-2 rounded-full bg-emerald-500 inline-block" /> ≥90% Good</span>
          <span className="inline-flex items-center gap-1 mr-2"><span className="size-2 rounded-full bg-amber-400 inline-block" /> 75–89% OK</span>
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-red-500 inline-block" /> &lt;75% Low</span>
        </p>
        <div className="space-y-2.5">
          {attendanceData.map(d => (
            <div key={d.name}>
              <div className="flex justify-between mb-0.5">
                <span className="text-[11px] font-body font-semibold text-foreground">{d.name}</span>
                <span className="text-[11px] font-body font-bold tabular-nums" style={{ color: d.fill }}>{d.pct}% · {d.present}P {d.woff}W {d.absent}A</span>
              </div>
              <div className="h-2 bg-muted rounded-full overflow-hidden">
                <div className="h-full rounded-full transition-all" style={{ width: `${d.pct}%`, background: d.fill }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Absent Alert */}
      {attendanceData.some(d => d.absent > 5) && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4">
          <div className="flex items-center gap-2 mb-2">
            <AlertCircle className="size-4 text-destructive" />
            <h4 className="font-display font-bold text-sm text-destructive">High Absences</h4>
          </div>
          {attendanceData.filter(d => d.absent > 5).map(d => (
            <div key={d.name} className="flex justify-between text-[11px] font-body py-0.5">
              <span className="text-foreground font-semibold">{d.name}</span>
              <span className="text-destructive font-bold">{d.absent} absent days</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Advance Tab ──────────────────────────────────────────────────────────────
function AdvanceTab({ employees, advanceRecords, tableReady, onAdd, onClear }: {
  employees: Employee[];
  advanceRecords: SalaryAdvanceRecord[];
  tableReady: boolean;
  onAdd: (rec: SalaryAdvanceRecord) => void;
  onClear: (advanceId: string, employeeId: string, amount: number) => void;
}) {
  const [empId, setEmpId] = useState('');
  const [amount, setAmount] = useState('');
  const [givenDate, setGivenDate] = useState(() => businessDate());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [clearingId, setClearingId] = useState<string | null>(null);
  const [clearError, setClearError] = useState('');
  const [filterCleared, setFilterCleared] = useState(false);

  const advanceRequest = useRef<{key:string;id:string}|null>(null);
  const canSubmit = empId && Number.isFinite(Number(amount)) && Number(amount) > 0 && givenDate;

  const handleAdd = async () => {
    if (!canSubmit || saving) return;
    const key=JSON.stringify([empId,Number(amount),givenDate,note]);
    if(advanceRequest.current?.key!==key)advanceRequest.current={key,id:crypto.randomUUID()};
    setSaving(true); setSaveError('');
    const result = await insertAdvanceRecord({ employeeId: empId, amount: Number(amount), givenDate, note }, advanceRequest.current.id);
    setSaving(false);
    if ('ok' in result) {
      advanceRequest.current=null;
      onAdd(result.ok);
      setAmount(''); setNote('');
    } else {
      setSaveError(`Failed to save advance — ${result.err}`);
    }
  };

  const handleClear = async (rec: SalaryAdvanceRecord) => {
    setClearingId(rec.id); setClearError('');
    try {
      await markAdvanceRecordCleared(rec.id);
      onClear(rec.id, rec.employeeId, rec.amount);
    } catch {
      setClearError('Failed to mark cleared — please try again.');
    } finally {
      setClearingId(null);
    }
  };

  // Group records by employee
  const displayRecords = advanceRecords.filter(r => filterCleared ? true : !r.cleared);
  const byEmployee = useMemo(() => {
    const map: Record<string, SalaryAdvanceRecord[]> = {};
    for (const r of displayRecords) {
      if (!map[r.employeeId]) map[r.employeeId] = [];
      map[r.employeeId].push(r);
    }
    return map;
  }, [displayRecords]);

  const totalOutstanding = useMemo(() => {
    // Sum from the advance records table (uncleared)
    const fromRecords = advanceRecords.filter(r => !r.cleared).reduce((s, r) => s + r.amount, 0);
    // Fallback: if no records exist yet, sum from employees' salaryAdvance field directly
    if (advanceRecords.length === 0) {
      return employees.reduce((s, e) => s + (e.salaryAdvance || 0), 0);
    }
    return fromRecords;
  }, [advanceRecords, employees]);

  const empMap = useMemo(() => {
    const m: Record<string, Employee> = {};
    employees.forEach(e => { m[e.id] = e; });
    return m;
  }, [employees]);

  return (
    <div className="px-4 space-y-4 pb-6">
      {/* Migration warning */}
      {!tableReady && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex gap-3">
          <AlertCircle className="size-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-body font-bold text-amber-800">Database table not set up</p>
            <p className="text-xs font-body text-amber-700 mt-1">
              Run the <strong>migration_salary_advances.sql</strong> file in your Supabase SQL editor, then refresh the page. Until then, advances can't be saved.
            </p>
          </div>
        </div>
      )}
      <div className="bg-card border border-border rounded-2xl p-4 flex items-center gap-3">
        <div className="size-10 rounded-xl bg-amber-50 flex items-center justify-center shrink-0">
          <CreditCard className="size-5 text-amber-600" />
        </div>
        <div>
          <p className="font-display font-bold text-xl tabular-nums text-amber-600">
            {'₹'}{totalOutstanding.toLocaleString('en-IN')}
          </p>
          <p className="text-[10px] font-body font-semibold text-muted-foreground uppercase">Total Outstanding Advances</p>
        </div>
        <div className="ml-auto">
          <p className="text-[10px] font-body text-muted-foreground text-right">
            {advanceRecords.filter(r => !r.cleared).length} pending
          </p>
          <p className="text-[10px] font-body text-muted-foreground text-right">
            {advanceRecords.filter(r => r.cleared).length} cleared
          </p>
        </div>
      </div>

      {/* Add Advance Form */}
      <div className="bg-card border border-border rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center gap-2">
          <Plus className="size-4 text-primary" />
          <h3 className="font-display font-bold text-foreground">Record New Advance</h3>
        </div>
        <div className="px-4 py-4 space-y-3">
          <Field label="Employee *">
            <select
              className={InputCls()}
              value={empId}
              onChange={e => setEmpId(e.target.value)}
            >
              <option value="">Select employee…</option>
              {employees.map(e => (
                <option key={e.id} value={e.id}>
                  {e.name} ({e.branch})
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount (₹) *">
              <input
                type="number"
                className={InputCls()}
                placeholder="e.g. 2000"
                value={amount}
                onChange={e => setAmount(e.target.value)}
              />
            </Field>
            <Field label="Date Given *">
              <input
                type="date"
                className={InputCls()}
                value={givenDate}
                onChange={e => setGivenDate(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Note (optional)">
            <input
              className={InputCls()}
              placeholder="e.g. Emergency advance"
              value={note}
              onChange={e => setNote(e.target.value)}
            />
          </Field>
          {saveError && <p className="text-xs font-body text-destructive bg-destructive/10 px-3 py-2 rounded-lg">{saveError}</p>}
          <button
            disabled={!canSubmit || saving}
            onClick={handleAdd}
            className="w-full h-11 rounded-xl cafe-gradient text-primary-foreground text-sm font-body font-semibold disabled:opacity-40 active:scale-95 transition-all flex items-center justify-center gap-2"
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            Record Advance
          </button>
        </div>
      </div>

      {/* Filter toggle */}
      <div className="flex items-center justify-between">
        <h3 className="font-display font-bold text-sm text-foreground">Advance History</h3>
        <button
          onClick={() => setFilterCleared(v => !v)}
          className={cn('px-3 py-1.5 rounded-lg text-xs font-body font-semibold transition-colors border',
            filterCleared ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border text-muted-foreground hover:text-foreground'
          )}
        >
          {filterCleared ? 'Showing All' : 'Show Cleared'}
        </button>
      </div>

      {clearError && <p className="text-xs font-body text-destructive bg-destructive/10 px-3 py-2 rounded-lg">{clearError}</p>}

      {/* Records grouped by employee */}
      {Object.keys(byEmployee).length === 0 && advanceRecords.length === 0 ? (
        /* Table empty — show employees who have a salaryAdvance on file */
        (() => {
          const empWithAdvance = employees.filter(e => e.salaryAdvance > 0);
          if (empWithAdvance.length === 0) return (
            <div className="text-center py-10 text-muted-foreground">
              <CreditCard className="size-8 mx-auto mb-2 opacity-30" />
              <p className="text-sm font-body">No advance records yet</p>
              <p className="text-xs font-body mt-1 opacity-60">Record a new advance above to get started</p>
            </div>
          );
          return (
            <div className="space-y-3">
              <p className="text-[11px] font-body text-amber-600 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                ⚠️ Showing advances from employee records (legacy). Run the SQL migration to enable full advance history tracking.
              </p>
              {empWithAdvance.map(emp => (
                <div key={emp.id} className="bg-card border border-border rounded-2xl overflow-hidden">
                  <div className="px-4 py-3 flex items-center gap-2">
                    <span className={cn('px-1.5 py-0.5 rounded text-[9px] font-body font-bold border shrink-0', BRANCH_COLORS[emp.branch])}>
                      {BRANCH_SHORT[emp.branch]}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="font-body font-bold text-sm text-foreground">{emp.name}{emp.isActive === false ? ' (Left)' : ''}</p>
                      <p className="text-[10px] font-body text-muted-foreground">{emp.department}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-xs font-body font-bold text-amber-600">{'₹'}{emp.salaryAdvance.toLocaleString('en-IN')}</p>
                      <p className="text-[9px] font-body text-muted-foreground">outstanding</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          );
        })()
      ) : Object.keys(byEmployee).length === 0 ? (
        <div className="text-center py-10 text-muted-foreground">
          <CreditCard className="size-8 mx-auto mb-2 opacity-30" />
          <p className="text-sm font-body">No advance records yet</p>
          <p className="text-xs font-body mt-1 opacity-60">Record a new advance above to get started</p>
        </div>
      ) : (
        Object.entries(byEmployee).map(([eid, recs]) => {
          const emp = empMap[eid];
          if (!emp) return null;
          const empTotal = recs.filter(r => !r.cleared).reduce((s, r) => s + r.amount, 0);
          return (
            <div key={eid} className="bg-card border border-border rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                <span className={cn('px-1.5 py-0.5 rounded text-[9px] font-body font-bold border shrink-0', BRANCH_COLORS[emp.branch])}>
                  {BRANCH_SHORT[emp.branch]}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="font-body font-bold text-sm text-foreground">{emp.name}{emp.isActive === false ? ' (Left)' : ''}</p>
                  <p className="text-[10px] font-body text-muted-foreground">{emp.department}</p>
                </div>
                {empTotal > 0 && (
                  <div className="shrink-0 text-right">
                    <p className="text-xs font-body font-bold text-amber-600">{'₹'}{empTotal.toLocaleString('en-IN')}</p>
                    <p className="text-[9px] font-body text-muted-foreground">outstanding</p>
                  </div>
                )}
              </div>
              <div className="divide-y divide-border/40">
                {recs.map(rec => (
                  <div key={rec.id} className={cn('px-4 py-3 flex items-center gap-3', rec.cleared && 'opacity-50')}>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-body font-bold text-sm tabular-nums">
                          {'₹'}{rec.amount.toLocaleString('en-IN')}
                        </p>
                        {rec.cleared && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-body font-bold bg-emerald-100 text-emerald-700 border border-emerald-200">Cleared</span>
                        )}
                      </div>
                      <p className="text-[11px] font-body text-muted-foreground mt-0.5">
                        📅 {new Date(rec.givenDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                        {rec.note && <span className="ml-2 italic">· {rec.note}</span>}
                      </p>
                    </div>
                    {!rec.cleared && (
                      <button
                        onClick={() => handleClear(rec)}
                        disabled={clearingId === rec.id}
                        className="shrink-0 h-8 px-3 rounded-lg bg-emerald-500 text-white text-[11px] font-body font-bold flex items-center gap-1.5 active:scale-95 transition-all disabled:opacity-50"
                      >
                        {clearingId === rec.id
                          ? <Loader2 className="size-3 animate-spin" />
                          : <CheckCircle2 className="size-3" />
                        }
                        Clear
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

// ─── Main Page ─────────────────────────────────────────────────────────────────
function AttendanceSalaryContent() {
  const role = useAuthStore(state => state.currentUser?.role);
  const canManageTeams = role === 'admin' || role === 'owner';
  const [teams, setTeams] = useState<ContractTeam[]>([]);
  const [teamError, setTeamError] = useState('');
  const [addToTeam, setAddToTeam] = useState<string | undefined>();
  const recentMonths = getRecentMonths();
  const [monthIdx, setMonthIdx] = useState(0);
  const activeMonth = recentMonths[monthIdx];

  const [employees, setEmployees] = useState<Employee[]>([]);
  const teamNames = useMemo(() => Array.from(new Set([...teams.map(team => team.name), ...employees.map(employee => employee.paymentMode?.trim()).filter((name): name is string => !!name)])).sort(), [teams, employees]);
  const [att, setAtt] = useState<MonthAttendance>({});
  const [saveError,setSaveError]=useState('');
  const [readError,setReadError]=useState('');
  const [pendingWrites,setPendingWrites]=useState(0);
  const activePeriod=useRef('');activePeriod.current=`${activeMonth.year}-${activeMonth.month}`;
  const writeLocks=useRef(new Set<string>());
  const loadRequest=useRef(0);
  const [decisions, setDecisions] = useState<DeductionDecisions>({});
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'attendance' | 'salary' | 'employees' | 'analytics' | 'advance' | 'teams' | 'exits'>('attendance');
  const [branch, setBranch]   = useState<'All' | Branch>('All');
  const [dept, setDept]       = useState<string>('All');
  // FEATURE (2026-08-20): contractor team filter — "BITTU TEAM, BALA TEAM,
  // found under payment mode." 'Direct' represents employees with no
  // payment_mode set (paid normally, not through a contractor). Options are
  // derived from the real data the same way DEPT_OPTIONS is, so a newly
  // added contractor team name shows up automatically without a code change.
  const [contractor, setContractor] = useState<string>('All');
  const [search, setSearch]   = useState('');
  const [pfOnly, setPfOnly] = useState(false);

  const handleTabChange = (newTab: typeof tab) => {
    setTab(newTab);
    setSearch('');
  };
  // BUG FIX (2026-08-20): "when they select the branch, that branch's
  // departments should display." This used to derive departments from ALL
  // employees regardless of branch — scoping to the currently selected
  // branch first (falling back to every employee when branch is 'All') is
  // the actual fix; the dropdown/filter rendering below and the filtering
  // logic that already consumes DEPT_OPTIONS/dept didn't need to change at
  // all, since this list was always the single source both relied on.
  const DEPT_OPTIONS = useMemo<string[]>(() => {
    const scoped = branch === 'All' ? employees : employees.filter(e => e.branch === branch);
    const unique = Array.from(
      new Set(
        scoped
          .map(e => e.department.trim())
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));
    return ['All', ...unique];
  }, [employees, branch]);
  const CONTRACTOR_OPTIONS = useMemo<string[]>(() => {
    const scoped = branch === 'All' ? employees : employees.filter(e => e.branch === branch);
    const hasDirect = scoped.some(e => !e.paymentMode || !e.paymentMode.trim());
    const teams = Array.from(
      new Set(scoped.map(e => e.paymentMode?.trim()).filter((v): v is string => Boolean(v)))
    ).sort((a, b) => a.localeCompare(b));
    return ['All', ...(hasDirect ? ['Direct'] : []), ...teams];
  }, [employees, branch]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Reset dept filter if the selected dept no longer exists in the employee list
  useEffect(() => {
    if (dept !== 'All' && !DEPT_OPTIONS.includes(dept)) setDept('All');
  }, [DEPT_OPTIONS, dept]);
  useEffect(() => {
    if (contractor !== 'All' && !CONTRACTOR_OPTIONS.includes(contractor)) setContractor('All');
  }, [CONTRACTOR_OPTIONS, contractor]);

  const [showBranchDD, setShowBranchDD] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editEmp, setEditEmp] = useState<Employee | null>(null);
  const [advanceRecords, setAdvanceRecords] = useState<SalaryAdvanceRecord[]>([]);
  const [advanceTableReady, setAdvanceTableReady] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const ddRef = useRef<HTMLDivElement>(null);

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    const request=++loadRequest.current;setReadError('');
    if (opts?.silent) setRefreshing(true); else setLoading(true);
    try {
      const teamResult = await supabase.from('attendance_contract_teams').select('id,name').order('name');
      if (teamResult.error) setTeamError('Contract teams could not load. Refresh to try again.');
      else { setTeams(teamResult.data || []); setTeamError(''); }
      const [emps, attData, decData, advResult,monthlyAdvances,paidResult,salaryRates] = await Promise.all([
        fetchEmployees(),
        fetchAttendance(activeMonth.year, activeMonth.month),
        fetchDeductionDecisions(activeMonth.year, activeMonth.month),
        fetchAdvanceRecords(),
        supabase.rpc('admin_monthly_advance_deductions_v1',{p_year:activeMonth.year,p_month:activeMonth.month}),
        supabase.rpc('admin_paid_payroll_snapshots_v1',{p_year:activeMonth.year,p_month:activeMonth.month}),
        supabase.rpc('admin_payroll_salary_rates_v1',{p_year:activeMonth.year,p_month:activeMonth.month}),
      ]);
      if(request!==loadRequest.current)return;
      if(!advResult.tableReady)throw new Error('Salary advances could not load. Reload before calculating payroll.');
      if(paidResult.error)throw Error('Paid payroll history could not load. Retry before calculating salary.');
      if(monthlyAdvances.error)throw Error('Recorded advance deductions could not load. Retry before calculating salary.');
      if (!Array.isArray(paidResult.data)) throw Error('Paid payroll history returned an unexpected format. Reload payroll data.');
      if (salaryRates.error || !salaryRates.data || typeof salaryRates.data !== 'object' || Array.isArray(salaryRates.data)) {
        throw Error('Salary rates could not load. Reload before calculating payroll.');
      }
      const rates = salaryRates.data as Record<string, number | undefined>;
      if (!monthlyAdvances.data || typeof monthlyAdvances.data !== 'object' || Array.isArray(monthlyAdvances.data)) {
        throw Error('Recorded advance deductions returned an unexpected format. Reload payroll data.');
      }
      const attendanceIds = new Set(Object.keys(attData).map(key => key.slice(0,key.lastIndexOf('_'))));
      const paid=new Map(paidResult.data.map((r:{employee_id:string;snapshot:Record<string,number>})=>[r.employee_id,r.snapshot]));
      const now = new Date();
      const [currentYear, currentMonth] = businessDate(now).split('-').map(Number);
      const isCurrentMonth = activeMonth.year === currentYear && activeMonth.month === currentMonth;
      const visible = emps.filter(e => e.isActive !== false || (!isCurrentMonth &&
        (visiblePayrollEmployee(e,activeMonth.year,activeMonth.month) || attendanceIds.has(e.id) || paid.has(e.id) || monthlyAdvances.data?.[e.id])));
      setEmployees(sortByName(visible.map(e => {
        const paidSalary = paid.get(e.id) as Record<string, number> | undefined;
        return { ...e, currentGrossSalary: e.grossSalary, grossSalary: paidSalary?.gross ?? rates[e.id] ?? e.grossSalary,
          payrollYear: activeMonth.year, payrollMonth: activeMonth.month,
          recordedAdvanceDeduction: monthlyAdvances.data?.[e.id], paidSalary };
      })));
      setAtt(attData);
      setDecisions(decData);
      setAdvanceRecords(advResult.records);
      setAdvanceTableReady(advResult.tableReady);
      deleteOldAttendance(now.getFullYear(), now.getMonth() + 1);
    } catch (e) {
      if(request===loadRequest.current)setReadError(e instanceof Error?e.message:'Payroll data could not load.');
      console.error('Load error:', e);
    } finally {
      if(request===loadRequest.current){if (opts?.silent) setRefreshing(false); else setLoading(false);}
    }
  }, [activeMonth.year, activeMonth.month]);

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMonth.year, activeMonth.month]);

  useEffect(() => {
    const fn = (e: MouseEvent) => { if (ddRef.current && !ddRef.current.contains(e.target as Node)) setShowBranchDD(false); };
    document.addEventListener('mousedown', fn);
    return () => document.removeEventListener('mousedown', fn);
  }, []);

  const attRef = useRef(att);
  attRef.current = att;

  const updateAtt = useCallback(async (empId:string,day:number,val:DayAttendance,timesOnly=false) => {
    const employee=employees.find(e=>e.id===empId);
    const date=`${activeMonth.year}-${String(activeMonth.month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
    if(employee?.isActive===false&&(!employee.leftOn||date>=employee.leftOn)){setSaveError('This employee has left. Attendance cannot be marked from the leaving date.');return false;}
    if(employee?.paidSalary){setSaveError('This payroll is paid. Its attendance must be reviewed through a recorded correction.');return false;}
    const period=`${activeMonth.year}-${activeMonth.month}`;const k=ak(empId,day);const lock=`${period}:${k}`;
    if(writeLocks.current.has('attendance-import') || writeLocks.current.has(lock)){
      if(timesOnly)setSaveError('Wait for the current attendance change to save, then retry.');
      return false;
    }
    writeLocks.current.add(lock);setPendingWrites(n=>n+1);setSaveError('');
    const previous=attRef.current[k]??defaultDay();
    attRef.current={...attRef.current,[k]:val};setAtt(p=>({...p,[k]:val}));
    const mealsOnly=previous.present===val.present&&previous.half===val.half&&previous.woff===val.woff&&previous.absent===val.absent;
    try {
      if (timesOnly) await savePayrollTimes(empId, activeMonth.year, activeMonth.month, day, val);
      else {
        const { present, half, woff, absent, bf, lunch, dinner } = val;
        await savePayrollDay(empId, activeMonth.year, activeMonth.month, day, { present, half, woff, absent, bf, lunch, dinner }, mealsOnly);
      }
      return true;
    }
    catch(error){
      if(activePeriod.current===period){attRef.current={...attRef.current,[k]:previous};setAtt(p=>({...p,[k]:previous}));}
      setSaveError(`Attendance was not saved (${period}, day ${day}). ${error instanceof Error?error.message:'Please retry.'}`);
      return false;
    } finally {writeLocks.current.delete(lock);setPendingWrites(n=>n-1);}
  },[activeMonth.year,activeMonth.month,employees]);

  const updateDecision = useCallback(async(empId:string,d:DeductionDecision)=>{
    const period=`${activeMonth.year}-${activeMonth.month}`;const lock=`${period}:deduction:${empId}`;
    if(writeLocks.current.has('attendance-import') || writeLocks.current.has(lock))return;
    const previous=decisions[empId]??defaultDecision();writeLocks.current.add(lock);setPendingWrites(n=>n+1);setSaveError('');
    setDecisions(p=>({...p,[empId]:d}));
    try{await savePayrollDeduction(empId,activeMonth.year,activeMonth.month,d);}
    catch(error){if(activePeriod.current===period)setDecisions(p=>({...p,[empId]:previous}));setSaveError(`Deductions were not saved. ${error instanceof Error?error.message:'Please retry.'}`);}
    finally{writeLocks.current.delete(lock);setPendingWrites(n=>n-1);}
  },[activeMonth.year,activeMonth.month,decisions]);

  const getDecision = useCallback((empId: string): DeductionDecision =>
    foodOnlyPayroll(activeMonth.year, activeMonth.month)
      ? { ...decisions[empId], deductAdvance: Boolean(decisions[empId]?.advanceMode && decisions[empId]?.deductAdvance),
          deductOther: false, deductUniform: false, deductESI: false, deductPF: false }
      : decisions[empId] ?? defaultDecision(), [activeMonth.year, activeMonth.month, decisions]);

  const handleAdvanceRecordAdded = (rec: SalaryAdvanceRecord) => {
    setAdvanceRecords(prev => [rec, ...prev]);
    // Update employee's salaryAdvance in local state
    setEmployees(prev => prev.map(e =>
      e.id === rec.employeeId ? { ...e, salaryAdvance: e.salaryAdvance + rec.amount } : e
    ));
  };

  const handleAdvanceRecordCleared = (advanceId: string, employeeId: string, amount: number) => {
    setAdvanceRecords(prev => prev.map(r => r.id === advanceId ? { ...r, cleared: true } : r));
    setEmployees(prev => prev.map(e =>
      e.id === employeeId ? { ...e, salaryAdvance: Math.max(0, e.salaryAdvance - amount) } : e
    ));
  };

  const addEmp = (emp: Employee) => { setAddToTeam(undefined); setEmployees(prev => sortByName([...prev, {...emp,payrollYear:activeMonth.year,payrollMonth:activeMonth.month}])); setShowAddModal(false); };
  const [removeEmpError, setRemoveEmpError] = useState('');
  const [removingEmpId, setRemovingEmpId]   = useState<string | null>(null);
  const [exitEmployee,setExitEmployee]=useState<Employee|null>(null);

  const removeEmp = async (id: string) => { setExitEmployee(employees.find(e=>e.id===id)||null); };
  const saveEmp = (updated: Employee) => {
    const prev = employees.find(e => e.id === updated.id);
    setEmployees(prevList => sortByName(prevList.map(e => e.id === updated.id ? {...updated,isActive:e.isActive,payrollYear:e.payrollYear,payrollMonth:e.payrollMonth} : e)));
    // If advance was reduced to 0 via the edit modal, mark all their records as cleared
    if (prev && prev.salaryAdvance > 0 && updated.salaryAdvance === 0) {
      setAdvanceRecords(prevRecs => prevRecs.map(r => r.employeeId === updated.id ? { ...r, cleared: true } : r));
    }
    setEditEmp(null);
  };

  // Single shared match function reused at every filter call-site below —
  // deliberately not duplicated per call-site, since duplicating the same
  // filter condition in multiple places in this file has been a recurring
  // source of "one spot got updated, another didn't" bugs elsewhere in this
  // app's history.
  const matchesContractor = useCallback((e: Employee) => {
    if (contractor === 'All') return true;
    if (contractor === 'Direct') return !e.paymentMode || !e.paymentMode.trim();
    return (e.paymentMode ?? '').trim().toLowerCase() === contractor.toLowerCase();
  }, [contractor]);

  const filtered = useMemo(() => {
    let list = employees.filter(e => tab !== 'employees' || e.isActive !== false || e.id==='emp_import_0062');
    if (branch !== 'All') list = list.filter(e => e.branch === branch);
    // Department filter: 'Store' and 'Admin office' are the two department groups
    if (dept !== 'All') list = list.filter(e =>
      e.department.trim().toLowerCase() === dept.toLowerCase()
    );
    list = list.filter(matchesContractor);
    if (search.trim()) { const q = search.toLowerCase(); list = list.filter(e => e.name.toLowerCase().includes(q) || e.department.toLowerCase().includes(q)); }
    if(tab === 'salary' && pfOnly) list=list.filter(e=>calcSalary(e,att,activeMonth.daysInMonth,getDecision(e.id)).pfDed>0);
    return list;
  }, [employees, branch, dept, matchesContractor, search, tab, pfOnly, att, activeMonth.daysInMonth, getDecision]);

  const [attendanceFile, setAttendanceFile] = useState<File | null>(null);
  const [syncingAttendance, setSyncingAttendance] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const templatePeriod = activeMonth.year + '-' + String(activeMonth.month).padStart(2, '0');

  const downloadTemplate = () => {
    downloadAttendanceTemplate(templatePeriod, activeMonth.daysInMonth, filtered,
      (id, day) => attRef.current[ak(id, day)],
    );
  };

  const selectAttendanceFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = '';
    if (!file) return;
    setAttendanceFile(file);
    setImportFeedback(null);
  };

  const syncAttendance = async () => {
    if (!attendanceFile || refreshing || writeLocks.current.size > 0) return;
    const period = activePeriod.current;
    writeLocks.current.add('attendance-import');
    setPendingWrites(count => count + 1);
    setSyncingAttendance(true);
    setImportFeedback(null);
    try {
      const saved = attRef.current;
      const rows = await readAttendanceTemplate(attendanceFile, templatePeriod, activeMonth.daysInMonth, (id, day) => saved[ak(id, day)]);
      if (activePeriod.current !== period) return;
      const employeesById = new Map(employees.map(employee => [employee.id, employee]));
      const next = { ...saved };
      const affected = new Set<Employee>();
      const changes = rows.filter(({ employeeId, date, day, value }) => {
        const employee = employeesById.get(employeeId);
        if (!employee) throw new Error('Unknown employee ID ' + employeeId + ' on ' + date + '.');
        const key = ak(employeeId, day);
        if (sameAttendanceDay(saved[key], value)) return false;
        if (!attendanceEditable(employee, day)) throw new Error(employee.name + ' has protected attendance on ' + date + '.');
        next[key] = value;
        affected.add(employee);
        return true;
      });
      for (const employee of affected) {
        const countWeekOffs = (records: MonthAttendance) => {
          let count = 0;
          for (let day = 1; day <= activeMonth.daysInMonth; day++) if (records[ak(employee.id, day)]?.woff) count++;
          return count;
        };
        const nextCount = countWeekOffs(next);
        const limit = weekOffLimit(employee, activeMonth.year, activeMonth.month);
        if (nextCount > limit && nextCount > countWeekOffs(saved)) {
          throw new Error(employee.name + ' would have ' + nextCount + ' week offs. The limit is ' + limit + '.');
        }
      }
      await savePayrollAttendanceImport(activeMonth.year, activeMonth.month, changes);
      if (activePeriod.current === period) {
        const updates = Object.fromEntries(changes.map(row => {
          const key = ak(row.employeeId, row.day);
          return [key, { ...saved[key], ...row.value }];
        }));
        attRef.current = { ...attRef.current, ...updates };
        setAtt(current => ({ ...current, ...updates }));
        setAttendanceFile(null);
        setImportFeedback({ text: changes.length
          ? `Synced ${changes.length} attendance ${changes.length === 1 ? 'day' : 'days'} for ${activeMonth.label}.`
          : 'The workbook already matches the saved attendance.' });
      }
    } catch (error) {
      setImportFeedback({ text: error instanceof Error ? error.message : 'Attendance could not be synced.', error: true });
    } finally {
      writeLocks.current.delete('attendance-import');
      setPendingWrites(count => count - 1);
      setSyncingAttendance(false);
    }
  };


  const summary = useMemo(() => {
    const list = filtered;
    let gross = 0, net = 0, canteen = 0, advanceTotal = 0;
    list.forEach(e => {
      const d = getDecision(e.id);
      const c = calcSalary(e, att, activeMonth.daysInMonth, d);
      gross += e.grossSalary; net += c.net; canteen += c.canteenTotal; advanceTotal += e.salaryAdvance;
    });
    return { count: list.length, gross, net, canteen, advanceTotal };
  }, [filtered, att, activeMonth.daysInMonth, getDecision]);

  const handleExcelExport = () => {
    if(pendingWrites){setSaveError('Wait for payroll changes to finish saving before exporting.');return;}
    const list = filtered;
    exportExcel(list, att, decisions, activeMonth.daysInMonth, activeMonth.label, getDecision);
  };

  const handleAttendanceExcelExport = () => {
    if(pendingWrites){setSaveError('Wait for payroll changes to finish saving before exporting.');return;}
    let list = branch === 'All' ? employees : employees.filter(e => e.branch === branch);
    if (dept !== 'All') list = list.filter(e => e.department.trim().toLowerCase() === dept.toLowerCase());
    list = list.filter(matchesContractor);
    exportAttendanceExcel(list, att, decisions, activeMonth.daysInMonth, activeMonth.label, getDecision);
  };

  const handleAdvanceExcelExport = () => {
    if(pendingWrites){setSaveError('Wait for payroll changes to finish saving before exporting.');return;}
    let empList = branch === 'All' ? employees : employees.filter(e => e.branch === branch);
    if (dept !== 'All') empList = empList.filter(e => e.department.trim().toLowerCase() === dept.toLowerCase());
    empList = empList.filter(matchesContractor);
    exportAdvanceExcel(empList, advanceRecords, activeMonth.label);
  };

  const handleSalaryPdfExport = async () => {
    if(pendingWrites){setSaveError('Wait for payroll changes to finish saving before exporting.');return;}
    const { exportReportPdf, pdfMoney } = await import('@/lib/exportAdminReport');
    const list = filtered;
    const rows = list.map(e => ({ e, c: calcSalary(e, att, activeMonth.daysInMonth, getDecision(e.id)) }));
    const totalGross = rows.reduce((s, r) => s + r.e.grossSalary, 0);
    const totalNet = rows.reduce((s, r) => s + r.c.net, 0);
    const totalDed = rows.reduce((s, r) => s + r.c.totalDed, 0);
    await exportReportPdf({
      filename: `CafeAadvikam_SalaryReport_${activeMonth.label.replace(' ', '_')}`,
      title: 'Salary Report',
      subtitle: `${activeMonth.label} · Cafe Aadvikam Group`,
      kpis: [
        { label: 'Employees', value: String(rows.length) },
        { label: 'Total Gross', value: formatCurrency(totalGross) },
        { label: 'Total Deductions', value: formatCurrency(totalDed) },
        { label: 'Total Net Payable', value: formatCurrency(totalNet) },
      ],
      sections: [{
        heading: 'Salary Summary',
        columns: [{ header: 'Name', width: 40 }, { header: 'Branch', width: 22 }, { header: 'Gross', width: 24, align: 'right' }, { header: 'Days Present', width: 22, align: 'right' }, { header: 'Worked', width: 20, align: 'right' }, { header: 'Earned', width: 24, align: 'right' }, { header: 'Deductions', width: 24, align: 'right' }, { header: 'Net Payable', width: 26, align: 'right' }],
        rows: rows.map(({ e, c }) => [e.name, e.branch, pdfMoney(e.grossSalary), String(c.presentDays), String(c.worked), pdfMoney(c.earned), pdfMoney(c.totalDed), pdfMoney(c.net)]),
      }],
    });
  };

  if(readError&&!loading)return <div role="alert" className="m-4 rounded-2xl border border-red-200 bg-red-50 p-5 text-red-800"><p className="font-bold">Payroll data is incomplete</p><p className="mt-2">{readError}</p><button className="mt-3 rounded-xl border bg-white px-4 py-2 font-bold" onClick={()=>void loadData()}>Reload payroll data</button></div>;

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-background flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <Loader2 className="size-8 animate-spin text-primary" />
          <p className="text-sm font-body">Loading {activeMonth.label}…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-screen min-h-[100dvh] bg-transparent pt-0 pb-6">
      {saveError&&<div role="alert" className="m-4 rounded-xl border border-red-200 bg-red-50 p-3 font-semibold text-red-800">{saveError}</div>}
      {pendingWrites>0&&<p role="status" className="px-4 py-2 text-sm text-amber-800">Saving {pendingWrites} payroll change(s)…</p>}
      {/* Header */}
      <div className="px-4 pt-4 pb-2 flex items-start justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-bold text-foreground">Attendance & Salary</h1>
          <p className="text-xs font-body text-muted-foreground mt-0.5">{employees.length} employees</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => loadData({ silent: true })}
            disabled={refreshing || pendingWrites > 0}
            title="Refresh data"
            className="size-9 rounded-xl bg-card border border-border flex items-center justify-center text-muted-foreground hover:text-foreground active:scale-95 transition-all disabled:opacity-60"
          >
            <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
          </button>
          <div className="relative" ref={ddRef}>
            <button onClick={() => setShowBranchDD(v => !v)} className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-card border border-border text-xs font-body font-semibold active:scale-95 transition-all">
              <Building2 className="size-3.5 text-muted-foreground" />
              {branch}
              <ChevronDown className={cn('size-3.5 text-muted-foreground transition-transform', showBranchDD && 'rotate-180')} />
            </button>
            {showBranchDD && (
              <div className="absolute top-full right-0 mt-1 bg-card border border-border rounded-xl shadow-xl z-30 min-w-[160px] overflow-hidden">
                {(['All', ...BRANCHES] as const).map(b => (
                  <button key={b} onClick={() => { setBranch(b); setShowBranchDD(false); }}
                    className={cn('w-full px-4 py-2.5 text-left text-sm font-body font-semibold transition-colors', b === branch ? 'cafe-gradient text-primary-foreground' : 'hover:bg-muted text-foreground')}>
                    {b}
                  </button>
                ))}
                </div>
            )}
            </div>
          </div>
        </div>

      {/* Month switcher */}
      <div className="px-4 mb-3">
        <div className="flex items-center bg-card border border-border rounded-xl overflow-hidden">
          {recentMonths.map((m, i) => (
            <button key={`${m.year}-${m.month}`} disabled={syncingAttendance}
              onClick={() => {
                if (i === monthIdx) return;
                setAttendanceFile(null);
                setImportFeedback(null);
                setMonthIdx(i);
              }}
              className={cn('flex-1 py-2.5 text-sm font-body font-bold transition-all flex items-center justify-center gap-1.5', i === monthIdx ? 'cafe-gradient text-primary-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted')}>
              <Calendar className="size-3.5" />
              <span>{m.label}</span>
            </button>
          ))}
        </div>
        {/* BUG FIX: deleteOldAttendance() (above) is intentionally a no-op —
            payroll/attendance records are business records that must be
            retained, not auto-purged. This message told admins/owners the
            opposite, which could lead them to believe old data was being
            deleted when it's actually retained indefinitely. */}
      </div>

      {/* KPI Cards */}
      <div className="px-4 grid grid-cols-2 gap-2 mb-3">
        {[
          { icon: <Users className="size-3.5 text-primary" />, bg: 'bg-primary/10', val: String(summary.count), label: 'Employees' },
          { icon: <IndianRupee className="size-3.5 text-emerald-600" />, bg: 'bg-emerald-50', val: `₹${(summary.net / 100000).toFixed(1)}L`, label: 'Total Net' },
          { icon: <TrendingDown className="size-3.5 text-orange-500" />, bg: 'bg-orange-50', val: `₹${summary.canteen.toLocaleString('en-IN')}`, label: 'Food Ded.' },
          { icon: <AlertCircle className="size-3.5 text-amber-500" />, bg: 'bg-amber-50', val: summary.advanceTotal > 0 ? `₹${summary.advanceTotal.toLocaleString('en-IN')}` : '—', label: 'Advances' },
        ].map(({ icon, bg, val, label }) => (
          <div key={label} className="bg-card border border-border rounded-xl p-3">
            <div className={cn('size-7 rounded-lg flex items-center justify-center mb-1.5', bg)}>{icon}</div>
            <p className="font-display text-xl font-bold tabular-nums">{val}</p>
            <p className="text-[10px] font-body font-semibold text-muted-foreground uppercase">{label}</p>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex gap-1.5 px-4 mb-3 overflow-x-auto">
        {([
          { k: 'attendance', l: '📅 Attendance' },
          { k: 'salary', l: '💰 Salary' },
          { k: 'employees', l: '👥 Employees' },
          { k: 'analytics', l: '📊 Analytics' },
          { k: 'advance', l: '💳 Advance' },
          ...(canManageTeams ? [{ k: 'teams' as const, l: '👥 Contract Teams' },{k:'exits' as const,l:'Leavers & settlements'}] : []),
        ] as const).map(({ k, l }) => (
          <button key={k} onClick={() => handleTabChange(k)}
            className={cn('shrink-0 px-3 py-2.5 rounded-xl text-xs font-body font-bold transition-all active:scale-95', tab === k ? 'cafe-gradient text-primary-foreground shadow-sm' : 'bg-card border border-border text-foreground')}>
            {l}
          </button>
        ))}
      </div>

      {/* Department filter — shown on attendance + advance tabs alongside existing filters */}
      {(tab === 'attendance' || tab === 'advance' || tab === 'salary' || tab === 'employees') && (
        <div className="px-4 mb-2 flex items-center gap-2 overflow-x-auto">
          <span className="text-[10px] font-body font-semibold text-muted-foreground uppercase shrink-0">Dept:</span>
          {DEPT_OPTIONS.map(d => (
            <button
              key={d}
              onClick={() => setDept(d)}
              className={cn(
                'shrink-0 px-3 py-1.5 rounded-lg text-xs font-body font-semibold border transition-all active:scale-95',
                dept === d
                  ? 'cafe-gradient text-primary-foreground border-transparent shadow-sm'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground'
              )}
            >
              {d}
            </button>
          ))}
        </div>
      )}

      {/* FEATURE (2026-08-20): Contractor team filter — "BITTU TEAM, BALA
          TEAM, found under payment mode." Only rendered when there's an
          actual team to filter by (more than just 'All' + 'Direct'), so it
          doesn't clutter the screen for a branch with no contractor-paid
          staff. */}
      {(tab === 'attendance' || tab === 'advance' || tab === 'salary' || tab === 'employees') && CONTRACTOR_OPTIONS.length > 2 && (
        <div className="px-4 mb-2 flex items-center gap-2 overflow-x-auto">
          <span className="text-[10px] font-body font-semibold text-muted-foreground uppercase shrink-0">Team:</span>
          {CONTRACTOR_OPTIONS.map(c => (
            <button
              key={c}
              onClick={() => setContractor(c)}
              className={cn(
                'shrink-0 px-3 py-1.5 rounded-lg text-xs font-body font-semibold border transition-all active:scale-95',
                contractor === c
                  ? 'cafe-gradient text-primary-foreground border-transparent shadow-sm'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground'
              )}
            >
              {c}
            </button>
          ))}
        </div>
      )}

      {/* Search + actions — hide on analytics tab */}
      {tab !== 'analytics' && tab !== 'teams' && (
        <div className="px-4 mb-3 flex gap-2">
          {tab !== 'advance' && (
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <input type="text" placeholder="Search name or department…" value={search} onChange={e => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2.5 bg-card border border-border rounded-xl text-sm font-body placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
          )}
          {tab === 'attendance' && (
            <button onClick={handleAttendanceExcelExport} className="shrink-0 h-10 px-3 rounded-xl bg-emerald-600 text-white flex items-center gap-1 text-xs font-body font-semibold transition-colors hover:bg-emerald-700 active:scale-95">
              <Download className="size-4" /> Excel Report
            </button>
          )}
          {tab === 'salary' && (
            <>
              <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={pfOnly} onChange={e=>setPfOnly(e.target.checked)} /> PF deducted only</label>
              <button onClick={handleExcelExport} className="shrink-0 h-10 px-3 rounded-xl bg-emerald-600 text-white flex items-center gap-1 text-xs font-body font-semibold transition-colors hover:bg-emerald-700 active:scale-95">
                <Download className="size-4" /> Excel
              </button>
              <button onClick={handleSalaryPdfExport} className="shrink-0 h-10 px-3 rounded-xl bg-slate-950 text-white flex items-center gap-1 text-xs font-body font-semibold transition-colors hover:bg-slate-800 active:scale-95">
                <Download className="size-4" /> PDF
              </button>
            </>
          )}
          {tab === 'advance' && (
            <button onClick={handleAdvanceExcelExport} className="shrink-0 h-10 px-3 rounded-xl bg-emerald-600 text-white flex items-center gap-1 text-xs font-body font-semibold transition-colors hover:bg-emerald-700 active:scale-95">
              <Download className="size-4" /> Excel
            </button>
          )}
          {tab === 'employees' && (
            <button onClick={() => setShowAddModal(true)} className="shrink-0 h-10 px-3 rounded-xl cafe-gradient text-primary-foreground flex items-center gap-1 text-xs font-body font-semibold active:scale-95 transition-all">
              <UserPlus className="size-4" /> Add
            </button>
          )}
        </div>
      )}

      {/* ── ATTENDANCE ─────────────────────────────── */}
      {tab === 'attendance' && (
        <div className="mx-4 bg-card border border-border rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-border">
            <h2 className="font-display font-bold text-foreground">Daily Attendance — {activeMonth.label}</h2>
            <p className="text-[10px] font-body text-muted-foreground mt-0.5">Former staff are included in previous months. Blank days mean no saved attendance. Tap row to expand → tap day: blank → ✓ Present → ½ Half Day → W Week Off → X Absent → blank. Meals ₹10 each, on any day. Admin staff follow the month’s Sunday allowance (4 or 5); others have 4. Individual monthly exceptions appear in each employee’s Week Off limit.</p>
            <p className="mt-2 text-xs text-muted-foreground">Open an employee, then use Tab to move through the dates and Enter to mark the focused day. IN / OUT and meals follow the date buttons.</p>
            {foodOnlyPayroll(activeMonth.year, activeMonth.month) && <p className="mt-2 text-xs font-semibold text-foreground">November payroll applies food deductions and any explicitly selected advance deduction.</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={downloadTemplate} disabled={refreshing || pendingWrites > 0 || filtered.length === 0}
                className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50">Download Attendance Template</button>
              <label className="cursor-pointer rounded-lg border px-3 py-2 text-xs font-semibold focus-within:ring-2 focus-within:ring-ring has-[:disabled]:cursor-default has-[:disabled]:opacity-50">
                Choose Attendance Excel
                <input type="file" accept=".xlsx" disabled={refreshing || pendingWrites > 0}
                  onChange={selectAttendanceFile} className="sr-only" />
              </label>
              <button type="button" onClick={() => void syncAttendance()} disabled={!attendanceFile || refreshing || pendingWrites > 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">
                <RefreshCw className={cn('size-3.5', syncingAttendance && 'animate-spin')} aria-hidden="true" />
                {syncingAttendance ? 'Syncing Attendance…' : 'Sync Attendance'}
              </button>
              {attendanceFile && <span className="min-w-0 break-all text-xs text-muted-foreground">{attendanceFile.name}</span>}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">The template includes saved attendance and meals for the employees shown. Edit the date cells, choose the workbook, then click Sync Attendance. Blank cells keep saved values.</p>
            {importFeedback && <p className={cn('mt-2 text-xs', importFeedback.error ? 'text-destructive' : 'text-emerald-700')}
              role={importFeedback.error ? 'alert' : 'status'}>{importFeedback.text}</p>}

          </div>
          {filtered.length === 0
            ? <EmptyState icon="👥" message="No employees found" sub="Add staff in Staff Management to see them here." />
            : filtered.map(e => (
              <AttRow key={templatePeriod + e.id} emp={e} att={att} onUpdate={updateAtt} expanded={expandedId === e.id} onToggle={() => setExpandedId(prev => prev === e.id ? null : e.id)} decision={getDecision(e.id)} onDecisionChange={updateDecision} daysInMonth={activeMonth.daysInMonth} year={activeMonth.year} month={activeMonth.month} />
            ))
          }
        </div>
      )}

      {/* ── SALARY ──────────────────────────────────── */}
      {tab === 'salary' && (
        <div className="px-4 space-y-3">
          <div className="bg-card border border-border rounded-2xl p-4">
            <p className="mb-3 text-xs text-muted-foreground">{foodOnlyPayroll(activeMonth.year, activeMonth.month) ? 'November payroll applies food deductions and any explicitly selected advance deduction. Advance balances reduce when Finance records payroll.' : 'Unpaid payroll: PF is 12% of 60% of earned salary, capped at ₹1,800. Recorded paid payroll retains its payment snapshot.'}</p>
            <h3 className="font-display font-bold text-foreground mb-3 flex items-center gap-2">
              <TrendingDown className="size-4 text-primary" />
              {branch === 'All' ? 'All Branches' : branch} — {activeMonth.label} Summary
            </h3>
            <div className="space-y-1.5">
              <div className="flex justify-between text-sm font-body"><span className="text-muted-foreground">Total Gross</span><span className="font-bold tabular-nums">{'₹'}{summary.gross.toLocaleString('en-IN')}</span></div>
              <div className="flex justify-between text-sm font-body"><span className="text-muted-foreground">Food Deductions</span><span className="font-bold tabular-nums text-orange-600">-{'₹'}{summary.canteen.toLocaleString('en-IN')}</span></div>
              {summary.advanceTotal > 0 && (
                <div className="flex justify-between text-sm font-body"><span className="text-muted-foreground">Outstanding Advances</span><span className="font-bold tabular-nums text-amber-600">{'₹'}{summary.advanceTotal.toLocaleString('en-IN')}</span></div>
              )}
              <div className="flex justify-between text-sm font-body border-t border-border pt-1.5"><span className="font-bold text-foreground">Net Payable</span><span className="font-bold tabular-nums text-primary">{'₹'}{summary.net.toLocaleString('en-IN')}</span></div>
            </div>
          </div>
          {filtered.map(e => (
            <SalaryCard key={e.id} emp={e} att={att} decision={getDecision(e.id)} onDecisionChange={updateDecision} daysInMonth={activeMonth.daysInMonth} monthLabel={activeMonth.label} saving={pendingWrites > 0} />
          ))}
          {filtered.length === 0 && <EmptyState icon="👥" message="No employees found" sub="Add staff in Staff Management to see them here." />}
        </div>
      )}

      {/* ── EMPLOYEES ───────────────────────────────── */}
      {tab === 'employees' && (
        <div className="px-4 space-y-2">
          {filtered.map(e => (
            <div key={e.id} className="bg-card border border-border rounded-xl px-4 py-3 flex items-start gap-2">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <span className={cn('px-1.5 py-0.5 rounded text-[9px] font-body font-bold border shrink-0', BRANCH_COLORS[e.branch])}>{BRANCH_SHORT[e.branch]}</span>
                  <span className="text-[10px] font-body text-muted-foreground truncate">{e.department}</span>
                </div>
                <p className="font-body font-bold text-sm text-foreground">{e.name}</p>
                {e.salaryAdvance > 0 && <p className="text-[10px] font-body text-amber-600 font-semibold mt-0.5">Advance pending: {'₹'}{e.salaryAdvance.toLocaleString('en-IN')}</p>}
                {e.accountNumber && <p className="text-[10px] font-body text-muted-foreground mt-0.5 truncate">{e.bankName} · {e.accountNumber}</p>}
              </div>
              <div className="flex items-start gap-2 shrink-0">
                <div className="text-right">
                  <p className="font-display font-bold text-base tabular-nums">{e.grossSalary > 0 ? `₹${e.grossSalary.toLocaleString('en-IN')}` : '—'}</p>
                  <p className="text-[10px] font-body text-muted-foreground">Gross</p>
                </div>
                <button onClick={() => setEditEmp(e)} className="size-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center hover:bg-primary/20 transition-colors mt-0.5"><Pencil className="size-3.5" /></button>
                <button
                  aria-label={`Record leaving for ${e.name}`}
                  title={e.isActive===false?'Already marked left — history preserved':'Record leaving date and final salary'}
                  onClick={() => removeEmp(e.id)}
                  disabled={removingEmpId === e.id||e.isActive===false}
                  className="size-7 rounded-lg bg-destructive/10 text-destructive flex items-center justify-center hover:bg-destructive/20 transition-colors mt-0.5 disabled:opacity-40"
                >
                  {removingEmpId === e.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                </button>
              </div>
            </div>
          ))}
          {removeEmpError && (
            <p className="text-xs text-destructive bg-destructive/10 px-3 py-2 rounded-lg">{removeEmpError}</p>
          )}
          <button onClick={() => setShowAddModal(true)} className="w-full h-12 rounded-xl border-2 border-dashed border-border text-sm font-body font-semibold text-muted-foreground hover:border-primary/40 hover:text-primary transition-colors flex items-center justify-center gap-2">
            <Plus className="size-4" /> Add New Employee
          </button>
        </div>
      )}

      {/* ── ANALYTICS ───────────────────────────────── */}
      {tab === 'analytics' && (
        <AnalyticsTab
          employees={branch === 'All' ? employees : employees.filter(e => e.branch === branch)}
          att={att}
          decisions={decisions}
          daysInMonth={activeMonth.daysInMonth}
          monthLabel={activeMonth.label}
          getDecision={getDecision}
        />
      )}

      {/* ── ADVANCE ─────────────────────────────────── */}
      {tab === 'advance' && (
        <AdvanceTab
          employees={dept === 'All' ? employees : employees.filter(e => e.department.trim().toLowerCase() === dept.toLowerCase())}
          advanceRecords={advanceRecords}
          tableReady={advanceTableReady}
          onAdd={handleAdvanceRecordAdded}
          onClear={handleAdvanceRecordCleared}
        />
      )}

      {tab === 'teams' && canManageTeams && <ContractTeamsPanel teams={teams} employees={employees} error={teamError} onCreated={team => setTeams(previous => [...previous, team].sort((a,b) => a.name.localeCompare(b.name)))} onAddNew={team => { setAddToTeam(team); setShowAddModal(true); }} onAssigned={(ids, team) => setEmployees(previous => previous.map(employee => ids.includes(employee.id) ? { ...employee, paymentMode: team } : employee))} />}
      <div className="h-6" />
      {showAddModal && <AddEmpModal onAdd={addEmp} teamNames={teamNames} fixedTeam={addToTeam} onClose={() => { setShowAddModal(false); setAddToTeam(undefined); }} />}
      {editEmp && <EditEmpModal emp={editEmp} mayEditSalary={monthIdx === 0} teamNames={teamNames} onSave={saveEmp} onClose={() => setEditEmp(null)} />}
      {exitEmployee&&<EmployeeExitDialog employee={exitEmployee} onClose={()=>setExitEmployee(null)} onSaved={()=>{setExitEmployee(null);void loadData();}}/>}
      {tab==='exits'&&canManageTeams&&<EmployeeExitsPanel/>}
    </div>
  );
}

export default function AttendanceSalary() {
  return <AdminPayrollGate><AttendanceSalaryContent /></AdminPayrollGate>;
}
