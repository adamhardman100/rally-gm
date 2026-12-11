// The state schools in one map tile, with their latest Ofsted result.
import type { APIRoute } from 'astro';
import { schoolTiles } from '../../../lib/local.ts';

export function getStaticPaths() {
  return [...schoolTiles().tiles.keys()].map((tile) => ({ params: { tile } }));
}

export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(schoolTiles().tiles.get(params.tile!) ?? []), { headers: { 'Content-Type': 'application/json' } });
