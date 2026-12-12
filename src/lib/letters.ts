// Browser side: drafts the letter for a campaign action ("email your MP", "complain to the
// company") from the area a person saved and the site's open data. The letter is written and
// kept in the person's own browser. Rally never receives it.
import { loadArea } from './dom.ts';
import { findMp, loadOperators, overflowsNear } from './area-data.ts';
import type { MyData } from './account.ts';

export type ActionKind = 'mp' | 'water' | 'train';
export const ACTION_NAMES: Record<ActionKind, string> = { mp: 'Email your MP', water: 'Complain to your water company', train: 'Complain to your train company' };
/** "12 people have ..." */
export const ACTION_DONE: Record<ActionKind, string> = { mp: 'emailed their MP', water: 'complained to their water company', train: 'complained to their train company' };
/** "You have ..." */
export const ACTION_YOU: Record<ActionKind, string> = { mp: 'emailed your MP', water: 'complained to your water company', train: 'complained to your train company' };

export interface LetterCampaign { title: string; summary: string; letter: string | null; actions: ActionKind[]; company_email: string | null }
/** What the page knows from the build: which overflow map tiles exist, and the water companies. */
export interface LetterContext { tiles: string[] | null; companies: { name: string; contact: string }[]; councilNames: Record<string, string> }
export interface Letter {
  toName: string;
  toEmail: string | null;
  /** Where to look up the address when we do not have one. */
  find: { label: string; url: string } | null;
  subject: string;
  body: string;
  /** Things the person should know or fix before sending. */
  notes: string[];
}

const NEARBY_KM = 2;
const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

interface Feed { periodName: string | null; englandCancelled: number | null; stations: Record<string, [name: string, cancelled: number | null, onTime: number | null]> }
let feed: Promise<Feed | null> | undefined;
const loadFeed = () => (feed ??= fetch('/data/alerts.json').then((r) => (r.ok ? (r.json() as Promise<Feed>) : null)).catch(() => null));

/** The MP's public email address, from Parliament's own list. Only the MP's id is sent. */
async function mpEmail(id: number): Promise<string | null> {
  try {
    const r = await fetch(`https://members-api.parliament.uk/api/Members/${id}/Contact`);
    if (!r.ok) return null;
    const contacts = ((await r.json()) as { value?: { email: string | null }[] }).value ?? [];
    return contacts.map((c) => c.email?.trim()).find((e) => e && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) ?? null;
  } catch {
    return null;
  }
}

async function trainFact(stationId: string | undefined) {
  if (!stationId) return null;
  const [data, operators] = await Promise.all([loadFeed(), loadOperators(stationId)]);
  const row = data?.stations[stationId];
  const operator = operators[0]?.name ?? null;
  if (!row) return { station: null as string | null, operator, line: '' };
  const [name, cancelled, onTime] = row;
  const england = data?.englandCancelled != null ? `, against ${data.englandCancelled}% across England` : '';
  const line = cancelled === null ? '' : `At ${name}, ${cancelled}% of trains were cancelled in ${data?.periodName ?? 'the latest four weeks'}${england}.${onTime === null ? '' : ` ${onTime}% ran on time.`}`;
  return { station: name, operator, line };
}

async function waterFact(ctx: LetterContext) {
  const area = loadArea();
  if (!area || !ctx.tiles) return null;
  const near = await overflowsNear(area.lat, area.lon, NEARBY_KM, new Set(ctx.tiles));
  if (!near.length) return null;
  const spilling = near.filter((x) => x.row[3] === 'spilling').length;
  const week = spilling + near.filter((x) => x.row[3] === 'recent').length;
  const line = `There ${near.length === 1 ? 'is' : 'are'} ${count(near.length, 'storm overflow', 'storm overflows')} within ${NEARBY_KM} km of my home. The water companies' own live figures show that ${week === 0 ? 'none' : week.toLocaleString('en-GB')} spilled sewage in the last seven days${spilling ? `, and ${spilling === 1 ? '1 is' : `${spilling} are`} spilling as I write` : ''}.`;
  return { company: ctx.companies[near[0].row[7]] ?? null, line };
}

/** Drafts the letter for one action. Never throws: anything it cannot find becomes a note. */
export async function draftLetter(kind: ActionKind, c: LetterCampaign, me: MyData, ctx: LetterContext): Promise<Letter> {
  const p = me.person;
  const notes: string[] = [];
  const title = c.title.replace(/^TEST:\s*/, '');
  const point = (c.letter ?? c.summary).trim();
  const council = p.council_code ? (ctx.councilNames[p.council_code] ?? null) : null;
  const where = [p.ward, council].filter(Boolean).join(', ');
  const name = p.name ?? '[Your name]';
  if (!p.council_code) notes.push('Save your area to your account and this letter will say where you live and use the figures for your area.');

  const [train, water] = await Promise.all([
    kind === 'train' || c.actions.includes('train') ? trainFact(p.stations[0]).catch(() => null) : null,
    kind === 'water' || c.actions.includes('water') ? waterFact(ctx).catch(() => null) : null,
  ]);
  const facts = [train?.line, water?.line].filter(Boolean).join('\n\n');
  const backing = `I am one of the people backing the Rally campaign "${title}".`;

  if (kind === 'mp') {
    const mp = p.constituency ? await findMp(p.constituency).catch(() => null) : null;
    const email = mp ? await mpEmail(mp.id) : null;
    if (!mp) notes.push(p.constituency ? `We could not find the MP for ${p.constituency}. The seat may be empty.` : 'We do not know your constituency yet, so we cannot name your MP.');
    else if (!email) notes.push(`We could not find an email address for ${mp.name}. Use the link to find it.`);
    notes.push('MPs only answer people who live in their constituency, so make sure your address is at the foot of the letter.');
    const body = [
      `Dear ${mp?.name ?? 'Member of Parliament'},`,
      `I live in ${p.ward ?? (council ?? 'your constituency')}${p.constituency ? `, in your constituency of ${p.constituency}` : ''}. I am writing to ask for your help.`,
      point,
      facts,
      `${backing} Please tell me what you will do about this.`,
      'Yours sincerely,',
      `${name}\n${p.postcode ?? '[Your address and postcode]'}`,
    ].filter(Boolean).join('\n\n');
    return { toName: mp?.name ?? 'your MP', toEmail: email, find: mp ? { label: `${mp.name}'s contact details`, url: mp.contactUrl } : { label: 'Find your MP', url: 'https://members.parliament.uk/members/commons' }, subject: title, body, notes };
  }

  const company = kind === 'water' ? (water?.company?.name ?? null) : (train?.operator ?? null);
  if (kind === 'water' && !water) notes.push('Set up My area on this device and the letter will name your water company and count the overflows near you.');
  if (kind === 'train' && !train?.operator) notes.push('Save a station to your account and the letter will name your train company and its figures.');
  if (!c.company_email) notes.push(`We do not hold ${company ?? 'the company'}'s complaints address. ${kind === 'water' && water?.company ? 'Use the link to find it' : 'Look on its website for "complaints"'}, then paste the letter in.`);
  notes.push(kind === 'water'
    ? 'If the company has not put things right after eight weeks, the Consumer Council for Water can take up your complaint for free.'
    : 'If the company has not put things right after 40 working days, the Rail Ombudsman can take up your complaint for free.');
  const intro = kind === 'water'
    ? `I am a customer of yours${where ? ` and I live in ${where}` : ''}.`
    : `I am a passenger${train?.station ? ` who uses ${train.station}` : ''}${where ? ` and I live in ${where}` : ''}.`;
  const body = [
    `Dear ${company ?? 'Sir or Madam'},`,
    `${intro} Please treat this as a formal complaint.`,
    point,
    kind === 'water' ? water?.line : train?.line,
    `${backing} Please tell me what you will do about this, and by when.`,
    'Yours faithfully,',
    name,
  ].filter(Boolean).join('\n\n');
  return { toName: company ?? (kind === 'water' ? 'your water company' : 'your train company'), toEmail: c.company_email, find: kind === 'water' && water?.company ? { label: `${water.company.name}'s contact page`, url: water.company.contact } : null, subject: `Complaint: ${title}`, body, notes };
}

/** A link that opens the letter in the person's own email program. */
export const mailtoLink = (to: string, subject: string, body: string) =>
  `mailto:${encodeURIComponent(to.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\r?\n/g, '\r\n'))}`;
