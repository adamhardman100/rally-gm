// Browser side: turning a postcode into an area, shared by My area and the first steps
// after joining. The postcode goes to postcodes.io and nowhere else.
import { cleanPostcode, kmBetween } from './dom.ts';
import type { SavedArea } from './dom.ts';
import type { BoroughInfo, StationInfo } from './area-data.ts';

export type FoundArea = Omit<SavedArea, 'stations'>;

/** Looks a postcode up. Returns the area, or a sentence saying what went wrong. */
export async function findArea(typed: string, councils: Record<string, BoroughInfo>): Promise<{ area: FoundArea } | { problem: string }> {
  const postcode = cleanPostcode(typed);
  if (!postcode) return { problem: 'Enter a full UK postcode, like M1 1AE.' };
  try {
    const res = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(postcode)}`);
    if (res.status === 404) return { problem: "We couldn't find that postcode. Check it and try again." };
    if (!res.ok) throw new Error(String(res.status));
    const { result: r } = await res.json();
    const code = r?.codes?.admin_district as string | undefined;
    if (!code || !councils[code] || typeof r.latitude !== 'number') return { problem: `${r?.admin_district ?? 'That postcode'} is outside England. Rally covers England so far.` };
    return { area: { postcode: r.postcode, lat: r.latitude, lon: r.longitude, code, constituency: r.parliamentary_constituency ?? undefined, ward: r.admin_ward ?? undefined } };
  } catch {
    return { problem: 'The postcode lookup is not responding. Try again in a minute.' };
  }
}

/** The stations nearest a point, nearest first. */
export const stationsNear = (stations: StationInfo[], lat: number, lon: number, count = 40) =>
  stations.map((s) => ({ s, km: kmBetween(lat, lon, s.lat, s.lon) })).sort((a, b) => a.km - b.km).slice(0, count);
