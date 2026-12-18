// Council tax, possession claims, recycling, road ratings and child poverty for every council, as one file.
import type { APIRoute } from 'astro';
import { buildCouncilFigures } from '../../lib/more-data.ts';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildCouncilFigures(Date.now())), { headers: { 'Content-Type': 'application/json' } });
