// Minimal CSV reader: handles quoted fields, doubled quotes and a leading byte-order mark.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Turns rows into objects keyed by the header row. Throws if a wanted column is missing. */
export function csvRecords(text: string, wanted: string[]): Record<string, string>[] {
  const [header, ...body] = parseCsv(text);
  const at = wanted.map((w) => header.findIndex((h) => h.trim().toLowerCase() === w.toLowerCase()));
  const missing = wanted.filter((_, i) => at[i] < 0);
  if (missing.length) throw new Error(`Columns not found: ${missing.join(', ')}`);
  return body.map((r) => Object.fromEntries(wanted.map((w, i) => [w, (r[at[i]] ?? '').trim()])));
}
