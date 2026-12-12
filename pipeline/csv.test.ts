import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, csvCell, toCsv, readContacts } from '../src/lib/csv.ts';

test('parseCsv reads quoted cells, doubled quotes and line breaks inside quotes', () => {
  const rows = parseCsv('﻿Name,Email\r\n"Person, Test","a@example.com"\n"Said ""hi""\nthere",b@example.com\n\n');
  assert.deepEqual(rows, [['Name', 'Email'], ['Person, Test', 'a@example.com'], ['Said "hi"\nthere', 'b@example.com']]);
});

test('csvCell stops a spreadsheet running a cell as a formula', () => {
  assert.equal(csvCell('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
  assert.equal(csvCell('+44 7700'), "'+44 7700");
  assert.equal(csvCell('@name'), "'@name");
  assert.equal(csvCell('Plain'), 'Plain');
  assert.equal(csvCell(null), '');
  assert.equal(toCsv(['A', 'B'], [['x, y', 2]]), 'A,B\r\n"x, y",2\r\n');
});

test('readContacts finds the columns and only takes a clear yes as consent', () => {
  const { contacts, missing } = readContacts(parseCsv(
    'Full name,E-mail address,Post code,Consent,Consent source\nTest Person,t@example.com,M1 1AE,Yes,Stall sheet\nOther Person,o@example.com,M1 1AE,maybe,\n'));
  assert.deepEqual(missing, []);
  assert.deepEqual(contacts, [
    { name: 'Test Person', email: 't@example.com', postcode: 'M1 1AE', consent: true, consent_source: 'Stall sheet' },
    { name: 'Other Person', email: 'o@example.com', postcode: 'M1 1AE', consent: false, consent_source: '' },
  ]);
});

test('readContacts says which columns are missing', () => {
  assert.deepEqual(readContacts(parseCsv('Name,Phone\nA,1\n')).missing, ['email', 'postcode']);
});
