import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stationKey, parsePeriod, periodOrder, pct, count } from './trains.ts';
import { parseCsv, csvRecords } from './csv.ts';

test('station names match across sources', () => {
  assert.equal(stationKey('Manchester Piccadilly Rail Station'), stationKey('Manchester Piccadilly'));
  assert.equal(stationKey('Hale (Manchester)'), stationKey('Hale Manchester'));
  assert.equal(stationKey('Mills Hill (Manchester) Rail Station'), 'mills hill manchester');
  assert.notEqual(stationKey('Salford Central'), stationKey('Salford Crescent'));
});

test('rail periods parse and sort', () => {
  const a = parsePeriod('Apr 2026 to Mar 2027 (Period 08)')!;
  const b = parsePeriod('Apr 2025 to Mar 2026 (Period 13)')!;
  assert.deepEqual(a, { label: 'Apr 2026 to Mar 2027 (Period 08)', year: '2026-27', number: 8 });
  assert.ok(periodOrder(a) > periodOrder(b));
  assert.equal(parsePeriod('Time Period'), null);
  assert.equal(parsePeriod('Apr 2026 to Mar 2027 (Period 14)'), null);
});

test('suppressed figures are no data, never zero', () => {
  assert.equal(pct('[u]'), null);
  assert.equal(pct('[z]'), null);
  assert.equal(pct(''), null);
  assert.equal(pct('0.0'), 0);
  assert.equal(pct('59.1'), 59.1);
  assert.equal(pct('140'), null);
  assert.equal(count('[z]'), null);
  assert.equal(count('25221'), 25221);
});

test('csv handles quotes, commas and a byte-order mark', () => {
  const text = '﻿A,B\r\n"x, y","say ""hi"""\r\n1,2\r\n';
  assert.deepEqual(parseCsv(text), [['A', 'B'], ['x, y', 'say "hi"'], ['1', '2']]);
  assert.deepEqual(csvRecords(text, ['b']), [{ b: 'say "hi"' }, { b: '2' }]);
  assert.throws(() => csvRecords(text, ['missing']));
});
