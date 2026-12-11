// Build-time summaries of council fly-tipping figures.
import { loadConfig, readJson } from '../../pipeline/lib/io.ts';
import { loadCouncils } from '../../pipeline/lib/councils.ts';
import type { FlytipData, FlytipYear } from '../../pipeline/import-flytipping.ts';
import { sourceState } from './sources.ts';

export const CHART_YEARS = 5;

/** A council as the site shows it. `branch` marks the councils where members organise first. */
export interface CouncilInfo {
  id: string;
  name: string;
  onsCode: string;
  fixMyStreet: string; // where to report a problem
  branch: boolean;
}

let cached: CouncilInfo[] | undefined;
/** Every council in England, by name. */
export function councils(): CouncilInfo[] {
  if (cached) return cached;
  const branch = new Map(loadConfig().boroughs.map((b) => [b.onsCode, b]));
  cached = loadCouncils().map((c) => {
    const b = branch.get(c.code);
    return {
      id: c.id,
      name: c.name,
      onsCode: c.code,
      // FixMyStreet has a page per council, but only the ones we have checked are linked directly.
      fixMyStreet: b ? `https://www.fixmystreet.com/reports/${b.fixMyStreetSlug}` : 'https://www.fixmystreet.com/',
      branch: Boolean(b),
    };
  });
  return cached;
}

export interface BoroughStreets {
  borough: CouncilInfo;
  years: FlytipYear[]; // last CHART_YEARS, oldest first
  latest: FlytipYear;
  previous: FlytipYear | null;
  changePct: number | null; // incidents, latest year against the year before
  basisChanged: boolean; // the council changed how it counts within the years shown
  incidentsPerPenalty: number | null;
}

const pctChange = (now: number | null | undefined, before: number | null | undefined) =>
  now == null || before == null || before === 0 ? null : Math.round(((now - before) / before) * 100);

/** "2024-25" -> "2024 to 2025" */
export const yearName = (y: string) => `${y.slice(0, 4)} to 20${y.slice(5)}`;

let once: ReturnType<typeof summariseStreets> | undefined;
/** The same summary for every page in one build, so 296 council pages don't each redo it. */
export const streetsOnce = () => (once ??= summariseStreets(Date.now()));

export function summariseStreets(now: number) {
  const source = sourceState('defra-flytipping', null, now);
  const data = readJson<FlytipData | null>('data/streets/flytipping.json', null);
  if (!source.ok || !data) return { source, boroughs: null, latestYear: null, total: null, branchTotal: null };

  const boroughs: BoroughStreets[] = [];
  for (const borough of councils()) {
    const all = data.boroughs[borough.id];
    if (!all?.length) continue;
    const years = all.slice(-CHART_YEARS);
    const latest = years.at(-1)!;
    const previous = years.at(-2) ?? null;
    boroughs.push({
      borough,
      years,
      latest,
      previous,
      changePct: pctChange(latest.incidents, previous?.incidents),
      basisChanged: new Set(years.map((y) => y.reportingBasis).filter(Boolean)).size > 1,
      incidentsPerPenalty:
        latest.incidents && latest.fixedPenalties ? Math.round(latest.incidents / latest.fixedPenalties) : null,
    });
  }
  if (boroughs.length === 0) return { source, boroughs: null, latestYear: null, total: null, branchTotal: null };

  // Totals only add up councils that gave a figure for the latest year, and say how many that was.
  const latestYear = boroughs.map((b) => b.latest.year).sort().at(-1)!;
  const totalOf = (list: BoroughStreets[]) => {
    const current = list.filter((b) => b.latest.year === latestYear);
    const sum = (pick: (y: FlytipYear) => number | null) => {
      const values = current.map((b) => pick(b.latest)).filter((v): v is number => v !== null);
      return values.length ? values.reduce((s, v) => s + v, 0) : null;
    };
    return {
      councils: current.filter((b) => b.latest.incidents !== null).length,
      of: list.length,
      incidents: sum((y) => y.incidents),
      fixedPenalties: sum((y) => y.fixedPenalties),
      prosecutions: sum((y) => y.prosecutions),
    };
  };
  return { source, boroughs, latestYear, total: totalOf(boroughs), branchTotal: totalOf(boroughs.filter((b) => b.borough.branch)) };
}
