import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yearName, fourQuarters, decileWords, change } from './words.ts';
import { toFloodWarnings, toVotes, floodQuery } from './live.ts';

test('yearName spells out financial years', () => {
  assert.equal(yearName('2026-27'), '2026 to 2027');
  assert.equal(yearName('2024/25'), '2024 to 2025');
  assert.equal(yearName('1999-00'), '1999 to 2000');
  assert.equal(yearName('2025'), '2025');
});

test('fourQuarters names the twelve months ending with a quarter', () => {
  assert.equal(fourQuarters('2026-07'), 'October 2025 to September 2026');
  assert.equal(fourQuarters('2026-01'), 'April 2025 to March 2026');
  assert.equal(fourQuarters('2025-10'), 'January 2025 to December 2025');
});

test('decileWords reads from the right end', () => {
  assert.equal(decileWords(1), 'among the 10% most deprived in England');
  assert.equal(decileWords(3), 'among the 30% most deprived in England');
  assert.equal(decileWords(5), 'among the 50% most deprived in England');
  assert.equal(decileWords(6), 'among the 50% least deprived in England');
  assert.equal(decileWords(9), 'among the 20% least deprived in England');
  assert.equal(decileWords(10), 'among the 10% least deprived in England');
});

test('change says up, down or no change', () => {
  assert.equal(change(4.94), ', up 4.9% on the year before');
  assert.equal(change(-2), ', down 2.0% on the year before');
  assert.equal(change(0), ', no change on the year before');
  assert.equal(change(null), '');
  assert.equal(change(1.5, ' points'), ', up 1.5 points on the year before');
});

test('flood warnings drop those no longer in force and put the worst first', () => {
  const item = (severityLevel: number, id: string) => ({ floodAreaID: id, severityLevel, description: `Area ${id}`, message: ' Water rising \n', timeMessageChanged: '2026-12-18T10:00:00' });
  const out = toFloodWarnings([item(3, 'a'), item(4, 'b'), item(1, 'c'), { ...item(2, 'd'), floodArea: { riverOrSea: 'River Irwell' } }]);
  assert.deepEqual(out.map((w) => w.id), ['c', 'd', 'a']);
  assert.equal(out[0].message, 'Water rising');
  assert.equal(out[1].water, 'River Irwell');
});

test('flood lookups send a location rounded to about 100 metres', () => {
  assert.equal(floodQuery(53.4794891, -2.2451148), 'lat=53.479&long=-2.245&dist=5');
});

test('votes keep only those where the MP voted for or against', () => {
  const row = (aye: boolean, no: boolean, id: number) => ({ MemberVotedAye: aye, MemberVotedNo: no, MemberWasTeller: !aye && !no, PublishedDivision: { DivisionId: id, Date: '2026-12-10T19:00:00', Title: `Bill ${id}`, AyeCount: 300, NoCount: 200 } });
  const out = toVotes([row(true, false, 1), row(false, false, 2), row(false, true, 3)]);
  assert.deepEqual(out.map((v) => [v.id, v.aye]), [[1, true], [3, false]]);
});
