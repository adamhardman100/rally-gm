// Which collision tiles exist, and the years they cover.
import type { APIRoute } from 'astro';
import { collisionTiles } from '../../lib/more-data.ts';

export const GET: APIRoute = () => {
  const { years, tiles } = collisionTiles();
  return new Response(JSON.stringify(years ? { years, tiles: [...tiles.keys()] } : null), { headers: { 'Content-Type': 'application/json' } });
};
