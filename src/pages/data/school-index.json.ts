import type { APIRoute } from 'astro';
import { schoolTiles } from '../../lib/local.ts';

export const GET: APIRoute = () =>
  new Response(JSON.stringify({ asAt: schoolTiles().asAt, tiles: [...schoolTiles().tiles.keys()], cells: schoolTiles().cells }), { headers: { 'Content-Type': 'application/json' } });
