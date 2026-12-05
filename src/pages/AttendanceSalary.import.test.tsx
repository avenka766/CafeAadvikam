import type { PropsWithChildren } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { utils, write } from 'xlsx';
import type { WorkBook } from '@/lib/safeSpreadsheet';
import AttendanceSalary from './AttendanceSalary';

const mocks = vi.hoisted(() => ({
  saved: { present: true, half: false, woff: false, absent: false, bf: true, lunch: false, dinner: false },
  upsert: vi.fn(),
  download: vi.fn(),
  additionalEmployees: [] as Record<string, unknown>[],
  salaryRates: vi.fn((_period: { p_year: number; p_month: number }) => ({})),
}));

vi.mock('@/components/admin/AdminPayrollGate', () => ({ default: ({ children }: PropsWithChildren) => children }));
vi.mock('@/stores/authStore', () => ({ useAuthStore: () => 'admin' }));
vi.mock('@/lib/safeSpreadsheet', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/safeSpreadsheet')>(),
  writeFile: mocks.download,
}));
vi.mock('@/lib/supabase', () => ({
  fetchAllRows: async (table: string) => ({
    data: table === 'employees' ? [
      { id: 'employee-1', name: 'Example Staff', branch: 'SNB', department: 'Packing', is_active: true, gross_salary: 30000, salary_advance: 500 },
      { id: 'employee-2', name: 'Second Staff', branch: 'SNB', department: 'Packing', is_active: true },
      ...mocks.additionalEmployees,
    ] : table === 'attendance' ? [{ employee_id: 'employee-1', day: 1, ...mocks.saved }] : [],
  }),
  supabase: {
    from: () => ({
      select: () => ({ order: async () => ({ data: [] }), eq: () => ({ eq: async () => ({ data: [] }) }) }),
      upsert: mocks.upsert,
    }),
    rpc: async (name: string, period: { p_year: number; p_month: number }) => ({
      data: name === 'admin_paid_payroll_snapshots_v1' ? [] : name === 'admin_payroll_salary_rates_v1' ? mocks.salaryRates(period) : {},
    }),
  },
}));

function toFile(workbook: WorkBook) {
  const xlsx = utils.book_new();
  for (const name of workbook.SheetNames) utils.book_append_sheet(xlsx, utils.aoa_to_sheet(workbook.Sheets[name].rows), name);
  const bytes: ArrayBuffer = write(xlsx, { type: 'array', bookType: 'xlsx' });
  const file = new File([bytes], 'attendance.xlsx');
  Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes });
  return file;
}

it('keeps new employees out of prior months and archived employees out of attendance downloads', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.setSystemTime(new Date('2027-01-12T09:00:00+05:30'));
  mocks.additionalEmployees = [
    { id: 'new', name: 'New January Hire', branch: 'SNB', department: 'Packing', is_active: true,
      created_at: '2026-12-31T18:45:00Z', gross_salary: 15000 },
    { id: 'left', name: 'Archived December Staff', branch: 'SNB', department: 'Packing', is_active: false,
      created_at: '2026-09-01T00:00:00Z', left_on: '2026-12-20', gross_salary: 17000 },
  ];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const click = (name: string) => act(async () => {
    Array.from(host.querySelectorAll('button')).find(button => button.textContent?.trim() === name)!.click();
  });
  try {
    await act(async () => root.render(<AttendanceSalary />));
    expect(host.textContent).toContain('New January Hire');
    expect(host.textContent).not.toContain('Archived December Staff');
    await click('December 2026');
    expect(host.textContent).not.toContain('New January Hire');
    expect(host.textContent).toContain('Archived December Staff');
    for (const name of ['Download Attendance Template', 'Excel Report']) {
      await click(name);
      const book: WorkBook = mocks.download.mock.lastCall![0];
      const rows = Object.values(book.Sheets).flatMap(sheet => sheet.rows);
      expect(rows.flat()).toContain('Example Staff');
      expect(rows.flat()).not.toContain('Archived December Staff');
      expect(rows.flat()).not.toContain('New January Hire');
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    mocks.additionalEmployees = [];
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('opens the current month and both previous months across a year boundary', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.setSystemTime(new Date('2027-01-01T00:10:00+05:30'));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const monthButton = (name: string) => Array.from(host.querySelectorAll('button')).find(el => el.textContent === name);
  try {
    await act(async () => root.render(<AttendanceSalary />));
    expect(monthButton('January 2027')).toBeDefined();
    expect(monthButton('December 2026')).toBeDefined();
    expect(monthButton('November 2026')).toBeDefined();
    await act(async () => monthButton('November 2026')!.click());
    expect(mocks.salaryRates).toHaveBeenLastCalledWith({ p_year: 2026, p_month: 11 });
    await act(async () => monthButton('December 2026')!.click());
    expect(mocks.salaryRates).toHaveBeenLastCalledWith({ p_year: 2026, p_month: 12 });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('syncs a selected workbook on demand and includes the changes on the next download', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const button = (label: string) => Array.from(host.querySelectorAll('button')).find(el => el.textContent === label)!;
  const download = async (): Promise<WorkBook> => {
    await act(async () => button('Download Attendance Template').click());
    return mocks.download.mock.lastCall![0];
  };
  const selectFile = async (workbook: WorkBook) => {
    const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [toFile(workbook)] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  };

  try {
    mocks.upsert.mockResolvedValue({ error: null });
    await act(async () => root.render(<AttendanceSalary />));
    const first = await download();
    expect(first.Sheets.Attendance.rows[1].slice(2, 5)).toEqual(['Present', '', '']);
    expect(first.Sheets.Canteen.rows[1].slice(2, 5)).toEqual(['Breakfast', '', '']);
    expect(button('Sync Attendance').disabled).toBe(true);

    first.Sheets.Attendance.rows[1][2] = '';
    first.Sheets.Attendance.rows[1][3] = 'Absent';
    first.Sheets.Attendance.rows[2][3] = 'Present';
    first.Sheets.Canteen.rows[1][3] = 'Lunch + Dinner';
    await selectFile(first);
    expect(mocks.upsert).not.toHaveBeenCalled();
    mocks.upsert.mockResolvedValueOnce({ error: { message: 'Connection lost' } });
    await act(async () => button('Sync Attendance').click());
    expect(host.querySelector('[role=alert]')?.textContent).toBe('Connection lost');
    expect((await download()).Sheets.Attendance.rows[1][3]).toBe('');

    await act(async () => button('Sync Attendance').click());
    expect(mocks.upsert.mock.lastCall![0]).toEqual([
      expect.objectContaining({ employee_id: 'employee-1', day: 2, absent: true, lunch: true, dinner: true }),
      expect.objectContaining({ employee_id: 'employee-2', day: 2, present: true }),
    ]);
    expect(host.textContent).toContain('Synced 2 attendance days');
    expect(button('Sync Attendance').disabled).toBe(true);
    const second = await download();
    expect(second.Sheets.Attendance.rows[1].slice(2, 5)).toEqual(['Present', 'Absent', '']);
    expect(second.Sheets.Attendance.rows[2][3]).toBe('Present');
    expect(second.Sheets.Canteen.rows[1].slice(2, 5)).toEqual(['Breakfast', 'Lunch + Dinner', '']);

    second.Sheets.Attendance.rows[1][4] = 'Half Day';
    await selectFile(second);
    await act(async () => button('Sync Attendance').click());
    expect(mocks.upsert.mock.lastCall![0]).toEqual([
      expect.objectContaining({ employee_id: 'employee-1', day: 3, half: true }),
    ]);
    const updated = await download();
    expect(updated.Sheets.Attendance.rows[1].slice(2, 5)).toEqual(['Present', 'Absent', 'Half Day']);

    mocks.upsert.mockClear();
    await selectFile(updated);
    await act(async () => button('Sync Attendance').click());
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(host.textContent).toContain('The workbook already matches the saved attendance.');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps date buttons consecutive and preserves meals without In and Out controls', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mocks.upsert.mockClear().mockResolvedValue({ error: null });
  try {
    await act(async () => root.render(<AttendanceSalary />));
    const employee = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('Example Staff'))!;
    await act(async () => employee.click());
    const tabStops = Array.from(employee.parentElement!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    const dates = tabStops.filter(button => button.getAttribute('aria-label')?.endsWith(' attendance'));
    expect(dates.length).toBeGreaterThanOrEqual(28);
    expect(tabStops.slice(1, 1 + dates.length)).toEqual(dates);
    await act(async () => dates[0].click());
    expect(mocks.upsert.mock.lastCall![0]).toMatchObject({ day: 1, half: true, bf: true });

    expect(tabStops.some(button => button.getAttribute('aria-label')?.includes('IN and OUT'))).toBe(false);
    expect(host.querySelector('input[type=time]')).toBeNull();
    await act(async () => dates[1].click());
    expect(mocks.upsert.mock.lastCall![0]).toMatchObject({ day: 2, present: true });
    expect(mocks.upsert.mock.lastCall![0]).not.toHaveProperty('in_time');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('asks for a partial advance amount and saves the exact amount for the selected payroll month', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mocks.upsert.mockClear().mockResolvedValue({ error: null });
  try {
    await act(async () => root.render(<AttendanceSalary />));
    const employee = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('Example Staff'))!;
    await act(async () => employee.click());
    const picker = Array.from(host.querySelectorAll('fieldset')).find(item => item.textContent?.includes('Salary advance deduction'))!;
    const select = picker.querySelector('select')!;
    const button = picker.querySelector('button')!;
    expect(picker.querySelector('input')).toBeNull();
    await act(async () => {
      select.value = 'partial';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const amount = picker.querySelector('input')!;
    expect(button.disabled).toBe(true);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(amount, '125.25');
      amount.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(button.disabled).toBe(false);
    expect(picker.textContent).toContain('374.75');
    await act(async () => button.click());
    expect(mocks.upsert.mock.lastCall![0]).toMatchObject({
      employee_id: 'employee-1', deduct_advance: true, advance_deduction_mode: 'partial', advance_deduction_amount: 125.25,
    });
    expect(mocks.upsert.mock.lastCall![0]).not.toHaveProperty('salary_advance');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
