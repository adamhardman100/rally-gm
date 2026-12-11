// Build-time summaries of council fly-tipping figures.
import { loadConfig, readJson } from '../../pipeline/lib/io.ts';
import type { Borough } from '../../pipeline/lib/io.ts';
import type { FlytipData, FlytipYear } from '../../pipeline/import-flytipping.ts';
import { sourceState } from './sources.ts';

export const CHART_YEARS = 5;

export interface BoroughStreets {
  borough: Borough;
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

export function summariseStreets(now: number) {
  const source = sourceState('defra-flytipping', null, now);
  const data = readJson<FlytipData | null>('data/streets/flytipping.json', null);
  if (!source.ok || !data) return { source, boroughs: null, latestYear: null, total: null };

  const boroughs: BoroughStreets[] = [];
  for (const borough of loadConfig().boroughs) {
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
  if (boroughs.length === 0) return { source, boroughs: null, latestYear: null, total: null };

  // Only add boroughs together when they all report the same latest year.
  const latestYear = boroughs.map((b) => b.latest.year).sort().at(-1)!;
  const current = boroughs.filter((b) => b.latest.year === latestYear);
  const sum = (pick: (y: FlytipYear) => number | null) =>
    current.every((b) => pick(b.latest) !== null) && current.length === boroughs.length
      ? current.reduce((s, b) => s + (pick(b.latest) as number), 0)
      : null;
  return {
    source,
    boroughs,
    latestYear,
    total: { incidents: sum((y) => y.incidents), fixedPenalties: sum((y) => y.fixedPenalties), prosecutions: sum((y) => y.prosecutions) },
  };
}
