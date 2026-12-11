import type { APIRoute } from 'astro';
import { buildHousingFile } from '../../lib/local.ts';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildHousingFile(Date.now())), { headers: { 'Content-Type': 'application/json' } });
