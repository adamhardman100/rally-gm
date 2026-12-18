// Server side, at build time: the council, neighbourhood, road, care and petition files the
// browser fetches. Each part is left out when its source has gone stale, so pages say
// "unavailable" and never show old numbers.
import { readJson } from '../../pipeline/lib/io.ts';
import { sourceState } from './sources.ts';
import { tileKey, placeKey } from './area-data.ts';
import type { PossessionFile, Possessions } from '../../pipeline/import-possessions.ts';
import type { CouncilTaxFile, CouncilTax } from '../../pipeline/import-council-tax.ts';
import type { RecyclingFile, Recycling } from '../../pipeline/import-recycling.ts';
import type { RoadsFile, RoadRating } from '../../pipeline/import-roads.ts';
import type { ChildPovertyFile } from '../../pipeline/import-child-poverty.ts';
import type { DeprivationFile, LsoaRow } from '../../pipeline/import-deprivation.ts';
import type { CollisionFile, CollisionRow } from '../../pipeline/import-collisions.ts';
import type { CareFile, CareRow } from '../../pipeline/import-care.ts';
import type { PetitionFile, PetitionRow } from '../../pipeline/import-petitions.ts';

export type { Possessions, CouncilTax, Recycling, RoadRating, LsoaRow, CollisionRow, CareRow, PetitionRow };

const fresh = <T>(key: string, file: string, now: number): T | null => (sourceState(key, null, now).ok ? readJson<T | null>(file, null) : null);

// ---- Council figures: one small file for every council in England -----------------------

export interface CouncilFigures {
  tax: { year: string; england: CouncilTax; councils: Record<string, CouncilTax> } | null;
  possessions: { quarter: string; england: Possessions; councils: Record<string, Possessions> } | null;
  recycling: { year: string; england: Recycling; councils: Record<string, Recycling> } | null;
  roads: { published: string; counts: RoadsFile['counts']; councils: Record<string, RoadRating> } | null;
  childPoverty: { year: string; england: ChildPovertyFile['england']; councils: ChildPovertyFile['councils'] } | null;
}

export function buildCouncilFigures(now: number): CouncilFigures {
  const tax = fresh<CouncilTaxFile>('mhclg-council-tax', 'data/councils/council-tax.json', now);
  const possessions = fresh<PossessionFile>('moj-possessions', 'data/councils/possessions.json', now);
  const recycling = fresh<RecyclingFile>('defra-recycling', 'data/councils/recycling.json', now);
  const roads = fresh<RoadsFile>('dft-road-ratings', 'data/councils/roads.json', now);
  const poverty = fresh<ChildPovertyFile>('dwp-child-poverty', 'data/councils/child-poverty.json', now);
  return {
    tax: tax && { year: tax.year, england: tax.england, councils: tax.councils },
    possessions: possessions && { quarter: possessions.quarter, england: possessions.england, councils: possessions.councils },
    recycling: recycling && { year: recycling.year, england: recycling.england, councils: recycling.councils },
    roads: roads && { published: roads.published, counts: roads.counts, councils: roads.councils },
    childPoverty: poverty && { year: poverty.year, england: poverty.england, councils: poverty.councils },
  };
}

/** Child poverty for every ward, kept apart because it is several times bigger than the council file. */
export function buildWardPoverty(now: number): { year: string; wards: Record<string, number> } | null {
  const poverty = fresh<ChildPovertyFile>('dwp-child-poverty', 'data/councils/child-poverty.json', now);
  return poverty && { year: poverty.year, wards: poverty.wards };
}

// ---- Deprivation: one file per council, holding its neighbourhoods ----------------------

/** Neighbourhood rows without the council code, which the file name already gives. */
export type DeprivationRow = LsoaRow extends [string, ...infer Rest] ? Rest : never;
export interface DeprivationCouncilFile {
  areas: number; // neighbourhoods ranked in England
  lsoas: Record<string, DeprivationRow>;
}

let deprivation: Map<string, DeprivationCouncilFile> | undefined;
export function deprivationByCouncil(now = Date.now()): Map<string, DeprivationCouncilFile> {
  if (deprivation) return deprivation;
  const file = fresh<DeprivationFile>('mhclg-deprivation', 'data/deprivation/imd-2025.json', now);
  const out = new Map<string, DeprivationCouncilFile>();
  for (const [lsoa, [council, ...rest]] of Object.entries(file?.lsoas ?? {})) {
    if (!out.has(council)) out.set(council, { areas: file!.areas, lsoas: {} });
    out.get(council)!.lsoas[lsoa] = rest as DeprivationRow;
  }
  return (deprivation = out);
}

// ---- Points on the map, split into the same tiles as the overflows -----------------------

function tiled<T extends unknown[]>(rows: T[], lat: number, lon: number): Map<string, T[]> {
  const tiles = new Map<string, T[]>();
  for (const row of rows) {
    const key = tileKey(row[lat] as number, row[lon] as number);
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key)!.push(row);
  }
  return tiles;
}

let collisions: { years: [number, number] | null; tiles: Map<string, CollisionRow[]> } | undefined;
export function collisionTiles(now = Date.now()) {
  if (collisions) return collisions;
  const file = fresh<CollisionFile>('dft-collisions', 'data/roads/collisions.json', now);
  return (collisions = { years: file?.years ?? null, tiles: tiled(file?.rows ?? [], 0, 1) });
}

let care: { asAt: string; tiles: Map<string, CareRow[]> } | undefined;
export function careTiles(now = Date.now()) {
  if (care) return care;
  const file = fresh<CareFile>('cqc-ratings', 'data/care/cqc.json', now);
  return (care = { asAt: file?.asAt ?? '', tiles: tiled(file?.rows ?? [], 3, 4) });
}

// ---- Petitions: the most signed in each constituency ------------------------------------

export interface PetitionsForBrowser {
  asAt: string;
  petitions: PetitionRow[];
  constituencies: Record<string, PetitionFile['constituencies'][string]>; // keyed by placeKey(constituency name)
}
export function buildPetitions(now: number): PetitionsForBrowser | null {
  const file = fresh<PetitionFile>('parliament-petitions', 'data/people/petitions.json', now);
  if (!file) return null;
  const constituencies = Object.fromEntries(Object.entries(file.constituencies).map(([name, top]) => [placeKey(name), top]));
  return { asAt: file.asAt, petitions: file.petitions, constituencies };
}
