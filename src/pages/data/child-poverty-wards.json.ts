// Child poverty for every ward, fetched only when someone looks at their own area.
import type { APIRoute } from 'astro';
import { buildWardPoverty } from '../../lib/more-data.ts';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildWardPoverty(Date.now())), { headers: { 'Content-Type': 'application/json' } });
