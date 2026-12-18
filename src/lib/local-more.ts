// Browser side: the council, neighbourhood, roads, care, flooding and "having a say" sections,
// shared by My area and the postcode search. Each returns straight away and fills itself in
// when its data arrives, like the sections in local-blocks.ts.
import { h } from './dom.ts';
import { figure, source, unavailable, link, filled } from './local-blocks.ts';
import { loadCouncilFigures, loadWardPoverty, neighbourhood, collisionsNear, careNear, loadPetitions } from './area-more.ts';
import type { CareRow } from './area-more.ts';
import { longMonth, shortMonth, placeKey } from './area-data.ts';
import type { MpInfo } from './area-data.ts';
import { floodsNear, recentVotes, FLOOD_WORDS, FLOOD_KM } from './live.ts';
import { yearName, fourQuarters, decileWords, change } from './words.ts';

const n = (v: number) => v.toLocaleString('en-GB');
const money = (v: number) => `£${n(Math.round(v))}`;
const buttons = (...links: HTMLElement[]) => h('div', { class: 'btn-stack' }, ...links);

// ---- Council: tax, evictions, recycling ---------------------------------------------------

/** Council tax for a council area, by ONS code. */
export function councilTaxBlock(code: string, councilName: string): HTMLElement {
  return filled(async () => {
    const all = await loadCouncilFigures();
    const t = all?.tax?.councils[code];
    if (!all?.tax || !t) return [unavailable(`Council tax figures unavailable for ${councilName}.`)];
    const [bandD, up, perHome] = t;
    const figures = h('div', { class: 'figures' }, figure(money(bandD), `a year for a Band D home${change(up)}`));
    if (perHome) figures.append(figure(money(perHome), 'average bill per home, after discounts'));
    return [
      figures,
      h('p', {}, `England: ${money(all.tax.england[0])} for Band D${change(all.tax.england[1])}. Most homes are in lower bands and pay less than Band D.`),
      source(`${yearName(all.tax.year)}. Includes the charges for police, fire, adult social care and any parish. Source: Ministry of Housing, Communities and Local Government.`),
      buttons(link('Check your band', 'https://www.gov.uk/council-tax-bands'), link('Get help paying', 'https://www.gov.uk/apply-council-tax-reduction')),
    ];
  });
}

/** Landlords' claims to evict tenants in a council area. */
export function possessionsBlock(code: string, councilName: string): HTMLElement {
  return filled(async () => {
    const all = await loadCouncilFigures();
    const p = all?.possessions?.councils[code];
    if (!all?.possessions || !p) return [unavailable(`Eviction figures unavailable for ${councilName}.`)];
    const [claims, up, privateClaims, social, fastTrack, repossessed, rate] = p;
    const england = all.possessions.england;
    const out: Node[] = [
      h('div', { class: 'figures' }, figure(n(claims), `claims by landlords to evict tenants${change(up)}`), figure(n(repossessed), 'homes taken back by bailiffs')),
      h('p', {}, `${n(privateClaims)} from private landlords and ${n(social)} from councils and housing associations. ${n(fastTrack)} used the fast-track route for "no-fault" evictions, which the Renters' Rights Act has closed.`),
    ];
    if (rate !== null && england[6] !== null) out.push(h('p', {}, `${rate.toFixed(1)} claims for every 1,000 rented homes. England: ${england[6].toFixed(1)}.`));
    else out.push(h('p', {}, `England: ${n(england[0])} claims${change(england[1])}.`));
    out.push(
      source(`${fourQuarters(all.possessions.quarter)}. A claim does not always end in an eviction. Source: Ministry of Justice.`),
      buttons(link('Facing eviction? Get advice from Shelter', 'https://england.shelter.org.uk/housing_advice/eviction')),
    );
    return out;
  });
}

/** How much household waste the council recycles. No buttons: it sits in the Streets section, which has its own. */
export function recyclingBlock(code: string, councilName: string): HTMLElement {
  return filled(async () => {
    const all = await loadCouncilFigures();
    const r = all?.recycling?.councils[code];
    if (!all?.recycling || !r) return [unavailable(`Recycling figures unavailable for ${councilName}.`)];
    return [
      h('div', { class: 'figures' }, figure(`${r[0].toFixed(1)}%`, `of household waste recycled or composted${change(r[1], ' points')}`), figure(`${all.recycling.england[0].toFixed(1)}%`, 'across England')),
      source(`${yearName(all.recycling.year)}. Source: Department for Environment, Food and Rural Affairs.`),
    ];
  });
}

// ---- Roads: the council's repair rating and serious collisions nearby ----------------------

const ROAD_WORDS = { green: 'Green', amber: 'Amber', red: 'Red' };
export const COLLISION_KM = 1;

/** The council's road repair rating, and people killed or seriously injured on roads nearby. */
export function roadsBlock(code: string, councilName: string, at: { lat: number; lon: number } | null, reportUrl: string): HTMLElement {
  return filled(async () => {
    const [all, crashes] = await Promise.all([loadCouncilFigures(), at ? collisionsNear(at.lat, at.lon, COLLISION_KM) : null]);
    const out: Node[] = [];
    const notes: string[] = [];
    if (at && crashes) {
      const [first, last] = crashes.index.years;
      const hurt = crashes.near.reduce((t, x) => t + x.row[4] + x.row[5], 0);
      const killed = crashes.near.reduce((t, x) => t + x.row[4], 0);
      const onFoot = crashes.near.reduce((t, x) => t + x.row[6] + x.row[7], 0);
      out.push(
        h('div', { class: 'figures' }, figure(n(Math.round(hurt)), `people killed or seriously injured on roads within ${COLLISION_KM} km`), figure(n(Math.round(onFoot)), 'of them walking or cycling')),
        h('p', {}, Math.round(hurt) === 0 ? `None from ${first} to ${last}.` : `From ${first} to ${last}${killed ? `, including ${n(killed)} killed` : ''}. Serious injuries are the Department for Transport's estimate, so the total is rounded.`),
      );
      notes.push(`Collisions reported to police, ${first} to ${last}`);
    } else if (at) out.push(unavailable('Road collision figures unavailable.'));
    const rating = all?.roads?.councils[code];
    if (rating) {
      const [colour, authority] = rating;
      out.push(h('p', {}, h('span', { class: `rating ${colour}` }, ROAD_WORDS[colour]), ` ${authority}'s road repairs, as rated by the Department for Transport.`));
      notes.push(`Road ratings ${longMonth(all!.roads!.published)}`);
    } else out.push(unavailable(`No road repair rating for ${councilName}.`));
    if (notes.length) out.push(source(`${notes.join('. ')}. Source: Department for Transport.`));
    out.push(buttons(link('Report a pothole', reportUrl), link('Ask your councillors for safer roads', 'https://www.writetothem.com/')));
    return out;
  });
}

// ---- Neighbourhood: deprivation and child poverty -----------------------------------------

const DOMAINS = ['Income', 'Jobs', 'Education and skills', 'Health', 'Crime', 'Housing and services nearby', 'Living environment'];
export interface NeighbourhoodPlace {
  code: string; // council
  name: string; // council name
  lsoa?: string;
  wardCode?: string;
  ward?: string;
}

/** How deprived the neighbourhood is, and how many children in the ward live in poverty. */
export function neighbourhoodBlock(place: NeighbourhoodPlace): HTMLElement {
  return filled(async () => {
    const [dep, wards, all] = await Promise.all([place.lsoa ? neighbourhood(place.code, place.lsoa) : null, loadWardPoverty(), loadCouncilFigures()]);
    const out: Node[] = [];
    if (dep) {
      const [rank, decile, ...domains] = dep.row;
      out.push(h('p', {}, h('strong', {}, `Your neighbourhood is ${decileWords(decile)}.`), ` It ranks ${n(rank)} of ${n(dep.areas)}, where 1 is the most deprived.`));
      const list = h('ul', { class: 'plain deciles' });
      DOMAINS.forEach((name, i) => list.append(h('li', {}, h('span', { class: `decile d${domains[i]}`, title: `${domains[i]} of 10` }, String(domains[i])), `${name}: ${decileWords(domains[i]).replace(' in England', '')}`)));
      out.push(h('p', { class: 'kicker' }, 'By subject (1 = most deprived, 10 = least)'), list);
    } else out.push(unavailable('Deprivation figures unavailable for this neighbourhood.'));
    const ward = place.wardCode ? wards?.wards[place.wardCode] : undefined;
    const council = all?.childPoverty?.councils[place.code];
    if (ward !== undefined || council) {
      const lines: string[] = [];
      if (ward !== undefined) lines.push(`${ward.toFixed(0)}% of children in ${place.ward ?? 'your ward'} live in low-income families.`);
      if (council) lines.push(`${council[0].toFixed(0)}% in ${place.name}${council[1] !== null ? `, or ${council[1].toFixed(0)}% once housing costs are paid` : ''}.`);
      lines.push(`England: ${all!.childPoverty!.england[0].toFixed(0)}%.`);
      out.push(h('p', {}, lines.join(' ')));
    }
    const notes = [dep ? 'Deprivation: English Indices of Deprivation 2025, Ministry of Housing, Communities and Local Government' : '', all?.childPoverty ? `Child poverty: Department for Work and Pensions, ${yearName(all.childPoverty.year)}, before housing costs unless it says otherwise` : '']
      .filter(Boolean)
      .join('. ');
    if (notes) out.push(source(`${notes}.`));
    out.push(buttons(link('See what benefits you could get', 'https://www.gov.uk/benefits-calculators')));
    return out;
  });
}

// ---- Care: CQC ratings for GPs, dentists, hospitals and care homes nearby ------------------

const KINDS: { kind: CareRow[2]; plural: string; show: number }[] = [
  { kind: 'gp', plural: 'GP practices', show: 3 },
  { kind: 'dentist', plural: 'Dentists', show: 2 },
  { kind: 'carehome', plural: 'Care homes', show: 2 },
  { kind: 'homecare', plural: 'Care at home', show: 1 },
  { kind: 'hospital', plural: 'Hospitals', show: 1 },
];
const RATING_WORDS = { O: 'Outstanding', G: 'Good', R: 'Requires improvement', I: 'Inadequate', '': 'Not yet rated' };
const RATING_DOT = { O: 'quiet', G: 'quiet', R: 'recent', I: 'spilling', '': 'offline' };

/** The nearest care services of each kind with their CQC rating. */
export function careBlock(lat: number, lon: number, listClass: string): HTMLElement {
  return filled(async () => {
    let km = 2;
    let found = await careNear(lat, lon, km);
    if (found && found.near.filter((x) => x.row[2] === 'gp').length < 2) found = await careNear(lat, lon, (km = 5));
    if (!found) return [unavailable('Care ratings unavailable.')];
    if (found.near.length === 0) return [h('p', {}, `No GP practices, dentists or care services within ${km} km.`)];
    const flagged = found.near.filter((x) => x.row[6] === 'R' || x.row[6] === 'I').length;
    const out: Node[] = [h('p', {}, `${n(found.near.length)} GP practices, dentists, hospitals and care services within ${km} km. ${flagged === 0 ? 'None is' : flagged === 1 ? '1 is' : `${n(flagged)} are`} rated "requires improvement" or "inadequate".`)];
    for (const { kind, plural, show } of KINDS) {
      const these = found.near.filter((x) => x.row[2] === kind).slice(0, show);
      if (!these.length) continue;
      const list = h('ul', { class: listClass });
      for (const { row, km: away } of these) {
        const [id, name, , , , , rating, rated] = row;
        list.append(
          h('li', {},
            h('span', { class: `dot ${RATING_DOT[rating]}` }),
            h('span', {},
              h('a', { href: `https://www.cqc.org.uk/location/${id}`, target: '_blank', rel: 'noopener' }, name),
              ` · ${away.toFixed(1)} km`,
              h('br', {}),
              h('small', {}, `${RATING_WORDS[rating]}${rated ? `, ${shortMonth(rated)}` : ''}`),
            ),
          ),
        );
      }
      out.push(h('p', { class: 'kicker' }, plural), list);
    }
    out.push(
      source(`Ratings as at ${found.index.asAt ? longMonth(found.index.asAt.slice(0, 7)) : 'the latest file'}. Many inspections are several years old. Source: Care Quality Commission.`),
      buttons(link('Tell CQC about your care', 'https://www.cqc.org.uk/give-feedback-on-care'), link('Find an NHS dentist', 'https://www.nhs.uk/service-search/find-a-dentist')),
    );
    return out;
  });
}

// ---- Flooding: live warnings from the Environment Agency ----------------------------------

const FLOOD_DOT = { 1: 'spilling', 2: 'spilling', 3: 'recent' };
const when = (iso: string) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/** Flood warnings and alerts in force near a point, looked up live. */
export function floodBlock(lat: number, lon: number, listClass: string): HTMLElement {
  return filled(async () => {
    const warnings = await floodsNear(lat, lon);
    const actions = buttons(link('Sign up for flood warnings', 'https://www.gov.uk/sign-up-for-flood-warnings'), link('Check your long-term flood risk', 'https://www.gov.uk/check-long-term-flood-risk'));
    const note = source('Live from the Environment Agency. A rough location, to about 100 metres, is sent to look this up.');
    if (!warnings) return [unavailable('Flood warnings unavailable just now.'), actions];
    if (warnings.length === 0) return [h('p', {}, `No flood warnings or alerts within ${FLOOD_KM} km right now.`), note, actions];
    const list = h('ul', { class: listClass });
    for (const w of warnings.slice(0, 5)) {
      list.append(
        h('li', {},
          h('span', { class: `dot ${FLOOD_DOT[w.severity]}` }),
          h('span', {},
            h('strong', {}, `${FLOOD_WORDS[w.severity]}: `),
            h('a', { href: `https://check-for-flooding.service.gov.uk/target-area/${encodeURIComponent(w.id)}`, target: '_blank', rel: 'noopener' }, w.area),
            h('br', {}),
            h('small', {}, [w.water, w.changed ? `updated ${when(w.changed)}` : ''].filter(Boolean).join(' · ')),
          ),
        ),
      );
    }
    const severe = warnings.filter((w) => w.severity <= 2).length;
    return [
      h('p', {}, h('strong', {}, severe ? `${n(severe)} flood warning${severe === 1 ? '' : 's'} in force within ${FLOOD_KM} km.` : `${n(warnings.length)} flood alert${warnings.length === 1 ? '' : 's'} within ${FLOOD_KM} km: flooding is possible.`), severe ? ' Flooding is expected. Act now.' : ''),
      list,
      note,
      buttons(link('Floodline: 0345 988 1188', 'tel:03459881188'), link('Sign up for flood warnings', 'https://www.gov.uk/sign-up-for-flood-warnings')),
    ];
  });
}

// ---- Having a say: petitions and how the MP voted -----------------------------------------

/** The open petitions most signed in a constituency. */
export function petitionsBlock(constituency: string, listClass: string): HTMLElement {
  return filled(async () => {
    const all = await loadPetitions();
    const top = all?.constituencies[placeKey(constituency)];
    if (!all || !top) return [unavailable('Petition figures unavailable.')];
    const list = h('ul', { class: listClass });
    for (const [i, here] of top.slice(0, 3)) {
      const [id, title, total, , responded, debated] = all.petitions[i];
      const status = [debated ? 'debate held or planned' : responded ? 'government has responded' : ''].filter(Boolean).join('');
      list.append(
        h('li', {},
          h('span', {},
            h('a', { href: `https://petition.parliament.uk/petitions/${id}`, target: '_blank', rel: 'noopener' }, title),
            h('br', {}),
            h('small', {}, `${n(here)} signatures here, ${n(total)} in all${status ? ` · ${status}` : ''}`),
          ),
        ),
      );
    }
    return [
      h('p', { class: 'kicker' }, `Most signed petitions in ${constituency}`),
      list,
      h('p', {}, 'At 10,000 signatures the government responds. At 100,000 Parliament considers it for a debate.'),
      source(`Open petitions, ${new Date(all.asAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}. Source: UK Parliament.`),
      buttons(link('Find or start a petition', 'https://petition.parliament.uk/')),
    ];
  });
}

/** The MP's most recent votes in the House of Commons, looked up live. */
export function votesBlock(mp: MpInfo, listClass: string): HTMLElement {
  return filled(async () => {
    const votes = await recentVotes(mp.id);
    if (!votes) return [unavailable('Voting record unavailable just now.')];
    if (votes.length === 0) return [h('p', {}, `No recent votes on record for ${mp.name}. Ministers and the Speaker often do not vote.`)];
    const list = h('ul', { class: listClass });
    for (const v of votes.slice(0, 5)) {
      const passed = v.ayes > v.noes;
      list.append(
        h('li', {},
          h('span', {},
            h('strong', {}, v.aye ? 'For: ' : 'Against: '),
            h('a', { href: `https://votes.parliament.uk/votes/commons/division/${v.id}`, target: '_blank', rel: 'noopener' }, v.title),
            h('br', {}),
            h('small', {}, `${new Date(v.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} · ${passed ? 'passed' : 'defeated'} ${n(Math.max(v.ayes, v.noes))} to ${n(Math.min(v.ayes, v.noes))}`),
          ),
        ),
      );
    }
    return [
      h('p', { class: 'kicker' }, `How ${mp.name} voted recently`),
      list,
      source("Titles are Parliament's own. Live from UK Parliament."),
      buttons(link(`All of ${mp.name}'s votes`, `https://members.parliament.uk/member/${mp.id}/voting`)),
    ];
  });
}
