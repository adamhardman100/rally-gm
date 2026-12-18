// Monthly check, published yearly (final figures each July): every road collision in England
// in the latest five years in which someone was killed or seriously injured, from the police
// STATS19 reports the Department for Transport publishes.
//
// Serious injuries are counted the way DfT's own statistics count them: "adjusted". Some police
// forces record injuries in a way that finds more serious ones than others, so DfT gives each
// injured person outside those forces a probability (0 to 1) of having been seriously injured.
// Adding these up gives DfT's published "KSI (adjusted)" totals. So `serious`, `walking` and
// `cycling` can be fractions, and a collision recorded as "slight" by a force that does not use
// the injury-based system is kept with its small probability, so that totals for any area add up
// to DfT's. Deaths are not adjusted. To show only collisions where someone was most likely killed
// or seriously injured, keep rows where killed + serious is at least 0.5.
import { getBytes } from './lib/http.ts';
import { readJson, writeJson, runJob } from './lib/io.ts';
import { getText, linksIn } from './lib/web.ts';

export interface CollisionFile {
  years: [first: number, last: number];
  url: string; // the collisions file; the casualties file sits beside it with "casualty" for "collision"
  rows: CollisionRow[]; // one per collision in which someone was killed or seriously injured, England only
}
export type CollisionRow = [
  lat: number, // 4 decimal places, about 10 metres
  lon: number,
  year: number,
  month: number,
  killed: number,
  serious: number, // adjusted, to 2 decimal places
  walking: number, // of the killed or seriously injured, adjusted the same way
  cycling: number,
];

const HOME = 'https://www.gov.uk/government/statistical-data-sets/road-safety-open-data';
const OUT = 'data/roads/collisions.json';
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Splits a CSV file with no quoted fields into lines and gives a column lookup from its header. */
function table(bytes: Uint8Array, what: string, wanted: string[]) {
  const text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
  // The files have no quoted fields; if one appears, splitting on commas would misread it.
  if (text.includes('"')) throw new Error(`The ${what} file now has quoted fields`);
  const lines = text.split(/\r?\n/);
  const head = lines[0].split(',');
  const col = Object.fromEntries(
    wanted.map((name) => {
      const i = head.indexOf(name);
      if (i < 0) throw new Error(`The ${what} file has no "${name}" column`);
      return [name, i];
    }),
  );
  return { lines: lines.slice(1).filter((l) => l), col, width: head.length };
}

await runJob('dft-collisions/all', async () => {
  // The page lists each final year's files and, separately, the latest five years in one file.
  // Those five-year files keep the same address each year, so the newest single-year file tells
  // us which five years they cover.
  const page = await getText(HOME);
  const yearly = linksIn(page, HOME, /dft-road-casualty-statistics-collision-\d{4}\.csv$/i);
  const latest = Math.max(...yearly.map((u) => Number(/(\d{4})\.csv$/i.exec(u)![1])));
  if (!Number.isFinite(latest) || latest < 2025) throw new Error(`Could not find the latest year of final data on ${new URL(HOME).host}`);
  const [url] = linksIn(page, HOME, /dft-road-casualty-statistics-collision-last-5-years\.csv$/i);
  const [casualtyUrl] = linksIn(page, HOME, /dft-road-casualty-statistics-casualty-last-5-years\.csv$/i);
  if (!url || !casualtyUrl) throw new Error(`Could not find the last-5-years collision and casualty files on ${new URL(HOME).host}`);
  const years: [number, number] = [latest - 4, latest];

  const previous = readJson<CollisionFile | null>(OUT, null);
  if (previous?.url === url && previous.years[1] === latest) return `No newer year than ${latest}`;

  // Casualties first: add up, for each collision, the people killed and (adjusted) seriously
  // injured, and how many of those were walking or cycling.
  const cas = table(await getBytes(casualtyUrl, 600_000), 'casualty', [
    'collision_index',
    'collision_year',
    'casualty_class',
    'casualty_severity',
    'casualty_type',
    'casualty_adjusted_severity_serious',
  ]);
  if (cas.lines.length < 400_000) throw new Error(`Only ${cas.lines.length} casualties in five years`);
  const tally = new Map<string, [killed: number, serious: number, walking: number, cycling: number]>();
  for (const line of cas.lines) {
    const r = line.split(',');
    if (r.length !== cas.width) throw new Error(`A casualty row has ${r.length} fields, not ${cas.width}`);
    const killed = r[cas.col['casualty_severity']] === '1' ? 1 : 0;
    // Deaths have no adjustment; everyone else has a probability of having been seriously injured.
    const adjusted = killed ? 0 : Number(r[cas.col['casualty_adjusted_severity_serious']]);
    if (!(adjusted >= 0 && adjusted <= 1)) throw new Error(`Unexpected adjusted severity "${r[cas.col['casualty_adjusted_severity_serious']]}"`);
    const ksi = killed + adjusted;
    if (!ksi) continue;
    const t = tally.get(r[cas.col['collision_index']]) ?? [0, 0, 0, 0];
    t[0] += killed;
    t[1] += adjusted;
    if (r[cas.col['casualty_class']] === '3') t[2] += ksi; // a pedestrian
    if (r[cas.col['casualty_type']] === '1') t[3] += ksi; // a pedal cyclist
    tally.set(r[cas.col['collision_index']], t);
  }

  // Then the collisions: where and when, for those in England with someone killed or seriously injured.
  const col = table(await getBytes(url, 600_000), 'collision', [
    'collision_index',
    'collision_year',
    'latitude',
    'longitude',
    'date',
    'local_authority_ons_district',
  ]);
  if (col.lines.length < 400_000) throw new Error(`Only ${col.lines.length} collisions in five years`);
  const rows: CollisionRow[] = [];
  const perYear = new Map<number, [killed: number, serious: number]>();
  let unplaced = 0;
  let found = 0;
  for (const line of col.lines) {
    const r = line.split(',');
    if (r.length !== col.width) throw new Error(`A collision row has ${r.length} fields, not ${col.width}`);
    const year = Number(r[col.col['collision_year']]);
    if (year < years[0] || year > years[1]) throw new Error(`The five-year file has a collision in ${year}, outside ${years[0]} to ${years[1]}`);
    const t = tally.get(r[col.col['collision_index']]);
    if (!t) continue;
    found++;
    if (!r[col.col['local_authority_ons_district']].startsWith('E')) continue; // Wales and Scotland
    const sums = perYear.get(year) ?? [0, 0];
    sums[0] += t[0];
    sums[1] += t[1];
    perYear.set(year, sums);
    const serious = round2(t[1]);
    if (!t[0] && !serious) continue; // a probability under 0.005 of a serious injury
    const lat = Number(r[col.col['latitude']]);
    const lon = Number(r[col.col['longitude']]);
    // England lies within roughly 49.8 to 55.9 north and 6.5 west to 1.8 east.
    if (!r[col.col['latitude']] || !(lat > 49.8 && lat < 55.9 && lon > -6.5 && lon < 1.8)) {
      unplaced++;
      continue;
    }
    const month = Number(/^\d\d\/(\d\d)\/\d{4}$/.exec(r[col.col['date']])?.[1]);
    if (!(month >= 1 && month <= 12)) throw new Error(`Unrecognised collision date "${r[col.col['date']]}"`);
    rows.push([+lat.toFixed(4), +lon.toFixed(4), year, month, t[0], serious, round2(t[2]), round2(t[3])]);
  }
  if (found < tally.size * 0.99) throw new Error(`Only ${found} of ${tally.size} collisions with casualties were found in the collisions file`);
  if (unplaced > rows.length * 0.01) throw new Error(`${unplaced} collisions in England have no usable location`);

  // DfT reports roughly 1,300 to 1,500 deaths and 23,000 to 27,000 killed or seriously injured a
  // year in England. Anything far outside that means the files have changed.
  const summary: string[] = [];
  for (let y = years[0]; y <= years[1]; y++) {
    const [killed, serious] = perYear.get(y) ?? [0, 0];
    if (killed < 900 || killed > 2200 || killed + serious < 17_000 || killed + serious > 35_000) {
      throw new Error(`Implausible England figures for ${y}: ${killed} killed, ${Math.round(killed + serious)} killed or seriously injured`);
    }
    summary.push(`${y} ${killed}/${Math.round(killed + serious).toLocaleString('en-GB')}`);
  }
  if (previous && rows.length < previous.rows.length * 0.7) throw new Error(`Collision count fell from ${previous.rows.length} to ${rows.length}`);

  rows.sort((a, b) => a[2] - b[2] || a[3] - b[3] || a[0] - b[0] || a[1] - b[1]);
  const head = JSON.stringify({ years, url });
  writeJson(OUT, rows, true, head.slice(0, -1) + ',"rows":', '}');
  return `${rows.length} collisions in England, ${years[0]} to ${years[1]} (killed/KSI adjusted: ${summary.join(', ')}; ${unplaced} without a location)`;
});
