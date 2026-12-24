import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gapsBetween, isRoughlyHourly, triggersBuild, SKIP_BUILD } from './schedule.ts';

const min = (n: number) => n * 60_000;

test('checks every hour count as roughly hourly', () => {
  const g = gapsBetween([0, 60, 121, 180, 240].map(min), 0, min(260));
  assert.deepEqual(g, { checks: 5, typicalMinutes: 60, longestMinutes: 61, sinceLastMinutes: 20 });
  assert.ok(isRoughlyHourly(g));
});

test('the gaps seen in December 2026 do not', () => {
  const g = gapsBetween([0, 336, 672].map(min), 0, min(700));
  assert.equal(g.typicalMinutes, 336);
  assert.ok(!isRoughlyHourly(g));
});

test('a timer that has stopped shows up even though the earlier gaps were fine', () => {
  const g = gapsBetween([0, 60, 120].map(min), 0, min(120 + 600));
  assert.equal(g.longestMinutes, 600);
  assert.ok(!isRoughlyHourly(g));
});

test('checks outside the window are ignored, and none at all is not hourly', () => {
  assert.equal(gapsBetween([min(1), min(500)], min(100), min(200)).checks, 0);
  assert.ok(!isRoughlyHourly(gapsBetween([], 0, min(200))));
});

test('only commits without the skip mark rebuild the site, and the workflow uses the same mark', () => {
  assert.ok(triggersBuild('data: refresh 2026-12-24T12:49Z'));
  assert.ok(!triggersBuild(`${SKIP_BUILD} data: refresh 2026-12-24T12:49Z`));
  assert.ok(readFileSync('.github/workflows/data.yml', 'utf8').includes(SKIP_BUILD));
});
