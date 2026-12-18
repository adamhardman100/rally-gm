// Daily: the open petitions to Parliament with the most signatures, and which of them are
// most signed in each constituency, from the petitions site's own data.
//
// We take the 200 most signed open petitions. Only around 75 have passed 10,000 signatures
// at any one time, but going further down the list lets a local petition (a hospital, a
// bus route) show up in the places where most of its signatures are, even when its total
// is small. Each petition is fetched one at a time with a short pause, to be polite.
import { getJson } from './lib/http.ts';
import { getText } from './lib/web.ts';
import { csvRecords } from './lib/csv.ts';
import { writeJson, runJob } from './lib/io.ts';
import { londonDate } from './lib/time.ts';

export interface PetitionFile {
  asAt: string; // ISO time of the fetch
  petitions: PetitionRow[];
  // Keyed by constituency name exactly as Parliament writes it: its top 5 petitions by signatures there.
  constituencies: Record<string, [petition: number /* index into petitions */, signatures: number][]>;
}
export type PetitionRow = [id: number, title: string /* action text */, signatures: number, opened: string /* "2026-11-02" */, responded: 0 | 1, debated: 0 | 1 /* debate held or scheduled */];

interface Petition {
  data: {
    id: number;
    attributes: {
      action: string;
      state: string;
      signature_count: number;
      opened_at: string | null;
      government_response: { responded_on: string } | null;
      scheduled_debate_date: string | null;
      debate_outcome_at: string | null;
      debate: { debated_on: string | null } | null;
      signatures_by_constituency: { name: string; ons_code: string; signature_count: number }[] | null;
    };
  };
}

const SITE = 'https://petition.parliament.uk';
const TOP = 200;
const PER_PLACE = 5;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

await runJob('parliament-petitions/all', async () => {
  const asAt = new Date().toISOString();

  // One small file lists every open petition with its signature count, so we can pick the
  // most signed ourselves rather than trusting the order of the paged list.
  const open = csvRecords(await getText(`${SITE}/petitions.csv?state=open`), ['URL', 'State', 'Signatures Count'])
    .filter((r) => r['State'] === 'open')
    .map((r) => ({ id: Number(/\/petitions\/(\d+)$/.exec(r['URL'])?.[1]), signatures: Number(r['Signatures Count']) }));
  if (open.some((p) => !p.id || !Number.isFinite(p.signatures))) throw new Error('The open petitions list has changed shape');
  // The site closes every petition when Parliament is dissolved, so an empty list is possible
  // around an election, but a near-empty one at any other time means something is wrong.
  if (open.length < 20) throw new Error(`Only ${open.length} open petitions listed`);
  open.sort((a, b) => b.signatures - a.signatures);

  const petitions: PetitionRow[] = [];
  const byPlace = new Map<string, [number, number][]>();
  const codes = new Map<string, string>(); // constituency name -> ONS code
  for (const { id } of open.slice(0, TOP)) {
    if (petitions.length) await pause(400);
    const { data } = await getJson<Petition>(`${SITE}/petitions/${id}.json`);
    const a = data.attributes;
    if (data.id !== id || typeof a.action !== 'string' || !Number.isInteger(a.signature_count) || !a.opened_at) {
      throw new Error(`Petition ${id} has changed shape`);
    }
    const places = a.signatures_by_constituency ?? [];
    const local = places.reduce((t, c) => t + c.signature_count, 0);
    // Signatures by constituency are the UK signatures with a postcode, so never more than the total.
    if (local > a.signature_count) throw new Error(`Petition ${id} has more signatures by constituency (${local}) than in all (${a.signature_count})`);

    const responded = a.government_response?.responded_on ? 1 : 0;
    // Held, or scheduled and not since called off.
    const debated = a.debate?.debated_on || (a.scheduled_debate_date && !a.debate_outcome_at) ? 1 : 0;
    const index = petitions.length;
    petitions.push([id, a.action.trim(), a.signature_count, londonDate(Date.parse(a.opened_at)), responded, debated]);

    for (const c of places) {
      if (codes.has(c.name) && codes.get(c.name) !== c.ons_code) throw new Error(`Constituency "${c.name}" has two codes`);
      codes.set(c.name, c.ons_code);
      if (c.signature_count <= 0) continue;
      const list = byPlace.get(c.name) ?? [];
      list.push([index, c.signature_count]);
      byPlace.set(c.name, list);
    }
  }

  // There are 650 constituencies, 543 of them in England. Any other count means the
  // boundaries have changed or the data has, and either needs a person to look.
  const england = [...codes.values()].filter((c) => c.startsWith('E14')).length;
  if (codes.size !== 650 || england !== 543 || new Set(codes.values()).size !== 650) {
    throw new Error(`Expected 650 constituencies (543 in England), found ${codes.size} (${england} in England)`);
  }

  // Each place's most signed petitions; ties go to the one with more signatures overall.
  const constituencies: PetitionFile['constituencies'] = {};
  for (const name of [...byPlace.keys()].sort((x, y) => x.localeCompare(y))) {
    constituencies[name] = byPlace
      .get(name)!
      .sort((x, y) => y[1] - x[1] || petitions[y[0]][2] - petitions[x[0]][2])
      .slice(0, PER_PLACE);
  }

  // One petition per line, then one constituency per line, so the daily change reads well in git.
  const places = Object.entries(constituencies).map(([name, top]) => `${JSON.stringify(name)}:${JSON.stringify(top)}`);
  writeJson('data/people/petitions.json', petitions, true, `{"asAt":${JSON.stringify(asAt)},\n"petitions":`, `,\n"constituencies":{\n${places.join(',\n')}\n}}`);
  const last = petitions.reduce((m, p) => Math.min(m, p[2]), Infinity);
  return `${petitions.length} of ${open.length} open petitions (down to ${last.toLocaleString('en-GB')} signatures), ${Object.keys(constituencies).length} constituencies`;
});
