import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSnapshot, hoursWithin } from './events.ts';
import type { FeedRow } from './events.ts';
import { londonDate, londonDayStart, addDays } from './time.ts';

const H = 3_600_000;
const row = (r: Partial<FeedRow>): FeedRow => ({
  id: 'A', status: 0, statusStart: null, eventStart: null, eventEnd: null, ...r,
});

test('records a finished event once, however often it is seen', () => {
  const r = [row({ eventStart: 10 * H, eventEnd: 12 * H, statusStart: 12 * H })];
  const first = mergeSnapshot([], r, 20 * H);
  const second = mergeSnapshot(first, r, 21 * H);
  assert.equal(second.length, 1);
  assert.deepEqual(second[0], { id: 'A', start: 10 * H, end: 12 * H, firstSeen: 20 * H });
});

test('an ongoing spill stays open, then takes the real stop time', () => {
  // While spilling, the feed still carries the previous event's end time.
  const open = mergeSnapshot([], [row({ status: 1, statusStart: 10 * H, eventStart: 10 * H, eventEnd: 3 * H })], 11 * H);
  assert.equal(open[0].end, null);
  const closed = mergeSnapshot(open, [row({ status: 0, statusStart: 13 * H, eventStart: 10 * H, eventEnd: 13 * H })], 14 * H);
  assert.equal(closed.length, 1);
  assert.equal(closed[0].end, 13 * H);
  assert.equal(closed[0].endEstimated, undefined);
});

test('a missed stop is closed with an estimated end when a new event appears', () => {
  const open = mergeSnapshot([], [row({ status: 1, statusStart: 10 * H, eventStart: 10 * H })], 11 * H);
  const next = mergeSnapshot(open, [row({ status: 1, statusStart: 15 * H, eventStart: 15 * H })], 16 * H);
  assert.equal(next.length, 2);
  assert.equal(next[0].end, 15 * H);
  assert.equal(next[0].endEstimated, true);
  assert.equal(next[1].end, null);
});

test('an offline monitor does not close or invent events', () => {
  const open = mergeSnapshot([], [row({ status: 1, statusStart: 10 * H, eventStart: 10 * H })], 11 * H);
  const offline = mergeSnapshot(open, [row({ status: -1, statusStart: 12 * H, eventStart: 10 * H })], 13 * H);
  assert.equal(offline.length, 1);
  assert.equal(offline[0].end, null);
  assert.deepEqual(mergeSnapshot([], [row({ status: -1 })], 13 * H), []);
});

test('hoursWithin clips to the window and counts ongoing events to asOf', () => {
  assert.equal(hoursWithin({ id: 'A', start: 2 * H, end: 6 * H, firstSeen: 0 }, 4 * H, 10 * H, 10 * H), 2);
  assert.equal(hoursWithin({ id: 'A', start: 2 * H, end: null, firstSeen: 0 }, 0, 10 * H, 5 * H), 3);
  assert.equal(hoursWithin({ id: 'A', start: 2 * H, end: 3 * H, firstSeen: 0 }, 4 * H, 10 * H, 10 * H), 0);
});

test('UK days handle summer time', () => {
  assert.equal(londonDate(Date.parse('2026-07-01T23:30:00Z')), '2026-07-02');
  assert.equal(londonDayStart('2026-07-02'), Date.parse('2026-07-01T23:00:00Z'));
  assert.equal(londonDayStart('2026-12-11'), Date.parse('2026-12-11T00:00:00Z'));
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});
