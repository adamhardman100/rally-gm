// Road collisions in which someone was killed or seriously injured, in one map tile.
import type { APIRoute } from 'astro';
import { collisionTiles } from '../../../lib/more-data.ts';

export function getStaticPaths() {
  return [...collisionTiles().tiles.keys()].map((tile) => ({ params: { tile } }));
}

export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(collisionTiles().tiles.get(params.tile!) ?? []), { headers: { 'Content-Type': 'application/json' } });
