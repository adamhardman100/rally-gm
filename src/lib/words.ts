// Plain-English wording for figures, shared by the area sections. No browser code, so it can be tested.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-27" or "2024/25" -> "2026 to 2027". Anything else is returned unchanged. */
export const yearName = (y: string) => y.replace(/^(\d{4})[-/]\d{2}$/, (_, a: string) => `${a} to ${Number(a) + 1}`);

/** The year ending with the quarter that starts in `quarter` ("2026-07"): "October 2025 to September 2026". */
export function fourQuarters(quarter: string) {
  const [y, m] = quarter.split('-').map(Number);
  const end = new Date(Date.UTC(y, m - 1 + 2, 1));
  const start = new Date(Date.UTC(y, m - 1 - 9, 1));
  return `${MONTHS[start.getUTCMonth()]} ${start.getUTCFullYear()} to ${MONTHS[end.getUTCMonth()]} ${end.getUTCFullYear()}`;
}

/** Decile 1 is the most deprived tenth of England, 10 the least. */
export function decileWords(d: number) {
  if (d === 1) return 'among the 10% most deprived in England';
  if (d === 10) return 'among the 10% least deprived in England';
  return d <= 5 ? `among the ${d * 10}% most deprived in England` : `among the ${(11 - d) * 10}% least deprived in England`;
}

/** ", up 4.9% on the year before", or "" when there is nothing to compare with. */
export const change = (c: number | null, unit = '%') =>
  c === null ? '' : c === 0 ? ', no change on the year before' : `, ${c > 0 ? 'up' : 'down'} ${Math.abs(c).toFixed(1)}${unit} on the year before`;
