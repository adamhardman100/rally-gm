// Server side: hospital, school and housing files for the browser, each left out when its
// source has gone stale so pages say "unavailable" and never show old numbers.
import { readJson } from '../../pipeline/lib/io.ts';
import type { AeFile, WaitFile, TrustPlace } from '../../pipeline/import-hospitals.ts';
import type { SchoolFile, SchoolRow } from '../../pipeline/import-schools.ts';
import type { CostFile } from '../../pipeline/import-housing.ts';
import { sourceState } from './sources.ts';
import { tileKey } from './area-data.ts';
import type { HospitalFile, HousingFile } from './area-data.ts';

const fresh = <T>(key: string, file: string, now: number): T | null => (sourceState(key, null, now).ok ? readJson<T | null>(file, null) : null);

export function buildHospitalFile(now: number): HospitalFile {
  const ae = fresh<AeFile>('nhs-ae', 'data/health/ae.json', now);
  const waits = fresh<WaitFile>('nhs-rtt', 'data/health/rtt.json', now);
  const places = ae || waits ? readJson<TrustPlace[]>('data/health/trusts.json', []) : [];
  return {
    ae: ae && { month: ae.month, england: ae.england },
    waits: waits && { month: waits.month, england: waits.england },
    trusts: places.map((t) => [t.code, t.name, t.lat, t.lon, ae?.trusts[t.code] ?? null, waits?.trusts[t.code] ?? null]),
  };
}

export function buildHousingFile(now: number): HousingFile {
  const pick = (f: CostFile | null) => f && { month: f.month, england: f.england, councils: f.councils };
  return {
    rents: pick(fresh<CostFile>('ons-rents', 'data/housing/rents.json', now)),
    prices: pick(fresh<CostFile>('land-registry-hpi', 'data/housing/prices.json', now)),
  };
}

let schools: { asAt: string; tiles: Map<string, SchoolRow[]> } | undefined;
export function schoolTiles(now = Date.now()) {
  if (schools) return schools;
  const file = fresh<SchoolFile>('ofsted-schools', 'data/schools/schools.json', now);
  const tiles = new Map<string, SchoolRow[]>();
  for (const row of file?.schools ?? []) {
    const key = tileKey(row[3], row[4]);
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key)!.push(row);
  }
  return (schools = { asAt: file?.asAt ?? '', tiles });
}
