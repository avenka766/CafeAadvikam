export type Punch = { in_time:string; out_time:string };
export type AttendanceTimes = { extra_shifts?:Punch[]; in_time?: string | null; out_time?: string | null };

// November 2026 payroll applies food deductions only to unpaid salaries.
export const foodOnlyPayroll = (year?: number, month?: number) => year === 2026 && month === 11;

export function shiftMinutes(inTime: string, outTime: string) {
  const minutes = (value: string) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(value)) return NaN;
    const [hours, mins] = value.split(':').map(Number);
    return hours * 60 + mins;
  };
  const duration = (minutes(outTime) - minutes(inTime) + 1440) % 1440;
  return duration > 0 ? duration : undefined;
}

export const formatWorkDuration = (duration: number) =>
  Math.floor(Math.round(duration) / 60) + 'h ' + (Math.round(duration) % 60) + 'm';

type WorkDay = AttendanceTimes & { present: boolean; half: boolean };
export function summarizeWorkHours(days: Array<WorkDay | undefined>) {
  let minutes = 0;
  let shifts = 0;
  let missing = 0;
  let longest = 0;
  for (const day of days) {
    if (!day) continue;
    const result = punchSummary(dayPunches(day));
    if (result.error || result.open || (!result.shifts && (day.present || day.half))) missing++;
    if (!result.error) {
      minutes+=result.minutes;
      shifts+=result.shifts;
      longest=Math.max(longest,result.longest);
    }
  }
  return { minutes, shifts, missing, longest };
}

export const dayPunches=(day:AttendanceTimes)=>[
  {in_time:day.in_time?.slice(0,5)||'',out_time:day.out_time?.slice(0,5)||''},
  ...(day.extra_shifts||[])
];

export function punchSummary(pairs:Punch[]) {
  const result={minutes:0,shifts:0,longest:0,error:'',open:false};
  let previousEnd=-1;
  for (const [index,pair] of pairs.entries()) {
    if(!pair.in_time && !pair.out_time && pairs.length===1) break;
    const [h,m]=pair.in_time.split(':').map(Number);
    const start=h*60+m;
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(pair.in_time) || start<previousEnd){
      result.error='Enter IN times in order, without overlapping shifts.'; break;
    }
    if(!pair.out_time && index===pairs.length-1){result.open=true; break;}
    const duration=shiftMinutes(pair.in_time,pair.out_time);
    if(!duration){result.error='Complete each earlier shift and use different IN and OUT times.';break;}
    previousEnd=start+duration;
    result.minutes+=duration;
    result.shifts++;
    result.longest=Math.max(result.longest,duration);
  }
  return result;
}
