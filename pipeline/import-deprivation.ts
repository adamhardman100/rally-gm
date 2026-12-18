// Rarely changes (a new edition every four or five years): the English Indices of Deprivation
// 2025 from the Ministry of Housing, Communities and Local Government. For every neighbourhood
// in England (a "lower layer super output area" of about 1,500 people) it gives how deprived it
// is overall and on each of the seven parts of the index. The site finds a visitor's
// neighbourhood from their postcode with postcodes.io (`codes.lsoa21`), which uses the same codes.
// File 7 on the gov.uk page holds every rank and decile in one CSV, so that is the only file read.
// The page is checked so that a corrected file is picked up; an unchanged file is not downloaded.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseCsv } from './lib/csv.ts';
import { path, readJson, runJob } from './lib/io.ts';
import { firstLink, getText } from './lib/web.ts';
import { loadCouncils } from './lib/councils.ts';

export interface DeprivationFile {
  url: string; // the file(s) used; for several, join with a space
  areas: number; // how many neighbourhoods (LSOAs) are ranked
  lsoas: Record<string, LsoaRow>; // by LSOA 2021 code
}
/** Deciles run 1 (most deprived 10% in England) to 10 (least deprived 10%). */
export type LsoaRow = [
  council: string, // ONS local authority district code
  rank: number, // 1 = most deprived
  decile: number,
  income: number,
  employment: number,
  education: number,
  health: number,
  crime: number,
  housing: number, // barriers to housing and services
  environment: number, // living environment
  children: number, // income deprivation affecting children (IDACI) decile
  older: number, // income deprivation affecting older people (IDAOPI) decile
];

const PAGE = 'https://www.gov.uk/government/statistics/english-indices-of-deprivation-2025';
const OUT = 'data/deprivation/imd-2025.json';
// England has exactly this many neighbourhoods on the 2021 boundaries, and every one is ranked.
const LSOAS_2021 = 33_755;

await runJob('mhclg-deprivation/all', async () => {
  const url = await firstLink(PAGE, /assets\.publishing\.service\.gov\.uk\/media\/[^/]+\/File_7_[^/]*\.csv$/i, 'the all-ranks CSV (File 7)');
  const previous = readJson<DeprivationFile | null>(OUT, null);
  if (previous?.url === url) return `No newer file; still ${previous.areas.toLocaleString('en-GB')} neighbourhoods`;

  const [head, ...body] = parseCsv(await getText(url));
  // Find each column by the start of its heading, so a changed year in brackets doesn't matter.
  const col = (start: string) => {
    const found = head.map((h, i) => (h.trim().startsWith(start) ? i : -1)).filter((i) => i >= 0);
    if (found.length !== 1) throw new Error(`Deprivation file has ${found.length} columns starting "${start}"`);
    return found[0];
  };
  const code = col('LSOA code');
  const name = col('LSOA name');
  const council = col('Local Authority District code');
  const rank = col('Index of Multiple Deprivation (IMD) Rank');
  // In the same order as LsoaRow, after the rank.
  const deciles = [
    'Index of Multiple Deprivation (IMD) Decile',
    'Income Decile',
    'Employment Decile',
    'Education, Skills and Training Decile',
    'Health Deprivation and Disability Decile',
    'Crime Decile',
    'Barriers to Housing and Services Decile',
    'Living Environment Decile',
    'Income Deprivation Affecting Children Index (IDACI) Decile',
    'Income Deprivation Affecting Older People (IDAOPI) Decile',
  ].map(col);

  const whole = (v: string | undefined, low: number, high: number, what: string, area: string) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < low || n > high) throw new Error(`${area} has an implausible ${what}: "${v}"`);
    return n;
  };
  const lsoas: Record<string, LsoaRow> = {};
  const ranked = new Set<number>();
  // How many neighbourhoods fall in each decile, for each of the ten measures.
  const counts = deciles.map(() => new Array<number>(11).fill(0));
  let mostDeprived = '';
  for (const r of body) {
    const area = (r[code] ?? '').trim();
    if (!/^E01\d{6}$/.test(area)) throw new Error(`Unexpected neighbourhood code "${area}"`);
    if (lsoas[area]) throw new Error(`${area} appears twice`);
    const district = (r[council] ?? '').trim();
    if (!/^E0[6-9]\d{6}$/.test(district)) throw new Error(`${area} has an unexpected council code "${district}"`);
    const place = whole(r[rank], 1, LSOAS_2021, 'rank', area);
    ranked.add(place);
    if (place === 1) mostDeprived = `${r[name]} (${area})`;
    const d = deciles.map((i, k) => {
      const value = whole(r[i], 1, 10, 'decile', area);
      counts[k][value]++;
      return value;
    });
    lsoas[area] = [district, place, ...d] as LsoaRow;
  }

  const areas = Object.keys(lsoas).length;
  if (areas !== LSOAS_2021) throw new Error(`Expected ${LSOAS_2021.toLocaleString('en-GB')} neighbourhoods, found ${areas.toLocaleString('en-GB')}`);
  if (ranked.size !== areas) throw new Error(`Only ${ranked.size} different ranks for ${areas} neighbourhoods`);
  // Each decile is a tenth of England. Anything else means a column has moved.
  counts.forEach((c, k) => {
    for (let d = 1; d <= 10; d++) {
      if (Math.abs(c[d] - areas / 10) > areas * 0.01) throw new Error(`Decile ${d} of "${head[deciles[k]].trim()}" holds ${c[d]} neighbourhoods, not about a tenth`);
    }
  });
  // The overall decile must follow from the overall rank.
  for (const [area, row] of Object.entries(lsoas)) {
    if (row[2] !== Math.ceil((row[1] * 10) / areas)) throw new Error(`${area} is ranked ${row[1]} but in decile ${row[2]}`);
  }

  // Councils the site doesn't know (after a boundary change, say) are kept but reported.
  const known = new Set(loadCouncils().map((c) => c.code));
  const districts = new Set(Object.values(lsoas).map((row) => row[0]));
  const unknown = [...districts].filter((c) => !known.has(c));
  if (unknown.length > districts.size * 0.1) throw new Error(`${unknown.length} of ${districts.size} council codes are not ones the site knows, e.g. ${unknown.slice(0, 5).join(', ')}`);

  // One neighbourhood per line, without spaces: small to download, readable in a diff.
  const lines = Object.keys(lsoas)
    .sort()
    .map((area) => `${JSON.stringify(area)}:${JSON.stringify(lsoas[area])}`);
  mkdirSync(dirname(path(OUT)), { recursive: true });
  writeFileSync(path(OUT), `{"url":${JSON.stringify(url)},"areas":${areas},"lsoas":{\n${lines.join(',\n')}\n}}\n`);
  return `${areas.toLocaleString('en-GB')} neighbourhoods in ${districts.size} councils; most deprived ${mostDeprived}${unknown.length ? `; council codes the site doesn't know: ${unknown.join(', ')}` : ''}`;
});
