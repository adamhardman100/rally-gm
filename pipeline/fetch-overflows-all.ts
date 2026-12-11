// Hourly: snapshots every English water company's live storm overflow feed for the map.
// Each feed is near-real-time and UNVALIDATED; the site labels it as such.
// Only the current state is kept (one line per overflow), so the files do not grow.
// The river pages keep their own history: see fetch-overflows.ts.
import { writeFileSync, mkdirSync } from 'node:fs';
import { getJson } from './lib/http.ts';
import { loadConfig, readJson, path, runJob } from './lib/io.ts';

/** One overflow, with short keys because there are thousands of them. */
export interface OverflowNow {
  id: string;
  lat: number;
  lon: number;
  w: string | null; // receiving watercourse
  s: number; // 1 spilling, 0 not spilling, -1 monitor offline
  ss: number | null; // when that status began
  es: number | null; // latest spill: start
  ee: number | null; // latest spill: end
}
export interface CompanyOverflows {
  snapshotAt: number;
  feedUpdatedAt: number | null;
  overflows: OverflowNow[];
}

interface Page {
  features?: { attributes: Record<string, unknown> }[];
  exceededTransferLimit?: boolean;
  error?: { message: string };
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

for (const company of loadConfig().overflowCompanies) {
  await runJob(`overflows-all/${company.id}`, async () => {
    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += 1000) {
      const q = new URLSearchParams({
        where: '1=1',
        outFields: '*',
        returnGeometry: 'false',
        resultOffset: String(offset),
        resultRecordCount: '1000',
        f: 'json',
      });
      const page = await getJson<Page>(`${company.feedUrl}/query?${q}`, 60_000);
      if (page.error) throw new Error(`Feed error: ${page.error.message}`);
      const got = page.features ?? [];
      // Companies spell the field names with different capitals, so compare them in lower case.
      rows.push(...got.map((f) => Object.fromEntries(Object.entries(f.attributes).map(([k, v]) => [k.toLowerCase(), v]))));
      if (!page.exceededTransferLimit || got.length === 0) break;
      if (offset > 30_000) throw new Error('Feed pagination did not finish');
    }

    const seen = new Set<string>();
    const overflows: OverflowNow[] = [];
    for (const a of rows) {
      const id = typeof a.id === 'string' ? a.id.trim() : '';
      const [lat, lon, status] = [num(a.latitude), num(a.longitude), num(a.status)];
      if (!id || seen.has(id) || lat === null || lon === null || status === null) continue;
      if (lat < 49 || lat > 56.5 || lon < -7 || lon > 2.5) continue; // not a real place in Great Britain
      if (![1, 0, -1].includes(status)) continue;
      seen.add(id);
      overflows.push({
        id,
        lat: round5(lat),
        lon: round5(lon),
        w: (typeof a.receivingwatercourse === 'string' && a.receivingwatercourse.trim()) || null,
        s: status,
        ss: num(a.statusstart),
        es: num(a.latesteventstart),
        ee: num(a.latesteventend),
      });
    }
    overflows.sort((a, b) => a.id.localeCompare(b.id));

    // Fail rather than publish a wrong zero if the feed comes back empty or gutted.
    const file = `data/overflows/${company.id}.json`;
    const previous = readJson<CompanyOverflows | null>(file, null);
    if (overflows.length === 0) throw new Error('Feed returned no usable overflows');
    if (previous && overflows.length < previous.overflows.length * 0.5) {
      throw new Error(`Feed returned ${overflows.length} overflows, previously ${previous.overflows.length}`);
    }

    const feedUpdatedAt = Math.max(0, ...rows.map((r) => num(r.lastupdated) ?? 0)) || null;
    mkdirSync(path('data/overflows'), { recursive: true });
    writeFileSync(
      path(file),
      `{"snapshotAt":${Date.now()},"feedUpdatedAt":${feedUpdatedAt},"overflows":[\n${overflows.map((o) => JSON.stringify(o)).join(',\n')}\n]}\n`,
    );
    return `${overflows.length} overflows, ${overflows.filter((o) => o.s === 1).length} spilling now`;
  });
}
