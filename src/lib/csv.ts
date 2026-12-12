// Reading and writing spreadsheet files (CSV) in the browser, for the admin import and export.
// Nothing here talks to the network or the database.

/** Splits the text of a CSV file into rows of cells. Handles quoted cells, doubled quotes and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/**
 * One cell, safe to open in a spreadsheet. A cell that starts with = + - or @ could be run as a
 * formula by Excel, so it gets a leading apostrophe, which spreadsheets show as plain text.
 */
export function csvCell(value: unknown): string {
  let v = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(headings: string[], rows: unknown[][]): string {
  return [headings, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export interface ContactRow { name: string; email: string; postcode: string; consent: boolean; consent_source: string }

const COLUMNS: Record<keyof ContactRow, RegExp> = {
  name: /^(full )?name$/,
  email: /^e ?mail( address)?$/,
  postcode: /^post ?code$/,
  consent_source: /^(consent )?(source|where)|where (they )?agreed/,
  consent: /^(consent|agreed|email ok|ok to email|can email)/,
};

/**
 * Turns a parsed file into contacts. The first row must be headings; it needs at least a name
 * and an email column. Consent is yes only for a clear yes ("yes", "y", "true", "1").
 */
export function readContacts(rows: string[][]): { contacts: ContactRow[]; missing: string[] } {
  const head = (rows[0] ?? []).map((c) => c.trim().toLowerCase().replace(/[_-]+/g, ' '));
  const at = {} as Record<keyof ContactRow, number>;
  for (const key of ['name', 'email', 'postcode', 'consent_source', 'consent'] as const) {
    at[key] = head.findIndex((c, i) => COLUMNS[key].test(c) && !Object.values(at).includes(i));
  }
  const missing = (['name', 'email', 'postcode'] as const).filter((k) => at[k] < 0);
  if (missing.length) return { contacts: [], missing };
  const get = (r: string[], k: keyof ContactRow) => (at[k] < 0 ? '' : (r[at[k]] ?? '').trim());
  return {
    missing: [],
    contacts: rows.slice(1).map((r) => ({
      name: get(r, 'name'), email: get(r, 'email'), postcode: get(r, 'postcode'),
      consent: /^(yes|y|true|1)$/i.test(get(r, 'consent')), consent_source: get(r, 'consent_source'),
    })),
  };
}
