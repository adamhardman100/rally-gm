// Browser side: turning a postcode into an area, shared by My area and the first steps
// after joining. The postcode goes to postcodes.io and nowhere else.
import { cleanPostcode, kmBetween, loadArea, saveArea } from './dom.ts';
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
    return { area: { postcode: r.postcode, lat: r.latitude, lon: r.longitude, code, ...codesOf(r) } };
  } catch {
    return { problem: 'The postcode lookup is not responding. Try again in a minute.' };
  }
}

interface PostcodeResult {
  parliamentary_constituency?: string;
  admin_ward?: string;
  codes?: { admin_ward?: string; lsoa21?: string; lsoa?: string };
}
const codesOf = (r: PostcodeResult) => ({
  constituency: r.parliamentary_constituency ?? undefined,
  ward: r.admin_ward ?? undefined,
  wardCode: r.codes?.admin_ward ?? undefined,
  lsoa: r.codes?.lsoa21 ?? r.codes?.lsoa ?? undefined,
});

const completing = new Map<string, Promise<SavedArea>>();
/**
 * Areas saved before constituencies, ward codes and neighbourhoods were added look their
 * postcode up once more, and keep what they find on this device. Resolves to the area as it
 * is if the lookup fails.
 */
export function completeArea(area: SavedArea): Promise<SavedArea> {
  if (area.constituency && area.wardCode && area.lsoa) return Promise.resolve(area);
  if (!completing.has(area.postcode)) {
    completing.set(
      area.postcode,
      fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(area.postcode.replace(/\s+/g, ''))}`)
        .then(async (res) => {
          if (!res.ok) return area;
          const { result } = (await res.json()) as { result?: PostcodeResult };
          if (!result) return area;
          const done = { ...area, ...codesOf(result) };
          if (loadArea()?.postcode === area.postcode) saveArea(done);
          return done;
        })
        .catch(() => area),
    );
  }
  return completing.get(area.postcode)!;
}

/** The stations nearest a point, nearest first. */
export const stationsNear = (stations: StationInfo[], lat: number, lon: number, count = 40) =>
  stations.map((s) => ({ s, km: kmBetween(lat, lon, s.lat, s.lon) })).sort((a, b) => a.km - b.km).slice(0, count);
