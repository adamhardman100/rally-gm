// Daily: rainfall per UK day, averaged across Environment Agency gauges inside the catchment.
// Gives context for spills ("it barely rained, yet it spilled").
import { getJson } from './lib/http.ts';
import { readJson, writeJson, runPerCatchment } from './lib/io.ts';
import { bbox, findWaterBody } from './lib/geo.ts';
import type { CatchmentBoundary } from './lib/geo.ts';
import { londonDate, DAY } from './lib/time.ts';

const API = 'https://environment.data.gov.uk/flood-monitoring';
const LOOKBACK_DAYS = 9;
const READINGS_PER_DAY = 96; // one every 15 minutes
const MIN_COVERAGE = 0.8; // ignore a gauge's day if it reported less than this

export interface RainDay {
  date: string; // UK local day
  mm: number; // mean across gauges
  gauges: number;
}

interface Station { stationReference: string; lat: number; long: number }
interface Reading { dateTime: string; value: number }

await runPerCatchment('ea-rainfall', async (c) => {
  const boundary = readJson<CatchmentBoundary | null>(`data/areas/${c.id}.catchment.geojson`, null);
  if (!boundary) throw new Error('No catchment boundary. Run `npm run fetch:boundary` first.');
  const [minX, minY, maxX, maxY] = bbox(boundary);

  const near = await getJson<{ items: Station[] }>(
    `${API}/id/stations?parameter=rainfall&lat=${(minY + maxY) / 2}&long=${(minX + maxX) / 2}&dist=40&_limit=500`,
  );
  const gauges = near.items.filter(
    (s) => typeof s.lat === 'number' && typeof s.long === 'number' && findWaterBody(boundary, s.long, s.lat),
  );
  if (gauges.length === 0) throw new Error('No rainfall gauges found inside the catchment');

  const since = new Date(Date.now() - LOOKBACK_DAYS * DAY).toISOString().slice(0, 19) + 'Z';
  const perDay = new Map<string, number[]>(); // date -> one total per gauge
  let failures = 0;
  for (const g of gauges) {
    try {
      const res = await getJson<{ items: Reading[] }>(
        `${API}/id/stations/${encodeURIComponent(g.stationReference)}/readings?parameter=rainfall&since=${since}&_limit=2000`,
      );
      const totals = new Map<string, { mm: number; n: number }>();
      for (const r of res.items) {
        if (typeof r.value !== 'number' || r.value < 0 || r.value > 50) continue; // skip gauge glitches
        // A reading covers the 15 minutes ending at dateTime.
        const date = londonDate(Date.parse(r.dateTime) - 1);
        const t = totals.get(date) ?? { mm: 0, n: 0 };
        t.mm += r.value;
        t.n += 1;
        totals.set(date, t);
      }
      for (const [date, t] of totals) {
        if (t.n >= READINGS_PER_DAY * MIN_COVERAGE) perDay.set(date, [...(perDay.get(date) ?? []), t.mm]);
      }
    } catch {
      failures += 1;
    }
  }
  if (failures === gauges.length) throw new Error('Every rainfall gauge request failed');

  // Only complete days are stored; today is filled in tomorrow.
  const today = londonDate(Date.now());
  const file = `data/rivers/${c.id}/rainfall.json`;
  const byDate = new Map(readJson<RainDay[]>(file, []).map((d) => [d.date, d]));
  let updated = 0;
  for (const [date, totals] of perDay) {
    if (date >= today) continue;
    byDate.set(date, {
      date,
      mm: Math.round((totals.reduce((a, b) => a + b, 0) / totals.length) * 10) / 10,
      gauges: totals.length,
    });
    updated += 1;
  }
  if (updated === 0) throw new Error('No complete days of rainfall returned');
  writeJson(file, [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)), true);
  return `${updated} days from ${gauges.length - failures} of ${gauges.length} gauges`;
});
