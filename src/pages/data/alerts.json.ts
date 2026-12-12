// What the accounts database reads on a timer to send alerts: the overflows spilling now and
// each station's latest four weeks. Open data only. The database fetches this file; nothing
// about any person ever travels the other way.
import type { APIRoute } from 'astro';
import { loadConfig, readJson } from '../../../pipeline/lib/io.ts';
import type { CompanyOverflows } from '../../../pipeline/fetch-overflows-all.ts';
import { allOverflows } from '../../lib/overflows.ts';
import { summariseTrains } from '../../lib/trains.ts';

export const GET: APIRoute = () => {
  const now = Date.now();
  const overflows = allOverflows(now);
  const since = new Map<string, number | null>();
  for (const company of overflows.companies.filter((c) => c.ok)) {
    for (const o of readJson<CompanyOverflows | null>(`data/overflows/${company.id}.json`, null)?.overflows ?? []) if (o.s === 1) since.set(o.id, o.ss);
  }
  const spilling: Record<string, [name: string, watercourse: string, since: number | null]> = {};
  for (const rows of overflows.tiles.values()) for (const r of rows) if (r[3] === 'spilling') spilling[r[0]] = [r[4], r[5], since.get(r[0]) ?? null];

  const { trains } = summariseTrains(now);
  const stations: Record<string, [name: string, cancelled: number | null, onTime: number | null]> = {};
  for (const s of trains?.stations ?? []) stations[s.id] = [s.name, s.latest.cancelled, s.latest.onTime];

  const feed = {
    site: loadConfig().site.name,
    spilling,
    snapshot: overflows.oldestSnapshot,
    period: trains ? JSON.stringify(trains.period) : null,
    periodName: trains?.periodName ?? null,
    englandCancelled: trains?.cancelled ?? null,
    stations,
  };
  return new Response(JSON.stringify(feed), { headers: { 'Content-Type': 'application/json' } });
};
