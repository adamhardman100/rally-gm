// Build time: the branches of Rally and the councils each one covers, read from
// pilot.config.json. The first branch is `site.branch` with `boroughs`. To add another,
// add it to an optional `branches` list in that file (id, name, councilCodes) and add the
// same branch to the `branches` and `branch_councils` tables in the database.
import { loadConfig } from '../../pipeline/lib/io.ts';
import { loadCouncils, councilId } from '../../pipeline/lib/councils.ts';

export interface SiteBranch {
  id: string; // used in the page address and in the database, e.g. "greater-manchester"
  name: string;
  councils: { id: string; name: string; code: string }[];
}

export function siteBranches(): SiteBranch[] {
  const config = loadConfig() as ReturnType<typeof loadConfig> & { branches?: { id: string; name: string; councilCodes: string[] }[] };
  const first: SiteBranch = { id: councilId(config.site.branch), name: config.site.branch, councils: config.boroughs.map((b) => ({ id: b.id, name: b.name, code: b.onsCode })) };
  const all = loadCouncils();
  const more = (config.branches ?? []).map((b) => ({ id: b.id, name: b.name, councils: all.filter((c) => b.councilCodes.includes(c.code)) }));
  return [first, ...more].map((b) => ({ ...b, councils: [...b.councils].sort((x, y) => x.name.localeCompare(y.name)) }));
}

/** Council code -> the branch that covers it, for pages that link someone to their branch. */
export const branchByCouncil = (): Record<string, { id: string; name: string }> =>
  Object.fromEntries(siteBranches().flatMap((b) => b.councils.map((c) => [c.code, { id: b.id, name: b.name }])));
