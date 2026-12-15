import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { renderSliceInsight, sliceResults } from '../src/ui/slice.js';

function play(rate, closed = false) {
  const state = startSession(createSliceConfig({ style: 'take', seed: 3,
    dayLimit: 1, sliceContestedStreets: true, sliceOperatePerLevel: rate }));
  const human = state.players.find(p => p.controller === 'human');
  if (closed) for (const id of human.properties) state.properties[id].closed = 1;
  let attempted = false;
  return runGame(state, {
    render() {},
    async ask(req) {
      if (req.type === 'action' && req.player === human && !attempted) {
        attempted = true;
        return { action: 'operate' };
      }
      if (req.type === 'action' && req.player === human && (!rate || closed)) return { action: 'roll', dice: 1 };
      return null;
    },
  }).then(() => ({state, human}));
}

test('a paid transfer becomes a turn-history receipt even on the final day', async () => {
  const {state, human} = await play(900);
  assert.ok(state.over);
  const turn = state.slice.history.find(h => h.playerId === human.id);
  assert.strictEqual(human.lastTurn, turn);
  assert.deepEqual(turn.operatingReceipt, {street: '晨光街', amount: 900});
  assert.equal(turn.money, 900);
  assert.equal(human.cash, 45900);
  assert.match(sliceResults(state), /data-operate-paid="900"/);
});

test('disabled and temporarily closed shops do not produce credit receipts', async () => {
  for (const [rate, closed] of [[0, false], [900, true]]) {
    const {state, human} = await play(rate, closed);
    const turn = state.slice.history.find(h => h.playerId === human.id);
    assert.equal(turn.operatingReceipt, undefined);
    assert.ok(turn.lines.some(line => line.includes('掷出')), 'invalid operation must allow the player to roll');
    assert.doesNotMatch(sliceResults(state), /data-operate-paid/);
  }
});

test('both views keep the gross credit independent of copied logs and the turn net', async () => {
  const {state, human} = await play(900);
  const turn = human.lastTurn;
  const el = {};
  for (const net of [-9100, 0]) {
    Object.assign(turn, {money: net, assets: 0, cardsPlayed: 0, lines: ['营业文案已改，甚至可以没有这行']});
    renderSliceInsight(el, state, human);
    const results = sliceResults(state);
    assert.match(el.innerHTML, /data-operate-paid="900">实收 \+900/);
    assert.match(results, /data-operate-paid="900">晨光街营业实收 \+900/);
    assert.match(results, new RegExp(`data-operate-net="${net}"`));
    for (const html of [el.innerHTML, results]) {
      assert.match(html, new RegExp(`data-operate-before="${turn.cash - net}"`));
      assert.match(html, new RegExp(`data-operate-other="${net - 900}"`));
      assert.match(html, new RegExp(`data-operate-cash="${turn.cash}"`));
    }
  }
});
