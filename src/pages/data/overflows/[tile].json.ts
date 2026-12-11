// The storm overflows in one map tile. The map fetches only the tiles in view.
import type { APIRoute } from 'astro';
import { allOverflows } from '../../../lib/overflows.ts';

export function getStaticPaths() {
  return [...allOverflows().tiles.keys()].map((tile) => ({ params: { tile } }));
}

export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(allOverflows().tiles.get(params.tile!) ?? []), { headers: { 'Content-Type': 'application/json' } });
