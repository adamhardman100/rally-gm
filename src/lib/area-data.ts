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

// ---- Hospitals, schools and housing --------------------------------------------
import type { AeFigures, WaitFigures } from '../../pipeline/import-hospitals.ts';
import type { SchoolRow } from '../../pipeline/import-schools.ts';
import type { Cost } from '../../pipeline/import-housing.ts';
export type { AeFigures, WaitFigures, SchoolRow, Cost };

export type TrustRow = [code: string, name: string, lat: number, lon: number, ae: AeFigures | null, waits: WaitFigures | null];
export interface HospitalFile {
  ae: { month: string; england: AeFigures } | null;
  waits: { month: string; england: WaitFigures } | null;
  trusts: TrustRow[];
}
export interface HousingFile {
  rents: { month: string; england: Cost; councils: Record<string, Cost> } | null;
  prices: { month: string; england: Cost; councils: Record<string, Cost> } | null;
}
export interface SchoolIndex {
  asAt: string;
  tiles: string[];
  cells: [lat: number, lon: number, count: number][]; // coarse counts for the zoomed-out map
}

const kmApart = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const rad = Math.PI / 180;
  const x = (lon2 - lon1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
  const y = (lat2 - lat1) * rad;
  return Math.sqrt(x * x + y * y) * 6371;
};

let hospitals: Promise<HospitalFile | null> | undefined;
export const loadHospitals = () => (hospitals ??= getJson<HospitalFile>('/data/hospitals.json'));
/** The hospital trusts with an A&E nearest to a point, nearest first. */
export async function trustsNear(lat: number, lon: number, count: number) {
  const file = await loadHospitals();
  if (!file) return null;
  const near = file.trusts.map((row) => ({ row, km: kmApart(lat, lon, row[2], row[3]) })).sort((a, b) => a.km - b.km).slice(0, count);
  return { file, near };
}

let housing: Promise<HousingFile | null> | undefined;
export const loadHousing = () => (housing ??= getJson<HousingFile>('/data/housing.json'));

let schoolIndex: Promise<SchoolIndex | null> | undefined;
const schoolTiles = new Map<string, Promise<SchoolRow[]>>();
export const loadSchoolIndex = () => (schoolIndex ??= getJson<SchoolIndex>('/data/school-index.json'));
export function loadSchoolTile(key: string): Promise<SchoolRow[]> {
  if (!schoolTiles.has(key)) schoolTiles.set(key, getJson<SchoolRow[]>(`/data/schools/${key}.json`).then((r) => r ?? []));
  return schoolTiles.get(key)!;
}
/** How a trust's A&E is doing, for the pin colour. */
export const aeLevel = (ae: AeFigures | null): 'good' | 'mixed' | 'poor' | 'none' => (!ae ? 'none' : ae[1] < 65 ? 'poor' : ae[1] < 75 ? 'mixed' : 'good');
/** State schools within `km` of a point, nearest first, or null if the data is unavailable. */
export async function schoolsNear(lat: number, lon: number, km: number) {
  const index = await loadSchoolIndex();
  if (!index) return null;
  const dLat = km / 111;
  const dLon = km / (111 * Math.cos((lat * Math.PI) / 180));
  const keys = tilesIn(lat - dLat, lon - dLon, lat + dLat, lon + dLon, new Set(index.tiles));
  const rows = await Promise.all(keys.map(loadSchoolTile));
  const schools = rows.flat().map((row) => ({ row, km: kmApart(lat, lon, row[3], row[4]) })).filter((x) => x.km <= km).sort((a, b) => a.km - b.km);
  return { asAt: index.asAt, schools };
}

const OLD_GRADES = ['', 'Outstanding', 'Good', 'Requires improvement', 'Inadequate'];
const CARD_WORDS = ['exceptional', 'strong', 'expected standard', 'needs attention', 'urgent improvement'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-03" -> "Mar 2026" */
export const shortMonth = (month: string) => (month ? `${SHORT_MONTHS[+month.slice(5, 7) - 1]} ${month.slice(0, 4)}` : '');
/** "2026-03" -> "March 2026" */
export const longMonth = (month: string) =>
  month ? new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';

/** A school's latest Ofsted result in plain words, and whether it is a cause for concern. */
export function schoolResult(row: SchoolRow): { text: string; level: 'good' | 'mixed' | 'poor' | 'none' } {
  const [, , , , , kind, value, month, concern] = row;
  const when = month ? `, ${shortMonth(month)}` : '';
  if (kind === 'c') {
    const counts = value.split('|').map(Number);
    const parts = CARD_WORDS.map((w, i) => (counts[i] ? `${counts[i]} ${w}` : '')).filter(Boolean);
    const safe = counts[5] ? '' : '; safeguarding not met';
    const level = concern || !counts[5] || counts[4] ? 'poor' : counts[3] ? 'mixed' : 'good';
    return { text: `${concern ? concern + ': ' : ''}${parts.join(', ')}${safe}${when}`, level };
  }
  if (kind === 'o' || kind === 'q') {
    const grade = OLD_GRADES[+value];
    const level = +value <= 2 ? 'good' : +value === 3 ? 'mixed' : 'poor';
    return { text: `${concern ? concern + ': ' : ''}${kind === 'q' ? 'Quality of education: ' : ''}${grade}${when}`, level };
  }
  if (kind === 'u') return { text: `${value.replace(/^School remains /, 'Remains ')}${when}`, level: /concerns|not as strong/i.test(value) ? 'mixed' : 'good' };
  return { text: 'No inspection on record', level: 'none' };
}
export const PHASES: Record<string, string> = { P: 'Primary', S: 'Secondary', X: 'Special', N: 'Nursery', A: 'Alternative provision' };

// ---- MPs ----------------------------------------------------------------------
/** Makes two spellings of a place name compare equal: "Weston-super-Mare" and "Weston-Super-Mare". */
export const placeKey = (name: string) => name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
export type MpFile = Record<string, [name: string, party: string, id: number]>;
export interface MpInfo {
  id: number; // Parliament's own id for the MP
  name: string;
  party: string;
  contactUrl: string;
}

let mps: Promise<MpFile | null> | undefined;
/** The MP for a constituency, or null if the seat is vacant or the list can't be loaded. */
export async function findMp(constituency: string): Promise<MpInfo | null> {
  mps ??= getJson<MpFile>('/data/mps.json');
  const found = (await mps)?.[placeKey(constituency)];
  return found ? { id: found[2], name: found[0], party: found[1], contactUrl: `https://members.parliament.uk/member/${found[2]}/contact` } : null;
}

// ---- Constituencies -------------------------------------------------------------
/** What is inside one constituency. A part is null when its source is unavailable. Built by src/lib/constituencies.ts. */
export interface ConstituencyFile {
  overflows: { total: number; spilling: number; recent: number; offline: number; listed: OverflowRow[] } | null;
  stations: string[] | null; // station ids
  schools: { asAt: string; total: number; good: number; mixed: number; poor: number; none: number; listed: SchoolRow[] } | null; // listed: only those with serious concerns
}
export const loadConstituency = (id: string) => getJson<ConstituencyFile>(`/data/constituencies/${id}.json`);

let operators: Promise<OperatorFile | null> | undefined;
/** The train companies at one station, busiest first. Loaded the first time a station is opened. */
export async function loadOperators(stationId: string): Promise<OperatorInfo[]> {
  operators ??= getJson<OperatorFile>('/data/station-operators.json');
  const file = await operators;
  return (file?.[stationId] ?? []).map(([name, cancelled, onTime]) => ({ name, cancelled, onTime }));
}
