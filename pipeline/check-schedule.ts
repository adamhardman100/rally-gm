// Says in plain English whether the spill checks are landing about once an hour, and how many
// of the month's site rebuilds have been used. Reads the public history on GitHub; changes nothing.
// Usage: npm run check:schedule            (the last 24 hours)
//        npm run check:schedule -- 72      (the last 72 hours)
import { getJson } from './lib/http.ts';
import { HOUR, formatDateTime } from './lib/time.ts';
import { BUILD_LIMIT, gapsBetween, isRoughlyHourly, triggersBuild } from './lib/schedule.ts';

const REPO = 'adamhardman100/rally-gm';

interface Commit {
  commit: { message: string; committer: { date: string } };
}

async function commitsSince(from: number, folder = ''): Promise<Commit[]> {
  const found: Commit[] = [];
  for (let page = 1; page <= 20; page++) {
    const q = new URLSearchParams({ sha: 'main', since: new Date(from).toISOString(), per_page: '100', page: String(page) });
    if (folder) q.set('path', folder);
    const got = await getJson<Commit[]>(`https://api.github.com/repos/${REPO}/commits?${q}`);
    found.push(...got);
    if (got.length < 100) break;
  }
  return found;
}

const hours = Number(process.argv[2] ?? 24);
if (!(hours > 0)) throw new Error('Give a number of hours, for example: npm run check:schedule -- 72');

const now = Date.now();
const from = now - hours * HOUR;
const g = gapsBetween((await commitsSince(from, 'data/overflows')).map((c) => Date.parse(c.commit.committer.date)), from, now);

if (g.checks === 0) {
  console.log(`No spill checks landed in the last ${hours} hours. The hourly timer is not working.`);
} else {
  console.log(`Spill checks in the last ${hours} hours: ${g.checks} (about ${Math.round(hours)} expected).`);
  console.log(`Last one: ${formatDateTime(now - g.sinceLastMinutes! * 60_000)}, ${g.sinceLastMinutes} minutes ago.`);
  console.log(`Usual gap: ${g.typicalMinutes ?? '?'} minutes. Longest gap: ${g.longestMinutes} minutes.`);
  console.log(isRoughlyHourly(g) ? 'Good: checks are landing about once an hour.' : 'Not hourly: see "The hourly timer" in README.md.');
}

const today = new Date(now);
const monthStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1);
const builds = (await commitsSince(monthStart)).filter((c) => triggersBuild(c.commit.message)).length;
const perDay = builds / ((now - monthStart) / (24 * HOUR));
const daysInMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate();
console.log(
  `Site rebuilds this month: about ${builds} of Cloudflare's ${BUILD_LIMIT}. At this rate the month ends on about ${Math.round(perDay * daysInMonth)}.`,
);
