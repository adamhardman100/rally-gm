// Monthly check (new data once a year): Defra's fly-tipping incidents and enforcement
// actions for every council in England. The gov.uk page always links the latest spreadsheet,
// so a new release is picked up without any change here.
import { getJson, getBytes } from './lib/http.ts';
import { writeFileSync } from 'node:fs';
import { loadConfig, path, runJob } from './lib/io.ts';
import { readOdsSheet } from './lib/ods.ts';
import { loadCouncils } from './lib/councils.ts';

const KEEP_YEARS = 6; // five to chart, plus one for the change on the first

export interface FlytipYear {
  year: string; // financial year, e.g. "2024-25"
  incidents: number | null;
  highwayIncidents: number | null;
  per1000People: number | null;
  clearanceCost: number | null; // £; not reported in every year
  actions: number | null; // all enforcement actions
  fixedPenalties: number | null;
  prosecutions: number | null;
  courtFines: number | null; // £
  reportingBasis: string | null;
}
export interface FlytipData {
  release: string;
  boroughs: Record<string, FlytipYear[]>; // keyed by council id, oldest year first
}

interface Attachment { title?: string; url?: string }

/** Finds the header row and returns a lookup from our field names to column numbers. */
function columns(rows: string[][], wanted: Record<string, RegExp>) {
  const headerAt = rows.findIndex((r) => r[0]?.trim().toLowerCase() === 'year');
  if (headerAt < 0) throw new Error('Header row not found');
  const col: Record<string, number> = {};
  rows[headerAt].forEach((text, i) => {
    for (const [key, re] of Object.entries(wanted)) if (!(key in col) && re.test(text.trim())) col[key] = i;
  });
  const missing = Object.keys(wanted).filter((k) => !(k in col));
  if (missing.length) throw new Error(`Columns not found: ${missing.join(', ')}`);
  return { col, body: rows.slice(headerAt + 1) };
}

// Defra writes ":" where a council gave no figure. That must stay "no data", never zero.
const num = (v: string | undefined) => (v === undefined || v === '' || v === ':' || !Number.isFinite(Number(v)) ? null : Number(v));

await runJob('defra-flytipping/all', async () => {
  const config = loadConfig();
  const page = await getJson<{ details: { attachments?: Attachment[] } }>(config.streets.flytippingContentApi);
  const file = (page.details.attachments ?? []).find((a) => /reported by LAs/i.test(a.title ?? '') && /\.ods$/i.test(a.url ?? ''));
  if (!file?.url || !file.title) throw new Error('Council-level spreadsheet not found on the gov.uk page');
  const ods = await getBytes(file.url);

  const inc = columns(readOdsSheet(ods, 'LA_incidents'), {
    code: /^ONS Code$/i,
    incidents: /^Total Incidents$/i,
    highway: /^Highway Incidents$/i,
    cost: /^Total Incidents Clearance Costs/i,
    per1000: /^Incidents per 1,000 people$/i,
    basis: /^Reporting basis$/i,
  });
  const act = columns(readOdsSheet(ods, 'LA_actions'), {
    code: /^ONS Code$/i,
    actions: /^Total Actions$/i,
    fpn: /^Total Fixed Penalty Notice Actions$/i,
    prosecutions: /^Prosecution Actions$/i,
    fines: /^Total fines/i,
  });

  const actionsByKey = new Map(act.body.map((r) => [`${r[0]}|${r[act.col.code]}`, r]));
  const councils = loadCouncils();
  if (councils.length === 0) throw new Error('Council list missing. Run npm run fetch:councils first.');
  const rowsByCode = new Map<string, string[][]>();
  for (const r of inc.body) {
    if (!/^\d{4}-\d{2}$/.test(r[0] ?? '')) continue;
    const code = r[inc.col.code];
    if (!rowsByCode.has(code)) rowsByCode.set(code, []);
    rowsByCode.get(code)!.push(r);
  }
  const boroughs: FlytipData['boroughs'] = {};
  const absent: string[] = [];
  for (const b of councils) {
    const years = (rowsByCode.get(b.code) ?? [])
      .map((r): FlytipYear => {
        const a = actionsByKey.get(`${r[0]}|${b.code}`);
        const per1000 = num(r[inc.col.per1000]);
        return {
          year: r[0],
          incidents: num(r[inc.col.incidents]),
          highwayIncidents: num(r[inc.col.highway]),
          per1000People: per1000 === null ? null : Math.round(per1000 * 10) / 10,
          clearanceCost: num(r[inc.col.cost]),
          actions: num(a?.[act.col.actions]),
          fixedPenalties: num(a?.[act.col.fpn]),
          prosecutions: num(a?.[act.col.prosecutions]),
          courtFines: num(a?.[act.col.fines]),
          reportingBasis: r[inc.col.basis] && r[inc.col.basis] !== ':' ? r[inc.col.basis] : null,
        };
      })
      .sort((x, y) => x.year.localeCompare(y.year))
      .slice(-KEEP_YEARS);
    if (years.length === 0) absent.push(b.name);
    else boroughs[b.id] = years;
  }
  // A few councils can be missing after a boundary change; most being missing means the sheet changed.
  if (absent.length > councils.length * 0.1) throw new Error(`No rows for ${absent.length} of ${councils.length} councils, e.g. ${absent.slice(0, 5).join(', ')}`);
  for (const b of config.boroughs) if (!boroughs[b.id]) throw new Error(`No rows for ${b.name} (${b.onsCode})`);

  const lines = Object.entries(boroughs).map(([id, years]) => `${JSON.stringify(id)}:${JSON.stringify(years)}`);
  writeFileSync(path('data/streets/flytipping.json'), `{"release":${JSON.stringify(file.title)},"boroughs":{\n${lines.join(',\n')}\n}}\n`);
  const latest = Object.values(boroughs).map((y) => y.at(-1)!.year).sort().at(-1);
  return `${lines.length} of ${councils.length} councils, latest year ${latest}${absent.length ? `; no rows for ${absent.join(', ')}` : ''}`;
});
