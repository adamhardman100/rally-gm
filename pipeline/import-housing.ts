// Weekly check, published monthly: what it costs to rent or buy a home in each council area.
//  - Private rents from the Office for National Statistics.
//  - Average house prices from HM Land Registry's UK House Price Index.
import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import { getBytes } from './lib/http.ts';
import { parseCsv } from './lib/csv.ts';
import { readJson, writeJson, runJob } from './lib/io.ts';
import { firstLink, getText } from './lib/web.ts';

/** [typical amount in pounds, change on a year earlier in %] */
export type Cost = [amount: number, change: number | null];
export interface CostFile {
  month: string; // "2026-10"
  url: string;
  england: Cost;
  councils: Record<string, Cost>; // by ONS council code
}

const ENGLAND = 'E92000001';
const isCouncil = (code: string) => /^E0[6-9]\d{6}$/.test(code);
const round1 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? +v.toFixed(1) : null);
const check = (file: CostFile, what: string, low: number, high: number) => {
  const n = Object.keys(file.councils).length;
  if (n < 280) throw new Error(`Only ${n} councils have ${what}`);
  if (!(file.england[0] > low && file.england[0] < high)) throw new Error(`Implausible England ${what}: ${file.england[0]}`);
};

await runJob('ons-rents/all', async () => {
  const url = await firstLink('https://www.ons.gov.uk/economy/inflationandpriceindices/datasets/priceindexofprivaterentsukmonthlypricestatistics', /priceindexofprivaterents[^"]*\.xlsx$/i, 'the private rents workbook');
  const previous = readJson<CostFile | null>('data/housing/rents.json', null);
  if (previous?.url === url) return `No newer file than ${previous.month}`;

  const bytes = await getBytes(url, 300_000);
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from(Buffer.from(bytes)), { sharedStrings: 'cache', worksheets: 'emit' });
  // Latest month's row for each area. Rows run oldest to newest, so later rows overwrite.
  const latest = new Map<string, { serial: number; cost: Cost }>();
  for await (const sheet of reader) {
    if ((sheet as unknown as { name: string }).name !== 'Table 1') continue;
    let cols: { period: number; code: number; change: number; rent: number } | null = null;
    for await (const row of sheet) {
      const v = row.values as unknown[];
      if (!cols) {
        const at = (name: string) => v.findIndex((c) => typeof c === 'string' && c.trim().toLowerCase() === name);
        if (at('time period') > 0) cols = { period: at('time period'), code: at('area code'), change: at('annual change'), rent: at('rental price') };
        if (cols && Object.values(cols).some((i) => i < 0)) throw new Error('Rents table columns have changed');
        continue;
      }
      const code = String(v[cols.code] ?? '');
      const rent = v[cols.rent];
      const period = v[cols.period];
      const serial = period instanceof Date ? period.getTime() / 86_400_000 + 25_569 : Number(period);
      if ((code !== ENGLAND && !isCouncil(code)) || typeof rent !== 'number' || !Number.isFinite(serial)) continue;
      const seen = latest.get(code);
      if (!seen || serial >= seen.serial) latest.set(code, { serial, cost: [Math.round(rent), round1(v[cols.change])] });
    }
  }
  const england = latest.get(ENGLAND);
  if (!england) throw new Error('No England row in the rents table');
  // Excel counts days from 30 December 1899.
  const month = new Date(Date.UTC(1899, 11, 30) + Math.round(england.serial) * 86_400_000).toISOString().slice(0, 7);
  const councils: Record<string, Cost> = {};
  for (const [code, x] of latest) if (code !== ENGLAND && Math.round(x.serial) === Math.round(england.serial)) councils[code] = x.cost;
  const file: CostFile = { month, url, england: england.cost, councils };
  check(file, 'rents', 500, 5000);
  writeJson('data/housing/rents.json', file);
  return `${Object.keys(councils).length} councils for ${month}, England £${england.cost[0]} a month`;
});

await runJob('land-registry-hpi/all', async () => {
  const release = (await firstLink('https://www.gov.uk/government/collections/uk-house-price-index-reports', /uk-house-price-index-data-downloads-[a-z]+-20\d\d$/i, 'the latest house price release'));
  const url = (await firstLink(release, /\/Average-prices-20\d\d-\d\d\.csv/i, 'the average prices file')).split('?')[0];
  const previous = readJson<CostFile | null>('data/housing/prices.json', null);
  if (previous?.url === url) return `No newer file than ${previous.month}`;

  const rows = parseCsv(await getText(url));
  const head = rows[0].map((c) => c.trim());
  const [date, code, price, change] = ['Date', 'Area_Code', 'Average_Price', 'Annual_Change'].map((n) => head.indexOf(n));
  if (Math.min(date, code, price, change) < 0) throw new Error('House price file columns have changed');
  const newest = rows.slice(1).reduce((max, r) => (r[date] > max ? r[date] : max), '');
  const councils: Record<string, Cost> = {};
  let england: Cost | null = null;
  for (const r of rows) {
    if (r[date] !== newest || !Number(r[price])) continue;
    const cost: Cost = [Math.round(Number(r[price])), r[change] === '' ? null : round1(Number(r[change]))];
    if (r[code] === ENGLAND) england = cost;
    else if (isCouncil(r[code])) councils[r[code]] = cost;
  }
  if (!england) throw new Error('No England row in the house price file');
  const file: CostFile = { month: newest.slice(0, 7), url, england, councils };
  check(file, 'house prices', 100_000, 1_000_000);
  writeJson('data/housing/prices.json', file);
  return `${Object.keys(councils).length} councils for ${file.month}, England £${england[0].toLocaleString('en-GB')}`;
});
