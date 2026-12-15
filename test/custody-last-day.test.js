import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { renderSliceInsight } from '../src/ui/slice.js';
import { render } from '../src/ui/render.js';


const element = () => ({
  innerHTML: '', hidden: false, clientWidth: 1000, clientHeight: 800,
  style: { setProperty() {} }, classList: { toggle() {} }, dataset: {},
  getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0, left: 0, width: 0 }),
  addEventListener() {},
  querySelector: () => ({ onclick: null, dataset: {}, style: {}, addEventListener() {} }),
  querySelectorAll: () => [],
});
const root = () => Object.fromEntries(
  ['system', 'players', 'board', 'log', 'insight', 'dice', 'cards', 'hand', 'choice']
    .map(k => [k, element()]));

test('最后一回合被跳过：屏上不写局外的能动日', async () => {
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed: 41 }));
  const human = s.players.find(p => p.controller === 'human');
  const limit = s.config.dayLimit;
  const frames = [];
  const STOP = Symbol('stop');
  try {
    await runGame(s, {
      render(state) {
        if (!state.custody || state.order[state.turn] !== human.id) return;
        const insight = element();
        renderSliceInsight(insight, state, human);
        const r = root();
        render(r, state, {});
        frames.push({ day: state.day, custody: { ...state.custody },
          insight: insight.innerHTML, dice: r.dice.innerHTML });
        if (state.day >= limit) throw STOP;
      },
      async step() {},
      async ask(prompt) { return aiAnswer(prompt, s); },
    });
  } catch (error) {
    if (error !== STOP) throw error;
  }
  assert.ok(frames.length, 'fixture drifted: seed 41 / grow must be skipped at least once');

  // 最后一回合那一帧：直接按真状态验，不依赖这一局被跳过的是第几天。
  const synthetic = startSession(createSliceConfig({ human: true, style: 'grow', seed: 41 }));
  const me = synthetic.players.find(p => p.controller === 'human');
  synthetic.day = limit;
  me.hospital = 2;
  synthetic.custody = { kind: 'hospital', name: '医院', phrase: '在医院',
    day: limit, left: 1, movesOnDay: limit + 2, inGame: false };
  const insightLast = element();
  renderSliceInsight(insightLast, synthetic, me);
  const rLast = root();
  render(rLast, synthetic, {});
  assert.deepEqual([...insightLast.innerHTML.matchAll(/第 (\d+) 天能动/g)].map(m => Number(m[1])), [],
    '最后一回合不该承诺任何能动日');
  assert.match(insightLast.innerHTML, /本局结束前不会再有你的回合/);
  assert.match(rLast.dice.innerHTML, /本局结束前不能动/);

  // 局中的帧仍然照常给出日期 —— 不能因为最后一帧就把正常提示一起删掉。
  const earlier = frames.filter(f => f.day < limit);
  assert.ok(earlier.length, 'fixture drifted: need an in-game custody frame too');
  for (const f of earlier) {
    const p = Number((/第 (\d+) 天能动/.exec(f.insight) || [])[1]);
    assert.ok(p > f.day && p <= limit, `第 ${f.day} 天的提示必须指向局内的一天：${p}`);
  }
});
