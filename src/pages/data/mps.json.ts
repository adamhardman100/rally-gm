// Every MP by constituency, for the "Who represents you" card.
import type { APIRoute } from 'astro';
import { readJson } from '../../../pipeline/lib/io.ts';
import type { Mp } from '../../../pipeline/import-mps.ts';
import { sourceState } from '../../lib/sources.ts';
import { placeKey } from '../../lib/area-data.ts';
import type { MpFile } from '../../lib/area-data.ts';

export const GET: APIRoute = () => {
  const ok = sourceState('parliament-mps', null, Date.now()).ok;
  const mps = ok ? readJson<Mp[]>('data/people/mps.json', []) : [];
  const file: MpFile = Object.fromEntries(mps.map((m) => [placeKey(m.constituency), [m.name, m.party, m.id]]));
  return new Response(JSON.stringify(file), { headers: { 'Content-Type': 'application/json' } });
};
