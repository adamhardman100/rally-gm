// The neighbourhoods in one council and how deprived each is. Fetched for the visitor's own council only.
import type { APIRoute } from 'astro';
import { deprivationByCouncil } from '../../../lib/more-data.ts';

export function getStaticPaths() {
  return [...deprivationByCouncil().keys()].map((council) => ({ params: { council } }));
}

export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(deprivationByCouncil().get(params.council!) ?? null), { headers: { 'Content-Type': 'application/json' } });
