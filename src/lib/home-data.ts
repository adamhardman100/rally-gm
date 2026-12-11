// Builds the data the Home map and the My area page share. Runs at build time.
import type { HomeData } from '../components/HomeMap.astro';
import { loadConfig } from '../../pipeline/lib/io.ts';
import { formatDay, formatDateTime } from '../../pipeline/lib/time.ts';
import { summariseRiver, markerRows } from './rivers.ts';
import { summariseStreets, yearName } from './streets.ts';
import { summariseBills } from './bills.ts';
import { summariseTrains } from './trains.ts';
import type { SourceState } from './sources.ts';

export const n = (v: number) => v.toLocaleString('en-GB');
export const longDate = (d: string) => formatDay(d, { day: 'numeric', month: 'long' });
// One short line on where a figure came from and when. The full notes are on each theme's page.
export const note = (s: SourceState, prefix = '') =>
  `${prefix}Source: ${s.source.publisher.split(',')[0]}. Updated ${s.lastSuccess ? formatDateTime(s.lastSuccess) : 'not yet'}.`;

export function buildHomeData(now: number) {
  const config = loadConfig();
  const rivers = config.catchments.map((c) => summariseRiver(c, now));
  const streets = summariseStreets(now);
  const { cap, source: capSource } = summariseBills(now);
  const { trains, source: trainSource } = summariseTrains(now);

  const rise = cap?.next ? cap.rows[0].changePct : null;
  const billsLine =
    cap?.next && rise
      ? `The maximum price of electricity goes ${rise > 0 ? 'up' : 'down'} ${Math.abs(rise)}% on ${longDate(cap.next.start)}.`
      : null;

  const liveRivers = rivers.filter((r) => r.live);
  const riverTotals = {
    week: liveRivers.reduce((s, r) => s + r.live!.week.overflows, 0),
    now: liveRivers.reduce((s, r) => s + r.live!.spillingNow, 0),
    incomplete: liveRivers.some((r) => r.live!.weekIncomplete),
  };
  // Overflow rows for the map, each tagged with the river it belongs to.
  const overflowRiver: number[] = [];
  const overflowIds: string[] = [];
  const overflows = rivers.flatMap((r, i) => {
    const rows = r.live ? markerRows(r.live.markers) : [];
    rows.forEach(() => overflowRiver.push(i));
    if (r.live) overflowIds.push(...r.live.markers.map((m) => m.id));
    return rows;
  });
  const data: HomeData = {
    stations: (trains?.stations ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      borough: s.boroughName,
      scheduled: s.latest.scheduled,
      cancelled: s.latest.cancelled,
      onTime: s.latest.onTime,
      operators: s.operators.map((o) => ({ name: o.name, cancelled: o.cancelled, onTime: o.onTime })),
    })),
    trains: trains
      ? { periodName: trains.periodName, note: note(trainSource), delayRepayUrl: config.trains.delayRepayUrl, cancelled: trains.cancelled, onTime: trains.onTime }
      : null,
    overflows,
    overflowIds,
    overflowRiver,
    riverLines: config.catchments.map((c) => `/geo/${c.id}-rivers.json`),
    rivers: config.catchments.map((c) => ({ name: c.name, href: `/rivers/${c.id}/`, company: c.company, companyContact: c.companyContactUrl })),
    liveNote: rivers[0] ? note(rivers[0].sources.live, 'Unvalidated live data. ') : '',
    streetsNote: note(streets.source),
    boroughs: Object.fromEntries(
      config.boroughs.map((b) => {
        const s = streets.boroughs?.find((x) => x.borough.id === b.id);
        return [
          b.onsCode,
          {
            id: b.id,
            name: b.name,
            year: s ? yearName(s.latest.year) : '',
            incidents: s?.latest.incidents ?? null,
            changePct: s?.changePct ?? null,
            fixedPenalties: s?.latest.fixedPenalties ?? null,
            incidentsPerPenalty: s?.incidentsPerPenalty ?? null,
            fixMyStreet: `https://www.fixmystreet.com/reports/${b.fixMyStreetSlug}`,
          },
        ];
      }),
    ),
    billsLine,
  };
  return { config, data, rivers, liveRivers, riverTotals, streets, cap, capSource, trains, trainSource };
}
