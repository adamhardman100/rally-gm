// Occasional: downloads a light outline of every council in England for the map,
// from the Office for National Statistics. This file also defines which councils
// the site covers. Re-run when council boundaries change (usually each April).
import { loadConfig, writeJson, runJob } from './lib/io.ts';
import { fetchOutlines } from './lib/councils.ts';

await runJob('ons-boundaries/all', async () => {
  const { streets } = loadConfig();
  const geo = await fetchOutlines(streets.boundaryService, { code: streets.boundaryCodeField, name: streets.boundaryNameField }, streets.boundaryWhere, 0.0015);
  if (geo.features.length < 250) throw new Error(`Only ${geo.features.length} council outlines returned`);
  writeJson('data/areas/councils.geojson', geo.features, true, '{"type":"FeatureCollection","features":', '}');
  return `${geo.features.length} council outlines`;
});
