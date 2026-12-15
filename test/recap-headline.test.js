import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { groundPhase, startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { recapHeadline, sliceResults, nextGameLine } from '../src/ui/slice.js';

const make = () => startSession(createSliceConfig({ human: true, style: 'grow', seed: 2 }));
const me = s => s.players.find(p => p.controller === 'human');
const standAtBookshop = (s, player) => {
  player.position = s.map.nodes.find(n => n.adjacentPlots.includes('market')).id;
};

test('only pre-sale visit is described as early, not late', async () => {
  const s = make();
  s.day = 3;
  standAtBookshop(s, me(s));
  await groundPhase(s, me(s), { ask: () => assert.fail('no pre-sale offer') });
  assert.equal(s.slice.marketVisits[0].outcome, 'beforeSale');
  assert.match(recapHeadline(s), /这局.*还没开售。下局第 4 天留够 26,000.*定步/);
});

test('offer records actual cash, not the starting balance or a same-day rival purchase', async () => {
  const s = make();
  s.day = 4;
  const p = me(s), rival = s.players.find(q => q !== p);
  s.slice.turnStart = { cash: 42000 };
  p.cash = 18000;
  standAtBookshop(s, p);
  await groundPhase(s, p, { ask: prompt => {
    assert.equal(prompt.price, 26000);
    return false;
  } });
  standAtBookshop(s, rival);
  await groundPhase(s, rival, { ask: () => true });
  assert.equal(s.properties.market.ownerId, rival.id);
  assert.deepEqual(s.slice.marketVisits, [{ day: 4, outcome: 'shortCash', cash: 18000, price: 26000 }]);
  assert.match(recapHeadline(s), /这局到书屋时，现金不够 26,000。下局先留够现金/);
});

test('affordable pass and already-owned stop are distinct even on the same calendar day', async () => {
  const s = make();
  s.day = 4;
  const p = me(s), rival = s.players.find(q => q !== p);
  standAtBookshop(s, p);
  await groundPhase(s, p, { ask: () => false });
  assert.match(recapHeadline(s), /这局你有钱买书屋，但没买/);
  s.slice.marketVisits.length = 0;
  standAtBookshop(s, rival);
  await groundPhase(s, rival, { ask: () => true });
  await groundPhase(s, p, { ask: () => assert.fail('already occupied') });
  assert.match(recapHeadline(s), /这局到书屋时它已有主。下局/);
});

test('fallback gives conditions without inventing a past visit or a guaranteed route', () => {
  const line = recapHeadline(make());
  assert.match(line, /第 4 天书屋开售.*26,000.*可用定步落到书屋旁/);
  assert.doesNotMatch(line, /这局|必能/);
});

test('in a natural result, the next move and exactly two replay buttons precede the collapsed accounting', async () => {
  const s = make();
  await runGame(s, { render() {}, async step() {}, async ask(p) { return aiAnswer(p, s); } });
  const html = sliceResults(s);
  assert.ok(html.includes(recapHeadline(s)));
  assert.equal(html.match(/data-replay=/g)?.length, 2);
  const accounting = `<details class="recap-account"><summary>查看复盘明细</summary><p class="hint" data-next-game>复盘建议：${nextGameLine(s)}</p></details>`;
  assert.ok(html.includes(accounting));
  assert.ok(html.indexOf('data-recap-headline') < html.indexOf('data-replay'));
  assert.ok(html.lastIndexOf('data-replay') < html.indexOf(accounting));
});

test('买下书屋后，复盘建议先看停靠人数再决定加盖', async () => {
  const s = make();
  s.day = 4;
  const player = me(s);
  standAtBookshop(s, player);
  await groundPhase(s, player, { ask: () => true });
  assert.equal(s.properties.market.ownerId, player.id);
  assert.equal(s.slice.marketVisits[0].outcome, 'bought');
  assert.match(recapHeadline(s), /拿到了街心书屋.*停靠.*加盖/);
});
