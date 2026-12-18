// Browser side: the "your area at a glance" list on Home. One line per subject for the
// area saved on this device, each linking to the detail. Lines fill in as their data arrives.
import { h } from './dom.ts';
import type { SavedArea } from './dom.ts';
import { loadAreaData, overflowsNear, trustsNear, loadHousing, schoolsNear, schoolResult, findMp } from './area-data.ts';
import { loadSafety } from './safety.ts';
import { loadCouncilFigures, collisionsNear, neighbourhood } from './area-more.ts';
import { completeArea } from './find-area.ts';
import { floodsNear, FLOOD_KM } from './live.ts';
import { COLLISION_KM } from './local-more.ts';
import { decileWords } from './words.ts';

export interface GlanceContext {
  trains: { periodName: string } | null;
  overflowTiles: string[] | null; // null when live spill data is unavailable
  forcesWithoutCrimeData: string[];
}

const NEARBY_KM = 2;
const n = (v: number) => v.toLocaleString('en-GB');

/** One line: subject, headline figure, what it means. The whole line is a link. */
function line(subject: string, href: string) {
  const big = h('b', {}, '…');
  const text = h('span', { class: 'text' }, 'Loading…');
  const el = h('a', { class: 'glance-row', href }, h('span', { class: 'subject' }, subject), big, text);
  return {
    el,
    set(value: string, words: string, to?: string) {
      big.textContent = value;
      text.textContent = words;
      if (to) el.setAttribute('href', to);
    },
    none(words: string) {
      big.textContent = '–';
      text.textContent = words;
    },
  };
}

/** Fills `box` with the saved area's headline figures. Returns false if the area can't be shown. */
export async function showGlance(box: HTMLElement, area: SavedArea, ctx: GlanceContext): Promise<boolean> {
  const all = await loadAreaData();
  const council = all?.boroughs[area.code];
  if (!all || !council) return false;
  const mine = '/my-area/';
  const rows: HTMLElement[] = [];
  const add = (subject: string, href: string, fill: (l: ReturnType<typeof line>) => Promise<void> | void) => {
    const l = line(subject, href);
    rows.push(l.el);
    Promise.resolve()
      .then(() => fill(l))
      .catch(() => l.none('Unavailable just now.'));
  };

  // Only shown while a flood warning or alert is in force nearby.
  add('Floods', mine, async (l) => {
    const warnings = await floodsNear(area.lat, area.lon);
    if (!warnings?.length) return l.el.remove();
    const severe = warnings.filter((w) => w.severity <= 2).length;
    l.set(n(severe || warnings.length), severe ? `flood warning${severe === 1 ? '' : 's'} in force within ${FLOOD_KM} km. Flooding is expected.` : `flood alert${warnings.length === 1 ? '' : 's'} within ${FLOOD_KM} km. Flooding is possible.`);
  });

  const station = all.stations.find((s) => s.id === area.stations[0]);
  if (station) {
    add('Trains', `/#station/${station.id}`, (l) => {
      if (!ctx.trains || station.cancelled === null) return l.none(`No figures for ${station.name}.`);
      const onTime = station.onTime === null ? '' : `, ${station.onTime.toFixed(0)}% on time`;
      l.set(`${station.cancelled.toFixed(1)}%`, `of trains at ${station.name} cancelled in ${ctx.trains.periodName}${onTime}.`);
    });
  }

  add('Rivers', mine, async (l) => {
    if (!ctx.overflowTiles) return l.none('Live spill data unavailable.');
    const near = await overflowsNear(area.lat, area.lon, NEARBY_KM, new Set(ctx.overflowTiles));
    if (near.length === 0) return l.set('0', `monitored sewage overflows within ${NEARBY_KM} km.`);
    const spilling = near.filter((x) => x.row[3] === 'spilling').length;
    const recent = near.filter((x) => x.row[3] === 'recent').length;
    l.set(n(spilling), `sewage overflows spilling now within ${NEARBY_KM} km. ${n(spilling + recent)} of ${n(near.length)} spilled in the last 7 days.`);
  });

  add('Safety', mine, async (l) => {
    const s = await loadSafety(area.lat, area.lon, ctx.forcesWithoutCrimeData);
    if (s.status === 'nodata') return l.none(`${s.force} does not publish street-level crime figures.`);
    if (s.status === 'error') return l.none('Crime figures unavailable just now.');
    l.set(n(s.total), `crimes reported within a mile in ${s.month}, ${n(s.antisocial)} of them antisocial behaviour.`);
  });

  add('Roads', mine, async (l) => {
    const [crashes, figures] = await Promise.all([collisionsNear(area.lat, area.lon, COLLISION_KM), loadCouncilFigures()]);
    const rating = figures?.roads?.councils[area.code];
    const repairs = rating ? ` ${rating[1]}'s road repairs are rated ${rating[0]}.` : '';
    if (!crashes) return rating ? l.set(rating[0].charAt(0).toUpperCase() + rating[0].slice(1), `road repair rating for ${rating[1]}.`) : l.none('Road figures unavailable.');
    const [first, last] = crashes.index.years;
    const hurt = crashes.near.reduce((t, x) => t + x.row[4] + x.row[5], 0);
    l.set(n(Math.round(hurt)), `people killed or seriously injured on roads within ${COLLISION_KM} km, ${first} to ${last}.${repairs}`);
  });

  add('Health', mine, async (l) => {
    const found = await trustsNear(area.lat, area.lon, 1);
    const row = found?.near[0]?.row;
    if (!row) return l.none('Hospital figures unavailable.');
    const [code, name, , , ae, waits] = row;
    if (ae) l.set(`${ae[1].toFixed(0)}%`, `seen within 4 hours in A&E at ${name}. The target is 95%.`, `/#trust/${code}`);
    else if (waits) l.set(`${waits[1].toFixed(0)}%`, `on the waiting list at ${name} for 18 weeks or less. The target is 92%.`, `/#trust/${code}`);
    else l.none(`No figures for ${name}.`);
  });

  add('Schools', mine, async (l) => {
    const found = await schoolsNear(area.lat, area.lon, NEARBY_KM);
    if (!found) return l.none('School inspection results unavailable.');
    const below = found.schools.filter((s) => ['poor', 'mixed'].includes(schoolResult(s.row).level)).length;
    l.set(n(found.schools.length), `state schools within ${NEARBY_KM} km. ${below === 0 ? 'None has' : below === 1 ? '1 has' : `${n(below)} have`} a latest Ofsted result below "good" or "expected standard".`);
  });

  add('Area', mine, async (l) => {
    const done = await completeArea(area);
    const found = done.lsoa ? await neighbourhood(area.code, done.lsoa) : null;
    if (!found) return l.none('Deprivation figures unavailable for this neighbourhood.');
    const decile = found.row[1];
    l.el.querySelector('b')!.classList.add('name');
    l.set(decile <= 5 ? `Most deprived ${decile * 10}%` : `Least deprived ${(11 - decile) * 10}%`, `Your neighbourhood is ${decileWords(decile)}, across income, jobs, health, education, crime, housing and surroundings.`);
  });

  add('Housing', mine, async (l) => {
    const file = await loadHousing();
    const rent = file?.rents?.councils[area.code];
    const price = file?.prices?.councils[area.code];
    const up = (c: number | null) => (c ? `, ${c > 0 ? 'up' : 'down'} ${Math.abs(c).toFixed(1)}% in a year` : '');
    if (rent) l.set(`£${n(rent[0])}`, `average private rent a month in ${council.name}${up(rent[1])}.${price ? ` Average house price £${n(price[0])}.` : ''}`);
    else if (price) l.set(`£${n(price[0])}`, `average house price in ${council.name}${up(price[1])}.`);
    else l.none(`No rent or house price figures for ${council.name}.`);
  });

  add('Council tax', mine, async (l) => {
    const figures = await loadCouncilFigures();
    const tax = figures?.tax?.councils[area.code];
    if (!tax) return l.none(`Council tax figures unavailable for ${council.name}.`);
    const up = tax[1] ? `, ${tax[1] > 0 ? 'up' : 'down'} ${Math.abs(tax[1]).toFixed(1)}% on last year` : '';
    l.set(`£${n(Math.round(tax[0]))}`, `a year for a Band D home in ${council.name}${up}.`);
  });

  add('Streets', `/streets/${council.id}/`, (l) => {
    if (council.incidents === null) return l.none('Fly-tipping figures unavailable.');
    const change = council.changePct ? `, ${council.changePct > 0 ? 'up' : 'down'} ${Math.abs(council.changePct)}% on the year before` : '';
    l.set(n(council.incidents), `fly-tipping incidents in ${council.name} in ${council.year}${change}.`);
  });

  if (area.constituency) {
    add('Your MP', mine, async (l) => {
      const mp = await findMp(area.constituency!);
      if (!mp) return l.none(`Not found for ${area.constituency}. The seat may be vacant.`);
      const big = l.el.querySelector('b')!;
      big.classList.add('name');
      l.set(mp.name, `${mp.party}, ${area.constituency}.`);
    });
  }

  box.replaceChildren(
    h('h1', {}, 'Your area at a glance'),
    h('p', { class: 'branch-line' }, `${area.postcode} · ${council.name}`),
    h('div', { class: 'glance' }, ...rows),
    h('a', { class: 'btn', href: mine }, 'See my area in full'),
  );
  return true;
}
