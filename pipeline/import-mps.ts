// Weekly: every sitting MP with their party and constituency, from Parliament's own
// members list. Used to tell people who represents them.
import { getJson } from './lib/http.ts';
import { writeJson, runJob } from './lib/io.ts';

export interface Mp {
  id: number; // Parliament's id, used to link to the MP's contact page
  name: string;
  party: string;
  constituency: string;
}

interface Page {
  items?: { value: { id: number; nameDisplayAs: string; latestParty: { name: string } | null; latestHouseMembership: { membershipFrom: string; membershipEndDate: string | null } | null } }[];
  totalResults?: number;
}

await runJob('parliament-mps/all', async () => {
  const mps: Mp[] = [];
  for (let skip = 0; ; skip += 20) {
    const page = await getJson<Page>(`https://members-api.parliament.uk/api/Members/Search?House=1&IsCurrentMember=true&skip=${skip}&take=20`);
    const items = page.items ?? [];
    for (const { value: m } of items) {
      const seat = m.latestHouseMembership;
      if (!seat?.membershipFrom || seat.membershipEndDate) continue;
      mps.push({ id: m.id, name: m.nameDisplayAs, party: m.latestParty?.name ?? 'No party given', constituency: seat.membershipFrom });
    }
    if (items.length < 20 || skip > 2000) break;
  }
  // There are 650 seats. A few can be vacant, but far fewer means the list has changed shape.
  if (mps.length < 600) throw new Error(`Only ${mps.length} MPs returned`);
  if (new Set(mps.map((m) => m.constituency)).size !== mps.length) throw new Error('Two MPs listed for one constituency');
  mps.sort((a, b) => a.constituency.localeCompare(b.constituency));
  writeJson('data/people/mps.json', mps, true);
  return `${mps.length} MPs`;
});
