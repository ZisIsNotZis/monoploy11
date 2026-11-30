import test from 'node:test';
import assert from 'node:assert/strict';
import { startSession, groundPhase } from '../src/engine/flow.js';
import { activeFestivalZone, tickMap } from '../src/engine/map-runtime.js';
import { festivalRouteQuote } from '../src/engine/festival-preview.js';

function festival() {
  const s = startSession({ mapId: 'festival' });
  const [p, owner] = s.players;
  s.day = 2;
  tickMap(s);
  p.position = '20,5';
  owner.properties.push('plot_b2');
  s.properties.plot_b2.ownerId = owner.id;
  return { s, p, owner, property: s.properties.plot_b2 };
}

test('festival activates the northwest on opening day and rotates daily', () => {
  const s = startSession({ mapId: 'festival' });
  assert.equal(activeFestivalZone(s.map).id, 'nw');
  for (const [day, id] of [[2,'ne'],[3,'sw'],[4,'se'],[5,'nw']]) {
    s.day = day; tickMap(s);
    assert.equal(activeFestivalZone(s.map).id, id);
  }
});

test('festival quotes payer-specific hotel rent, but not for a passage, waived rent, or an uncertain landing', () => {
  const { s, p, property } = festival();
  assert.deepEqual(festivalRouteQuote(s, p, '21,5', 2), { landing: '22,5', charges: [
    { id:'plot_b2', name:'东北饭店', min:16000, max:16000, bonus:true, hotel:true },
  ] });
  assert.deepEqual(festivalRouteQuote(s, p, '20,6', 2), { landing:'20,7', charges:[] });
  p.god = '财神';
  assert.deepEqual(festivalRouteQuote(s, p, '21,5', 2).charges, []);
  p.god = null; property.closed = 1;
  assert.deepEqual(festivalRouteQuote(s, p, '21,5', 2).charges, []);
  s.placements['21,5'] = { kind:'roadblock' };
  assert.equal(festivalRouteQuote(s, p, '21,5', 2), null);
  delete s.placements['21,5'];
  // This corridor reaches a further fork before the next landing.
  assert.equal(festivalRouteQuote(s, p, '20,6', 6), null);
});

test('commercial forecast consumes no RNG and the real charge is in range; closed hotel/commerce do not penalize a visitor', async () => {
  const { s, p, owner, property } = festival();
  const ask = { ask() { return false; } };
  property.bigType = 'commercial';
  let draws = 0;
  s.rng.int = () => (draws++, 5);
  const row = festivalRouteQuote(s, p, '21,5', 2).charges[0];
  assert.deepEqual([row.min, row.max, draws], [12000,72000,0]);
  p.position = '22,5';
  const before = p.cash + p.deposit;
  const beforeOwner = owner.cash + owner.deposit;
  await groundPhase(s, p, ask);
  assert.deepEqual([before - (p.cash + p.deposit), (owner.cash + owner.deposit) - beforeOwner, draws], [72000,72000,1]);
  property.closed = 1;
  const funds = p.cash + p.deposit;
  await groundPhase(s, p, ask);
  property.bigType = 'hotel';
  await groundPhase(s, p, ask);
  assert.deepEqual([p.cash + p.deposit, p.skipTurns, draws], [funds,0,1]);
});
