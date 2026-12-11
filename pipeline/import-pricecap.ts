// Weekly: Ofgem's energy price cap rates for our region (Direct Debit, single rate).
//
// Ofgem publishes the regional tables as embedded widgets rather than a data file,
// so this reads the widgets' own data. That is fragile by nature: every value is
// checked, and anything unexpected fails the job instead of publishing a guess.
import { loadConfig, writeJson, runJob } from './lib/io.ts';

export interface Rates { unitRate: number; standingCharge: number } // pence per kWh, pence per day
export interface CapPeriod {
  label: string; // e.g. "January to March 2027"
  start: string; // YYYY-MM-DD
  end: string;
  electricity: Rates;
  gas: Rates;
}
export interface PriceCapData {
  region: string;
  paymentMethod: 'Direct Debit';
  periods: CapPeriod[]; // oldest first
  // Ofgem's headline for the newest period: the yearly cost for a typical household across Great Britain.
  headline: { periodStart: string; typicalAnnualBill: number; changePct: number; direction: 'up' | 'down' } | null;
}

const UA = 'rally-gm-dashboard (open data fetcher)';
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

async function getText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.text();
}

/** "Unit rate January to March 2027" -> period dates. */
function parsePeriod(header: string) {
  const m = header.match(/([A-Z][a-z]+) to ([A-Z][a-z]+) (\d{4})/);
  if (!m) return null;
  const [from, to, year] = [MONTHS.indexOf(m[1].toLowerCase()), MONTHS.indexOf(m[2].toLowerCase()), Number(m[3])];
  if (from < 0 || to < from) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, to + 1, 0)).getUTCDate();
  return { label: m[0], start: `${year}-${pad(from + 1)}-01`, end: `${year}-${pad(to + 1)}-${lastDay}` };
}

function pence(cell: string, unit: 'day' | 'kWh', min: number, max: number): number {
  const m = cell.match(/^([\d.]+) pence per (day|kWh)$/);
  const v = m ? Number(m[1]) : NaN;
  if (!m || m[2] !== unit || !(v >= min && v <= max)) throw new Error(`Unexpected rate "${cell}"`);
  return v;
}

await runJob('ofgem-price-cap/all', async () => {
  const { bills } = loadConfig();
  const page = await getText(bills.priceCapUrl);

  // The Direct Debit section is the stretch of page between its heading and the next payment method's.
  const from = page.search(/<h2[^>]*>\s*Standing charges and unit rates by Direct Debit/i);
  const to = page.search(/<h2[^>]*>\s*Standing charges and unit rates paid by standard credit/i);
  if (from < 0 || to < from) throw new Error('Direct Debit section not found on the Ofgem page');
  const ids = [...page.slice(from, to).matchAll(/id="everviz-table-([\w-]+)"/g)].map((m) => m[1]);
  if (ids.length === 0) throw new Error('No tables found in the Direct Debit section');

  const byFuel: Partial<Record<'electricity' | 'gas', Map<string, Rates & ReturnType<typeof parsePeriod> & object>>> = {};
  for (const id of ids) {
    const js = await getText(`https://app.everviz.com/inject/${id}/`);
    const title = js.match(/"title":\{"text":"([^"]*)"/)?.[1] ?? '';
    const fuel = /multi-rate/i.test(title) ? null : /^(<h3>)?\s*Electricity\b.*single rate/i.test(title) ? 'electricity' : /^(<h3>)?\s*Gas\b/i.test(title) ? 'gas' : null;
    if (!fuel || !/Direct Debit/i.test(title)) continue;
    if (byFuel[fuel]) throw new Error(`Two ${fuel} tables found`);

    const raw = js.match(/"value":(\[\[.*?\]\])/s)?.[1];
    if (!raw) throw new Error(`No data in the ${fuel} table`);
    const table = JSON.parse(raw) as string[][];
    const row = table.find((r) => r[0]?.trim() === bills.energyRegion);
    if (!row) throw new Error(`Region "${bills.energyRegion}" not in the ${fuel} table`);

    const periods = new Map<string, any>();
    table[0].forEach((header, i) => {
      const p = parsePeriod(header);
      if (!p) return;
      const entry = periods.get(p.start) ?? { ...p };
      if (/^Daily standing charge/i.test(header)) entry.standingCharge = pence(row[i], 'day', 5, 150);
      else if (/^Unit rate/i.test(header)) entry.unitRate = pence(row[i], 'kWh', fuel === 'gas' ? 1 : 5, fuel === 'gas' ? 40 : 100);
      periods.set(p.start, entry);
    });
    byFuel[fuel] = periods;
  }
  if (!byFuel.electricity || !byFuel.gas) throw new Error('Electricity or gas table missing');

  const periods: CapPeriod[] = [];
  for (const [start, e] of byFuel.electricity) {
    const g = byFuel.gas.get(start);
    if (!g || [e.unitRate, e.standingCharge, g.unitRate, g.standingCharge].some((v) => typeof v !== 'number')) {
      throw new Error(`Incomplete rates for the period starting ${start}`);
    }
    periods.push({
      label: e.label,
      start,
      end: e.end,
      electricity: { unitRate: e.unitRate, standingCharge: e.standingCharge },
      gas: { unitRate: g.unitRate, standingCharge: g.standingCharge },
    });
  }
  periods.sort((a, b) => a.start.localeCompare(b.start));
  if (periods.length === 0) throw new Error('No price cap periods found');

  // Headline sentence, e.g. "From 1 January to 31 March 2027, the price cap will be £2,166 per year.
  // This has gone up by 26%". Optional: the rates above are what matter.
  let headline: PriceCapData['headline'] = null;
  const text = page.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&pound;|&#163;/g, '£').replace(/\s+/g, ' ');
  const h = text.match(/From 1 ([A-Z][a-z]+) to \d+ [A-Z][a-z]+ (\d{4}),? the price cap (?:will be|is) £([\d,]+) per year\. This has gone (up|down) by ([\d.]+)%/);
  if (h) {
    const start = `${h[2]}-${String(MONTHS.indexOf(h[1].toLowerCase()) + 1).padStart(2, '0')}-01`;
    const bill = Number(h[3].replace(/,/g, ''));
    if (periods.some((p) => p.start === start) && bill > 500 && bill < 10_000) {
      headline = { periodStart: start, typicalAnnualBill: bill, changePct: Number(h[5]), direction: h[4] as 'up' | 'down' };
    }
  }

  writeJson('data/bills/price-cap.json', { region: bills.energyRegion, paymentMethod: 'Direct Debit', periods, headline } satisfies PriceCapData);
  return `${periods.map((p) => p.label).join('; ')}${headline ? `; headline £${headline.typicalAnnualBill}` : '; no headline found'}`;
});
