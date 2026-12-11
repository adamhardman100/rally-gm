// Serves the borough outlines for the map.
import type { APIRoute } from 'astro';
import { readJson } from '../../../pipeline/lib/io.ts';

export const GET: APIRoute = () => {
  const geo = readJson('data/areas/boroughs.geojson', { type: 'FeatureCollection', features: [] });
  return new Response(JSON.stringify(geo), { headers: { 'Content-Type': 'application/json' } });
};
