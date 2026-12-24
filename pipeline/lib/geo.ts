// Minimal geometry helpers so the pipeline needs no GIS dependency.
export type Ring = [number, number][];
export interface PolygonFeature {
  properties: { id: string; name: string };
  geometry: { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] };
}
export interface CatchmentBoundary {
  type: 'FeatureCollection';
  features: PolygonFeature[];
}

function inRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const inPolygon = (lon: number, lat: number, rings: Ring[]) =>
  rings.length > 0 && inRing(lon, lat, rings[0]) && !rings.slice(1).some((h) => inRing(lon, lat, h));

/** Returns the water body the point falls in, or null if outside the catchment. */
export function findWaterBody(b: CatchmentBoundary, lon: number, lat: number): PolygonFeature | null {
  for (const f of b.features) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    if (polys.some((p) => inPolygon(lon, lat, p))) return f;
  }
  return null;
}

/** Distance in km from a point to the nearest edge of a ring. Good for the short distances used here. */
function kmToRing(lon: number, lat: number, ring: Ring): number {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ky = 110.57;
  let best = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = [(ring[i - 1][0] - lon) * kx, (ring[i - 1][1] - lat) * ky];
    const [dx, dy] = [(ring[i][0] - lon) * kx - ax, (ring[i][1] - lat) * ky - ay];
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/**
 * Makes a function that says which area a point is in. A point in none of them (an outfall just
 * off the shore, say) belongs to the nearest area if one is within `reachKm`. Areas are boxed
 * first, so checking tens of thousands of points is quick.
 */
export function areaFinder<F extends Pick<PolygonFeature, 'geometry'>>(features: F[], reachKm = 0): (lon: number, lat: number) => F | null {
  const areas = features.map((f) => {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    return { f, polys, box: bbox({ type: 'FeatureCollection', features: [f as unknown as PolygonFeature] }) };
  });
  return (lon, lat) => {
    const near = (padLon: number, padLat: number) =>
      areas.filter(({ box: [x0, y0, x1, y1] }) => lon >= x0 - padLon && lon <= x1 + padLon && lat >= y0 - padLat && lat <= y1 + padLat);
    const inside = near(0, 0).find((a) => a.polys.some((p) => inPolygon(lon, lat, p)));
    if (inside || !reachKm) return inside?.f ?? null;
    let best: F | null = null;
    let km = reachKm;
    for (const a of near(reachKm / (111.32 * Math.cos((lat * Math.PI) / 180)), reachKm / 110.57)) {
      for (const p of a.polys) {
        const d = kmToRing(lon, lat, p[0]);
        if (d <= km) [best, km] = [a.f, d];
      }
    }
    return best;
  };
}

export function bbox(b: CatchmentBoundary): [number, number, number, number] {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of b.features) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const p of polys)
      for (const [x, y] of p[0]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
  }
  return [minX, minY, maxX, maxY];
}
