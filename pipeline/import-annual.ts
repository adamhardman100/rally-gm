// Yearly: imports the Environment Agency's validated annual storm overflow return
// (published each spring for the previous calendar year). To move to a new year,
// change `annualReturn` in pilot.config.json and run `npm run import:annual`.
import ExcelJS from 'exceljs';
import { unzipSync } from 'fflate';
import { getBytes } from './lib/http.ts';
import { readJson, writeJson, runPerCatchment } from './lib/io.ts';
import type { CatchmentBoundary } from './lib/geo.ts';

export interface AnnualReturn {
  year: number;
  overflows: {
    id: string;
    site: string;
    receivingWater: string | null;
    waterBody: string | null;
    spills: number | null; // counted with the EA's 12/24-hour method
    hours: number | null;
    monitorUptimePct: number | null;
  }[];
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** Durations arrive as Excel day-fractions, Dates, or "hh:mm:ss" text depending on the cell. */
function toHours(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v * 24;
  if (v instanceof Date) return (v.getTime() - EXCEL_EPOCH) / 3_600_000;
  if (typeof v === 'string') {
    const m = v.trim().match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
    if (m) return Number(m[1]) + Number(m[2]) / 60 + Number(m[3] ?? 0) / 3600;
  }
  return null;
}
const toNumber = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const toText = (v: unknown) => (v == null ? null : String(typeof v === 'object' && 'text' in v ? v.text : v).trim() || null);

await runPerCatchment('ea-edm-annual', async (c) => {
  const boundary = readJson<CatchmentBoundary | null>(`data/areas/${c.id}.catchment.geojson`, null);
  if (!boundary) throw new Error('No catchment boundary. Run `npm run fetch:boundary` first.');
  const waterBodies = new Map(boundary.features.map((f) => [f.properties.id, f.properties.name]));

  const files = unzipSync(await getBytes(c.annualReturn.zipUrl));
  const name = Object.keys(files).find((n) => /all water and sewerage companies.*\.xlsx$/i.test(n));
  if (!name) throw new Error('Could not find the all-companies workbook in the zip');

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(files[name].buffer as ArrayBuffer);
  const sheet = wb.worksheets.find((s) => s.name.startsWith(c.annualReturn.sheetPrefix));
  if (!sheet) throw new Error(`No sheet starting "${c.annualReturn.sheetPrefix}"`);

  // Find columns by header text, because the layout shifts between years.
  let headerRow = 0;
  const col: Record<string, number> = {};
  const wanted: Record<string, RegExp> = {
    id: /^unique id/i,
    site: /^site name\s*\(ea consents/i,
    waterBodyId: /^wfd waterbody id/i,
    receivingWater: /^receiving water/i,
    hours: /^total duration/i,
    spills: /^counted spills/i,
    uptime: /% of reporting period edm operational/i,
  };
  for (let r = 1; r <= 10 && !headerRow; r++) {
    sheet.getRow(r).eachCell((cell, i) => {
      const text = (toText(cell.value) ?? '').replace(/\s+/g, ' ');
      for (const [key, re] of Object.entries(wanted)) if (!(key in col) && re.test(text)) col[key] = i;
    });
    if ('id' in col) headerRow = r;
    else for (const k of Object.keys(col)) delete col[k];
  }
  const missing = Object.keys(wanted).filter((k) => !(k in col));
  if (!headerRow || missing.length) throw new Error(`Header columns not found: ${missing.join(', ') || 'all'}`);

  const overflows: AnnualReturn['overflows'] = [];
  for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const id = toText(row.getCell(col.id).value);
    const waterBodyId = toText(row.getCell(col.waterBodyId).value);
    if (!id || !waterBodyId || !waterBodies.has(waterBodyId)) continue;
    const hours = toHours(row.getCell(col.hours).value);
    overflows.push({
      id,
      site: toText(row.getCell(col.site).value) ?? id,
      receivingWater: toText(row.getCell(col.receivingWater).value),
      waterBody: waterBodies.get(waterBodyId) ?? null,
      spills: toNumber(row.getCell(col.spills).value),
      hours: hours === null ? null : Math.round(hours * 10) / 10,
      monitorUptimePct: toNumber(row.getCell(col.uptime).value),
    });
  }
  if (overflows.length === 0) throw new Error('No overflows matched the catchment water bodies');
  overflows.sort((a, b) => (b.hours ?? -1) - (a.hours ?? -1));
  writeJson(`data/rivers/${c.id}/annual.json`, { year: c.annualReturn.year, overflows } satisfies AnnualReturn);

  const total = overflows.reduce((s, o) => s + (o.hours ?? 0), 0);
  return `${c.annualReturn.year}: ${overflows.length} overflows, ${Math.round(total)} hours in total`;
});
