// Works out how regularly the spill checks are landing, and how much of Cloudflare's
// monthly build allowance has been used. Used by `npm run check:schedule`.
import { HOUR } from './time.ts';

const MINUTE = 60_000;

/** Put in front of a commit message, this tells Cloudflare Pages not to rebuild the site for it. */
export const SKIP_BUILD = '[CF-Pages-Skip]';

/** Cloudflare Pages' free plan: builds per calendar month. */
export const BUILD_LIMIT = 500;

export interface Gaps {
  checks: number;
  typicalMinutes: number | null; // the median
  longestMinutes: number | null;
  sinceLastMinutes: number | null;
}

/** Gaps between checks from `from` to `now`. The wait since the last check counts towards the longest. */
export function gapsBetween(times: number[], from: number, now: number): Gaps {
  const t = times.filter((x) => x >= from && x <= now).sort((a, b) => a - b);
  if (t.length === 0) return { checks: 0, typicalMinutes: null, longestMinutes: null, sinceLastMinutes: null };
  const between = t.slice(1).map((x, i) => (x - t[i]) / MINUTE);
  const sorted = [...between].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length === 0 ? null : sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const sinceLast = (now - t[t.length - 1]) / MINUTE;
  return {
    checks: t.length,
    typicalMinutes: median === null ? null : Math.round(median),
    longestMinutes: Math.round(Math.max(sinceLast, ...between)),
    sinceLastMinutes: Math.round(sinceLast),
  };
}

/** Roughly hourly: the usual gap is about an hour and none is long enough to bring up the site's banner. */
export const isRoughlyHourly = (g: Gaps) => g.typicalMinutes !== null && g.typicalMinutes <= 75 && g.longestMinutes! * MINUTE < 3 * HOUR;

export const triggersBuild = (message: string) => !message.startsWith(SKIP_BUILD);
