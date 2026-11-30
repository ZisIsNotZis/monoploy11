import test from 'node:test';
import assert from 'node:assert/strict';
import { startSession } from '../src/engine/flow.js';
import { activeSeasonRates, mapRentMultiplier, mapShopMultiplier, tickMap } from '../src/engine/map-runtime.js';

test('锦绘时代 display terms match the existing rates at every season boundary', () => {
  const s = startSession({ mapId: 'season' });
  const expected = [
    [1, 1, 1], [10, 1, 1],
    [11, 1.15, 0.9], [20, 1.15, 0.9],
    [21, 0.95, 1.1], [30, 0.95, 1.1],
    [31, 1.25, 0.85], [40, 1.25, 0.85],
    [41, 1, 1], [50, 1, 1],
  ];
  for (const [day, rent, shop] of expected) {
    s.day = day;
    tickMap(s);
    assert.deepEqual(activeSeasonRates(s.map), { rent, shop }, `day ${day}`);
    assert.equal(mapRentMultiplier(s, { id: 'plot_b2' }), rent);
    assert.equal(mapShopMultiplier(s), shop);
  }
  assert.equal(activeSeasonRates(startSession({ mapId: 'night' }).map), null);
});
