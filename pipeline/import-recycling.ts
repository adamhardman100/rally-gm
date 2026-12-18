// Weekly check, published once a year (around March): how much household waste each council
// sends for reuse, recycling or composting, from Defra's local authority collected waste
// statistics. In two-tier areas the figure is the district council's, as the council that
// collects the bins.
import { getBytes } from './lib/http.ts';
import { readOdsSheet } from './lib/ods.ts';
import { readJson, writeJson, runJob } from './lib/io.ts';
import { firstLink } from './lib/web.ts';
import { loadCouncils } from './lib/councils.ts';

export type Recycling = [
  rate: number, // % of household waste sent for reuse, recycling or composting (the old NI 192 measure)
  change: number | null, // percentage points on the year before
];
export interface RecyclingFile {
  year: string; // financial year, "2024-25"
  url: string;
  england: Recycling;
  councils: Record<string, Recycling>; // by ONS council code
}

const HOME = 'https://www.gov.uk/government/statistics/local-authority-collected-waste-management-annual-results';
const OUT = 'data/councils/recycling.json';
// Barnsley and Sheffield got new codes after a small boundary change in 2025. The site
// still uses the 2024 codes.
const RECODED: Record<string, string> = { E08000038: 'E08000016', E08000039: 'E08000019' };
// Defra reports a few councils under another code: Buckinghamshire under the old county
// code, and councils that share one waste service as a single authority. Those councils get
// the shared figure, but only while the name still shows it is theirs and they have no
// row of their own.
const SHARED: Record<string, { name: RegExp; councils: string[] }> = {
  E10000002: { name: /Buckinghamshire/i, councils: ['E06000060'] },
  E50000008: { name: /Cambridge.*South Cambs/i, councils: ['E07000008', 'E07000012'] }, // Cambridge and South Cambridgeshire
  E07000203: { name: /Babergh/i, councils: ['E07000200'] }, // "Mid Suffolk and Babergh District Council"
};
const isCouncil = (code: string) => /^E0[6-9]\d{6}$/.test(code);
// Defra writes "-" or ":" where there is no figure. Rates are stored as fractions (0.42).
const rateOf = (v: string | undefined) => {
  if (!v || !/^\d+(\.\d+)?(E-?\d+)?$/i.test(v)) return null;
  const n = Number(v);
  return n <= 1 ? n * 100 : n;
};

await runJob('defra-recycling/all', async () => {
  const url = await firstLink(HOME, /\/LA_and_Regional_Spreadsheet[^/]*\.ods$/i, 'the local authority waste spreadsheet');
  const previous = readJson<RecyclingFile | null>(OUT, null);
  if (previous?.url === url) return `No newer file than ${previous.year}`;

  // Table 3, "Selected waste indicators": a row per authority per year.
  const rows = readOdsSheet(await getBytes(url, 300_000), 'Table_3');
  const headAt = rows.findIndex((r) => r.includes('ONS code') && r.some((c) => /reuse, recycling or composting/i.test(c)));
  if (headAt < 0) throw new Error('Table 3 columns have changed');
  const head = rows[headAt];
  const [year, region, code, name] = ['Year', 'Region', 'ONS code', 'Authority'].map((n) => head.indexOf(n));
  const rate = head.findIndex((c) => /^Percentage of household waste sent for reuse, recycling or composting/i.test(c));
  if (Math.min(year, region, code, name, rate) < 0) throw new Error('Table 3 columns have changed');

  const body = rows.slice(headAt + 1).filter((r) => /^\d{4}-\d{2}$/.test(r[year] ?? ''));
  const latest = body.reduce((max, r) => (r[year] > max ? r[year] : max), '');
  const start = Number(latest.slice(0, 4));
  const before = `${start - 1}-${latest.slice(2, 4)}`;

  // Each authority's rate this year and last, by the code Defra uses.
  const byCode = new Map<string, { name: string; now: number | null; before: number | null }>();
  let england: { now: number | null; before: number | null } = { now: null, before: null };
  for (const r of body) {
    if (r[year] !== latest && r[year] !== before) continue;
    const key = r[year] === latest ? 'now' : 'before';
    if (/^Total England$/i.test(r[region]?.trim() ?? '')) england[key] = rateOf(r[rate]);
    const c = RECODED[r[code]] ?? r[code];
    const seen = byCode.get(c) ?? { name: '', now: null, before: null };
    seen[key] = rateOf(r[rate]);
    if (key === 'now') seen.name = r[name] ?? '';
    byCode.set(c, seen);
  }
  const figures = (x: { now: number | null; before: number | null }): Recycling | null =>
    x.now === null ? null : [+x.now.toFixed(1), x.before === null ? null : +(x.now - x.before).toFixed(1)];

  const found = new Map<string, Recycling>();
  for (const [c, x] of byCode) if (isCouncil(c) && figures(x)) found.set(c, figures(x)!);
  for (const [c, shared] of Object.entries(SHARED)) {
    const x = byCode.get(c);
    if (!x || !shared.name.test(x.name)) continue;
    for (const council of shared.councils) if (!found.has(council) && figures(x)) found.set(council, figures(x)!);
  }
  const councils: Record<string, Recycling> = {};
  const missing: string[] = [];
  for (const council of loadCouncils()) {
    const f = found.get(council.code);
    if (f) councils[council.code] = f;
    else missing.push(`${council.name} (${council.code})`);
  }
  const englandFigures = figures(england);
  const n = Object.keys(councils).length;
  if (!englandFigures) throw new Error(`No England figure for ${latest}`);
  if (n < 280) throw new Error(`Only ${n} councils have a recycling rate for ${latest}`);
  if (englandFigures[0] < 25 || englandFigures[0] > 75) throw new Error(`Implausible England recycling rate: ${englandFigures[0]}%`);

  writeJson(OUT, { year: latest, url, england: englandFigures, councils } satisfies RecyclingFile);
  return `${n} councils for ${latest}, England ${englandFigures[0]}% (${englandFigures[1]} points on ${before})${missing.length ? `; no figures for ${missing.join(', ')}` : ''}`;
});
