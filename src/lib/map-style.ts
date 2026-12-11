// Tiles, pins and outline styles shared by every map on the site, so an overflow
// looks the same on the Home map as on its river page. Runs in the browser.
import type { MarkerRow, MarkerState } from './rivers.ts';

// OpenStreetMap's own tiles need no key. rally.css fades them to a pale grey so the pins carry the colour.
export const TILES = {
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  options: {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  },
};

const INK = '#1c1917';
const BRAND = '#dc241f';
export const STATE_COLOR: Record<MarkerState, string> = {
  spilling: '#c81e1a',
  recent: '#f18a59',
  quiet: '#7d8c89',
  offline: '#ffffff',
};
export const STATE_LABEL: Record<MarkerState, string> = {
  spilling: 'Spilling now',
  recent: 'Spilled in the last 7 days',
  quiet: 'No spill in the last 7 days',
  offline: 'Monitor offline',
};

// Overflows that have spilled get a pin; the rest stay as small dots so the map isn't buried.
export const PINNED: MarkerState[] = ['spilling', 'recent'];
export const DRAW_ORDER: MarkerState[] = ['quiet', 'offline', 'recent', 'spilling'];

/** A teardrop pin with a water drop in it, coloured by state. */
export const pinSvg = (state: MarkerState) =>
  `<svg viewBox="0 0 24 32" aria-hidden="true"><path d="M12 1C6 1 1 5.9 1 12c0 8 11 19 11 19s11-11 11-19C23 5.9 18 1 12 1z" fill="${STATE_COLOR[state]}" stroke="${INK}" stroke-width="1.5"/><path d="M12 6.5c-2 2.8-3.6 4.7-3.6 6.6a3.6 3.6 0 0 0 7.2 0c0-1.9-1.6-3.8-3.6-6.6z" fill="#fff"/></svg>`;

/** A square marker with a train on it, for railway stations. */
export const stationSvg = () =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="5" fill="${INK}" stroke="#fff" stroke-width="1.5"/><path d="M8 5.5h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2l1.5 2h-1.9l-1.5-2H9.9l-1.5 2H6.5l1.5-2a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zm0 2.5v3h8v-3H8zm1 5.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm6 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2z" fill="#fff"/></svg>`;

export type Level = 'good' | 'mixed' | 'poor' | 'none';
export const LEVEL_COLOR: Record<Level, string> = { good: INK, mixed: STATE_COLOR.recent, poor: STATE_COLOR.spilling, none: '#ffffff' };

/** A rounded square with a medical cross, for a hospital trust. */
export const hospitalSvg = (level: Level) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="11" fill="${LEVEL_COLOR[level]}" stroke="#fff" stroke-width="1.5"/><path d="M10 5.500h4V10h4.500v4H14v4.500h-4V14H5.500v-4H10z" fill="${level === 'none' ? INK : '#fff'}"/></svg>`;

/** A diamond, for a school. */
export const schoolSvg = (level: Level) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.500 22.500 12 12 22.500 1.500 12z" fill="${LEVEL_COLOR[level]}" stroke="${level === 'none' ? INK : '#fff'}" stroke-width="1.800"/></svg>`;

export const DOT_STYLE: Record<'quiet' | 'offline', Record<string, string | number>> = {
  quiet: { radius: 4, color: '#ffffff', weight: 1, fillColor: STATE_COLOR.quiet, fillOpacity: 0.9 },
  offline: { radius: 5, color: INK, weight: 1.5, dashArray: '2 3', fillColor: '#ffffff', fillOpacity: 0.8 },
};

export const RIVER_STYLE = { color: '#257de0', weight: 2, opacity: 0.6 };
export const MAP_INK = INK;
export const BOROUGH_STYLE = { color: INK, weight: 1.5, opacity: 0.55, fillColor: BRAND, fillOpacity: 0 };
export const BOROUGH_HOVER = { weight: 2.5, opacity: 1, fillColor: BRAND, fillOpacity: 0.14 };
export const BOROUGH_SELECTED = { weight: 3, opacity: 1, color: BRAND, fillColor: BRAND, fillOpacity: 0.2 };

export const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export const popupHtml = ([, , , name, watercourse, text]: MarkerRow) =>
  `<strong>${esc(name)}</strong>${watercourse ? esc(watercourse) + '<br>' : ''}${esc(text)}`;
