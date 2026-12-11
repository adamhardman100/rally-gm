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

// ---- Storm overflows --------------------------------------------------------
// There are about 14,000, so they are split into map tiles half a degree tall and one degree
// wide (roughly 55 by 65 km). Only the tiles someone is looking at are fetched.

export type OverflowState = 'spilling' | 'recent' | 'quiet' | 'offline';
/** One overflow: `company` and `river` are positions in the lists inside the page (river is -1 for none). */
export type OverflowRow = [id: string, lat: number, lon: number, state: OverflowState, name: string, watercourse: string, text: string, company: number, river: number];
/** A patch of the zoomed-out map: [lat, lon, overflows, spilling now, spilled this week]. */
export type OverflowCell = [lat: number, lon: number, count: number, spilling: number, recent: number];

export const tileKey = (lat: number, lon: number) => `${Math.floor(lat * 2)}_${Math.floor(lon)}`;

/** The tiles that touch a box, keeping only ones that exist. */
export function tilesIn(south: number, west: number, north: number, east: number, existing: Set<string>): string[] {
  const keys: string[] = [];
  for (let y = Math.floor(south * 2); y <= Math.floor(north * 2); y++) {
    for (let x = Math.floor(west); x <= Math.floor(east); x++) if (existing.has(`${y}_${x}`)) keys.push(`${y}_${x}`);
  }
  return keys;
}

const tileCache = new Map<string, Promise<OverflowRow[]>>();
export function loadOverflowTile(key: string): Promise<OverflowRow[]> {
  if (!tileCache.has(key)) tileCache.set(key, getJson<OverflowRow[]>(`/data/overflows/${key}.json`).then((rows) => rows ?? []));
  return tileCache.get(key)!;
}

/** Every overflow within `km` of a point, nearest first. */
export async function overflowsNear(lat: number, lon: number, km: number, existing: Set<string>) {
  const dLat = km / 111;
  const dLon = km / (111 * Math.cos((lat * Math.PI) / 180));
  const tiles = await Promise.all(tilesIn(lat - dLat, lon - dLon, lat + dLat, lon + dLon, existing).map(loadOverflowTile));
  const rad = Math.PI / 180;
  return tiles
    .flat()
    .map((row) => {
      const x = (row[2] - lon) * rad * Math.cos(((lat + row[1]) / 2) * rad);
      const y = (row[1] - lat) * rad;
      return { row, km: Math.sqrt(x * x + y * y) * 6371 };
    })
    .filter((x) => x.km <= km)
    .sort((a, b) => a.km - b.km);
}

let overflowIndex: Promise<Record<string, string> | null> | undefined;
/** Finds one overflow by its id, for shared links. Loads a list of which tile each id is in. */
export async function findOverflow(id: string): Promise<OverflowRow | null> {
  overflowIndex ??= getJson<Record<string, string>>('/data/overflow-index.json');
  const index = await overflowIndex;
  const tile = index && Object.keys(index).find((key) => `,${index[key]},`.includes(`,${id},`));
  if (!tile) return null;
  return (await loadOverflowTile(tile)).find((row) => row[0] === id) ?? null;
}

// ---- MPs ----------------------------------------------------------------------
/** Makes two spellings of a place name compare equal: "Weston-super-Mare" and "Weston-Super-Mare". */
export const placeKey = (name: string) => name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
export type MpFile = Record<string, [name: string, party: string, id: number]>;
export interface MpInfo {
  name: string;
  party: string;
  contactUrl: string;
}

let mps: Promise<MpFile | null> | undefined;
/** The MP for a constituency, or null if the seat is vacant or the list can't be loaded. */
export async function findMp(constituency: string): Promise<MpInfo | null> {
  mps ??= getJson<MpFile>('/data/mps.json');
  const found = (await mps)?.[placeKey(constituency)];
  return found ? { name: found[0], party: found[1], contactUrl: `https://members.parliament.uk/member/${found[2]}/contact` } : null;
}

let operators: Promise<OperatorFile | null> | undefined;
/** The train companies at one station, busiest first. Loaded the first time a station is opened. */
export async function loadOperators(stationId: string): Promise<OperatorInfo[]> {
  operators ??= getJson<OperatorFile>('/data/station-operators.json');
  const file = await operators;
  return (file?.[stationId] ?? []).map(([name, cancelled, onTime]) => ({ name, cancelled, onTime }));
}
