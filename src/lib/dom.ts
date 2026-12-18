// Small browser helpers shared by the map and the My area page.

/** Builds an element. Text only ever goes in as text, never as HTML. */
export function h(tag: string, attrs: Record<string, string> = {}, ...children: (Node | string)[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

/** Distance between two points in km. Accurate enough over a few miles. */
export function kmBetween(aLat: number, aLon: number, bLat: number, bLon: number) {
  const rad = Math.PI / 180;
  const x = (bLon - aLon) * rad * Math.cos(((aLat + bLat) / 2) * rad);
  const y = (bLat - aLat) * rad;
  return Math.sqrt(x * x + y * y) * 6371;
}

/** Tidies what someone typed into "M1 1AE" form, or returns null if it can't be a UK postcode. */
export function cleanPostcode(input: string): string | null {
  const p = input.trim().toUpperCase().replace(/\s+/g, '');
  return /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(p) ? p : null;
}

// The visitor's saved area. It lives only in their browser; we never receive it.
export interface SavedArea {
  postcode: string;
  lat: number;
  lon: number;
  code: string; // ONS code of the borough
  stations: string[]; // station ids, home first
  constituency?: string; // parliamentary constituency; missing on areas saved before this was added
  ward?: string;
  wardCode?: string; // ONS ward code; missing on areas saved before December 2026
  lsoa?: string; // the small neighbourhood (LSOA 2021) the postcode is in, for deprivation figures
}
const KEY = 'rally.area';
export function loadArea(): SavedArea | null {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return a && typeof a.postcode === 'string' && typeof a.lat === 'number' && typeof a.lon === 'number' && Array.isArray(a.stations) ? a : null;
  } catch {
    return null; // storage blocked or the saved value is damaged
  }
}
export function saveArea(a: SavedArea | null) {
  try {
    if (a) localStorage.setItem(KEY, JSON.stringify(a));
    else localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
