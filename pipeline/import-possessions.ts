// Weekly check, published quarterly: how many landlords take tenants to court to get their
// home back, in each council area. From the Ministry of Justice's mortgage and landlord
// possession statistics, which count county court cases in England and Wales.
import { unzipSync } from 'fflate';
import { getBytes } from './lib/http.ts';
import { parseCsv } from './lib/csv.ts';
import { readJson, writeJson, runJob } from './lib/io.ts';
import { findLinks, firstLink } from './lib/web.ts';
import { loadCouncils } from './lib/councils.ts';

/** Landlord possession figures over the latest four quarters. */
export type Possessions = [
  claims: number, // all landlord claims: social, private and accelerated
  change: number | null, // % on the four quarters before
  privateClaims: number, // private landlords using the standard procedure
  socialClaims: number, // councils and housing associations
  accelerated: number, // the section 21 "no fault" route, which needs no hearing
  repossessions: number, // homes taken back by county court bailiffs, all landlord types
  ratePerThousand: number | null, // claims per 1,000 rented households, if MoJ gives it; else null
];
export interface PossessionFile {
  quarter: string; // first month of the latest quarter: "2026-07" means July to September 2026
  url: string;
  england: Possessions;
  councils: Record<string, Possessions>; // by ONS council code
}

const COLLECTION = 'https://www.gov.uk/government/collections/mortgage-and-landlord-possession-statistics';
const OUT = 'data/councils/possessions.json';
const QUARTER_NAMES: Record<string, number> = { 'january-to-march': 1, 'april-to-june': 2, 'july-to-september': 3, 'october-to-december': 4 };
// Every kind of case MoJ counts. A new kind (for example after the Renters' Rights Act) must
// be looked at by a person before we count it, so an unknown one stops the import.
const LANDLORD = ['Social_Landlord', 'Private_Landlord', 'Accelerated_Landlord'];
const KNOWN_TYPES = new Set([...LANDLORD, 'Mortgage', 'Other']);
// Barnsley and Sheffield got new codes after a small boundary change in 2025. The site
// still uses the 2024 codes, so count the new ones under the old.
const RECODED: Record<string, string> = { E08000038: 'E08000016', E08000039: 'E08000019' };
const isEnglishCouncil = (code: string) => /^E0[6-9]\d{6}$/.test(code);

await runJob('moj-possessions/all', async () => {
  // The collection lists every quarter's release. Take the newest by its name, not page order.
  const releases = await findLinks(COLLECTION, /\/government\/statistics\/mortgage-and-landlord-possession-statistics-[a-z]+-to-[a-z]+-20\d\d$/i);
  const dated = releases.flatMap((url) => {
    const m = /statistics-([a-z]+-to-[a-z]+)-(20\d\d)$/i.exec(url)!;
    const q = QUARTER_NAMES[m[1].toLowerCase()];
    return q ? [{ url, index: Number(m[2]) * 4 + q - 1 }] : [];
  });
  const release = dated.sort((a, b) => b.index - a.index)[0];
  if (!release) throw new Error('Could not find the latest possession statistics release');
  const url = await firstLink(release.url, /assets\.publishing\.service\.gov\.uk\/media\/[^/]+\/[^/]+\.zip$/i, 'the possession CSVs zip');
  const previous = readJson<PossessionFile | null>(OUT, null);
  if (previous?.url === url) return `No newer file than ${previous.quarter}`;

  const files = unzipSync(await getBytes(url, 300_000));
  const csvName = Object.keys(files).find((n) => /(^|\/)LA[ _]?CSV\.csv$/i.test(n)) ?? Object.keys(files).find((n) => /local.?authority.*\.csv$/i.test(n));
  if (!csvName) throw new Error(`No local authority CSV in the zip (found ${Object.keys(files).join(', ')})`);
  const text = new TextDecoder('utf-8').decode(files[csvName]);

  // One row per quarter, case type, stage and council since 2003: tens of megabytes. Keep
  // only claims and repossessions before parsing.
  const firstBreak = text.indexOf('\n');
  const kept = [text.slice(0, firstBreak)];
  for (let from = firstBreak + 1; from < text.length; ) {
    let to = text.indexOf('\n', from);
    if (to < 0) to = text.length;
    const line = text.slice(from, to);
    if (line.includes(',Claims,') || line.includes(',Repossessions,')) kept.push(line);
    from = to + 1;
  }
  const rows = parseCsv(kept.join('\n'));
  const head = rows[0].map((c) => c.trim().toLowerCase());
  const col = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`Possession CSV has no "${name}" column`);
    return i;
  };
  const [year, quarter, type, action, code, value] = ['year', 'quarter', 'possession_type', 'possession_action', 'la_code', 'value'].map(col);
  const quarterIndex = (r: string[]) => Number(r[year]) * 4 + Number(r[quarter].replace(/^Q/i, '')) - 1;

  const body = rows.slice(1).filter((r) => /^20\d\d$/.test(r[year]) && /^Q[1-4]$/i.test(r[quarter]));
  const newTypes = [...new Set(body.map((r) => r[type]))].filter((t) => !KNOWN_TYPES.has(t));
  if (newTypes.length) throw new Error(`MoJ has a new kind of possession case: ${newTypes.join(', ')}. Check how to count it.`);
  const latest = body.reduce((max, r) => Math.max(max, quarterIndex(r)), 0);
  if (latest < release.index) throw new Error(`The CSVs stop before the quarter the release is named for`);

  // Sums for the latest four quarters and the four before, by council.
  type Sums = { private: number; social: number; accelerated: number; repossessions: number; before: number };
  const blank = (): Sums => ({ private: 0, social: 0, accelerated: 0, repossessions: 0, before: 0 });
  const sums = new Map<string, Sums>();
  const seen = new Set<string>(); // councils in the file at all: one with no rows in a quarter had no cases
  for (const r of body) {
    const c = RECODED[r[code]] ?? r[code];
    if (!isEnglishCouncil(c)) continue;
    seen.add(c);
    const q = latest - quarterIndex(r);
    if (q > 7 || !LANDLORD.includes(r[type])) continue;
    const n = Number(r[value]);
    if (!Number.isFinite(n)) throw new Error(`Not a number: "${r[value]}" for ${c}`);
    const s = sums.get(c) ?? blank();
    if (r[action] === 'Claims' && q >= 4) s.before += n;
    else if (r[action] === 'Claims' && r[type] === 'Private_Landlord') s.private += n;
    else if (r[action] === 'Claims' && r[type] === 'Social_Landlord') s.social += n;
    else if (r[action] === 'Claims') s.accelerated += n;
    else if (r[action] === 'Repossessions' && q < 4) s.repossessions += n;
    sums.set(c, s);
  }

  // MoJ publishes claim rates (per 100,000 households of that tenure) only for one quarter,
  // separately for private and social landlords and leaving out accelerated claims, so there
  // is no published rate for this four-quarter total.
  const figures = (s: Sums): Possessions => {
    const claims = s.private + s.social + s.accelerated;
    return [claims, s.before > 0 ? +(((claims - s.before) / s.before) * 100).toFixed(1) : null, s.private, s.social, s.accelerated, s.repossessions, null];
  };
  const all = blank();
  const councils: Record<string, Possessions> = {};
  const missing: string[] = [];
  for (const council of loadCouncils()) {
    if (!seen.has(council.code)) {
      missing.push(`${council.name} (${council.code})`);
      continue;
    }
    const s = sums.get(council.code) ?? blank();
    for (const k of Object.keys(all) as (keyof Sums)[]) all[k] += s[k];
    councils[council.code] = figures(s);
  }
  const england = figures(all);
  const n = Object.keys(councils).length;
  if (n < 280) throw new Error(`Only ${n} councils have possession figures`);
  if (england[0] < 40_000 || england[0] > 300_000) throw new Error(`Implausible England landlord claims over a year: ${england[0]}`);
  if (england[5] < 5_000 || england[5] > 100_000) throw new Error(`Implausible England landlord repossessions over a year: ${england[5]}`);

  const y = Math.floor(latest / 4);
  const file: PossessionFile = { quarter: `${y}-${String((latest % 4) * 3 + 1).padStart(2, '0')}`, url, england, councils };
  writeJson(OUT, file);
  return `${n} councils for the year to Q${(latest % 4) + 1} ${y}, England ${england[0].toLocaleString('en-GB')} landlord claims (${england[1]}% on the year before)${missing.length ? `; no figures for ${missing.join(', ')}` : ''}`;
});
