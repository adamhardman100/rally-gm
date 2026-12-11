// All "days" on the site are UK local days, not UTC days.
const dayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** UK local date as YYYY-MM-DD. */
export const londonDate = (ms: number) => dayFmt.format(new Date(ms));

/** Millisecond timestamp of UK local midnight at the start of the given date. */
export function londonDayStart(date: string): number {
  const utcMidnight = Date.parse(date + 'T00:00:00Z');
  for (const t of [utcMidnight, utcMidnight - HOUR]) {
    if (londonDate(t) === date && londonDate(t - 1) !== date) return t;
  }
  return utcMidnight;
}

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(date + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
}

export const formatDateTime = (ms: number) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));

export const formatDay = (date: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(new Date(date + 'T12:00:00Z'));
