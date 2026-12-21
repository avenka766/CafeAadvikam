import {beforeEach,describe,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>({upsert:vi.fn()}));
vi.mock('./supabase',()=>({supabase:{from:()=>({upsert:mock.upsert})}}));
import {savePayrollTimes,savePayrollDay,savePayrollDeduction} from './payrollPersistence';
const day={present:true,half:false,woff:false,absent:false,bf:true,lunch:false,dinner:false};
const deduction={deductAdvance:false,deductOther:true,deductUniform:false,deductESI:true,deductPF:true};
describe('Payroll save failure handling',()=>{
 beforeEach(()=>{mock.upsert.mockReset();mock.upsert.mockResolvedValue({error:null});});
 it('persists all punch pairs together without changing payroll flags',async()=>{
   const times={in_time:'08:00',out_time:'11:30',extra_shifts:[{in_time:'13:00',out_time:'18:00'}]};
   await savePayrollTimes('staff',2026,12,19,times);
   expect(mock.upsert).toHaveBeenCalledWith({employee_id:'staff',year:2026,month:12,day:19,...times},{onConflict:'employee_id,year,month,day'});
 });
 it('rejects failed attendance saves instead of claiming success',async()=>{mock.upsert.mockResolvedValue({error:{message:'Connection lost'}});await expect(savePayrollDay('a',2026,11,2,day)).rejects.toThrow('Connection lost');});
 it('meal-only saves do not overwrite attendance flags',async()=>{await savePayrollDay('a',2026,11,2,day,true);expect(mock.upsert.mock.calls[0][0]).toEqual({employee_id:'a',year:2026,month:11,day:2,bf:true,lunch:false,dinner:false});});
 it('rejects failed deductions so payroll can restore the saved values',async()=>{mock.upsert.mockResolvedValue({error:{message:'Permission denied'}});await expect(savePayrollDeduction('a',2026,11,deduction)).rejects.toThrow('Permission denied');});
});
