// Weekly check, published monthly: how long people wait at each hospital trust in England.
//  - A&E: the share of people seen within four hours (the national target is 95%).
//  - Planned treatment: how many are waiting and how many have waited over 18 weeks.
import { unzipSync } from 'fflate';
import { getBytes, getJson } from './lib/http.ts';
import { parseCsv } from './lib/csv.ts';
import { readJson, writeJson, runJob } from './lib/io.ts';
import { firstLink, findLinks, geocode, getText, titleCase, monthOf } from './lib/web.ts';

export interface TrustPlace {
  code: string;
  name: string;
  lat: number;
  lon: number;
}
/** [attendances, seen within 4 hours %, waits of 12 hours or more for a bed] */
export type AeFigures = [attendances: number, within4: number, over12: number];
export interface AeFile {
  month: string; // "2026-11"
  url: string;
  england: AeFigures;
  trusts: Record<string, AeFigures>;
}
/** [people waiting, waiting within 18 weeks %, waiting over a year] */
export type WaitFigures = [waiting: number, within18: number, overYear: number];
export interface WaitFile {
  month: string;
  url: string;
  england: WaitFigures;
  trusts: Record<string, WaitFigures>;
}

const AE_HOME = 'https://www.england.nhs.uk/statistics/statistical-work-areas/ae-waiting-times-and-activity/';
const RTT_HOME = 'https://www.england.nhs.uk/statistics/statistical-work-areas/rtt-waiting-times/';
const num = (v: string | undefined) => Number((v ?? '').replace(/,/g, '')) || 0;
const pct = (part: number, whole: number) => +((part / whole) * 100).toFixed(1);
/** The newest financial-year page: the address ends "...-2026-27/". */
const yearOf = (link: string) => /(20\d\d-\d\d)\/?$/.exec(link)?.[1] ?? '';
const newestYear = (links: string[]) => links.sort((a, b) => yearOf(a).localeCompare(yearOf(b))).at(-1);

const aeOk = await runJob('nhs-ae/all', async () => {
  const year = newestYear(await findLinks(AE_HOME, /ae-attendances-and-emergency-admissions-20\d\d-\d\d\/?$/));
  if (!year) throw new Error('Could not find the latest A&E year page');
  const url = await firstLink(year, /\/[A-Za-z]+-20\d\d-CSV[^/]*\.csv$/i, 'the monthly A&E CSV');
  const previous = readJson<AeFile | null>('data/health/ae.json', null);

  const rows = parseCsv(await getText(url));
  const head = rows[0].map((c) => c.trim());
  const col = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`A&E file has no "${name}" column`);
    return i;
  };
  const code = col('Org Code');
  const name = col('Org name');
  const type1 = col('A&E attendances Type 1');
  const attended = head.map((c, i) => (c.startsWith('A&E attendances') ? i : -1)).filter((i) => i >= 0);
  const late = head.map((c, i) => (c.startsWith('Attendances over 4hrs') ? i : -1)).filter((i) => i >= 0);
  const over12 = col('Patients who have waited 12+ hrs from DTA to admission');
  const sum = (r: string[], cols: number[]) => cols.reduce((t, i) => t + num(r[i]), 0);
  const figures = (r: string[]): AeFigures => {
    const all = sum(r, attended);
    return [all, pct(all - sum(r, late), all), num(r[over12])];
  };

  const month = monthOf(rows[1][col('Period')]);
  const trusts: Record<string, AeFigures> = {};
  const names = new Map<string, string>();
  let england: AeFigures | null = null;
  for (const r of rows.slice(1)) {
    if (r[code] === 'TOTAL') england = figures(r);
    // Only trusts with a full, 24-hour emergency department ("Type 1").
    else if (num(r[type1]) > 0) {
      trusts[r[code]] = figures(r);
      names.set(r[code], titleCase(r[name]));
    }
  }
  if (!england) throw new Error('A&E file has no England total');
  if (names.size < 100) throw new Error(`Only ${names.size} trusts with an A&E`);
  if (england[1] < 40 || england[1] > 100) throw new Error(`Implausible England figure: ${england[1]}%`);

  // Where each trust is: its registered address from the NHS directory, usually its main hospital.
  const known = new Map(readJson<TrustPlace[]>('data/health/trusts.json', []).map((t) => [t.code, t]));
  const missing = [...names.keys()].filter((c) => !known.has(c));
  const postcodes = new Map<string, string>();
  for (const c of missing) {
    const org = await getJson<{ Organisation: { GeoLoc?: { Location?: { PostCode?: string } } } }>(`https://directory.spineservices.nhs.uk/ORD/2-0-0/organisations/${c}`);
    const pc = org.Organisation.GeoLoc?.Location?.PostCode;
    if (pc) postcodes.set(c, pc);
  }
  const at = await geocode([...postcodes.values()]);
  const places: TrustPlace[] = [];
  for (const [c, n] of names) {
    const old = known.get(c);
    const pos = old ? ([old.lat, old.lon] as const) : at.get(postcodes.get(c) ?? '');
    if (pos) places.push({ code: c, name: n, lat: pos[0], lon: pos[1] });
  }
  if (places.length < names.size * 0.9) throw new Error(`Only ${places.length} of ${names.size} trusts could be placed`);
  places.sort((a, b) => a.code.localeCompare(b.code));
  writeJson('data/health/trusts.json', places, true);
  writeJson('data/health/ae.json', { month, url, england, trusts } satisfies AeFile);
  return `${names.size} trusts for ${month}${previous?.month === month ? ' (no newer month)' : ''}, England ${england[1]}% within 4 hours`;
});

await runJob('nhs-rtt/all', async () => {
  const year = newestYear(await findLinks(RTT_HOME, /rtt-data-20\d\d-\d\d\/?$/));
  if (!year) throw new Error('Could not find the latest waiting-times year page');
  const url = await firstLink(year, /Full-CSV-data-file-[^/]*\.zip$/i, 'the monthly waiting-times file');
  const previous = readJson<WaitFile | null>('data/health/rtt.json', null);
  if (previous?.url === url) return `No newer month than ${previous.month}`;

  const files = unzipSync(await getBytes(url, 300_000));
  const csvName = Object.keys(files).find((n) => /\.csv$/i.test(n));
  if (!csvName) throw new Error('No CSV inside the waiting-times zip');
  const text = new TextDecoder('utf-8').decode(files[csvName]);

  // The file has a row per trust, commissioner and specialty. Keep only the "still waiting,
  // all specialties" rows before parsing, because the whole file is tens of megabytes.
  const firstBreak = text.indexOf('\n');
  const kept = [text.slice(0, firstBreak)];
  for (let from = firstBreak + 1; from < text.length; ) {
    let to = text.indexOf('\n', from);
    if (to < 0) to = text.length;
    const line = text.slice(from, to);
    if (line.includes(',Part_2,') && line.includes(',C_999,')) kept.push(line);
    from = to + 1;
  }
  const rows = parseCsv(kept.join('\n'));
  const head = rows[0].map((c) => c.trim());
  const col = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`Waiting-times file has no "${name}" column`);
    return i;
  };
  const code = col('Provider Org Code');
  const total = col('Total All'); // everyone waiting, including the few with no recorded start date
  const weeks: number[] = [];
  const within: number[] = [];
  const overYear: number[] = [];
  head.forEach((c, i) => {
    const m = /^Gt (\d+)(?: To \d+)? Weeks/.exec(c);
    if (!m) return;
    weeks.push(i);
    if (+m[1] < 18) within.push(i);
    if (+m[1] >= 52) overYear.push(i);
  });
  if (within.length !== 18 || overYear.length < 10) throw new Error('Waiting-times week columns have changed');

  type Sums = [waiting: number, dated: number, within: number, overYear: number];
  const sums = new Map<string, Sums>();
  const all: Sums = [0, 0, 0, 0];
  for (const r of rows.slice(1)) {
    const add = [num(r[total]), weeks.reduce((t, i) => t + num(r[i]), 0), within.reduce((t, i) => t + num(r[i]), 0), overYear.reduce((t, i) => t + num(r[i]), 0)];
    const s = sums.get(r[code]) ?? [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      s[i] += add[i];
      all[i] += add[i];
    }
    sums.set(r[code], s);
  }
  const figures = (s: Sums): WaitFigures => [s[0], pct(s[2], s[1]), s[3]];
  const trusts: Record<string, WaitFigures> = {};
  for (const [c, s] of sums) if (s[1] >= 1000) trusts[c] = figures(s);
  const england = figures(all);
  if (england[0] < 3_000_000 || england[1] < 30 || england[1] > 100) throw new Error(`Implausible England waiting list: ${england[0]}, ${england[1]}%`);
  const month = monthOf(rows[1][col('Period')]);
  writeJson('data/health/rtt.json', { month, url, england, trusts } satisfies WaitFile);
  return `${Object.keys(trusts).length} providers for ${month}, England ${england[0].toLocaleString('en-GB')} waiting, ${england[1]}% within 18 weeks`;
});
void aeOk;
