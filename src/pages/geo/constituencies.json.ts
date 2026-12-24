// Serves the constituency outlines for the map. Only fetched when someone switches to them.
import type { APIRoute } from 'astro';
import { readJson } from '../../../pipeline/lib/io.ts';
import { OUTLINES } from '../../../pipeline/lib/constituencies.ts';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(readJson(OUTLINES, { type: 'FeatureCollection', features: [] })), { headers: { 'Content-Type': 'application/json' } });
