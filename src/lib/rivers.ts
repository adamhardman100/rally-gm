// Build-time summaries for a river catchment. Reads the committed data files and
// returns null for anything whose source is missing or stale, so pages show
// "data unavailable" rather than a wrong number.
import { readJson } from '../../pipeline/lib/io.ts';
import type { Catchment } from '../../pipeline/lib/io.ts';
import { hoursWithin } from '../../pipeline/lib/events.ts';
import type { SpillEvent } from '../../pipeline/lib/events.ts';
import { addDays, londonDate, londonDayStart, formatDateTime, DAY } from '../../pipeline/lib/time.ts';
import type { OverflowState } from '../../pipeline/fetch-overflows.ts';
import type { RainDay } from '../../pipeline/fetch-rainfall.ts';
import type { AnnualReturn } from '../../pipeline/import-annual.ts';
import { sourceState } from './sources.ts';

export const CHART_DAYS = 14;

export type MarkerState = 'spilling' | 'recent' | 'quiet' | 'offline';
export interface Marker {
  id: string;
  name: string;
  watercourse: string | null;
  lat: number;
  lon: number;
  state: MarkerState;
  since: number | null; // when the current status began
  lastStart: number | null;
  lastEnd: number | null;
}

/** One sentence on an overflow's status, for map popups. */
export function describeMarker(m: Marker): string {
  const last =
    m.lastStart === null
      ? 'No spill on record.'
      : m.lastEnd === null
        ? `Started ${formatDateTime(m.lastStart)}.`
        : `Last spill: ${formatDateTime(m.lastStart)} to ${formatDateTime(m.lastEnd)}.`;
  if (m.state === 'spilling') return `Spilling now. ${last}`;
  if (m.state === 'offline') return `Monitor offline${m.since ? ` since ${formatDateTime(m.since)}` : ''}. ${last}`;
  return `Not spilling. ${last}`;
}

/** Compact rows sent to the browser: [lat, lon, state, name, watercourse, status text]. */
export type MarkerRow = [number, number, MarkerState, string, string, string];
export const markerRows = (markers: Marker[]): MarkerRow[] =>
  markers.map((m) => [m.lat, m.lon, m.state, m.name, m.watercourse ?? '', describeMarker(m)]);

export function summariseRiver(c: Catchment, now: number) {
  const liveSrc = sourceState('overflows-live', c.id, now);
  const rainSrc = sourceState('ea-rainfall', c.id, now);
  const annualSrc = sourceState('ea-edm-annual', c.id, now);

  const state = readJson<OverflowState | null>(`data/rivers/${c.id}/overflows.json`, null);
  const events = readJson<SpillEvent[]>(`data/rivers/${c.id}/events.json`, []);
  const rain = readJson<RainDay[]>(`data/rivers/${c.id}/rainfall.json`, []);
  const annualFile = readJson<AnnualReturn | null>(`data/rivers/${c.id}/annual.json`, null);
  const siteNames = new Map((annualFile?.overflows ?? []).map((o) => [o.id, tidyName(o.site)]));

  let live = null;
  if (liveSrc.ok && state) {
    const asOf = state.snapshotAt;
    const weekStart = asOf - 7 * DAY;
    const inWeek = events.filter((e) => hoursWithin(e, weekStart, asOf, asOf) > 0);
    const latest = new Map<string, SpillEvent>();
    for (const e of events) latest.set(e.id, e); // events are sorted by start
    const recentIds = new Set(inWeek.map((e) => e.id));

    const markers: Marker[] = state.overflows.map((o) => ({
      id: o.id,
      name: siteNames.get(o.id) ?? `Overflow ${o.id}`,
      watercourse: o.watercourse,
      lat: o.lat,
      lon: o.lon,
      state: o.status === 1 ? 'spilling' : o.status === -1 ? 'offline' : recentIds.has(o.id) ? 'recent' : 'quiet',
      since: o.statusStart,
      lastStart: latest.get(o.id)?.start ?? null,
      lastEnd: latest.get(o.id)?.end ?? null,
    }));

    live = {
      asOf,
      recordingSince: state.recordingSince,
      // Until we have a full week of our own snapshots, the weekly figures undercount.
      weekIncomplete: state.recordingSince > weekStart,
      total: state.overflows.length,
      spillingNow: markers.filter((m) => m.state === 'spilling').length,
      offline: markers.filter((m) => m.state === 'offline').length,
      week: {
        overflows: recentIds.size,
        events: inWeek.length,
        hours: Math.round(inWeek.reduce((s, e) => s + hoursWithin(e, weekStart, asOf, asOf), 0)),
      },
      markers,
    };
  }

  // One row per UK day for the charts, oldest first, ending yesterday (the last complete day).
  const today = londonDate(now);
  const rainByDate = new Map(rain.map((d) => [d.date, d.mm]));
  const days = Array.from({ length: CHART_DAYS }, (_, i) => {
    const date = addDays(today, i - CHART_DAYS);
    const from = londonDayStart(date);
    const to = londonDayStart(addDays(date, 1));
    return {
      date,
      rainMm: rainSrc.ok ? (rainByDate.get(date) ?? null) : null,
      spillHours:
        // Days before our first snapshot are left blank: we only know part of what happened.
        live && from >= londonDayStart(londonDate(live.recordingSince))
          ? Math.round(events.reduce((s, e) => s + hoursWithin(e, from, to, live.asOf), 0) * 10) / 10
          : null,
    };
  });

  let annual = null;
  if (annualSrc.ok && annualFile) {
    const o = annualFile.overflows;
    annual = {
      year: annualFile.year,
      overflows: o.length,
      spills: o.reduce((s, x) => s + (x.spills ?? 0), 0),
      hours: Math.round(o.reduce((s, x) => s + (x.hours ?? 0), 0)),
      worst: o.slice(0, 10).map((x) => ({ ...x, site: tidyName(x.site) })),
    };
  }

  return { catchment: c, live, days, annual, sources: { live: liveSrc, rain: rainSrc, annual: annualSrc } };
}

export type RiverSummary = ReturnType<typeof summariseRiver>;

/** "ROCHDALE WWTW" -> "Rochdale WwTW"; keeps the industry abbreviations readable. */
export function tidyName(raw: string): string {
  const keep: Record<string, string> = { wwtw: 'WwTW', cso: 'CSO', stw: 'STW', ps: 'PS', sso: 'SSO', so: 'SO', sps: 'SPS' };
  return raw
    .toLowerCase()
    .replace(/[a-z0-9']+/g, (w) => keep[w] ?? w[0].toUpperCase() + w.slice(1))
    .trim();
}
