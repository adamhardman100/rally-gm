// What is inside one constituency. The map fetches it when someone picks that constituency.
import type { APIRoute } from 'astro';
import { constituencyFiles } from '../../../lib/constituencies.ts';

export function getStaticPaths() {
  return [...constituencyFiles().keys()].map((id) => ({ params: { id } }));
}

export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(constituencyFiles().get(params.id!) ?? null), { headers: { 'Content-Type': 'application/json' } });
