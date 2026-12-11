// Weekly check (new data every four weeks): the rail regulator's punctuality and
// cancellation figures for every station in England.
// Station locations come from the government's stop database (NaPTAN).
import { getBytes } from './lib/http.ts';
import { writeFileSync } from 'node:fs';
import { loadConfig, path, runJob, recordSource } from './lib/io.ts';
import { fetchOutlines } from './lib/councils.ts';
import { findWaterBody, bbox } from './lib/geo.ts';
import { csvRecords } from './lib/csv.ts';
import { stationKey, parsePeriod, periodOrder, pct, count } from './lib/trains.ts';
import type { RailPeriod } from './lib/trains.ts';

export const HISTORY_PERIODS = 13; // one rail year

export interface StationFigures {
  scheduled: number | null; // scheduled stops in the period
  onTime: number | null; // % arriving within 3 minutes of schedule
  cancelled: number | null; // % of scheduled trains that did not call
}
/** One period's figures, kept short because there are thousands: [scheduled, onTime %, cancelled %]. */
export type PeriodFigures = [number | null, number | null, number | null];
export interface StationOperator extends StationFigures {
  name: string;
}
export interface Station {
  id: string;
  name: string;
  lat: number;
  lon: number;
  borough: string; // council id
  latest: StationFigures;
  history: PeriodFigures[]; // one per entry in TrainData.periods, oldest first
  operators: StationOperator[]; // latest period, busiest first
}
export interface TrainData {
  period: RailPeriod; // the latest period
  periods: RailPeriod[]; // oldest first
  stations: Station[];
}

const text = async (url: string) => new TextDecoder('utf-8').decode(await getBytes(url, 180_000));
const slug = (name: string) => stationKey(name).replace(/ /g, '-');
const figures = (r: Record<string, string>): StationFigures => ({
  scheduled: count(r['Scheduled Stops']),
  onTime: pct(r['Time To 3 Percentage']),
  cancelled: pct(r['Cancellations Percentage']),
});
const FIELDS = ['Time Period', 'Station Name', 'Scheduled Stops', 'Time To 3 Percentage', 'Cancellations Percentage'];

await runJob('orr-stations/all', async () => {
  const { trains, streets } = loadConfig();
  // Full-detail council outlines, so a station near a border lands in the right council. Not saved.
  const outlines = await fetchOutlines(streets.boundaryService, { code: streets.boundaryCodeField, name: streets.boundaryNameField }, streets.boundaryWhere);
  if (outlines.features.length < 250) throw new Error(`Only ${outlines.features.length} council outlines returned`);

  // 1. Stations in England, from NaPTAN.
  const boxes = outlines.features.map((f) => ({ f, box: bbox({ type: 'FeatureCollection', features: [f] }) }));
  const councilAt = (lon: number, lat: number) => {
    for (const { f, box } of boxes) {
      if (lon < box[0] || lon > box[2] || lat < box[1] || lat > box[3]) continue;
      if (findWaterBody({ type: 'FeatureCollection', features: [f] }, lon, lat)) return f.properties.id;
    }
    return null;
  };
  const places = new Map<string, { name: string; lat: number; lon: number; borough: string }>();
  for (const r of csvRecords(await text(trains.stationLocationsCsv), ['CommonName', 'Longitude', 'Latitude', 'StopType', 'Status'])) {
    if (r.StopType !== 'RLY' || r.Status !== 'active') continue;
    const [lon, lat] = [Number(r.Longitude), Number(r.Latitude)];
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    const borough = councilAt(lon, lat);
    if (!borough) continue; // Scotland, Wales, or not a real location
    const name = r.CommonName.replace(/\s+Rail(way)? Station$/i, '').trim();
    places.set(stationKey(name), { name, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, borough });
  }
  if (places.size < 1500) throw new Error(`Only ${places.size} stations found in England`);

  // 2. Performance by station, for the last year of periods.
  const rows = csvRecords(await text(trains.stationTableCsv), FIELDS);
  const all = new Map<string, RailPeriod>();
  for (const r of rows) {
    const p = parsePeriod(r['Time Period']);
    if (p) all.set(p.label, p);
  }
  const periods = [...all.values()].sort((a, b) => periodOrder(a) - periodOrder(b)).slice(-HISTORY_PERIODS);
  const period = periods.at(-1);
  if (!period) throw new Error('No rail periods recognised in the station table');
  const slot = new Map(periods.map((p, i) => [p.label, i]));

  // The regulator adds a county to some names, e.g. "Eccles (Manchester)". Where dropping
  // the bracket leaves a name only one station has, treat it as the same station.
  const bare = new Map<string, Set<string>>();
  for (const r of rows) {
    const full = stationKey(r['Station Name']);
    const short = stationKey(r['Station Name'].replace(/\(.*?\)/g, ''));
    if (!bare.has(short)) bare.set(short, new Set());
    bare.get(short)!.add(full);
  }
  const alias = new Map<string, string>(); // regulator's key -> our key
  for (const key of places.keys()) {
    const options = bare.get(key);
    if (options && !options.has(key) && options.size === 1) alias.set([...options][0], key);
  }
  const keyOf = (name: string) => alias.get(stationKey(name)) ?? stationKey(name);

  const byStation = new Map<string, PeriodFigures[]>();
  const latestOf = new Map<string, StationFigures>();
  for (const r of rows) {
    const i = slot.get(r['Time Period']);
    const key = keyOf(r['Station Name']);
    if (i === undefined || !places.has(key)) continue;
    if (!byStation.has(key)) byStation.set(key, periods.map((): PeriodFigures => [null, null, null]));
    const f = figures(r);
    byStation.get(key)![i] = [f.scheduled, f.onTime, f.cancelled];
    if (i === periods.length - 1) latestOf.set(key, f);
  }

  // 3. The same, split by operator, for the latest period only.
  const operators = new Map<string, StationOperator[]>();
  for (const r of csvRecords(await text(trains.operatorTableCsv), [...FIELDS, 'Operator Name'])) {
    const key = keyOf(r['Station Name']);
    if (r['Time Period'] !== period.label || !places.has(key)) continue;
    if (!operators.has(key)) operators.set(key, []);
    operators.get(key)!.push({ name: r['Operator Name'], ...figures(r) });
  }

  const stations: Station[] = [];
  const used = new Set<string>();
  for (const [key, place] of [...places].sort((a, b) => a[1].name.localeCompare(b[1].name))) {
    const history = byStation.get(key);
    if (!history) continue; // in NaPTAN but not in the regulator's table (e.g. heritage lines)
    let id = slug(place.name);
    if (used.has(id)) id = `${id}-${place.borough}`;
    used.add(id);
    stations.push({
      id,
      ...place,
      latest: latestOf.get(key) ?? { scheduled: null, onTime: null, cancelled: null },
      history,
      operators: (operators.get(key) ?? []).sort((a, b) => (b.scheduled ?? 0) - (a.scheduled ?? 0)),
    });
  }
  stations.sort((a, b) => a.name.localeCompare(b.name));

  // Refuse to publish a table that has plainly changed shape.
  const matched = stations.length / places.size;
  if (matched < 0.8) throw new Error(`Only ${stations.length} of ${places.size} stations matched the regulator's table`);
  const withFigures = stations.filter((s) => s.latest.cancelled !== null).length;
  if (withFigures < stations.length * 0.8) throw new Error(`Only ${withFigures} stations have figures for ${period.label}`);

  writeFileSync(
    path('data/trains/stations.json'),
    `{"period":${JSON.stringify(period)},"periods":${JSON.stringify(periods)},"stations":[\n${stations.map((s) => JSON.stringify(s)).join(',\n')}\n]}\n`,
  );
  recordSource('naptan-stations/all', null);
  return `${stations.length} of ${places.size} stations, latest ${period.label}`;
});
