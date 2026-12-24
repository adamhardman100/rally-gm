import test from 'node:test';
import assert from 'node:assert/strict';
import { areaFinder } from './geo.ts';
import type { PolygonFeature, Ring } from './geo.ts';

const square = (x: number, y: number, size: number): Ring => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]];
const area = (id: string, ...rings: Ring[]): PolygonFeature => ({ properties: { id, name: id }, geometry: { type: 'Polygon', coordinates: rings } });
// Two squares side by side, about 7 km wide at this latitude. The first has a hole with a third area in it.
const areas = [area('west', square(-2, 53, 0.1), square(-1.96, 53.04, 0.02)), area('east', square(-1.9, 53, 0.1)), area('hole', square(-1.96, 53.04, 0.02))];

test('a point goes to the area it is inside, and holes are respected', () => {
  const find = areaFinder(areas);
  assert.equal(find(-1.99, 53.01)?.properties.id, 'west');
  assert.equal(find(-1.85, 53.05)?.properties.id, 'east');
  assert.equal(find(-1.95, 53.05)?.properties.id, 'hole');
});

test('a point outside belongs to nothing unless a reach is given', () => {
  assert.equal(areaFinder(areas)(-1.85, 52.995), null);
});

test('with a reach, a point just outside goes to the nearest area and no further', () => {
  const find = areaFinder(areas, 1);
  assert.equal(find(-1.85, 52.995)?.properties.id, 'east'); // about 0.55 km south of it
  assert.equal(find(-1.9005, 52.995)?.properties.id, 'west'); // below both, a little nearer the west one
  assert.equal(find(-1.85, 52.98), null); // about 2.2 km away
});
