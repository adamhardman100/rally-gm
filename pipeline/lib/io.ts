// File helpers shared by the fetchers and the site build.
// Everything is resolved from the repo root, so always run via `npm run ...`.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const path = (...parts: string[]) => resolve(process.cwd(), ...parts);

export function readJson<T>(file: string, fallback: T): T {
  const p = path(file);
  if (!existsSync(p)) return fallback;
  return JSON.parse(readFileSync(p, 'utf8')) as T;
}

/** Writes an array as one item per line so git diffs stay readable. */
export function writeJson(file: string, value: unknown, onePerLine = false) {
  const p = path(file);
  mkdirSync(dirname(p), { recursive: true });
  const text =
    onePerLine && Array.isArray(value)
      ? '[\n' + value.map((v) => JSON.stringify(v)).join(',\n') + '\n]\n'
      : JSON.stringify(value, null, 1) + '\n';
  writeFileSync(p, text);
}

export interface SourceStatus {
  lastAttempt: string;
  lastSuccess: string | null;
  error: string | null;
}

const META = 'data/source-meta.json';

/** Records whether a fetch worked. The site uses this to show "data unavailable". */
export function recordSource(key: string, error: string | null) {
  const meta = readJson<Record<string, SourceStatus>>(META, {});
  const now = new Date().toISOString();
  meta[key] = {
    lastAttempt: now,
    lastSuccess: error ? (meta[key]?.lastSuccess ?? null) : now,
    error,
  };
  writeJson(META, meta);
}

export const readSourceMeta = () => readJson<Record<string, SourceStatus>>(META, {});

export interface Catchment {
  id: string;
  name: string;
  eaManagementCatchmentId: number;
  company: string;
  overflowFeedUrl: string;
  annualReturn: { year: number; sheetPrefix: string; zipUrl: string };
}

export interface PilotConfig {
  site: { name: string; descriptor: string };
  catchments: Catchment[];
  lines: unknown[];
  boroughs: unknown[];
}

export const loadConfig = () => readJson<PilotConfig | null>('pilot.config.json', null)!;

/** Runs one job per catchment; a failure is recorded and the others still run. */
export async function runPerCatchment(
  sourcePrefix: string,
  job: (c: Catchment) => Promise<string>,
) {
  let failed = false;
  for (const c of loadConfig().catchments) {
    const key = `${sourcePrefix}/${c.id}`;
    try {
      console.log(`${key}: ${await job(c)}`);
      recordSource(key, null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`${key}: FAILED: ${msg}`);
      recordSource(key, msg.slice(0, 300));
      failed = true;
    }
  }
  if (failed) process.exitCode = 1;
}
