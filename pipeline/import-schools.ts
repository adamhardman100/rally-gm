// Weekly check, published monthly: the latest Ofsted inspection result for every
// state-funded school in England, with where the school is.
import { csvRecords } from './lib/csv.ts';
import { readJson, writeJson, runJob } from './lib/io.ts';
import { firstLink, geocode, getText } from './lib/web.ts';

/**
 * How a school's latest result is recorded:
 *  - 'c' report card (inspections from November 2025): `value` counts the graded areas as
 *        "exceptional|strong|expected|needs attention|urgent improvement|safeguarding met (1/0)"
 *  - 'o' one overall grade (inspections before September 2024): `value` is 1 to 4
 *  - 'q' no overall grade (September 2024 to 2025): `value` is the quality of education grade, 1 to 4
 *  - 'u' a short visit that confirmed an earlier grade: `value` is Ofsted's wording
 *  - ''  no inspection on record
 */
export type SchoolRow = [
  urn: number,
  name: string,
  phase: string, // P primary, S secondary, X special, N nursery, A alternative provision
  lat: number,
  lon: number,
  kind: '' | 'c' | 'o' | 'q' | 'u',
  value: string,
  month: string, // of that inspection, "2026-03", or ''
  concern: string, // '', 'Special measures', 'Serious weaknesses' or 'Requires significant improvement'
];
export interface SchoolFile {
  asAt: string;
  url: string;
  schools: SchoolRow[];
}

const HOME = 'https://www.gov.uk/government/statistical-data-sets/monthly-management-information-ofsteds-school-inspections-outcomes';
const PHASE: Record<string, string> = { Primary: 'P', Secondary: 'S', Special: 'X', Nursery: 'N', 'Alternative provision': 'A' };
const CONCERN: Record<string, string> = { SM: 'Special measures', SWK: 'Serious weaknesses', RSI: 'Requires significant improvement' };
const CARD_AREAS = ['Inclusion', 'Curriculum and teaching', 'Achievement', 'Attendance and behaviour', 'Personal development and wellbeing', 'Early years (where applicable)', 'Post-16 provision (where applicable)', 'Leadership and governance'];
const CARD_GRADES = ['Exceptional', 'Strong standard', 'Expected standard', 'Needs attention', 'Urgent improvement'];
const has = (v: string | undefined) => !!v && v !== 'NULL';
/** "12/06/2024" -> "2024-06" */
const monthOf = (date: string) => (/^\d\d\/(\d\d)\/(\d{4})$/.exec(date) ? date.slice(6) + '-' + date.slice(3, 5) : '');

await runJob('ofsted-schools/all', async () => {
  const url = await firstLink(HOME, /latest_inspections_as_at[^/]*\.csv$/i, 'the latest inspections file');
  const previous = readJson<SchoolFile | null>('data/schools/schools.json', null);
  if (previous?.url === url) return `No newer file than ${previous.asAt}`;

  const wanted = ['URN', 'School name', 'Ofsted phase', 'Postcode', 'Inspection start date', 'Category of concern', 'Safeguarding standards', ...CARD_AREAS,
    'Inspection start date of latest OEIF graded inspection', 'Latest OEIF overall effectiveness', 'Latest OEIF quality of education',
    'Date of latest ungraded inspection', 'Ungraded inspection overall outcome', 'Most recent category of concern'];
  const records = csvRecords(await getText(url), wanted);
  if (records.length < 15_000) throw new Error(`Only ${records.length} schools in the file`);

  const places = await geocode(records.map((r) => r['Postcode']).filter(has));
  const schools: SchoolRow[] = [];
  let unplaced = 0;
  for (const r of records) {
    const at = places.get(r['Postcode']);
    if (!at) {
      unplaced++;
      continue;
    }
    let kind: SchoolRow[5] = '';
    let value = '';
    let month = '';
    if (has(r['Inspection start date'])) {
      kind = 'c';
      const counts = CARD_GRADES.map((g) => CARD_AREAS.filter((a) => r[a] === g).length);
      value = [...counts, r['Safeguarding standards'] === 'Met' ? 1 : 0].join('|');
      month = monthOf(r['Inspection start date']);
    } else if (has(r['Inspection start date of latest OEIF graded inspection'])) {
      const overall = r['Latest OEIF overall effectiveness'];
      const quality = r['Latest OEIF quality of education'];
      if (/^[1-4]$/.test(overall)) [kind, value] = ['o', overall];
      else if (/^[1-4]$/.test(quality)) [kind, value] = ['q', quality];
      month = kind ? monthOf(r['Inspection start date of latest OEIF graded inspection']) : '';
    }
    if (!kind && has(r['Ungraded inspection overall outcome'])) {
      kind = 'u';
      value = r['Ungraded inspection overall outcome'].replace(/\s*-\s*S5 Next$/i, '');
      month = monthOf(r['Date of latest ungraded inspection']);
    }
    // For older inspections the file gives the most recent concern ever recorded, which the school
    // may since have left, so only keep it when the latest grade is still the lowest one.
    const concern = CONCERN[kind === 'c' ? r['Category of concern'] : value === '4' ? r['Most recent category of concern'] : ''] ?? '';
    schools.push([Number(r['URN']), r['School name'], PHASE[r['Ofsted phase']] ?? 'P', at[0], at[1], kind, value, month, concern]);
  }
  if (schools.length < records.length * 0.95) throw new Error(`Only ${schools.length} of ${records.length} schools could be placed on the map`);
  if (previous && schools.length < previous.schools.length * 0.8) throw new Error(`School count fell from ${previous.schools.length} to ${schools.length}`);

  const asAt = /as_at_(\d+)_([A-Za-z]+)_(\d{4})/.exec(url);
  const head = JSON.stringify({ asAt: asAt ? `${asAt[1]} ${asAt[2]} ${asAt[3]}` : '', url });
  writeJson('data/schools/schools.json', schools, true, head.slice(0, -1) + ',"schools":', '}');
  return `${schools.length} schools (${unplaced} without a usable postcode)`;
});
