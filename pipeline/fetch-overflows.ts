// Hourly: snapshots the live storm overflow feed and updates the spill history.
// The feed is near-real-time and UNVALIDATED; the site labels it as such.
import { getJson } from './lib/http.ts';
import { readJson, writeJson, runPerCatchment } from './lib/io.ts';
import { bbox, findWaterBody } from './lib/geo.ts';
import type { CatchmentBoundary } from './lib/geo.ts';
import { mergeSnapshot } from './lib/events.ts';
import type { SpillEvent, FeedRow } from './lib/events.ts';

interface Attrs {
  Id: string;
  Status: number;
  StatusStart: number | null;
  LatestEventStart: number | null;
  LatestEventEnd: number | null;
  Latitude: number;
  Longitude: number;
  ReceivingWaterCourse: string | null;
  LastUpdated: number | null;
}
interface Page {
  features?: { attributes: Attrs }[];
  exceededTransferLimit?: boolean;
  error?: { message: string };
}

export interface OverflowState {
  recordingSince: number;
  snapshotAt: number;
  feedUpdatedAt: number | null;
  overflows: {
    id: string;
    lat: number;
    lon: number;
    watercourse: string | null;
    waterBody: string;
    status: number;
    statusStart: number | null;
  }[];
}

await runPerCatchment('overflows-live', async (c) => {
  const boundary = readJson<CatchmentBoundary | null>(`data/areas/${c.id}.catchment.geojson`, null);
  if (!boundary) throw new Error('No catchment boundary. Run `npm run fetch:boundary` first.');

  const rows: Attrs[] = [];
  for (let offset = 0; ; offset += 1000) {
    const q = new URLSearchParams({
      where: '1=1',
      geometry: bbox(boundary).join(','),
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      outFields: '*',
      returnGeometry: 'false',
      orderByFields: 'OBJECTID',
      resultOffset: String(offset),
      resultRecordCount: '1000',
      f: 'json',
    });
    const page = await getJson<Page>(`${c.overflowFeedUrl}/query?${q}`);
    if (page.error) throw new Error(`Feed error: ${page.error.message}`);
    rows.push(...(page.features ?? []).map((f) => f.attributes));
    if (!page.exceededTransferLimit) break;
    if (offset > 20_000) throw new Error('Feed pagination did not finish');
  }

  const now = Date.now();
  const stateFile = `data/rivers/${c.id}/overflows.json`;
  const eventsFile = `data/rivers/${c.id}/events.json`;
  const previous = readJson<OverflowState | null>(stateFile, null);

  const overflows: OverflowState['overflows'] = [];
  const feed: FeedRow[] = [];
  for (const a of rows) {
    if (!a.Id || typeof a.Latitude !== 'number' || typeof a.Longitude !== 'number') continue;
    const body = findWaterBody(boundary, a.Longitude, a.Latitude);
    if (!body) continue;
    overflows.push({
      id: a.Id,
      lat: Math.round(a.Latitude * 1e5) / 1e5,
      lon: Math.round(a.Longitude * 1e5) / 1e5,
      watercourse: a.ReceivingWaterCourse?.trim() || null,
      waterBody: body.properties.name,
      status: a.Status,
      statusStart: a.StatusStart,
    });
    feed.push({ id: a.Id, status: a.Status, statusStart: a.StatusStart, eventStart: a.LatestEventStart, eventEnd: a.LatestEventEnd });
  }
  overflows.sort((a, b) => a.id.localeCompare(b.id));

  // Fail rather than publish a wrong zero if the feed comes back empty or gutted.
  if (overflows.length === 0) throw new Error('Feed returned no overflows in the catchment');
  if (previous && overflows.length < previous.overflows.length * 0.5) {
    throw new Error(`Feed returned ${overflows.length} overflows, previously ${previous.overflows.length}`);
  }

  const events = mergeSnapshot(readJson<SpillEvent[]>(eventsFile, []), feed, now);
  writeJson(eventsFile, events, true);
  writeJson(stateFile, {
    recordingSince: previous?.recordingSince ?? now,
    snapshotAt: now,
    feedUpdatedAt: Math.max(0, ...rows.map((r) => r.LastUpdated ?? 0)) || null,
    overflows,
  } satisfies OverflowState);

  const spilling = overflows.filter((o) => o.status === 1).length;
  return `${overflows.length} overflows, ${spilling} spilling now, ${events.length} events on record`;
});
