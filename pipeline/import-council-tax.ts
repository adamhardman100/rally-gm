// Weekly check, published once a year in March: the average council tax in each council
// area of England, from the Ministry of Housing, Communities and Local Government's live
// tables, which are updated with the yearly "Council Tax levels set by local authorities".
import { getBytes } from './lib/http.ts';
import { readOdsSheet } from './lib/ods.ts';
import { readJson, writeJson, runJob } from './lib/io.ts';
import { firstLink } from './lib/web.ts';
import { loadCouncils } from './lib/councils.ts';

/**
 * What a household pays in a year, for the whole area: the council itself, the county
 * council, police, fire, combined authority or Greater London Authority, and any parish.
 */
export type CouncilTax = [
  bandD: number, // £ a year for a Band D home with two adults, including adult social care and parish precepts
  change: number | null, // % on last year
  perDwelling: number | null, // £ a year, averaged over every chargeable home after discounts
];
export interface CouncilTaxFile {
  year: string; // "2026-27"
  url: string; // the Band D table
  england: CouncilTax;
  councils: Record<string, CouncilTax>; // by ONS council code
}

const HOME = 'https://www.gov.uk/government/statistical-data-sets/live-tables-on-council-tax';
const OUT = 'data/councils/council-tax.json';
// Barnsley and Sheffield got new codes after a small boundary change in 2025. The site
// still uses the 2024 codes.
const RECODED: Record<string, string> = { E08000038: 'E08000016', E08000039: 'E08000019' };
const isCouncil = (code: string) => /^E0[6-9]\d{6}$/.test(code);
// MHCLG writes "[z]" (not relevant) or "[x]" (not available) where there is no figure.
const money = (v: string | undefined) => (v && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null);

/**
 * Reads one of the live tables: a row per authority (including ones abolished long ago)
 * and a column per year. Returns the figures for the given year (or the newest) and the
 * year before, by ONS code, plus England's.
 */
function readTable(ods: Uint8Array, sheet: string, wantYear?: string) {
  const rows = readOdsSheet(ods, sheet);
  const headAt = rows.findIndex((r) => r[0]?.trim() === 'Code' && r.includes('ONS Code'));
  if (headAt < 0) throw new Error(`No header row in the "${sheet}" sheet`);
  const head = rows[headAt].map((c) => c.trim());
  const [code, name, current] = ['ONS Code', 'Authority', 'Current'].map((n) => head.indexOf(n));
  if (Math.min(code, name, current) < 0) throw new Error(`The "${sheet}" sheet's columns have changed`);
  // Year columns are headed "2026 to 2027".
  const years = head.flatMap((h, i) => (/^\d{4} to \d{4}$/.test(h) ? [{ i, year: `${h.slice(0, 4)}-${h.slice(-2)}` }] : []));
  const at = wantYear ? years.findIndex((y) => y.year === wantYear) : years.length - 1;
  if (at < 1) return null;
  const [before, latest] = [years[at - 1].i, years[at].i];

  const byCode = new Map<string, [now: number | null, before: number | null]>();
  let england: [number | null, number | null] | null = null;
  for (const r of rows.slice(headAt + 1)) {
    const figures: [number | null, number | null] = [money(r[latest]), money(r[before])];
    if (r[name]?.trim() === 'England') england = figures;
    const c = RECODED[r[code]?.trim()] ?? r[code]?.trim();
    if (isCouncil(c) && r[current]?.trim().toUpperCase() === 'YES') byCode.set(c, figures);
  }
  if (!england?.[0]) throw new Error(`No England figure in the "${sheet}" sheet`);
  return { year: years[at].year, england, byCode };
}

await runJob('mhclg-council-tax/all', async () => {
  const url = await firstLink(HOME, /\/Band_D_20\d\d-\d\d[^/]*\.ods$/i, 'the Band D council tax table');
  const previous = readJson<CouncilTaxFile | null>(OUT, null);
  if (previous?.url === url) return `No newer file than ${previous.year}`;

  // Table 5, "Band D area council tax": everything a Band D household pays in the area.
  const bandD = readTable(await getBytes(url), 'Area_CT');
  if (!bandD) throw new Error('The Band D table has no year columns');
  // A separate table gives the average actually charged per home, for the same year.
  const dwellingUrl = await firstLink(HOME, /\/CT_per_dwelling_20\d\d-\d\d[^/]*\.ods$/i, 'the council tax per dwelling table');
  const perDwelling = readTable(await getBytes(dwellingUrl), 'Average_Per_Dwelling', bandD.year);

  const figures = ([now, before]: [number | null, number | null], dwelling: number | null | undefined): CouncilTax | null =>
    now === null ? null : [Math.round(now), before ? +(((now - before) / before) * 100).toFixed(1) : null, dwelling == null ? null : Math.round(dwelling)];
  const england = figures(bandD.england, perDwelling?.england[0])!;
  const councils: Record<string, CouncilTax> = {};
  const missing: string[] = [];
  for (const council of loadCouncils()) {
    const row = bandD.byCode.get(council.code);
    const tax = row ? figures(row, perDwelling?.byCode.get(council.code)?.[0]) : null;
    if (tax) councils[council.code] = tax;
    else missing.push(`${council.name} (${council.code})`);
  }
  const n = Object.keys(councils).length;
  if (n < 280) throw new Error(`Only ${n} councils have a Band D figure`);
  if (!(england[0] > 1_500 && england[0] < 5_000)) throw new Error(`Implausible England Band D: £${england[0]}`);
  if (england[1] === null || england[1] < -5 || england[1] > 15) throw new Error(`Implausible England change: ${england[1]}%`);

  writeJson(OUT, { year: bandD.year, url, england, councils } satisfies CouncilTaxFile);
  return `${n} councils for ${bandD.year}, England Band D £${england[0].toLocaleString('en-GB')} (${england[1]}% on last year), £${england[2]?.toLocaleString('en-GB') ?? '?'} per home${perDwelling ? '' : ' (no per-home table for this year yet)'}${missing.length ? `; no figures for ${missing.join(', ')}` : ''}`;
});
