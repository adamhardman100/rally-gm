// Build-time summary of the energy price cap for our region.
import { readJson } from '../../pipeline/lib/io.ts';
import { londonDate } from '../../pipeline/lib/time.ts';
import type { PriceCapData, CapPeriod } from '../../pipeline/import-pricecap.ts';
import { sourceState } from './sources.ts';

export interface RateRow {
  label: string;
  unit: string;
  now: number;
  next: number | null;
  changePct: number | null;
}

// Hand-entered because there is no data feed for water bills. Update each spring
// when the Consumer Council for Water announces the new year's charges.
export const WATER = {
  averageBill: 639,
  area: 'England and Wales',
  from: '1 April 2026',
  risePct: 5.4,
  checked: '11 December 2026',
  sourceName: 'Consumer Council for Water',
  sourceUrl: 'https://www.ccw.org.uk/news/fairer-and-consistent-support-needed-to-help-households-combat-more-water-bill-rises/',
};

const pct = (next: number, now: number) => Math.round(((next - now) / now) * 100);

export function summariseBills(now: number) {
  const source = sourceState('ofgem-price-cap', null, now);
  const data = readJson<PriceCapData | null>('data/bills/price-cap.json', null);
  const today = londonDate(now);

  // The cap changes on fixed dates. If we hold no period covering today, the data is
  // out of date and we show nothing rather than last quarter's prices.
  const current = data?.periods.find((p) => p.start <= today && today <= p.end) ?? null;
  if (!source.ok || !data || !current) return { source, cap: null };

  const next: CapPeriod | null = data.periods.find((p) => p.start > today) ?? null;
  const row = (label: string, unit: string, pick: (p: CapPeriod) => number): RateRow => ({
    label,
    unit,
    now: pick(current),
    next: next ? pick(next) : null,
    changePct: next ? pct(pick(next), pick(current)) : null,
  });
  const headline = data.headline && next && data.headline.periodStart === next.start ? data.headline : null;

  return {
    source,
    cap: {
      region: data.region,
      current,
      next,
      headline,
      rows: [
        row('Electricity, each unit', 'p per kWh', (p) => p.electricity.unitRate),
        row('Electricity, standing charge', 'p per day', (p) => p.electricity.standingCharge),
        row('Gas, each unit', 'p per kWh', (p) => p.gas.unitRate),
        row('Gas, standing charge', 'p per day', (p) => p.gas.standingCharge),
      ],
    },
  };
}
