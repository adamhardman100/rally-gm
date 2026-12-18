// The most signed open petitions in each constituency.
import type { APIRoute } from 'astro';
import { buildPetitions } from '../../lib/more-data.ts';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildPetitions(Date.now())), { headers: { 'Content-Type': 'application/json' } });
