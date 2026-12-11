// Minimal reader for OpenDocument spreadsheets (.ods), the format gov.uk statistics use.
// Returns each sheet as rows of strings. Numbers come back as their plain value ("1884").
import { unzipSync, strFromU8 } from 'fflate';

const MAX_REPEAT = 200; // trailing blank cells are stored as one cell "repeated" thousands of times

const unescape = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

export function readOdsSheet(file: Uint8Array, sheetName: string): string[][] {
  const xml = strFromU8(unzipSync(file, { filter: (f) => f.name === 'content.xml' })['content.xml']);
  const start = xml.indexOf(`<table:table table:name="${sheetName}"`);
  if (start < 0) throw new Error(`Sheet "${sheetName}" not found in spreadsheet`);
  const sheet = xml.slice(start, xml.indexOf('</table:table>', start));

  const rows: string[][] = [];
  const rowRe = /<table:table-row[^>]*>(.*?)<\/table:table-row>/gs;
  const cellRe = /<table:(?:covered-)?table-cell([^>]*?)(?:\/>|>(.*?)<\/table:(?:covered-)?table-cell>)/gs;
  for (const row of sheet.matchAll(rowRe)) {
    const cells: string[] = [];
    for (const cell of row[1].matchAll(cellRe)) {
      const attrs = cell[1];
      const repeat = Math.min(Number(attrs.match(/number-columns-repeated="(\d+)"/)?.[1] ?? 1), MAX_REPEAT);
      const value = attrs.match(/office:value="([^"]*)"/)?.[1] ?? unescape((cell[2] ?? '').replace(/<[^>]+>/g, '')).trim();
      for (let i = 0; i < repeat; i++) cells.push(value);
    }
    while (cells.length && cells[cells.length - 1] === '') cells.pop();
    rows.push(cells);
  }
  return rows;
}
