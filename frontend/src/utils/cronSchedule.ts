export type ScheduleFrequency = 'hourly' | 'daily' | 'weekly' | 'monthly' | 'custom';

export interface CronScheduleState {
  frequency: ScheduleFrequency;
  intervalHours: number;
  hour: number;
  minute: number;
  weekdays: number[]; // Cron DOW: 1=Mon .. 6=Sat, 0=Sun
  monthDay: number;
  rawCron: string;
}

export interface WeekdayOption {
  value: number;
  labelZh: string;
  labelEn: string;
}

export const WEEKDAY_OPTIONS: WeekdayOption[] = [
  { value: 1, labelZh: '周一', labelEn: 'Mon' },
  { value: 2, labelZh: '周二', labelEn: 'Tue' },
  { value: 3, labelZh: '周三', labelEn: 'Wed' },
  { value: 4, labelZh: '周四', labelEn: 'Thu' },
  { value: 5, labelZh: '周五', labelEn: 'Fri' },
  { value: 6, labelZh: '周六', labelEn: 'Sat' },
  { value: 0, labelZh: '周日', labelEn: 'Sun' },
];

export interface SchedulePreset {
  id: string;
  cron: string;
  labelZh: string;
  labelEn: string;
}

export const SCHEDULE_PRESETS: SchedulePreset[] = [
  { id: 'weekdays-9', cron: '0 9 * * 1-5', labelZh: '工作日 09:00', labelEn: 'Weekdays 09:00' },
  { id: 'daily-9', cron: '0 9 * * *', labelZh: '每天 09:00', labelEn: 'Daily 09:00' },
  { id: 'monday-9', cron: '0 9 * * 1', labelZh: '每周一 09:00', labelEn: 'Mon 09:00' },
  { id: 'monthly-1', cron: '0 9 1 * *', labelZh: '每月 1 日 09:00', labelEn: 'Monthly 1st' },
  { id: 'hourly', cron: '0 * * * *', labelZh: '每小时', labelEn: 'Hourly' },
];

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function parseWeekdayToken(dowExpr: string): number[] | null {
  const result = new Set<number>();
  const parts = dowExpr.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return null;

  for (const part of parts) {
    if (/^\d+-\d+$/.test(part)) {
      const [startStr, endStr] = part.split('-');
      const start = Number(startStr);
      const end = Number(endStr);
      if (start < 0 || start > 7 || end < 0 || end > 7 || start > end) return null;
      for (let d = start; d <= end; d++) {
        result.add(d === 7 ? 0 : d);
      }
    } else if (/^\d+$/.test(part)) {
      const val = Number(part);
      if (val < 0 || val > 7) return null;
      result.add(val === 7 ? 0 : val);
    } else {
      return null;
    }
  }

  return WEEKDAY_ORDER.filter((d) => result.has(d));
}

function serializeWeekdays(days: number[]): string {
  const unique = WEEKDAY_ORDER.filter((d) => days.includes(d));
  if (unique.length === 0) return '1';
  if (unique.length === 7) return '*';
  if (
    unique.length === 5 &&
    [1, 2, 3, 4, 5].every((d) => unique.includes(d))
  ) {
    return '1-5';
  }
  return unique.join(',');
}

export function parseCronToState(cronExpr: string): CronScheduleState {
  const trimmed = (cronExpr || '0 9 * * 1-5').trim();
  const fields = trimmed.split(/\s+/);

  const fallback: CronScheduleState = {
    frequency: 'custom',
    intervalHours: 1,
    hour: 9,
    minute: 0,
    weekdays: [1, 2, 3, 4, 5],
    monthDay: 1,
    rawCron: trimmed,
  };

  if (fields.length !== 5) return fallback;
  const [minF, hourF, domF, monF, dowF] = fields;

  if (!/^\d+$/.test(minF) || monF !== '*') return fallback;
  const minute = Number(minF);
  if (minute < 0 || minute > 59) return fallback;

  // Hourly: `m * * * *` or `m */N * * *`
  if (domF === '*' && dowF === '*') {
    if (hourF === '*') {
      return { ...fallback, frequency: 'hourly', intervalHours: 1, minute, rawCron: trimmed };
    }
    const stepMatch = /^\*\/(\d+)$/.exec(hourF);
    if (stepMatch) {
      const step = Number(stepMatch[1]);
      if (step >= 1 && step <= 23) {
        return { ...fallback, frequency: 'hourly', intervalHours: step, minute, rawCron: trimmed };
      }
    }
  }

  if (!/^\d+$/.test(hourF)) return fallback;
  const hour = Number(hourF);
  if (hour < 0 || hour > 23) return fallback;

  // Daily: `m h * * *`
  if (domF === '*' && dowF === '*') {
    return { ...fallback, frequency: 'daily', hour, minute, rawCron: trimmed };
  }

  // Weekly: `m h * * <dow>`
  if (domF === '*' && dowF !== '*') {
    const parsedDays = parseWeekdayToken(dowF);
    if (parsedDays && parsedDays.length > 0) {
      return {
        ...fallback,
        frequency: 'weekly',
        hour,
        minute,
        weekdays: parsedDays,
        rawCron: trimmed,
      };
    }
  }

  // Monthly: `m h <dom> * *`
  if (/^\d+$/.test(domF) && dowF === '*') {
    const monthDay = Number(domF);
    if (monthDay >= 1 && monthDay <= 31) {
      return {
        ...fallback,
        frequency: 'monthly',
        hour,
        minute,
        monthDay,
        rawCron: trimmed,
      };
    }
  }

  return fallback;
}

export function buildCronFromState(state: CronScheduleState): string {
  const m = Math.max(0, Math.min(59, Math.floor(state.minute || 0)));
  const h = Math.max(0, Math.min(23, Math.floor(state.hour || 0)));

  switch (state.frequency) {
    case 'hourly': {
      const interval = Math.max(1, Math.min(23, Math.floor(state.intervalHours || 1)));
      return `${m} ${interval === 1 ? '*' : `*/${interval}`} * * *`;
    }
    case 'daily':
      return `${m} ${h} * * *`;
    case 'weekly': {
      const dow = serializeWeekdays(state.weekdays);
      return `${m} ${h} * * ${dow}`;
    }
    case 'monthly': {
      const day = Math.max(1, Math.min(31, Math.floor(state.monthDay || 1)));
      return `${m} ${h} ${day} * *`;
    }
    case 'custom':
    default:
      return state.rawCron.trim() || '0 9 * * 1-5';
  }
}

export function formatCronSchedule(cronExpr: string, isZh: boolean): string {
  const state = parseCronToState(cronExpr);
  const timeStr = `${pad2(state.hour)}:${pad2(state.minute)}`;

  if (state.frequency === 'hourly') {
    if (state.intervalHours === 1) {
      return isZh
        ? state.minute === 0
          ? '每小时整点'
          : `每小时第 ${pad2(state.minute)} 分`
        : state.minute === 0
          ? 'Every hour'
          : `Every hour at :${pad2(state.minute)}`;
    }
    return isZh
      ? `每 ${state.intervalHours} 小时 (:${pad2(state.minute)})`
      : `Every ${state.intervalHours}h at :${pad2(state.minute)}`;
  }

  if (state.frequency === 'daily') {
    return isZh ? `每天 ${timeStr}` : `Daily at ${timeStr}`;
  }

  if (state.frequency === 'weekly') {
    const days = state.weekdays;
    const isWeekdays =
      days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d));
    const isWeekends =
      days.length === 2 && [6, 0].every((d) => days.includes(d));

    if (isWeekdays) {
      return isZh ? `工作日 ${timeStr}` : `Weekdays at ${timeStr}`;
    }
    if (isWeekends) {
      return isZh ? `周末 ${timeStr}` : `Weekends at ${timeStr}`;
    }
    if (days.length === 7) {
      return isZh ? `每天 ${timeStr}` : `Daily at ${timeStr}`;
    }

    const labels = days
      .map((d) => WEEKDAY_OPTIONS.find((w) => w.value === d))
      .filter((w): w is WeekdayOption => Boolean(w))
      .map((w) => (isZh ? w.labelZh : w.labelEn));

    return isZh
      ? `每${labels.join('、')} ${timeStr}`
      : `${labels.join(', ')} at ${timeStr}`;
  }

  if (state.frequency === 'monthly') {
    return isZh
      ? `每月 ${state.monthDay} 日 ${timeStr}`
      : `Monthly on day ${state.monthDay} at ${timeStr}`;
  }

  return cronExpr || (isZh ? '自定义计划' : 'Custom schedule');
}

export function formatCronDetail(cronExpr: string, isZh: boolean): string {
  const state = parseCronToState(cronExpr);

  if (state.frequency === 'hourly') {
    return state.intervalHours === 1
      ? isZh
        ? '按小时自动触发'
        : 'Repeats every hour'
      : isZh
        ? `每间隔 ${state.intervalHours} 小时触发`
        : `Repeats every ${state.intervalHours} hours`;
  }

  if (state.frequency === 'daily') {
    return isZh ? '每天自动触发' : 'Repeats daily';
  }

  if (state.frequency === 'weekly') {
    const days = state.weekdays;
    const isWeekdays =
      days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d));
    const isWeekends =
      days.length === 2 && [6, 0].every((d) => days.includes(d));

    if (isWeekdays) return isZh ? '每周一至周五触发' : 'Every Mon to Fri';
    if (isWeekends) return isZh ? '每周六、周日触发' : 'Every Sat & Sun';
    if (days.length === 7) return isZh ? '每天自动触发' : 'Repeats daily';
    return isZh ? '按星期循环触发' : 'Repeats weekly';
  }

  if (state.frequency === 'monthly') {
    return isZh ? '按月固定日期触发' : 'Repeats monthly';
  }

  return isZh ? `自定义规则 (${cronExpr})` : `Custom (${cronExpr})`;
}

export function isValidCronExpr(cronExpr: string): boolean {
  const parts = cronExpr.trim().split(/\s+/);
  return parts.length === 5 && parts.every((p) => /^[0-9*,/-]+$/.test(p));
}
