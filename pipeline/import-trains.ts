// Weekly check (new data every four weeks): the rail regulator's punctuality and
// cancellation figures for every station, kept for the stations inside our boroughs.
// Station locations come from the government's stop database (NaPTAN).
import { getBytes } from './lib/http.ts';
import { loadConfig, readJson, writeJson, runJob, recordSource } from './lib/io.ts';
import { findWaterBody } from './lib/geo.ts';
import type { CatchmentBoundary } from './lib/geo.ts';
import { csvRecords } from './lib/csv.ts';
import { stationKey, parsePeriod, periodOrder, pct, count } from './lib/trains.ts';
import type { RailPeriod } from './lib/trains.ts';

export const HISTORY_PERIODS = 13; // one rail year

export interface StationFigures {
  scheduled: number | null; // scheduled stops in the period
  onTime: number | null; // % arriving within 3 minutes of schedule
  cancelled: number | null; // % of scheduled trains that did not call
}
export interface StationOperator extends StationFigures {
  name: string;
}
export interface Station {
  id: string;
  name: string;
  lat: number;
  lon: number;
  borough: string; // borough id
  latest: StationFigures;
  history: StationFigures[]; // one per entry in TrainData.periods, oldest first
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
  const { trains, boroughs } = loadConfig();
  const outlines = readJson<CatchmentBoundary | null>('data/areas/boroughs.geojson', null);
  if (!outlines) throw new Error('Borough outlines missing. Run npm run fetch:boroughs first.');

  // 1. Stations inside our boroughs, from NaPTAN.
  const places = new Map<string, { name: string; lat: number; lon: number; borough: string }>();
  for (const r of csvRecords(await text(trains.stationLocationsCsv), ['CommonName', 'Longitude', 'Latitude', 'StopType', 'Status'])) {
    if (r.StopType !== 'RLY' || r.Status !== 'active') continue;
    const [lon, lat] = [Number(r.Longitude), Number(r.Latitude)];
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    const borough = findWaterBody(outlines, lon, lat)?.properties.id;
    if (!borough || !boroughs.some((b) => b.id === borough)) continue;
    const name = r.CommonName.replace(/\s+Rail(way)? Station$/i, '').trim();
    places.set(stationKey(name), { name, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, borough });
  }
  if (places.size < 20) throw new Error(`Only ${places.size} stations found inside the boroughs`);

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

  const byStation = new Map<string, StationFigures[]>();
  for (const r of rows) {
    const i = slot.get(r['Time Period']);
    const key = keyOf(r['Station Name']);
    if (i === undefined || !places.has(key)) continue;
    if (!byStation.has(key)) byStation.set(key, periods.map(() => ({ scheduled: null, onTime: null, cancelled: null })));
    byStation.get(key)![i] = figures(r);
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
  for (const [key, place] of places) {
    const history = byStation.get(key);
    if (!history) continue; // in NaPTAN but not in the regulator's table (e.g. heritage lines)
    stations.push({
      id: slug(place.name),
      ...place,
      latest: history.at(-1)!,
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

  writeJson('data/trains/stations.json', { period, periods, stations } satisfies TrainData);
  recordSource('naptan-stations/all', null);
  return `${stations.length} of ${places.size} stations, latest ${period.label}`;
});
