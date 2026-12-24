// Build time: what is inside each constituency (storm overflows, stations, schools), for the
// panel the map opens. Anything whose source has gone stale is left out, so the panel says
// "unavailable" and never shows old numbers. Figures councils publish are not split up here:
// they only exist for whole councils.
import { constituencyFinder, loadConstituencies } from '../../pipeline/lib/constituencies.ts';
import { allOverflows } from './overflows.ts';
import { schoolTiles } from './local.ts';
import { buildMapFile } from './home-data.ts';
import { schoolResult } from './area-data.ts';
import type { ConstituencyFile } from './area-data.ts';

const LISTED = 4; // how many overflows and schools the panel names

function build(now: number): Map<string, ConstituencyFile> {
  const at = constituencyFinder();
  const overflows = allOverflows(now);
  const schools = schoolTiles(now);
  const stations = buildMapFile(now).stations;
  const files = new Map<string, ConstituencyFile>(
    loadConstituencies().map((c) => [c.id, {
      overflows: overflows.total > 0 ? { total: 0, spilling: 0, recent: 0, offline: 0, listed: [] } : null,
      stations: stations.length ? [] : null,
      schools: schools.tiles.size ? { asAt: schools.asAt, total: 0, good: 0, mixed: 0, poor: 0, none: 0, listed: [] } : null,
    }]),
  );

  for (const row of [...overflows.tiles.values()].flat()) {
    const box = files.get(at(row[1], row[2]) ?? '')?.overflows;
    if (!box) continue;
    box.total++;
    if (row[3] !== 'quiet') box[row[3]]++;
    if (row[3] === 'spilling' || row[3] === 'recent') box.listed.push(row);
  }
  for (const [id, , lat, lon] of stations) files.get(at(lat, lon) ?? '')?.stations?.push(id);
  for (const row of [...schools.tiles.values()].flat()) {
    const box = files.get(at(row[3], row[4]) ?? '')?.schools;
    if (!box) continue;
    const { level } = schoolResult(row);
    box.total++;
    box[level]++;
    if (level === 'poor') box.listed.push(row);
  }
  for (const { overflows: o, schools: s } of files.values()) {
    // Spilling now first, then this week's, each by name.
    if (o) o.listed = o.listed.sort((a, b) => Number(b[3] === 'spilling') - Number(a[3] === 'spilling') || a[4].localeCompare(b[4])).slice(0, LISTED);
    if (s) s.listed = s.listed.sort((a, b) => a[1].localeCompare(b[1])).slice(0, LISTED);
  }
  return files;
}

let cached: Map<string, ConstituencyFile> | undefined;
/** Worked out once per build, keyed by constituency id. */
export const constituencyFiles = (now = Date.now()) => (cached ??= build(now));
