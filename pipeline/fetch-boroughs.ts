// One-off: downloads borough outlines for the map from the Office for National
// Statistics. Re-run only when boroughs are added to pilot.config.json.
import { getJson } from './lib/http.ts';
import { loadConfig, writeJson, runJob } from './lib/io.ts';

interface Feature {
  type: 'Feature';
  properties: Record<string, string>;
  geometry: unknown;
}

await runJob('ons-boundaries/all', async () => {
  const { boroughs, streets } = loadConfig();
  const field = streets.boundaryCodeField;
  const q = new URLSearchParams({
    where: `${field} IN (${boroughs.map((b) => `'${b.onsCode}'`).join(',')})`,
    outFields: field,
    outSR: '4326',
    geometryPrecision: '4',
    f: 'geojson',
  });
  const fc = await getJson<{ features?: Feature[] }>(`${streets.boundaryService}/query?${q}`, 60_000);
  const features = (fc.features ?? []).map((f) => {
    const b = boroughs.find((x) => x.onsCode === f.properties[field]);
    if (!b) throw new Error(`Unexpected area ${f.properties[field]}`);
    return { type: 'Feature', properties: { id: b.id, name: b.name, code: b.onsCode }, geometry: f.geometry };
  });
  const missing = boroughs.filter((b) => !features.some((f) => f.properties.id === b.id));
  if (missing.length) throw new Error(`No boundary for ${missing.map((b) => b.name).join(', ')}`);
  writeJson('data/areas/boroughs.geojson', { type: 'FeatureCollection', features });
  return `${features.length} borough outlines`;
});
