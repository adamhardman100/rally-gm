// Pure helpers for the train performance import, kept apart so they can be tested.

/** "Manchester Piccadilly Rail Station" and "Manchester Piccadilly" must compare equal. */
export const stationKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/\brail(way)? station\b/g, '')
    .replace(/&/g, ' and ')
    .replace(/\bst\.?(?=\s)/g, 'saint')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export interface RailPeriod {
  label: string; // as published, e.g. "Apr 2026 to Mar 2027 (Period 08)"
  year: string; // "2026-27"
  number: number; // 1 to 13
}

export function parsePeriod(label: string): RailPeriod | null {
  const m = /^Apr (\d{4}) to Mar (\d{4}) \(Period (\d{1,2})\)$/.exec(label.trim());
  if (!m) return null;
  const number = Number(m[3]);
  if (Number(m[2]) !== Number(m[1]) + 1 || number < 1 || number > 13) return null;
  return { label: label.trim(), year: `${m[1]}-${m[2].slice(2)}`, number };
}

/** Sort key: later periods are larger. */
export const periodOrder = (p: RailPeriod) => Number(p.year.slice(0, 4)) * 100 + p.number;

/** ORR writes [u] for unreliable figures and [z] for not applicable. Both must stay "no data". */
export function pct(v: string | undefined): number | null {
  if (v === undefined || v === '' || v.startsWith('[')) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}
export function count(v: string | undefined): number | null {
  if (v === undefined || v === '' || v.startsWith('[')) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : null;
}
