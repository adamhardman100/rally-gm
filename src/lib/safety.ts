// Browser side: crime and antisocial behaviour reported near a point, straight from
// Police.uk. Nothing is stored by us. The location is rounded to about 100 metres before
// it is sent, so the exact postcode is not shared.

export interface SafetyData {
  status: 'ok';
  month: string; // e.g. "October 2026"
  total: number;
  antisocial: number;
  categories: { name: string; count: number }[]; // most reported first
  streets: { name: string; count: number }[]; // most reported first
  points: { lat: number; lon: number; count: number }[]; // anonymised map points
}
export type Safety = SafetyData | { status: 'nodata'; force: string } | { status: 'error' };

const NAMES: Record<string, string> = {
  'anti-social-behaviour': 'Antisocial behaviour',
  'violent-crime': 'Violence and sexual offences',
  'criminal-damage-arson': 'Criminal damage and arson',
  'theft-from-the-person': 'Theft from the person',
  'possession-of-weapons': 'Possession of weapons',
  'public-order': 'Public order',
  'vehicle-crime': 'Vehicle crime',
  'bicycle-theft': 'Bicycle theft',
  'other-theft': 'Other theft',
  'other-crime': 'Other crime',
};
const categoryName = (slug: string) => NAMES[slug] ?? slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, ' ');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

interface Crime {
  category: string;
  month: string; // "2026-10"
  location: { latitude: string; longitude: string; street: { name: string } };
}

const cache = new Map<string, Promise<Safety>>();

/**
 * Crimes reported within a mile of the point in the latest month Police.uk has.
 * `noData` lists the police forces that do not send street-level figures (force id -> name).
 */
export function loadSafety(lat: number, lon: number, noData: Record<string, string>): Promise<Safety> {
  const at = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  if (!cache.has(at)) cache.set(at, fetchSafety(at, noData));
  return cache.get(at)!;
}

async function fetchSafety(at: string, noData: Record<string, string>): Promise<Safety> {
  try {
    const [lat, lon] = at.split(',');
    const where = await fetch(`https://data.police.uk/api/locate-neighbourhood?q=${at}`);
    const force = where.ok ? ((await where.json()) as { force?: string }).force : undefined;
    if (force && noData[force]) return { status: 'nodata', force: noData[force] };

    const res = await fetch(`https://data.police.uk/api/crimes-street/all-crime?lat=${lat}&lng=${lon}`);
    if (!res.ok) return { status: 'error' };
    const crimes = (await res.json()) as Crime[];
    if (!Array.isArray(crimes) || crimes.length === 0) return { status: 'error' };

    const tally = (key: (c: Crime) => string) => {
      const counts = new Map<string, number>();
      for (const c of crimes) counts.set(key(c), (counts.get(key(c)) ?? 0) + 1);
      return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
    };
    const [year, month] = crimes[0].month.split('-').map(Number);
    return {
      status: 'ok',
      month: `${MONTHS[month - 1]} ${year}`,
      total: crimes.length,
      antisocial: crimes.filter((c) => c.category === 'anti-social-behaviour').length,
      categories: tally((c) => categoryName(c.category)),
      streets: tally((c) => c.location.street.name.replace(/^On or near /i, '')),
      points: tally((c) => `${c.location.latitude},${c.location.longitude}`).map(({ name, count }) => {
        const [y, x] = name.split(',').map(Number);
        return { lat: y, lon: x, count };
      }),
    };
  } catch {
    return { status: 'error' };
  }
}
