// Occasional: downloads the outline of every parliamentary constituency in England, from the
// Office for National Statistics, and which councils each one covers. Two copies are kept: a
// light one the map draws, and a detailed one used to work out what is inside each. Re-run when
// constituency boundaries change (the last change was July 2024) or after fetch:councils.
import { loadConfig, writeJson, runJob } from './lib/io.ts';
import { getJson } from './lib/http.ts';
import { fetchOutlines, loadCouncils } from './lib/councils.ts';
import type { Council } from './lib/councils.ts';
import { bbox } from './lib/geo.ts';
import type { PolygonFeature } from './lib/geo.ts';
import { OUTLINES, DETAIL, SHORE_KM } from './lib/constituencies.ts';

const ENGLAND = 543; // seats since the 2023 review
const box = (f: PolygonFeature) => bbox({ type: 'FeatureCollection', features: [f] });

/** Pairs of constituency and council codes that share at least one ward. */
async function councilsOf(service: string, codeField: string, councilField: string): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    const q = new URLSearchParams({
      where: `${codeField} LIKE 'E%'`,
      outFields: `${codeField},${councilField}`,
      orderByFields: `${codeField},${councilField}`,
      returnDistinctValues: 'true',
      returnGeometry: 'false',
      resultOffset: String(offset),
      resultRecordCount: String(PAGE),
      f: 'json',
    });
    const rows = (await getJson<{ features?: { attributes: Record<string, string> }[] }>(`${service}/query?${q}`, 60_000)).features ?? [];
    for (const { attributes: a } of rows) found.set(a[codeField], [...(found.get(a[codeField]) ?? []), a[councilField]]);
    if (rows.length < PAGE) return found;
  }
}

await runJob('ons-constituencies/all', async () => {
  const { boundaryService, codeField, nameField, lookupService, lookupCouncilField } = loadConfig().constituencies;
  const fields = { code: codeField, name: nameField };
  const england = `${codeField} LIKE 'E%'`;
  const [light, detail, neighbours, councils] = await Promise.all([
    fetchOutlines(boundaryService, fields, england, 0.0015),
    fetchOutlines(boundaryService, fields, england, undefined, 5),
    fetchOutlines(boundaryService, fields, `${codeField} LIKE 'W%' OR ${codeField} LIKE 'S%'`, 0.0003, 5),
    councilsOf(lookupService, codeField, lookupCouncilField),
  ]);
  for (const set of [light, detail]) if (set.features.length !== ENGLAND) throw new Error(`${set.features.length} constituency outlines returned, not ${ENGLAND}`);

  const known = new Set(loadCouncils().map((c) => c.code));
  const covered = new Set([...councils.values()].flat());
  const strays = [...covered].filter((c) => !known.has(c));
  if (strays.length || covered.size !== known.size) throw new Error(`The councils do not match the ones on the map (${covered.size} of ${known.size}; unknown: ${strays.join(', ') || 'none'})`);
  const drawn: (PolygonFeature & { properties: Council })[] = light.features;
  const outlines = drawn.map((f) => {
    const list = councils.get(f.properties.code);
    if (!list) throw new Error(`No council found for ${f.properties.name}`);
    return { ...f, properties: { ...f.properties, councils: list } };
  });

  // Keep only the Welsh and Scottish constituencies that could touch an English one.
  const pad = SHORE_KM / 60; // a little over 1 km either way, in degrees
  const boxes = detail.features.map(box);
  const border = neighbours.features.filter((f) => {
    const [x0, y0, x1, y1] = box(f);
    return boxes.some(([a0, b0, a1, b1]) => x0 <= a1 + pad && x1 >= a0 - pad && y0 <= b1 + pad && y1 >= b0 - pad);
  });

  writeJson(OUTLINES, outlines, true, '{"type":"FeatureCollection","features":', '}');
  writeJson(DETAIL, [...detail.features, ...border], true, '{"type":"FeatureCollection","features":', '}');
  const split = outlines.filter((f) => f.properties.councils.length > 1).length;
  return `${outlines.length} constituencies, ${split} of them in more than one council, and ${border.length} just over the border`;
});
