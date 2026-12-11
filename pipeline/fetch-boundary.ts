// One-off per catchment: downloads the Environment Agency's water body boundaries
// and river lines. Re-run only when a catchment is added or boundaries change.
import { getJson } from './lib/http.ts';
import { writeJson, runPerCatchment } from './lib/io.ts';

interface Feature {
  properties: { id: string; name: string; 'geometry-type': string };
  geometry: { type: string; coordinates: unknown };
}

const round = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(round) : typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v;

/** Rounds to about 10m and drops the repeated points that rounding creates. */
function tidy(coords: unknown): unknown {
  const r = round(coords) as unknown[];
  const dedupe = (line: number[][]) => line.filter((p, i) => i === 0 || p[0] !== line[i - 1][0] || p[1] !== line[i - 1][1]);
  const walk = (v: unknown[]): unknown =>
    Array.isArray(v[0]) && typeof (v[0] as unknown[])[0] === 'number' ? dedupe(v as number[][]) : v.map((x) => walk(x as unknown[]));
  return walk(r);
}

await runPerCatchment('ea-catchments', async (c) => {
  const url = `https://environment.data.gov.uk/catchment-planning/ManagementCatchment/${c.eaManagementCatchmentId}.geojson`;
  const fc = await getJson<{ features: Feature[] }>(url, 90_000);
  const pick = (kind: string) =>
    fc.features
      .filter((f) => f.properties['geometry-type'].endsWith('/' + kind))
      .map((f) => ({
        type: 'Feature',
        properties: { id: f.properties.id, name: f.properties.name },
        geometry: { type: f.geometry.type, coordinates: tidy(f.geometry.coordinates) },
      }));
  const polygons = pick('Catchment');
  const lines = pick('RiverLine');
  if (polygons.length === 0) throw new Error('No water body polygons returned');
  writeJson(`data/areas/${c.id}.catchment.geojson`, { type: 'FeatureCollection', features: polygons });
  writeJson(`data/areas/${c.id}.rivers.geojson`, { type: 'FeatureCollection', features: lines });
  return `${polygons.length} water bodies, ${lines.length} river lines`;
});
