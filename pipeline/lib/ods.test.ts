import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { cellsOf, readSheet } from './ods.ts';

test('cellsOf reads text, exact values and repeated cells', () => {
  const row =
    '<table:table-row><table:table-cell office:value-type="string"><text:p>Smith &amp; Sons</text:p></table:table-cell>' +
    '<table:table-cell office:value-type="float" office:value="52.085969"><text:p>52.09</text:p></table:table-cell>' +
    '<table:table-cell table:number-columns-repeated="2"/>' +
    '<table:table-cell office:value-type="date" office:date-value="2022-04-20"><text:p>20/04/2022</text:p></table:table-cell>' +
    '<table:table-cell><text:p>a<text:s text:c="2"/>b</text:p><text:p>c</text:p></table:table-cell>' +
    '<table:table-cell table:number-columns-repeated="16000"/></table:table-row>';
  assert.deepEqual(cellsOf(row, 7), ['Smith & Sons', '52.085969', '', '', '2022-04-20', 'a  b\nc', '']);
});

test('readSheet reads only the named sheet, row by row', () => {
  const sheet = (name: string, rows: string[][]) =>
    `<table:table table:name="${name}">${rows.map((r) => `<table:table-row>${r.map((c) => `<table:table-cell><text:p>${c}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('')}</table:table>`;
  const xml = `<office:document-content><office:body><office:spreadsheet>${sheet('README', [['ignore me']])}${sheet('Data', [['id', 'name'], ['1', 'A'], ['2', 'B']])}</office:spreadsheet></office:body></office:document-content>`;
  const ods = zipSync({ mimetype: strToU8('application/vnd.oasis.opendocument.spreadsheet'), 'content.xml': strToU8(xml) });
  const rows: string[][] = [];
  readSheet(ods, 'Data', (cells) => rows.push(cells));
  assert.deepEqual(rows, [['id', 'name'], ['1', 'A'], ['2', 'B']]);
  assert.throws(() => readSheet(ods, 'Missing', () => {}), /no sheet called Missing/);
});
