// GP practices, dentists, hospitals, care homes and home care in one map tile, with their CQC ratings.
import type { APIRoute } from 'astro';
import { careTiles } from '../../../lib/more-data.ts';

export function getStaticPaths() {
  return [...careTiles().tiles.keys()].map((tile) => ({ params: { tile } }));
}

export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(careTiles().tiles.get(params.tile!) ?? []), { headers: { 'Content-Type': 'application/json' } });
