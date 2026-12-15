import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/engine/game.js';
import { landingPhase } from '../src/engine/flow.js';
import { superdiceLines, superdicePreview } from '../src/ui/superdice-preview.js';

function board() {
  const s = createGame({ mapId: 'grand-hotel', seed: 1 });
  const p = s.players[0];
  Object.assign(p, { position: '20,15', facing: '20,16', lastNode: null, cash: 100_000 });
  s.day = 1;
  return { s, p };
}

function freeze(o, seen = new WeakSet()) {
  if (!o || typeof o !== 'object' || seen.has(o)) return;
  seen.add(o);
  for (const d of Object.values(Object.getOwnPropertyDescriptors(o))) freeze(d.value, seen);
  Object.freeze(o);
}

test('both branches, compare freely with read-only board, no access to RNG', () => {
  const { s, p } = board();
  const no = () => assert.fail('preview must not alter closures or read RNG');
  Object.defineProperty(s, 'rng', { get: no });
  for (const name of ['set', 'delete', 'clear']) s.map.runtime.closed[name] = no;
  freeze(s);
  for (const n of [0, 2, 6, 5, 12, 5, 6]) assert.ok(superdiceLines(s, p, n).length);
  const [left, right] = superdicePreview(s, p, 5);
  assert.deepEqual([left.branch.to.id, left.node.id, right.branch.to.id, right.node.id], ['19,16','16,16','21,16','24,16']);
  assert.equal(superdicePreview(s, p, 2)[0].node, undefined);
});

test('obstacle or unknowable special landing removes only that branch, not the other one', () => {
  const { s, p } = board();
  s.placements['18,16'] = { kind: 'roadblock' };
  let [left, right] = superdiceLines(s, p, 5);
  assert.match(left, /向左：暂不预报落点或税费/);
  assert.doesNotMatch(left, /16,16|5,000/);
  assert.match(right, /向右：停在「路」\(24,16\)/);
  delete s.placements['18,16'];
  Object.assign(s.map.nodes.find(n => n.id === '24,16'), { kind: 'event' });
  [left, right] = superdiceLines(s, p, 5);
  assert.match(left, /应缴停格税 5,000/);
  assert.match(right, /向右：暂不预报落点或税费（停格有特殊效果）/);
});

test('unknown cash from a money tile permits landing, but not a confident amount', () => {
  const { s, p } = board();
  Object.assign(s.map.nodes.find(n => n.id === '18,16'), { kind: 'money' });
  assert.match(superdiceLines(s, p, 5)[0], /停在「纳税」\(16,16\).*暂不报金额/);
});

test('displayed due follows real landing tax for floor, rounding, cap, poor god and waivers', async () => {
  for (const [cash, god, amount] of [
    [20_000, null, 5_000], [123_451, null, 6_173], [2_000_000, null, 50_000],
    [2_000_000, '穷神', 100_000], [100_000, '财神', 0], [100_000, '凶神', 0],
  ]) {
    const { s, p } = board();
    Object.assign(p, { cash, god, cards: [] });
    const line = superdiceLines(s, p, 5)[0];
    assert.ok(amount ? line.includes(`应缴停格税 ${amount.toLocaleString('zh-CN')}`) : line.includes(`${god}免除停格税`));
    p.position = '16,16';
    await landingPhase(s, p, {});
    assert.equal(cash - p.cash, amount);
  }
});
