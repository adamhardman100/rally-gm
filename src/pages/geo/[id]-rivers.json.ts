// Serves the river lines for the map as a separate file so pages stay small.
import type { APIRoute } from 'astro';
import { loadConfig, readJson } from '../../../pipeline/lib/io.ts';

export function getStaticPaths() {
  return loadConfig().catchments.map((c) => ({ params: { id: c.id } }));
}

export const GET: APIRoute = ({ params }) => {
  const geo = readJson(`data/areas/${params.id}.rivers.geojson`, { type: 'FeatureCollection', features: [] });
  return new Response(JSON.stringify(geo), { headers: { 'Content-Type': 'application/json' } });
};
