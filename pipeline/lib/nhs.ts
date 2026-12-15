// Finding NHS England's newest monthly statistics file. NHS England keeps one page per
// financial year ("...-2026-27/"), linked from each statistics home page.
import { linksIn, describePage, financialYear, getText } from './web.ts';

/** The financial year at the end of a year page's address: "2026-27". */
export const yearOf = (link: string) => /(20\d\d-\d\d)\/?$/.exec(link)?.[1] ?? '';

/**
 * The newest file matching `file`. Looks on the newest two year pages, so the file is still
 * found in April before the new year's page has one. If the home page lists no year pages,
 * tries this year's and last year's usual addresses instead: on 15 December 2026 GitHub's
 * servers were sent a home page without the links, though it was fine from a home computer.
 * `slug` is the year page address before the year, e.g. "rtt-data-".
 */
export async function newestFile(home: string, slug: string, file: RegExp, what: string, now = new Date()) {
  const homeHtml = await getText(home);
  const listed = linksIn(homeHtml, home, new RegExp(`/${slug}20\\d\\d-\\d\\d/?$`)).sort((a, b) => yearOf(b).localeCompare(yearOf(a)));
  const guessed = !listed.length;
  const pages = guessed ? [0, 1].map((back) => `${home}${slug}${financialYear(now, back)}/`) : listed.slice(0, 2);
  const seen: string[] = [];
  for (const page of pages) {
    let html: string;
    try {
      html = await getText(page);
    } catch (e) {
      seen.push(`${yearOf(page)}: ${e instanceof Error ? e.message : e}`);
      continue;
    }
    const [url] = linksIn(html, page, file);
    if (url) return { url, note: guessed ? ` (home page had no year links, ${describePage(homeHtml)}; found by the usual address)` : '' };
    seen.push(`${yearOf(page)}: ${describePage(html)}`);
  }
  const homeNote = guessed ? `the home page had no year links (${describePage(homeHtml)}); ` : '';
  throw new Error(`Could not find ${what}: ${homeNote}year pages gave ${seen.join('; ')}`);
}
