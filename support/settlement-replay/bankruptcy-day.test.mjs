import test from 'node:test';
import assert from 'node:assert/strict';
import { assetsOf, log, pay } from '../../src/engine/economy.js';
import { gapTurningLine } from '../../src/ui/slice.js';

function fixture(alive = true) {
  const human = { id: 'me', name: '我', controller: 'human', alive, cash: 100, deposit: 0, properties: [], cards: [] };
  const rival = { id: 'a', name: '甲', controller: 'ai', alive: true, cash: 90, deposit: 0, properties: [], cards: [] };
  const state = { players: [human, rival], slice: { assetByDay: [] }, log: [] };
  const day = n => { state.day = n; };
  const close = () => state.slice.assetByDay.push({ day: state.day, assets: { me: assetsOf(state, human), a: assetsOf(state, rival) } });
  const text = () => gapTurningLine(state).replace(/<[^>]+>/g, '');
  day(1); close();
  day(2);
  assert.equal(pay(state, human, rival, 100, '租金'), true);
  assert.equal(assetsOf(state, human), 0);
  close();
  day(3); close();
  return { state, human, rival, day, close, text };
}

test('D2 付光资金仍能继续行动；D4 才真的付不出，日志轮转后仍写 D4', () => {
  const { state, human, rival, day, close, text } = fixture();
  assert.equal(human.alive, true);
  assert.doesNotMatch(text(), /出局/);
  day(4);
  assert.equal(pay(state, human, rival, 1, '租金'), false);
  assert.equal(human.alive, false);
  close();
  day(5); close();
  for (let i = 0; i < 400; i++) log(state, '后续回合');
  assert.equal(state.log.some(entry => entry.text.includes('破产')), false);
  assert.match(text(), /第 2 天落到第 2 名.*第 4 天资金耗尽出局/);
  assert.doesNotMatch(text(), /第 [23] 天资金耗尽出局|第 5 天|日终第/);
});

test('旧快照有真实破产日志可以报日期；只有出局标记时只报已出局', () => {
  const { state, human, day, close, text } = fixture();
  day(4); human.alive = false; close();
  assert.match(text(), /已出局/);
  assert.doesNotMatch(text(), /第 \d+ 天|日终第/);
  state.log = [{ day: 3, text: '甲 付不出 1（租金），破产' }, { day: 4, text: '我 付不出 1（租金），破产' }];
  assert.match(text(), /第 4 天资金耗尽出局/);
  state.slice.assetByDay = [];
  assert.match(text(), /未记录完整.*第 4 天资金耗尽出局/);
  state.log.pop();
  assert.match(text(), /未记录完整.*已出局/);
  assert.doesNotMatch(text(), /第 \d+ 天/);
});

test('仅有旧版资产快照，没有退场事实时不推断出局', () => {
  const { human, text } = fixture();
  delete human.alive;
  assert.doesNotMatch(text(), /出局/);
  assert.match(text(), /第 3 天日终第 2 名/);
});

test('同名旧日志不能认领出局日；有真正退场日时，以该日期为准，即使没有当天快照', () => {
  const { state, human, rival, day, text } = fixture();
  day(4); human.alive = false;
  state.log = [{ day: 2, text: '我 付不出 1（租金），破产' }];
  rival.name = human.name;
  assert.match(text(), /已出局/);
  assert.doesNotMatch(text(), /第 \d+ 天/);
  human.eliminatedDay = 4;
  assert.match(text(), /第 4 天资金耗尽出局/);
  assert.doesNotMatch(text(), /第 2 天资金耗尽出局/);
});
