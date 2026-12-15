import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';

const HUMAN = { style: 'grow', seed: 14 };

test('每种停法：custody 承诺的能动日 = 引擎下一次真的问玩家的那一天', async () => {
  const cases = [
    ['监狱 2 回合', (s, h) => { h.jail = 2; h.position = s.map.facility.jail; }],
    ['医院 2 回合', (s, h) => { h.hospital = 2; h.position = s.map.facility.hospital; }],
    ['梦游 2 回合', (s, h) => { h.status = '梦游'; h.statusDays = 2; }],
    ['冬眠 2 回合', (s, h) => { h.status = '冬眠'; h.statusDays = 2; }],
    ['停留 2 回合', (s, h) => { h.skipTurns = 2; }],
  ];
  for (const [label, apply] of cases) {
    const s = startSession(createSliceConfig({ human: true, ...HUMAN }));
    const human = s.players.find(p => p.controller === 'human');
    s.day = 8;
    apply(s, human);
    const promised = [];
    let actual = null;
    await runGame(s, {
      render(state) {
        if (state.players[state.turn] !== human) return;
        if (state.custody && promised.length < 4) promised.push({ ...state.custody });
        else if (!state.custody && promised.length && actual == null) actual = state.day;
      },
      async step() {},
      async ask(prompt) {
        if (prompt.player === human && promised.length && actual == null) actual = s.day;
        return aiAnswer(prompt, s);
      },
    });
    assert.ok(promised.length >= 1, `${label}: 至少要被跳过一回合`);
    assert.ok(actual != null, `${label}: 游戏应当继续到玩家能行动`);
    for (const c of promised) {
      assert.equal(c.movesOnDay, actual,
        `${label}: 第 ${c.day} 天屏上承诺第 ${c.movesOnDay} 天能动，引擎实际第 ${actual} 天才问玩家`);
      assert.equal(c.movesOnDay, c.day + 1 + c.left, `${label}: movesOnDay 必须等于 今天 + 剩余 + 1`);
    }
    // 连续两回合的停法必须在第一天就说出「还剩 1 回合」（否则就是第一版那个假日期）。
    assert.equal(promised[0].left, 1, `${label}: 第一回合结束后还剩 1 回合`);
  }
});

test('同一天不出现「从监狱出来了」+「跳过本回合」两句', async () => {
  const s = startSession(createSliceConfig({ human: true, ...HUMAN }));
  const human = s.players.find(p => p.controller === 'human');
  s.day = 8;
  human.jail = 2;
  human.position = s.map.facility.jail;
  await runGame(s, { render() {}, async step() {}, async ask(p) { return aiAnswer(p, s); } });
  for (const day of new Set(s.log.map(l => l.day))) {
    const lines = s.log.filter(l => l.day === day && l.text.startsWith(human.name)).map(l => l.text);
    const gotOut = lines.some(t => /从监狱出来了/.test(t));
    const skipped = lines.some(t => /跳过本回合/.test(t));
    assert.equal(gotOut && skipped, false, `第 ${day} 天同时出现自由与被跳过：${lines.join(' | ')}`);
  }
  assert.ok(s.log.some(l => /这回合仍在监狱.*下一回合能动/.test(l.text)), '出狱那天要一句说清');
});
