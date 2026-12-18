// Browser side: the hospital, school and housing sections, shared by My area and the
// postcode search. Each returns straight away and fills itself in when its data arrives.
import { h } from './dom.ts';
import { trustsNear, loadHousing, schoolsNear, schoolResult, longMonth, PHASES } from './area-data.ts';
import type { Cost, TrustRow } from './area-data.ts';

const n = (v: number) => v.toLocaleString('en-GB');
export const figure = (value: string, label: string) => h('div', { class: 'figure' }, h('b', {}, value), h('span', {}, label));
export const source = (text: string) => h('p', { class: 'source' }, text);
export const unavailable = (text: string) => h('p', { class: 'unavailable' }, text);
export const link = (label: string, href: string) => h('a', { class: 'btn secondary', href, target: '_blank', rel: 'noopener' }, label);

export function filled(build: () => Promise<Node[]>): HTMLElement {
  const box = h('div', {}, h('p', { class: 'source' }, 'Loading…'));
  build()
    .then((nodes) => box.replaceChildren(...nodes))
    .catch(() => box.replaceChildren(unavailable('Unavailable just now.')));
  return box;
}

const AE_TARGET = 95;
const WAIT_TARGET = 92;

/** A&E and waiting list figures for the nearest hospital trust with an A&E. */
export function hospitalBlock(lat: number, lon: number, own = false): HTMLElement {
  return filled(async () => {
    const found = await trustsNear(lat, lon, 2);
    if (!found || (!found.file.ae && !found.file.waits) || found.near.length === 0) return [unavailable('Hospital figures unavailable.')];
    const { file, near } = found;
    const [first, second] = near;
    const [, name, , , ae, waits] = first.row;
    const figures = h('div', { class: 'figures' });
    if (ae) figures.append(figure(`${ae[1].toFixed(1)}%`, `seen within 4 hours in A&E. Target: ${AE_TARGET}%`));
    if (waits) figures.append(figure(`${waits[1].toFixed(1)}%`, `on the waiting list 18 weeks or less. Target: ${WAIT_TARGET}%`));
    // `own` is for a trust's own panel, which already shows its name.
    const out: Node[] = own ? [figures] : [h('p', {}, h('strong', {}, name), ` · ${first.km.toFixed(0)} km away`), figures];
    const england: string[] = [];
    if (file.ae) england.push(`${file.ae.england[1].toFixed(1)}% in A&E`);
    if (file.waits) england.push(`${file.waits.england[1].toFixed(1)}% on waiting lists`);
    out.push(h('p', {}, `England: ${england.join(', ')}.`));
    const detail: string[] = [];
    if (waits) detail.push(`${n(waits[0])} waits for planned treatment at this trust, ${n(waits[2])} of them over a year.`);
    if (ae && ae[2] > 0) detail.push(`${n(ae[2])} people waited 12 hours or more in A&E for a bed.`);
    if (detail.length) out.push(h('p', {}, detail.join(' ')));
    const other = (row: TrustRow) => [row[4] ? `${row[4][1].toFixed(1)}% in A&E` : '', row[5] ? `${row[5][1].toFixed(1)}% on waiting lists` : ''].filter(Boolean).join(', ');
    if (!own && second && second.km < 40) out.push(h('p', {}, `Next nearest: ${second.row[1]} (${second.km.toFixed(0)} km): ${other(second.row)}.`));
    const months = [file.ae ? `A&E: ${longMonth(file.ae.month)}` : '', file.waits ? `waiting lists: ${longMonth(file.waits.month)}` : ''].filter(Boolean).join('; ');
    out.push(source(`Whole-trust figures; a trust can run several hospitals. ${months}. Source: NHS England.`));
    return out;
  });
}

const change = (c: Cost) => (c[1] === null ? '' : c[1] === 0 ? ', no change in a year' : `, ${c[1] > 0 ? 'up' : 'down'} ${Math.abs(c[1]).toFixed(1)}% in a year`);

/** Average private rent and house price for a council area, by ONS code. */
export function housingBlock(code: string, councilName: string): HTMLElement {
  return filled(async () => {
    const file = await loadHousing();
    const rent = file?.rents?.councils[code];
    const price = file?.prices?.councils[code];
    if (!file || (!rent && !price)) return [unavailable(`Rent and house price figures unavailable for ${councilName}.`)];
    const figures = h('div', { class: 'figures' });
    if (rent) figures.append(figure(`£${n(rent[0])}`, `average private rent a month${change(rent)}`));
    if (price) figures.append(figure(`£${n(price[0])}`, `average house price${change(price)}`));
    const england: string[] = [];
    if (rent && file.rents) england.push(`£${n(file.rents.england[0])} rent${change(file.rents.england)}`);
    if (price && file.prices) england.push(`£${n(file.prices.england[0])} house price${change(file.prices.england)}`);
    const months = [rent && file.rents ? `rents: ${longMonth(file.rents.month)}` : '', price && file.prices ? `prices: ${longMonth(file.prices.month)}` : ''].filter(Boolean).join('; ');
    return [figures, h('p', {}, `England: ${england.join('; ')}.`), source(`For all of ${councilName}. ${months.charAt(0).toUpperCase() + months.slice(1)}. Sources: Office for National Statistics, HM Land Registry.`)];
  });
}

const DOT = { good: 'quiet', mixed: 'recent', poor: 'spilling', none: 'offline' };

/** State schools near a point with their latest Ofsted result. */
export function schoolsBlock(lat: number, lon: number, listClass: string, show: number): HTMLElement {
  return filled(async () => {
    let km = 2;
    let found = await schoolsNear(lat, lon, km);
    if (found && found.schools.length < 3) found = await schoolsNear(lat, lon, (km = 5));
    if (!found) return [unavailable('School inspection results unavailable.')];
    if (found.schools.length === 0) return [h('p', {}, `No state schools within ${km} km.`)];
    const results = found.schools.map((s) => ({ ...s, result: schoolResult(s.row) }));
    const flagged = results.filter((s) => s.result.level === 'poor' || s.result.level === 'mixed').length;
    const list = h('ul', { class: listClass });
    for (const s of results.slice(0, show)) {
      list.append(
        h('li', {},
          h('span', { class: `dot ${DOT[s.result.level]}` }),
          h('span', {},
            h('a', { href: `https://reports.ofsted.gov.uk/provider/ELS/${s.row[0]}`, target: '_blank', rel: 'noopener' }, s.row[1]),
            ` · ${PHASES[s.row[2]] ?? ''} · ${s.km.toFixed(1)} km`,
            h('br', {}),
            h('small', {}, s.result.text),
          ),
        ),
      );
    }
    return [
      h('p', {}, `${n(results.length)} state schools within ${km} km. ${flagged === 0 ? 'None has' : flagged === 1 ? '1 has' : `${n(flagged)} have`} a latest result below "good" or "expected standard".`),
      list,
      source(`Nearest ${Math.min(show, results.length)} shown. Ofsted changed its grading in 2024 and 2025, so results from different dates are not like for like. As at ${found.asAt}. Source: Ofsted.`),
      h('div', { class: 'btn-stack' }, link('Find any school report', 'https://reports.ofsted.gov.uk/')),
    ];
  });
}
