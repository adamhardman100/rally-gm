// Parliamentary constituencies in England: their names, codes, councils and outlines.
import { readJson } from './io.ts';
import { areaFinder } from './geo.ts';
import type { PolygonFeature } from './geo.ts';

export interface Constituency {
  id: string; // used in page addresses, e.g. "bury-south"
  name: string;
  code: string; // ONS code, e.g. "E14001145"
  councils: string[]; // ONS codes of the councils it covers part or all of
}

export const OUTLINES = 'data/areas/constituencies.geojson'; // light outlines, for drawing
export const DETAIL = 'data/areas/constituencies-detail.geojson'; // full detail, for working out what is inside
export const SHORE_KM = 1; // how far off the shore an overflow can be and still count

let cached: Constituency[] | undefined;
/** Every constituency in England, read from the saved outlines. */
export function loadConstituencies(): Constituency[] {
  cached ??= readJson<{ features: { properties: Constituency }[] }>(OUTLINES, { features: [] })
    .features.map((f) => f.properties)
    .sort((a, b) => a.name.localeCompare(b.name));
  return cached;
}

/**
 * Which constituency a point is in, by id, or null outside England. The light outlines put
 * about one point in fifty on the wrong side of a boundary, so this uses the detailed ones.
 */
export function constituencyFinder(): (lat: number, lon: number) => string | null {
  const find = areaFinder(readJson<{ features: PolygonFeature[] }>(DETAIL, { features: [] }).features, SHORE_KM);
  const english = new Set(loadConstituencies().map((c) => c.id));
  // The file also holds the Welsh and Scottish constituencies along the border, so that a place
  // just over it is not counted in England.
  return (lat, lon) => {
    const id = find(lon, lat)?.properties.id;
    return id && english.has(id) ? id : null;
  };
}
