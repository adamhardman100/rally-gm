import type { APIRoute } from 'astro';
import { buildHospitalFile } from '../../lib/local.ts';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildHospitalFile(Date.now())), { headers: { 'Content-Type': 'application/json' } });
