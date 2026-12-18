// Weekly check, published each March: the share of children living in low income families,
// from the Department for Work and Pensions' "Children in low income families: local area
// statistics", for every council and ward in England.
//  - Before housing costs: the long-running local measure, for councils and wards.
//  - After housing costs: what is left once rent or mortgage is paid, for councils.
// "Low income" is the relative measure: a family income below 60% of the UK middle (median)
// income that year. The figures are for children aged under 16.
import { unzipSync, strFromU8 } from 'fflate';
import { getBytes } from './lib/http.ts';
import { readOdsSheet } from './lib/ods.ts';
import { readJson, writeJson, runJob } from './lib/io.ts';
import { findLinks, firstLink } from './lib/web.ts';
import { loadCouncils } from './lib/councils.ts';

/** % of children in low income families: [before housing costs, after housing costs] */
export type ChildPoverty = [beforeHousing: number, afterHousing: number | null];
export interface ChildPovertyFile {
  year: string; // "2024/25"
  url: string;
  england: ChildPoverty;
  councils: Record<string, ChildPoverty>; // by ONS council code
  wards: Record<string, number>; // % before housing costs, by ward code (E05...)
}

const HOME = 'https://www.gov.uk/government/collections/children-in-low-income-families-local-area-statistics';
const isCouncil = (code: string) => /^E0[6-9]\d{6}$/.test(code);
const isRegion = (code: string) => /^E12\d{6}$/.test(code);
const isWard = (code: string) => /^E05\d{6}$/.test(code);

interface Table {
  year: number; // financial year ending, e.g. 2025
  rows: { code: string; count: number; share: number }[]; // share as a fraction, 0 to 1
}

/**
 * Reads one table: each area's code and its latest year's number and share of children.
 * The headers look like "Area Code" and "Percentage of children FYE 2025 (%) [note 3]"; ward
 * tables have two "Area Code" columns (council, then ward), so the last one before the
 * figures is used.
 */
function readTable(file: Uint8Array, sheet: string): Table {
  const rows = readOdsSheet(file, sheet);
  const h = rows.findIndex((r) => r.some((c) => /^Percentage of children/i.test(c)));
  if (h < 0) throw new Error(`Sheet ${sheet} has no "Percentage of children" columns`);
  const head = rows[h];
  const yearOf = (c: string) => Number(/FYE\s*(\d{4})/i.exec(c)?.[1] ?? 0);
  const year = Math.max(...head.filter((c) => /^Percentage of children/i.test(c)).map(yearOf));
  const share = head.findIndex((c) => /^Percentage of children/i.test(c) && yearOf(c) === year);
  const count = head.findIndex((c) => /^Number of children/i.test(c) && yearOf(c) === year);
  const firstFigure = head.findIndex((c) => /^(Number|Percentage) of children/i.test(c));
  const code = head.slice(0, firstFigure).map((c) => c.trim().toLowerCase()).lastIndexOf('area code');
  if (!year || share < 0 || count < 0 || code < 0) throw new Error(`Sheet ${sheet}: columns have changed`);
  const out: Table['rows'] = [];
  for (const r of rows.slice(h + 1)) {
    // Withheld figures are shown as "[x]": leave those areas out.
    const n = Number(r[count]);
    const s = Number(r[share]);
    if (r[code] && r[share] !== '' && Number.isFinite(n) && Number.isFinite(s)) out.push({ code: r[code].trim(), count: n, share: s });
  }
  return { year, rows: out };
}

const pct = (share: number) => +(share * 100).toFixed(1);

/** England's share, from its nine regions. Each region's child population is its count divided by its share. */
function englandShare(t: Table): number {
  const regions = t.rows.filter((r) => isRegion(r.code));
  if (regions.length !== 9) throw new Error(`Expected 9 English regions, found ${regions.length}`);
  const children = regions.reduce((sum, r) => sum + r.count, 0);
  const population = regions.reduce((sum, r) => sum + r.count / r.share, 0);
  return pct(children / population);
}

await runJob('dwp-child-poverty/all', async () => {
  // Each year's release has its own page, named after the years it covers ("...-2022-to-2025").
  const releases = await findLinks(HOME, /\/government\/statistics\/children-in-low-income-families-local-area-statistics-\d+-to-\d+$/i);
  const endYear = (link: string) => Number(/-to-(20\d\d)\d*$/.exec(link)?.[1] ?? 0);
  const release = releases.sort((a, b) => endYear(b) - endYear(a))[0];
  if (!release) throw new Error('Could not find the latest release on gov.uk');
  const url = await firstLink(release, /^https:\/\/assets\.publishing\.service\.gov\.uk\/.+\.ods$/i, 'the local area statistics spreadsheet');
  const previous = readJson<ChildPovertyFile | null>('data/councils/child-poverty.json', null);
  if (previous?.url === url) return `No newer file than ${previous.year}`;

  const file = await getBytes(url, 300_000);
  // Sheets are numbered ("7_BHC_Relative_LA"), and the numbers move when tables are added.
  const xml = strFromU8(unzipSync(file, { filter: (f) => f.name === 'content.xml' })['content.xml']);
  const sheets = [...xml.matchAll(/<table:table table:name="([^"]+)"/g)].map((m) => m[1]);
  const notes = sheets.includes('Notes') ? readOdsSheet(file, 'Notes').flat().join(' ') : '';
  const sheet = (pattern: RegExp, required: boolean) => {
    const name = sheets.find((s) => pattern.test(s));
    if (!name && required) throw new Error(`No sheet matching ${pattern} (sheets: ${sheets.join(', ')})`);
    return name;
  };
  const read = (name: string | undefined) => (name ? readTable(file, name) : null);
  const bhcCouncils = read(sheet(/^\d+_BHC_Relative_LA$/i, true))!;
  const bhcRegions = read(sheet(/^\d+_BHC_Relative_Region$/i, true))!;
  const bhcWards = read(sheet(/^\d+_BHC_Relative_Ward$/i, true))!;
  const ahcCouncils = read(sheet(/^\d+_AHC_Relative_LA$/i, false));
  const ahcRegions = read(sheet(/^\d+_AHC_Relative_Region$/i, false));

  const year = bhcCouncils.year;
  for (const t of [bhcRegions, bhcWards, ahcCouncils, ahcRegions]) {
    if (t && t.year !== year) throw new Error(`Tables disagree on the latest year (FYE ${year} and FYE ${t.year})`);
  }
  if (year < 2025 || year > new Date().getUTCFullYear() + 1) throw new Error(`Implausible latest year: FYE ${year}`);

  const england: ChildPoverty = [englandShare(bhcRegions), ahcRegions ? englandShare(ahcRegions) : null];
  const after = new Map((ahcCouncils?.rows ?? []).filter((r) => isCouncil(r.code)).map((r) => [r.code, pct(r.share)]));
  const councils: Record<string, ChildPoverty> = {};
  for (const r of bhcCouncils.rows) if (isCouncil(r.code)) councils[r.code] = [pct(r.share), after.get(r.code) ?? null];
  const wards: Record<string, number> = {};
  for (const r of bhcWards.rows) if (isWard(r.code)) wards[r.code] = pct(r.share);

  const n = Object.keys(councils).length;
  const w = Object.keys(wards).length;
  if (n < 280) throw new Error(`Only ${n} councils have a child poverty figure`);
  if (w < 6000) throw new Error(`Only ${w} wards have a child poverty figure`);
  if (!(england[0] > 5 && england[0] < 50)) throw new Error(`Implausible England figure before housing costs: ${england[0]}%`);
  if (england[1] !== null && !(england[1] > england[0] && england[1] < 60)) throw new Error(`Implausible England figure after housing costs: ${england[1]}%`);
  const outOfRange = [...Object.values(councils).flat(), ...Object.values(wards)].filter((v) => v !== null && (v < 0 || v > 100));
  if (outOfRange.length) throw new Error(`${outOfRange.length} figures are outside 0 to 100%`);

  const fileOut: ChildPovertyFile = { year: `${year - 1}/${String(year % 100).padStart(2, '0')}`, url, england, councils, wards };
  writeJson('data/councils/child-poverty.json', fileOut);

  const missing = loadCouncils().filter((c) => !councils[c.code]);
  const wardBoundaries = /electoral wards as at ([A-Z][a-z]+ \d{4})/i.exec(notes)?.[1];
  return (
    `${n} councils and ${w} wards for ${fileOut.year}, England ${england[0]}% before housing costs` +
    (england[1] === null ? ' (no after housing costs table)' : `, ${england[1]}% after`) +
    (wardBoundaries ? `; wards as at ${wardBoundaries}` : '') +
    (missing.length ? `; no figure for ${missing.map((c) => c.name).join(', ')}` : '')
  );
});
