// Helpers for publishers that put each new release at a new address: read the landing
// page, find the newest file's link, and turn postcodes into map positions.
import { getBytes } from './http.ts';

export const getText = async (url: string) => new TextDecoder('utf-8').decode(await getBytes(url));

/** Every link in a page's HTML whose address matches, in page order, made absolute. */
export function linksIn(html: string, pageUrl: string, pattern: RegExp): string[] {
  const links: string[] = [];
  for (const m of html.matchAll(/href="([^"]+)"/g)) {
    const href = m[1].replace(/&amp;/g, '&');
    if (pattern.test(href)) links.push(new URL(href, pageUrl).href);
  }
  return [...new Set(links)];
}

/** Every link on a page whose address matches, in page order, made absolute. */
export const findLinks = async (pageUrl: string, pattern: RegExp) => linksIn(await getText(pageUrl), pageUrl, pattern);

/** What a page turned out to be, for error messages: its title and size. */
export function describePage(html: string): string {
  const title = /<title[^>]*>([^<]*)/i.exec(html)?.[1].replace(/&amp;/g, '&').replace(/&raquo;/g, '»').replace(/\s+/g, ' ').trim();
  return `${title ? `"${title.slice(0, 80)}"` : 'no title'}, ${html.length.toLocaleString('en-GB')} characters`;
}

/** The UK financial year (April to March) a date falls in, `back` years earlier: "2026-27". */
export function financialYear(date: Date, back = 0): string {
  const start = date.getUTCFullYear() - (date.getUTCMonth() < 3 ? 1 : 0) - back;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export async function firstLink(pageUrl: string, pattern: RegExp, what: string): Promise<string> {
  const [link] = await findLinks(pageUrl, pattern);
  if (!link) throw new Error(`Could not find ${what} on ${new URL(pageUrl).host}`);
  return link;
}

/** Looks postcodes up 100 at a time with postcodes.io. Unknown postcodes are left out. */
export async function geocode(postcodes: string[]): Promise<Map<string, [lat: number, lon: number]>> {
  const found = new Map<string, [number, number]>();
  const unique = [...new Set(postcodes)];
  for (let i = 0; i < unique.length; i += 100) {
    const batch = unique.slice(i, i + 100);
    let done = false;
    for (let attempt = 0; attempt < 4 && !done; attempt++) {
      try {
        const res = await fetch('https://api.postcodes.io/postcodes?filter=postcode,latitude,longitude', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ postcodes: batch }),
          signal: AbortSignal.timeout(30_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { result: { query: string; result: { latitude: number | null; longitude: number | null } | null }[] };
        for (const r of body.result) {
          if (r.result?.latitude != null && r.result.longitude != null) found.set(r.query, [+r.result.latitude.toFixed(5), +r.result.longitude.toFixed(5)]);
        }
        done = true;
      } catch (e) {
        if (attempt === 3) throw e;
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      }
    }
  }
  return found;
}

/** "NORTHERN CARE ALLIANCE NHS FOUNDATION TRUST" -> "Northern Care Alliance NHS Foundation Trust". */
export const titleCase = (name: string) =>
  name
    .toLowerCase()
    .replace(/(^|[\s\-'(/])([a-z])/g, (_, gap: string, letter: string) => gap + letter.toUpperCase())
    .replace(/\b(And|Of|The|On|In|Upon|For)\b/g, (w) => w.toLowerCase())
    .replace(/\bNhs\b/g, 'NHS')
    .replace(/'S\b/g, "'s")
    .replace(/^./, (c) => c.toUpperCase());

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** "MSitAE-NOVEMBER-2026" or "RTT-October-2026" -> "2026-11". */
export function monthOf(period: string): string {
  const m = /([A-Za-z]+)-(\d{4})$/.exec(period.trim());
  const i = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  if (!m || i < 0) throw new Error(`Unrecognised period "${period}"`);
  return `${m[2]}-${String(i + 1).padStart(2, '0')}`;
}
