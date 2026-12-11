// Which map tile each overflow is in, so a shared link to one overflow can find it.
import type { APIRoute } from 'astro';
import { allOverflows } from '../../lib/overflows.ts';

export const GET: APIRoute = () => {
  const index = Object.fromEntries([...allOverflows().tiles].map(([tile, rows]) => [tile, rows.map((r) => r[0]).join(',')]));
  return new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } });
};
