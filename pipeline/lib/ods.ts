// Minimal reader for OpenDocument spreadsheets (.ods), the format gov.uk statistics use.
// Returns each sheet as rows of strings. Numbers come back as their plain value ("1884").
import { unzipSync, strFromU8, Unzip, UnzipInflate } from 'fflate';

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

// ---- For files too big to unzip whole -------------------------------------------------------
// Some publishers' files unzip to hundreds of megabytes (CQC's is about 450 MB), more than fits
// in one string, so these read the rows one at a time as the file unzips.

const unescapeAll = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|apos|#(\d+));/g, (_, name: string, code?: string) =>
    code ? String.fromCharCode(+code) : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[name],
  );

/** The cells of one <table:table-row>, as text, with repeated cells expanded up to `width`. */
export function cellsOf(row: string, width = Infinity): string[] {
  const cells: string[] = [];
  for (const m of row.matchAll(/<table:(?:covered-)?table-cell([^>]*?)(?:\/>|>([\s\S]*?)<\/table:(?:covered-)?table-cell>)/g)) {
    const attrs = m[1];
    const repeat = Number(attrs.match(/table:number-columns-repeated="(\d+)"/)?.[1] ?? 1);
    // A date or number cell carries its exact value in an attribute; the text is only how it is displayed.
    const exact = attrs.match(/office:(?:date-value|value)="([^"]*)"/)?.[1];
    const text =
      exact ??
      unescapeAll(
        (m[2] ?? '')
          .replace(/<text:s(?: text:c="(\d+)")?\/>/g, (_, n?: string) => ' '.repeat(Number(n ?? 1)))
          .replace(/<\/text:p>\s*<text:p[^>]*>/g, '\n')
          .replace(/<[^>]+>/g, ''),
      );
    for (let i = 0; i < repeat && cells.length < width; i++) cells.push(text.trim());
    if (cells.length >= width) break;
  }
  return cells;
}

/** Reads the rows of one sheet from an .ods file as it unzips. */
export function readSheet(ods: Uint8Array, sheet: string, onRow: (cells: string[]) => void) {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let inSheet = false;
  let done = false;
  let found = false;
  const take = () => {
    if (done) return;
    if (!inSheet) {
      const at = buffer.indexOf(`table:name="${sheet}"`);
      if (at < 0) {
        buffer = buffer.slice(-200); // keep enough to find a name split across pieces
        return;
      }
      inSheet = found = true;
      buffer = buffer.slice(at);
    }
    // Only ever search forward from the last row read, so the work grows with the file, not its square.
    let from = 0;
    for (let end; (end = buffer.indexOf('</table:table-row>', from)) >= 0; from = end + 18) {
      if (buffer.lastIndexOf('</table:table>', end) >= from) {
        done = true;
        break;
      }
      onRow(cellsOf(buffer.slice(buffer.lastIndexOf('<table:table-row', end), end)));
    }
    buffer = done ? '' : buffer.slice(from);
  };
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.onfile = (file) => {
    if (file.name !== 'content.xml') return;
    file.ondata = (err, chunk, final) => {
      if (err) throw err;
      buffer += decoder.decode(chunk, { stream: !final });
      take();
    };
    file.start();
  };
  // Feed the zip in small pieces so it unzips a little at a time, not into one 450 MB string.
  const PIECE = 1 << 16;
  for (let i = 0; i < ods.length; i += PIECE) unzip.push(ods.subarray(i, i + PIECE), i + PIECE >= ods.length);
  if (!found) throw new Error(`The file has no sheet called ${sheet}`);
}
