// Yearly, with the annual return: the Environment Agency's name for every storm overflow
// in England, so map pins can say "Rochdale WwTW" and not just an id.
import ExcelJS from 'exceljs';
import { unzipSync } from 'fflate';
import { getBytes } from './lib/http.ts';
import { loadConfig, writeJson, runJob } from './lib/io.ts';

const toText = (v: unknown) => (v == null ? null : String(typeof v === 'object' && 'text' in v ? v.text : v).trim() || null);

await runJob('ea-edm-names/all', async () => {
  const { zipUrl } = loadConfig().catchments[0].annualReturn;
  const files = unzipSync(await getBytes(zipUrl));
  const name = Object.keys(files).find((n) => /all water and sewerage companies.*\.xlsx$/i.test(n));
  if (!name) throw new Error('Could not find the all-companies workbook in the zip');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(files[name].buffer as ArrayBuffer);

  const names: Record<string, string> = {};
  const sheets: string[] = [];
  for (const sheet of wb.worksheets) {
    // Find the two columns by header text, because the layout shifts between years and sheets.
    let headerRow = 0;
    let idCol = 0;
    let siteCol = 0;
    for (let r = 1; r <= 10 && !headerRow; r++) {
      idCol = siteCol = 0;
      sheet.getRow(r).eachCell((cell, i) => {
        const text = (toText(cell.value) ?? '').replace(/\s+/g, ' ');
        if (!idCol && /^unique id/i.test(text)) idCol = i;
        if (!siteCol && /^site name\s*\(ea consents/i.test(text)) siteCol = i;
      });
      if (idCol && siteCol) headerRow = r;
    }
    if (!headerRow) continue; // a notes or summary sheet
    let found = 0;
    for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      const id = toText(row.getCell(idCol).value);
      const site = toText(row.getCell(siteCol).value);
      if (!id || !site || !/^[A-Z]{2,4}\d{3,6}$/.test(id)) continue;
      names[id] = site;
      found++;
    }
    if (found) sheets.push(`${sheet.name.trim()} ${found}`);
  }
  if (Object.keys(names).length < 5000) throw new Error(`Only ${Object.keys(names).length} names found`);
  writeJson('data/overflows/names.json', Object.entries(names).sort((a, b) => a[0].localeCompare(b[0])), true);
  return `${Object.keys(names).length} names (${sheets.join('; ')})`;
});
