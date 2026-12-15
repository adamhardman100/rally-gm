import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linksIn, describePage, financialYear } from './web.ts';
import { yearOf } from './nhs.ts';

test('links are found, made absolute and not repeated', () => {
  const html = '<a href="/a/rtt-data-2026-27/">x</a> <a href="rtt-data-2025-26/">y</a> <a href="/a/rtt-data-2026-27/">again</a> <a href="/other/">z</a>';
  assert.deepEqual(linksIn(html, 'https://example.com/a/', /rtt-data-20\d\d-\d\d\/?$/), [
    'https://example.com/a/rtt-data-2026-27/',
    'https://example.com/a/rtt-data-2025-26/',
  ]);
  assert.deepEqual(linksIn('<p>Checking your browser</p>', 'https://example.com/', /rtt-data-/), []);
});

test('a page is described by its title and size', () => {
  assert.equal(describePage('<html><title>Statistics &raquo; RTT</title></html>'), '"Statistics » RTT", 50 characters');
  assert.equal(describePage('<script>challenge()</script>'), 'no title, 28 characters');
});

test('financial years run April to March', () => {
  assert.equal(financialYear(new Date('2026-12-15T12:00:00Z')), '2026-27');
  assert.equal(financialYear(new Date('2027-03-31T12:00:00Z')), '2026-27');
  assert.equal(financialYear(new Date('2027-04-01T12:00:00Z')), '2027-28');
  assert.equal(financialYear(new Date('2027-04-01T12:00:00Z'), 1), '2026-27');
  assert.equal(financialYear(new Date('2099-06-01T12:00:00Z')), '2099-00');
  assert.equal(yearOf('https://example.com/rtt-data-2026-27/'), '2026-27');
});
