// Publishes each river's summary as JSON. The weekly digest job will read this.
import type { APIRoute } from 'astro';
import { loadConfig } from '../../../../pipeline/lib/io.ts';
import type { Catchment } from '../../../../pipeline/lib/io.ts';
import { summariseRiver } from '../../../lib/rivers.ts';

export function getStaticPaths() {
  return loadConfig().catchments.map((c) => ({ params: { id: c.id }, props: { catchment: c } }));
}

export const GET: APIRoute = ({ props }) => {
  const now = Date.now();
  const s = summariseRiver(props.catchment as Catchment, now);
  const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
  const body = {
    area: { id: s.catchment.id, name: s.catchment.name, type: 'catchment' },
    generatedAt: iso(now),
    live: s.live && {
      validated: false,
      asOf: iso(s.live.asOf),
      recordingSince: iso(s.live.recordingSince),
      weekIncomplete: s.live.weekIncomplete,
      overflowsMonitored: s.live.total,
      spillingNow: s.live.spillingNow,
      monitorsOffline: s.live.offline,
      last7Days: s.live.week,
    },
    days: s.days,
    annual: s.annual && { validated: true, ...s.annual },
    sources: Object.values(s.sources).map((x) => ({
      name: x.source.name,
      publisher: x.source.publisher,
      url: x.source.url,
      licence: x.source.licence,
      attribution: x.source.attribution,
      lastUpdated: iso(x.lastSuccess),
      available: x.ok,
    })),
  };
  return new Response(JSON.stringify(body, null, 1), { headers: { 'Content-Type': 'application/json' } });
};
