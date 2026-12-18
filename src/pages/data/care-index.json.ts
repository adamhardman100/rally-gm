// Which care tiles exist, and the date of the ratings.
import type { APIRoute } from 'astro';
import { careTiles } from '../../lib/more-data.ts';

export const GET: APIRoute = () => {
  const { asAt, tiles } = careTiles();
  return new Response(JSON.stringify(asAt ? { asAt, tiles: [...tiles.keys()] } : null), { headers: { 'Content-Type': 'application/json' } });
};
