// Build-time view of every storm overflow in England, from the water companies' live feeds.
// The browser gets them in three shapes: a few totals and coarse "cells" inside the page for
// the zoomed-out map, and one small file per map tile for the pins themselves.
import { loadConfig, readJson } from '../../pipeline/lib/io.ts';
import type { CompanyOverflows } from '../../pipeline/fetch-overflows-all.ts';
import type { OverflowState } from '../../pipeline/fetch-overflows.ts';
import { DAY } from '../../pipeline/lib/time.ts';
import { describeMarker, tidyName } from './rivers.ts';
import type { MarkerState } from './rivers.ts';
import { sourceState } from './sources.ts';
import type { SourceState } from './sources.ts';
import { tileKey } from './area-data.ts';
import type { OverflowRow, OverflowCell } from './area-data.ts';

const CELL_LAT = 0.1; // about 11 km
const CELL_LON = 0.2; // about 13 km

export interface OverflowCompanyInfo {
  id: string;
  name: string;
  contact: string;
  ok: boolean; // false = its feed is missing or stale, so its overflows are left off
  count: number;
  source: SourceState;
}

function build(now: number) {
  const config = loadConfig();
  const names = new Map(readJson<[string, string][]>('data/overflows/names.json', []));
  // Overflows on a river that has its own page link to it.
  const riverOf = new Map<string, number>();
  config.catchments.forEach((c, i) => {
    for (const o of readJson<OverflowState | null>(`data/rivers/${c.id}/overflows.json`, null)?.overflows ?? []) riverOf.set(o.id, i);
  });

  const companies: OverflowCompanyInfo[] = [];
  const tiles = new Map<string, OverflowRow[]>();
  const cells = new Map<string, { lat: number; lon: number; n: number; spilling: number; recent: number }>();
  const totals: Record<MarkerState, number> = { spilling: 0, recent: 0, quiet: 0, offline: 0 };
  let oldestSnapshot: number | null = null;

  config.overflowCompanies.forEach((company, index) => {
    const source = sourceState('overflows-all', company.id, now);
    const file = source.ok ? readJson<CompanyOverflows | null>(`data/overflows/${company.id}.json`, null) : null;
    companies.push({ id: company.id, name: company.name, contact: company.contactUrl, ok: Boolean(file), count: file?.overflows.length ?? 0, source });
    if (!file) return;
    oldestSnapshot = Math.min(oldestSnapshot ?? Infinity, file.snapshotAt);
    const weekStart = file.snapshotAt - 7 * DAY;
    for (const o of file.overflows) {
      // "Recent" comes straight from the feed's latest spill, so it needs no history of our own.
      const lastEnd = o.s === 1 ? null : o.ee;
      const spilledThisWeek = o.es !== null && (lastEnd ?? o.es) >= weekStart;
      const state: MarkerState = o.s === 1 ? 'spilling' : o.s === -1 ? 'offline' : spilledThisWeek ? 'recent' : 'quiet';
      const known = names.get(o.id);
      const name = known ? tidyName(known) : o.w ? `Overflow into ${tidyName(o.w)}` : `Overflow ${o.id}`;
      const text = describeMarker({ id: o.id, name, watercourse: o.w, lat: o.lat, lon: o.lon, state, since: o.ss, lastStart: o.es, lastEnd });
      totals[state]++;

      const key = tileKey(o.lat, o.lon);
      if (!tiles.has(key)) tiles.set(key, []);
      tiles.get(key)!.push([o.id, o.lat, o.lon, state, name, o.w ? tidyName(o.w) : '', text, index, riverOf.get(o.id) ?? -1]);

      const cellKey = `${Math.floor(o.lat / CELL_LAT)}_${Math.floor(o.lon / CELL_LON)}`;
      const cell = cells.get(cellKey) ?? { lat: 0, lon: 0, n: 0, spilling: 0, recent: 0 };
      cell.lat += o.lat;
      cell.lon += o.lon;
      cell.n++;
      if (state === 'spilling') cell.spilling++;
      if (state === 'recent') cell.recent++;
      cells.set(cellKey, cell);
    }
  });

  const round = (v: number) => Math.round(v * 1e3) / 1e3;
  return {
    companies,
    totals,
    total: totals.spilling + totals.recent + totals.quiet + totals.offline,
    oldestSnapshot: oldestSnapshot as number | null,
    tiles,
    // Each cell sits at the middle of its own overflows, so bubbles land on towns, not grid lines.
    cells: [...cells.values()].map((c): OverflowCell => [round(c.lat / c.n), round(c.lon / c.n), c.n, c.spilling, c.recent]),
  };
}

let cached: ReturnType<typeof build> | undefined;
/** Worked out once per build and shared by every page and data file. */
export const allOverflows = (now = Date.now()) => (cached ??= build(now));
