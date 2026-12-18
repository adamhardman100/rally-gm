// Browser side: loads the council, neighbourhood, road, care and petition files built by
// src/lib/more-data.ts. Each is fetched the first time it is needed and then shared.
import { kmBetween } from './dom.ts';
import { tilesIn } from './area-data.ts';
import type { CouncilFigures, DeprivationCouncilFile, DeprivationRow, PetitionsForBrowser, CollisionRow, CareRow } from './more-data.ts';
export type { CouncilFigures, DeprivationRow, CollisionRow, CareRow };

const getJson = <T>(url: string): Promise<T | null> =>
  fetch(url)
    .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
    .catch(() => null);

let councilFigures: Promise<CouncilFigures | null> | undefined;
export const loadCouncilFigures = () => (councilFigures ??= getJson<CouncilFigures>('/data/councils.json'));

let wardPoverty: Promise<{ year: string; wards: Record<string, number> } | null> | undefined;
export const loadWardPoverty = () => (wardPoverty ??= getJson('/data/child-poverty-wards.json'));

const deprivation = new Map<string, Promise<DeprivationCouncilFile | null>>();
/** How deprived one neighbourhood is, or null if it can't be found. */
export async function neighbourhood(council: string, lsoa: string): Promise<{ row: DeprivationRow; areas: number } | null> {
  if (!deprivation.has(council)) deprivation.set(council, getJson<DeprivationCouncilFile>(`/data/deprivation/${council}.json`));
  const file = await deprivation.get(council)!;
  const row = file?.lsoas[lsoa];
  return row ? { row, areas: file!.areas } : null;
}

let petitions: Promise<PetitionsForBrowser | null> | undefined;
export const loadPetitions = () => (petitions ??= getJson<PetitionsForBrowser>('/data/petitions.json'));

// ---- Points split into map tiles ----------------------------------------------------------

function tiledPoints<T extends unknown[], I extends { tiles: string[] }>(indexUrl: string, folder: string, lat: number, lon: number) {
  let index: Promise<I | null> | undefined;
  const tiles = new Map<string, Promise<T[]>>();
  const tile = (key: string) => {
    if (!tiles.has(key)) tiles.set(key, getJson<T[]>(`/data/${folder}/${key}.json`).then((rows) => rows ?? []));
    return tiles.get(key)!;
  };
  /** Every point within `km`, nearest first, with the index; null if the data is unavailable. */
  return async (atLat: number, atLon: number, km: number) => {
    index ??= getJson<I>(indexUrl);
    const found = await index;
    if (!found) return null;
    const dLat = km / 111;
    const dLon = km / (111 * Math.cos((atLat * Math.PI) / 180));
    const keys = tilesIn(atLat - dLat, atLon - dLon, atLat + dLat, atLon + dLon, new Set(found.tiles));
    const rows = (await Promise.all(keys.map(tile))).flat();
    const near = rows
      .map((row) => ({ row, km: kmBetween(atLat, atLon, row[lat] as number, row[lon] as number) }))
      .filter((x) => x.km <= km)
      .sort((a, b) => a.km - b.km);
    return { index: found, near };
  };
}

export const collisionsNear = tiledPoints<CollisionRow, { years: [number, number]; tiles: string[] }>('/data/collision-index.json', 'collisions', 0, 1);
export const careNear = tiledPoints<CareRow, { asAt: string; tiles: string[] }>('/data/care-index.json', 'care', 3, 4);
