// Every station and council in England for the map, as one small file.
import type { APIRoute } from 'astro';
import { buildMapFile } from '../../lib/home-data.ts';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildMapFile(Date.now())), { headers: { 'Content-Type': 'application/json' } });
