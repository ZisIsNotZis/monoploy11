import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';


test('跳过的回合会给 UI 一次真正的中断（不是立刻换下一位）', async () => {
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed: 14 }));
  const human = s.players.find(p => p.controller === 'human');
  s.day = 8;
  human.jail = 2;
  human.position = s.map.facility.jail;

  let yielded = 0;
  let resolved = 0;
  const order = [];
  const STOP = Symbol('stop');
  try {
    await runGame(s, {
      render(state) {
        if (state.players[state.turn] === human && state.custody) order.push(`render D${state.day}`);
      },
      async step() {},
      async ask(prompt) {
        if (prompt.player === human) throw STOP;
        return aiAnswer(prompt, s);
      },
      // The contract the browser relies on: the engine awaits this before ending the turn.
      async custody(player, state) {
        assert.equal(player, human, 'custody 钩子必须给到被跳过的那一位');
        yielded += 1;
        order.push(`custody D${state.day}`);
        await new Promise(r => setTimeout(r, 5));
        resolved += 1;
        order.push(`resolved D${state.day}`);
      },
    });
  } catch (error) {
    if (error !== STOP) throw error;
  }
  assert.equal(yielded, 2, `两次被跳过的回合各要给一次中断：${order.join(' → ')}`);
  assert.equal(resolved, 2, '引擎必须等钩子兑现后才继续（否则这一屏又被立刻盖掉）');
  // 顺序：每一回合先画，再等，再往下走。
  const first = order.slice(0, 3);
  assert.deepEqual(first.map(x => x.split(' ')[0]), ['render', 'custody', 'resolved'],
    `顺序必须是 画 → 等 → 结束：${order.join(' → ')}`);
});

test('没有 custody 钩子的驱动行为不变（测试与调试会话不被拖慢）', async () => {
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed: 14 }));
  const human = s.players.find(p => p.controller === 'human');
  s.day = 8;
  human.jail = 2;
  human.position = s.map.facility.jail;
  const started = Date.now();
  await runGame(s, { render() {}, async step() {}, async ask(p) { return aiAnswer(p, s); } });
  assert.equal(s.over, true, '整局仍然走完');
  assert.ok(Date.now() - started < 2000, '没有钩子时不该引入等待');
});
