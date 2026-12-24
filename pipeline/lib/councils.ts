// Councils (local authority districts) in England: their names, codes and outlines.
import { getJson } from './http.ts';
import { readJson } from './io.ts';
import type { CatchmentBoundary, PolygonFeature } from './geo.ts';

export interface Council {
  id: string; // used in page addresses, e.g. "stockport"
  name: string;
  code: string; // ONS code, e.g. "E08000007"
}

/** "Bristol, City of" -> "Bristol"; "Herefordshire, County of" -> "Herefordshire". */
export const councilName = (official: string) => official.replace(/,\s*(City|County) of$/i, '').trim();

export const councilId = (name: string) =>
  councilName(name)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

interface Feature {
  properties: Record<string, string>;
  geometry: PolygonFeature['geometry'];
}

/**
 * Downloads outlines of councils, or of any other set of areas, from the Office for National
 * Statistics. `simplify` is in degrees: leave it out for full detail (large), or pass about
 * 0.0015 for a light outline that is good enough to draw on a national map. `decimals` is how
 * finely each point is placed: 4 is about 10 metres, 5 about one.
 */
export async function fetchOutlines(
  service: string,
  fields: { code: string; name: string },
  where: string,
  simplify?: number,
  decimals = 4,
): Promise<CatchmentBoundary & { features: (PolygonFeature & { properties: Council })[] }> {
  const features: (PolygonFeature & { properties: Council })[] = [];
  const PAGE = simplify ? 60 : 15; // full-detail answers are big, and the service cuts off ones that are too big
  for (let offset = 0; ; offset += PAGE) {
    const q = new URLSearchParams({
      where,
      outFields: `${fields.code},${fields.name}`,
      orderByFields: fields.code,
      outSR: '4326',
      geometryPrecision: String(decimals),
      resultOffset: String(offset),
      resultRecordCount: String(PAGE),
      f: 'geojson',
    });
    if (simplify) q.set('maxAllowableOffset', String(simplify));
    const page = await getJson<{ features?: Feature[] }>(`${service}/query?${q}`, 120_000);
    const got = page.features ?? [];
    for (const f of got) {
      if (!f.geometry) continue;
      const name = councilName(f.properties[fields.name]);
      features.push({ type: 'Feature', properties: { id: councilId(name), name, code: f.properties[fields.code] }, geometry: f.geometry } as never);
    }
    if (got.length < PAGE) break;
  }
  const ids = new Set(features.map((f) => f.properties.id));
  if (ids.size !== features.length) throw new Error('Two areas ended up with the same id');
  return { type: 'FeatureCollection', features };
}

/** The councils the site knows about, read from the saved outlines. */
export function loadCouncils(): Council[] {
  const geo = readJson<{ features: { properties: Council }[] } | null>('data/areas/councils.geojson', null);
  return (geo?.features ?? []).map((f) => f.properties).sort((a, b) => a.name.localeCompare(b.name));
}
