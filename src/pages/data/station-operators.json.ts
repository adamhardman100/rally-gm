// The train companies at each station, loaded only when someone opens a station.
import type { APIRoute } from 'astro';
import { buildOperatorFile } from '../../lib/home-data.ts';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildOperatorFile(Date.now())), { headers: { 'Content-Type': 'application/json' } });
