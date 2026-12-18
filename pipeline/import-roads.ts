// Weekly check, published each January: the Department for Transport's red, amber or green
// rating for how well each local highway authority is looking after its local roads, with
// the three scorecards behind it (road condition, spending, and following best practice).
// In two-tier areas the county council looks after the roads, so each district is given its
// county's rating. Unitary, metropolitan and London councils look after their own roads.
// Transport for London is rated too, for London's main roads, but no council is given its rating.
import ExcelJS from 'exceljs';
import { getBytes, getJson } from './lib/http.ts';
import { readJson, writeJson, runJob } from './lib/io.ts';
import { findLinks } from './lib/web.ts';
import { loadCouncils, councilId } from './lib/councils.ts';

export type Rating = 'green' | 'amber' | 'red';
/** [overall rating, who looks after the roads, then the three scorecards as DfT words them ("Green", "No rating")] */
export type RoadRating = [rating: Rating, highwayAuthority: string, condition: string | null, spend: string | null, bestPractice: string | null];
export interface RoadsFile {
  published: string; // "2026-01"
  url: string;
  counts: { green: number; amber: number; red: number }; // highway authorities, as DfT counts them (Transport for London included)
  councils: Record<string, RoadRating>; // by ONS council (district) code
}

const HOME = 'https://www.gov.uk/government/publications/local-road-maintenance-ratings';
const WORKBOOK = /^https:\/\/assets\.publishing\.service\.gov\.uk\/.+\.xlsx$/i;
// The Office for National Statistics' lookups, such as "LAD26_CTY26_EN_LU" (districts to counties, April 2026).
const ONS = 'https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services';
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** A cell's text, whatever ExcelJS made of it (plain, rich text, formula result, hyperlink). */
function text(v: unknown): string {
  if (v == null) return '';
  if (typeof v !== 'object') return String(v).trim();
  if (v instanceof Date) return v.toISOString();
  const o = v as { richText?: { text: string }[]; result?: unknown; text?: unknown };
  if (o.richText) return o.richText.map((t) => t.text).join('').trim();
  if ('result' in o) return text(o.result);
  if ('text' in o) return text(o.text);
  return '';
}

/** "Amber [note 3]" -> "Amber". */
const withoutNotes = (s: string) => s.replace(/\[note[^\]]*\]/gi, '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();

/** Names as DfT and the ONS write them, made comparable: "Bath & North East Somerset", "Kingston upon Hull, City of". */
const ALIASES: Record<string, string> = { durham: 'county durham', newcastle: 'newcastle upon tyne' };
function sameName(name: string): string {
  const s = withoutNotes(name)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/,\s*(city|county) of$/, '')
    .replace(/^city of /, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return ALIASES[s] ?? s;
}

/** The DfT workbook: on the ratings page itself, or on the methodology page it links to. */
async function findWorkbook(): Promise<string> {
  const [direct] = await findLinks(HOME, WORKBOOK);
  if (direct) return direct;
  for (const page of await findLinks(HOME, /\/government\/publications\/methodology[^#?]*road-maintenance[^#?]*$/i)) {
    const [link] = await findLinks(page, WORKBOOK);
    if (link) return link;
  }
  throw new Error('Could not find the ratings workbook on gov.uk');
}

/** Each two-tier district's county, from the newest ONS district-to-county lookup. */
async function countyOfDistrict(): Promise<{ lookup: string; counties: Map<string, { code: string; name: string }> }> {
  const list = await getJson<{ services: { name: string }[] }>(`${ONS}?f=json`, 60_000);
  const year = (n: string) => Number(/^LAD(\d\d)_CTY\1_EN_LU/i.exec(n)?.[1] ?? 0);
  const lookup = list.services
    .map((s) => s.name)
    .filter((n) => /^LAD(\d\d)_CTY\1_EN_LU(_\w+)?$/i.test(n))
    .sort((a, b) => year(a) - year(b))
    .pop();
  if (!lookup) throw new Error('Could not find the ONS district-to-county lookup');
  const counties = new Map<string, { code: string; name: string }>();
  for (let offset = 0; ; offset += 1000) {
    const q = new URLSearchParams({ where: '1=1', outFields: '*', returnGeometry: 'false', resultOffset: String(offset), resultRecordCount: '1000', f: 'json' });
    const page = await getJson<{ features?: { attributes: Record<string, string> }[]; exceededTransferLimit?: boolean }>(`${ONS}/${lookup}/FeatureServer/0/query?${q}`, 60_000);
    for (const { attributes: a } of page.features ?? []) {
      const field = (re: RegExp) => a[Object.keys(a).find((k) => re.test(k)) ?? ''] ?? '';
      const district = field(/^LAD\d\dCD$/i);
      const county = field(/^CTY\d\dCD$/i);
      // The lookup also lists metropolitan boroughs under their old metropolitan county; only real county councils count.
      if (/^E07/.test(district) && /^E10/.test(county)) counties.set(district, { code: county, name: field(/^CTY\d\dNM$/i) });
    }
    if (!page.exceededTransferLimit || !page.features?.length) break;
  }
  if (counties.size < 150) throw new Error(`The ONS lookup ${lookup} gave only ${counties.size} districts`);
  return { lookup, counties };
}

/**
 * The council's full name ("Lancashire County Council", "Manchester City Council") from GOV.UK's
 * list of councils. Null if GOV.UK does not know it, so the caller can fall back to a plainer name.
 */
const GOVUK_SLUGS: Record<string, string> = { 'bournemouth-christchurch-and-poole': 'bournemouth-christchurch-poole' };
async function fullName(name: string): Promise<string | null> {
  const slug = GOVUK_SLUGS[councilId(name)] ?? councilId(name);
  try {
    const res = await fetch(`https://www.gov.uk/api/local-authority/${slug}`, { headers: { 'User-Agent': 'rally-gm-dashboard (open data fetcher)' }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return null;
    return ((await res.json()) as { local_authority?: { name?: string } }).local_authority?.name ?? null;
  } catch {
    return null;
  }
}

await runJob('dft-road-ratings/all', async () => {
  const url = await findWorkbook();
  const previous = readJson<RoadsFile | null>('data/councils/roads.json', null);
  if (previous?.url === url) return `No newer file than ${previous.published}`;

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await getBytes(url)).buffer as ArrayBuffer);

  // When it was published: the cover sheet says "Last updated: 11 January 2026".
  let published = '';
  for (const sheet of workbook.worksheets.filter((s) => /cover/i.test(s.name))) {
    sheet.eachRow((row) => {
      const m = /(\d{1,2})\s+([A-Za-z]+)\s+(20\d\d)/.exec((row.values as unknown[]).map(text).join(' '));
      const month = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
      if (m && month >= 0 && !published) published = `${m[3]}-${String(month + 1).padStart(2, '0')}`;
    });
  }
  if (!published) throw new Error('No publication date on the workbook cover sheet');

  // The ratings table: one row per highway authority, under a header row starting "Local highway authority".
  type Row = { name: string; rating: Rating; condition: string | null; spend: string | null; bestPractice: string | null };
  const rated: Row[] = [];
  for (const sheet of workbook.worksheets) {
    let cols: { name: number; overall: number; condition: number; spend: number; best: number } | null = null;
    sheet.eachRow((row) => {
      const v = (row.values as unknown[]).map(text);
      if (!cols) {
        const at = (re: RegExp) => v.findIndex((c) => re.test(c));
        if (at(/^local highway authority$/i) > 0 && at(/^overall rating/i) > 0) {
          cols = { name: at(/^local highway authority$/i), overall: at(/^overall rating/i), condition: at(/^condition scorecard/i), spend: at(/^spend scorecard/i), best: at(/^best practice scorecard/i) };
        }
        return;
      }
      const name = withoutNotes(v[cols.name] ?? '');
      if (!name) return;
      const rating = withoutNotes(v[cols.overall] ?? '').toLowerCase();
      if (rating !== 'green' && rating !== 'amber' && rating !== 'red') throw new Error(`Unrecognised rating "${v[cols.overall]}" for ${name}`);
      const part = (i: number) => (i > 0 && withoutNotes(v[i] ?? '') ? withoutNotes(v[i]) : null);
      rated.push({ name, rating, condition: part(cols.condition), spend: part(cols.spend), bestPractice: part(cols.best) });
    });
  }
  if (rated.length < 140) throw new Error(`Only ${rated.length} highway authorities in the ratings table`);
  const counts = { green: 0, amber: 0, red: 0 };
  for (const r of rated) counts[r.rating]++;

  // Who looks after each district's roads: its county council, or the council itself.
  const { lookup, counties } = await countyOfDistrict();
  const byName = new Map(rated.map((r) => [sameName(r.name), r]));
  const used = new Set<Row>();
  const names = new Map<string, string>(); // highway authority's code -> full name
  const councils: Record<string, RoadRating> = {};
  const missing: string[] = [];
  for (const c of loadCouncils()) {
    const county = /^E07/.test(c.code) ? counties.get(c.code) : undefined;
    if (/^E07/.test(c.code) && !county) {
      missing.push(`${c.name} (no county in ${lookup})`);
      continue;
    }
    const authority = county ?? { code: c.code, name: c.name };
    const row = byName.get(sameName(authority.name));
    if (!row) {
      missing.push(c.name);
      continue;
    }
    used.add(row);
    if (!names.has(authority.code)) names.set(authority.code, (await fullName(authority.name)) ?? (county ? `${county.name} County Council` : c.name));
    councils[c.code] = [row.rating, names.get(authority.code)!, row.condition, row.spend, row.bestPractice];
  }
  const unplaced = rated.filter((r) => !used.has(r) && !/transport for london/i.test(r.name)).map((r) => r.name);
  const n = Object.keys(councils).length;
  if (n < 280) throw new Error(`Only ${n} councils could be given a rating (not found: ${missing.slice(0, 10).join(', ')})`);

  writeJson('data/councils/roads.json', { published, url, counts, councils } satisfies RoadsFile);
  return (
    `${n} councils from ${rated.length} highway authorities rated in ${published} (${counts.green} green, ${counts.amber} amber, ${counts.red} red)` +
    (missing.length ? `; no rating for ${missing.join(', ')}` : '') +
    (unplaced.length ? `; not matched to a council: ${unplaced.join(', ')}` : '')
  );
});
