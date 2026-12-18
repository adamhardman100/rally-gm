// Weekly check, monthly data: the Care Quality Commission's list of every active location it
// regulates in England, with its latest overall rating and where it is. The site keeps GP
// practices, dentists, hospitals, care homes and care at home, and shows the nearest of each.
// CQC publishes it once a month as a spreadsheet (.ods) on its "Using CQC data" page. The file
// name carries the date, so an unchanged file is not downloaded again.
// The spreadsheet is about 450 MB once unzipped, so it is read row by row as it unzips.
// Only the location's name, kind, place and rating are kept: never a manager's or owner's name.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { getBytes } from './lib/http.ts';
import { path, readJson, runJob } from './lib/io.ts';
import { firstLink } from './lib/web.ts';
import { readSheet } from './lib/ods.ts';

export type CareKind = 'gp' | 'dentist' | 'hospital' | 'carehome' | 'homecare';
/** O outstanding, G good, R requires improvement, I inadequate, '' not rated */
export type CareRating = 'O' | 'G' | 'R' | 'I' | '';
export type CareRow = [id: string, name: string, kind: CareKind, lat: number, lon: number, postcode: string, rating: CareRating, rated: string /* "2024-09", or "" */];
export interface CareFile {
  asAt: string; // "2026-12-01", the date of CQC's database snapshot
  url: string;
  rows: CareRow[];
}

const PAGE = 'https://www.cqc.org.uk/about-us/transparency/using-cqc-data';
const OUT = 'data/care/cqc.json';
const SHEET = 'HSCA_Active_Locations';
const RATINGS: Record<string, CareRating> = { Outstanding: 'O', Good: 'G', 'Requires improvement': 'R', Inadequate: 'I' };
// Most ids look like 1-10000302982; NHS trusts' sites use their NHS code, like RW3MR.
const ID = /^(1-\d+|[A-Z0-9]{3,8})$/;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Which of the site's five kinds a location is, from CQC's own categories; null for anything else. */
export function kindOf(category: string, careHome: string, homecare: string, overnightBeds: string): CareKind | null {
  if (category === 'GP Practices') return 'gp';
  if (category === 'Dentists') return 'dentist';
  // NHS hospitals with beds, not private clinics or day units
  if (/^Acute hospital - NHS/i.test(category)) return overnightBeds === 'Y' ? 'hospital' : null;
  if (careHome === 'Y') return 'carehome';
  if (homecare === 'Y') return 'homecare';
  return null;
}

/** "01 December 2026 HSCA Active Locations.ods" -> "2026-12-01" */
export function dateOfFile(url: string): string {
  const m = decodeURIComponent(url).match(/(\d{1,2})[ _]+([A-Za-z]+)[ _]+(20\d\d)/);
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
  if (!m || month < 0) throw new Error(`Could not read a date from the CQC file name ${url}`);
  return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

await runJob('cqc-ratings/all', async () => {
  const url = await firstLink(PAGE, /HSCA(?:%20|_|\s)+Active(?:%20|_|\s)+Locations\.ods$/i, 'the HSCA Active Locations file');
  const previous = readJson<CareFile | null>(OUT, null);
  if (previous?.url === url) return `No newer file than ${previous.asAt}; still ${previous.rows.length.toLocaleString('en-GB')} places`;
  const asAt = dateOfFile(url);

  let head: string[] | null = null;
  const col: Record<string, number> = {};
  const rows: CareRow[] = [];
  const kinds: Record<string, number> = {};
  let skipped = 0;
  readSheet(await getBytes(url, 600_000), SHEET, (cells) => {
    if (!head) {
      head = cells;
      for (const name of ['Location ID', 'Dormant (Y/N)', 'Care home?', 'Location Name', 'Location Primary Inspection Category', 'Location Latest Overall Rating', 'Publication Date', 'Location Postal Code', 'Location Latitude', 'Location Longitude', 'Service type - Domiciliary care service', 'Service type - Acute services with overnight beds', 'Primary ID (Dual registration locations)']) {
        const i = head.indexOf(name);
        if (i < 0) throw new Error(`The CQC file has no "${name}" column`);
        col[name] = i;
      }
      return;
    }
    const get = (name: string) => cells[col[name]] ?? '';
    const id = get('Location ID');
    if (!ID.test(id)) return; // blank rows at the end
    const kind = kindOf(get('Location Primary Inspection Category'), get('Care home?'), get('Service type - Domiciliary care service'), get('Service type - Acute services with overnight beds'));
    if (!kind || get('Dormant (Y/N)') === 'Y') return;
    // A place run jointly by two providers is listed twice; keep only the main listing.
    const primary = get('Primary ID (Dual registration locations)');
    if (primary && primary !== id && ID.test(primary)) return;
    const lat = Number(get('Location Latitude'));
    const lon = Number(get('Location Longitude'));
    if (!get('Location Latitude') || !Number.isFinite(lat) || !Number.isFinite(lon) || lat < 49.8 || lat > 55.9 || lon < -6.5 || lon > 2) {
      skipped++;
      return;
    }
    const rating = RATINGS[get('Location Latest Overall Rating')] ?? '';
    const date = get('Publication Date'); // "2022-04-20" from the cell's value, or "20/04/2022" as text
    const rated = /^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : /^\d{2}\/\d{2}\/\d{4}$/.test(date) ? `${date.slice(6)}-${date.slice(3, 5)}` : '';
    rows.push([id, get('Location Name').replace(/\s+/g, ' '), kind, +lat.toFixed(5), +lon.toFixed(5), get('Location Postal Code').toUpperCase(), rating, rating ? rated : '']);
    kinds[kind] = (kinds[kind] ?? 0) + 1;
  });

  if (!head) throw new Error('The CQC sheet was empty');
  // England has about 6,000 GP practices and well over 10,000 care homes. Far fewer means the file has changed.
  if ((kinds.gp ?? 0) < 4000 || (kinds.carehome ?? 0) < 8000 || (kinds.dentist ?? 0) < 5000) {
    throw new Error(`Too few places read from the CQC file: ${JSON.stringify(kinds)}`);
  }
  // A place can be listed twice, for example after two NHS trusts merge: keep the rated or more recently rated one.
  const best = new Map<string, CareRow>();
  for (const row of rows) {
    const key = `${row[2]}|${row[1].toLowerCase()}|${row[5]}`;
    const had = best.get(key);
    if (!had || (row[6] && !had[6]) || (!!row[6] === !!had[6] && row[7] > had[7])) best.set(key, row);
  }
  const duplicates = rows.length - best.size;
  rows.length = 0;
  rows.push(...[...best.values()].sort((a, b) => a[0].localeCompare(b[0])));
  for (const k of Object.keys(kinds)) kinds[k] = rows.filter((r) => r[2] === k).length;
  mkdirSync(dirname(path(OUT)), { recursive: true });
  writeFileSync(path(OUT), `{"asAt":${JSON.stringify(asAt)},"url":${JSON.stringify(url)},"rows":[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`);
  const rated = rows.filter((r) => r[6]).length;
  return `${rows.length.toLocaleString('en-GB')} places as at ${asAt} (${Object.entries(kinds).map(([k, n]) => `${n.toLocaleString('en-GB')} ${k}`).join(', ')}); ${rated.toLocaleString('en-GB')} rated${skipped ? `; ${skipped} without a usable location left out` : ''}${duplicates ? `; ${duplicates} duplicate listings merged` : ''}`;
});
