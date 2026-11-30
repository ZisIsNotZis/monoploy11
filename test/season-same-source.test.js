import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession } from '../src/engine/flow.js';
import { rentAfterStreetCard, streetCardModel } from '../src/engine/insight.js';
import { MARKET_PLOT, holdLeversFacts } from '../src/engine/market-ledger.js';
import { nextGameLine, money } from '../src/ui/slice.js';

// #4423（第 3 件）：面板与复盘必须同源。
//
// 实测分叉（窄屏盲玩 D16）：玩家打卡时读「9,600→19,200」，结算却说「19,200 变 38,400」。
// 复盘那个 38,400 是 market-ledger 自己 `rent * 2` 算的，而面板的街级行走
// rentAfterStreetCard（照引擎改一次计时器再读同一个 rentFor）。引擎只有 ×2 一档、不叠乘，
// 所以「已在旺季的街再打一张」在引擎里租金不变，复盘的第二次翻倍在盘面上不可能发生。
//
// 这里钉的是同一局面下两个数相等；并留一条真红臂：把复盘的数换回 `rent * 2` 就必红。

function frame(seed = 1, style = 'take', { level = 3, inflate = 0, closed = 0 } = {}) {
  const s = startSession(createSliceConfig({ human: true, seed, style, sliceContestedStreets: true }));
  const me = s.players.find(p => p.controller === 'human');
  s.properties[MARKET_PLOT] = { ...s.properties[MARKET_PLOT], ownerId: me.id, level, inflate, closed };
  return { s, me };
}
const street = s => s.map.plots.find(x => x.id === MARKET_PLOT).street;

test('未在旺季：面板与复盘都报 9,600 → 19,200，且等于引擎读出的用卡后价', () => {
  const { s, me } = frame();
  const levers = holdLeversFacts(s, me);
  const row = streetCardModel(s, me, 'inflate').find(r => r.street === street(s));
  assert.equal(row.mine, 9_600);
  assert.equal(row.after.mine, 19_200);
  assert.equal(levers.rent, row.mine, '面板的现价与复盘取出的是同一个数');
  assert.equal(levers.inflatedRent, row.after.mine, '面板用卡后与复盘用卡后必须相等');
  assert.equal(rentAfterStreetCard(s, street(s), 'inflate').get(MARKET_PLOT), 19_200);
  assert.match(nextGameLine(s), new RegExp(`每次 ${money(9_600)} 变 ${money(19_200)}`));
});

test('已在旺季：两边都必须说「不变」，谁也不许报第二次翻倍（19,200 ≠ 38,400）', () => {
  const { s, me } = frame(1, 'take', { inflate: 2 });
  const levers = holdLeversFacts(s, me);
  const row = streetCardModel(s, me, 'inflate').find(r => r.street === street(s));
  assert.equal(row.mine, 19_200, '已在旺季的现价应是 19,200');
  assert.equal(row.after.mine, 19_200, '引擎里再打一张只重置计时，租金不变');
  assert.equal(levers.inflatedRent, row.after.mine, '复盘又算了一次翻倍');
  assert.notEqual(levers.inflatedRent, 38_400, '38,400 在引擎里不存在（rentFor 只 ×2 一档）');
  const line = nextGameLine(s);
  assert.doesNotMatch(line, /38,400/, `复盘仍报第二次翻倍：${line}`);
  assert.match(line, /不会加倍/, `没有说清「再打一张不加倍」：${line}`);
  assert.ok(line.includes(money(19_200)), `没给出真实的那一个数：${line}`);
});

test('停业中：复盘的「停业结束后」两个数同样来自 rentFor，不是就地 ×2', () => {
  const { s, me } = frame(4, 'grow', { closed: 1 });
  const levers = holdLeversFacts(s, me);
  assert.equal(levers.rent, 0);
  assert.ok(levers.reopened > 0, '停业结束后的价应算得出来');
  // seed 4 grow 终局：停业、且这条街已在旺季 ⇒ 重开后已经是 19,200，再打旺季不变。
  const post = (() => {
    const saved = s.properties[MARKET_PLOT].closed;
    try { s.properties[MARKET_PLOT].closed = 0; return rentAfterStreetCard(s, street(s), 'inflate').get(MARKET_PLOT); }
    finally { s.properties[MARKET_PLOT].closed = saved; }
  })();
  assert.equal(levers.reopenedInflated, post, '停业结束后打旺季的价必须等于引擎读出的价');
  assert.match(nextGameLine(s), /停业/);
});

test('真红臂：把复盘换回 rent*2，这条断言必须红', () => {
  const { s, me } = frame(1, 'take', { inflate: 2 });
  const levers = holdLeversFacts(s, me);
  const row = streetCardModel(s, me, 'inflate').find(r => r.street === street(s));
  const oldFormula = levers.rent * 2;          // 修前的写法
  assert.notEqual(oldFormula, row.after.mine,
    '旧公式与新口径碰巧相等时，这条负对照什么也证明不了');
  assert.equal(oldFormula, 38_400);
  // 如果实现真的回退成 ×2，下面这条就会失败 —— 这就是那条守卫生效的样子。
  assert.equal(levers.inflatedRent, row.after.mine);
});
