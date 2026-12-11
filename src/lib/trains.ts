// Build-time summaries of station punctuality and cancellations.
import { readJson } from '../../pipeline/lib/io.ts';
import type { TrainData, Station } from '../../pipeline/import-trains.ts';
import { councils } from './streets.ts';
import type { RailPeriod } from '../../pipeline/lib/trains.ts';
import { DAY } from '../../pipeline/lib/time.ts';
import { sourceState } from './sources.ts';

export const MIN_TRAINS = 200; // stations with fewer scheduled trains are left out of "worst" lists

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Rail periods are four weeks long and start on 1 April. Exact dates shift a little each year, so we name the month a period ends in. */
export function periodEnd(p: RailPeriod): { month: string; short: string; year: number } {
  const end = new Date(Date.UTC(Number(p.year.slice(0, 4)), 3, 1) + (p.number * 28 - 3) * DAY);
  const month = MONTHS[end.getUTCMonth()];
  return { month, short: month.slice(0, 3), year: end.getUTCFullYear() };
}
export const periodName = (p: RailPeriod) => {
  const e = periodEnd(p);
  return `the four weeks ending in ${e.month} ${e.year}`;
};

/** Average of a percentage across stations, weighted by how many trains each had scheduled. */
function weighted(stations: Station[], at: (s: Station) => { scheduled: number | null; value: number | null }) {
  let total = 0;
  let sum = 0;
  for (const s of stations) {
    const { scheduled, value } = at(s);
    if (scheduled === null || value === null) continue;
    total += scheduled;
    sum += scheduled * value;
  }
  return total === 0 ? null : Math.round((sum / total) * 10) / 10;
}

export function summariseTrains(now: number) {
  const source = sourceState('orr-stations', null, now);
  const data = readJson<TrainData | null>('data/trains/stations.json', null);
  if (!source.ok || !data || data.stations.length === 0) return { source, trains: null };

  const council = new Map(councils().map((c) => [c.id, c]));
  const stations = data.stations.map((s) => ({ ...s, boroughName: council.get(s.borough)?.name ?? '', branch: council.get(s.borough)?.branch ?? false }));
  const ranked = stations
    .filter((s) => s.latest.cancelled !== null && (s.latest.scheduled ?? 0) >= MIN_TRAINS)
    .sort((a, b) => (b.latest.cancelled as number) - (a.latest.cancelled as number));
  const branch = stations.filter((s) => s.branch);

  return {
    source,
    trains: {
      period: data.period,
      periodName: periodName(data.period),
      stations,
      ranked, // worst for cancellations first, leaving out stations with very few trains
      worst: ranked.slice(0, 5),
      branch: {
        stations: branch,
        cancelled: weighted(branch, (s) => ({ scheduled: s.latest.scheduled, value: s.latest.cancelled })),
        onTime: weighted(branch, (s) => ({ scheduled: s.latest.scheduled, value: s.latest.onTime })),
      },
      cancelled: weighted(stations, (s) => ({ scheduled: s.latest.scheduled, value: s.latest.cancelled })),
      onTime: weighted(stations, (s) => ({ scheduled: s.latest.scheduled, value: s.latest.onTime })),
      history: data.periods.map((p, i) => ({
        period: p,
        cancelled: weighted(stations, (s) => ({ scheduled: s.history[i]?.[0] ?? null, value: s.history[i]?.[2] ?? null })),
        onTime: weighted(stations, (s) => ({ scheduled: s.history[i]?.[0] ?? null, value: s.history[i]?.[1] ?? null })),
      })),
    },
  };
}
