// Browser side: loads the stations and councils for all of England. They are too many
// to put inside the page, so they come as two small files, fetched once and shared.

export interface BoroughInfo {
  id: string;
  name: string;
  year: string; // e.g. "2024 to 2025"
  incidents: number | null;
  changePct: number | null;
  fixedPenalties: number | null;
  incidentsPerPenalty: number | null;
  fixMyStreet: string;
}
export interface StationInfo {
  id: string;
  name: string;
  lat: number;
  lon: number;
  borough: string; // council name
  scheduled: number | null;
  cancelled: number | null; // %
  onTime: number | null; // %
}
export interface OperatorInfo {
  name: string;
  cancelled: number | null;
  onTime: number | null;
}

// The files are written as plain rows to keep them small. See src/lib/home-data.ts.
export type CouncilRow = [code: string, id: string, name: string, year: string, incidents: number | null, changePct: number | null, fixedPenalties: number | null, incidentsPerPenalty: number | null, fixMyStreet: string];
export type StationRow = [id: string, name: string, lat: number, lon: number, council: number, scheduled: number | null, cancelled: number | null, onTime: number | null];
export interface MapFile {
  councils: CouncilRow[];
  stations: StationRow[];
}
export type OperatorFile = Record<string, [name: string, cancelled: number | null, onTime: number | null][]>;

export interface AreaData {
  stations: StationInfo[];
  boroughs: Record<string, BoroughInfo>; // keyed by ONS code
}

const getJson = <T>(url: string): Promise<T | null> =>
  fetch(url)
    .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
    .catch(() => null);

let area: Promise<AreaData | null> | undefined;
/** Every station and council. Resolves to null if the file can't be loaded. */
export function loadAreaData(): Promise<AreaData | null> {
  area ??= getJson<MapFile>('/data/map.json').then((file) => {
    if (!file) return null;
    const boroughs: AreaData['boroughs'] = {};
    for (const [code, id, name, year, incidents, changePct, fixedPenalties, incidentsPerPenalty, fixMyStreet] of file.councils) {
      boroughs[code] = { id, name, year, incidents, changePct, fixedPenalties, incidentsPerPenalty, fixMyStreet };
    }
    const stations = file.stations.map(([id, name, lat, lon, council, scheduled, cancelled, onTime]): StationInfo => ({
      id, name, lat, lon, borough: file.councils[council]?.[2] ?? '', scheduled, cancelled, onTime,
    }));
    return { stations, boroughs };
  });
  return area;
}

let operators: Promise<OperatorFile | null> | undefined;
/** The train companies at one station, busiest first. Loaded the first time a station is opened. */
export async function loadOperators(stationId: string): Promise<OperatorInfo[]> {
  operators ??= getJson<OperatorFile>('/data/station-operators.json');
  const file = await operators;
  return (file?.[stationId] ?? []).map(([name, cancelled, onTime]) => ({ name, cancelled, onTime }));
}
