import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { render } from '../src/ui/render.js';
import { renderSliceInsight } from '../src/ui/slice.js';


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

const STOP = Symbol('stop');

// Run until the human's custody turn, freeze the state, and report what was asked.
async function freezeOnCustodyDay(seed = 14, pick = custody => custody.left > 0) {
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed }));
  const human = s.players.find(p => p.controller === 'human');
  const asked = [];
  let frame = null;
  try {
    await runGame(s, {
      render(state) {
        const active = state.players.find(q => q.id === state.order[state.turn]);
        if (frame || active !== human || !state.custody || !pick(state.custody)) return;
        frame = {
          day: state.day, custody: { ...state.custody }, jail: human.jail,
          humanTurn: true, log: state.log.map(l => ({ day: l.day, text: l.text })),
        };
        throw STOP;
      },
      async step() {},
      async ask(prompt) {
        if (prompt.player === human && human.jail > 0) asked.push({ day: s.day, type: prompt.type });
        if (human.jail > 0 && s.day > 0 && frame) throw STOP;
        return aiAnswer(prompt, s);
      },
    });
  } catch (error) {
    if (error !== STOP) throw error;
  }
  assert.ok(frame, 'fixture drifted: seed 14 / grow must put the human in jail');
  return { s, human, frame, asked };
}

test('在押那两天引擎不向玩家提问 —— 屏上「点了没反应」是真的没有决定可做', async () => {
  const { asked } = await freezeOnCustodyDay();
  assert.deepEqual(asked, [], `在押回合不该问玩家：${JSON.stringify(asked)}`);
});

test('在押回合的屏：说清还剩几回合、第几天能动', async () => {
  const { s, human, frame } = await freezeOnCustodyDay();
  assert.equal(frame.custody.kind, 'jail');
  assert.equal(frame.custody.left, 1, '入狱 2 回合：第一天的回合结束时还剩 1 回合');
  assert.equal(frame.custody.movesOnDay, frame.day + 1 + 1, '能动的那天 = 今天 + 剩余回合 + 1');

  // 侧栏标题：不再写「轮到你了」。
  const insight = element();
  renderSliceInsight(insight, s, human);
  assert.ok(!insight.innerHTML.includes('轮到你了'), '在押回合不能写「轮到你了」');
  assert.match(insight.innerHTML, /在监狱/);
  assert.ok(insight.innerHTML.includes(`第 ${frame.custody.movesOnDay} 天能动`),
    '屏上必须写明第几天能动');

  // 掷骰键与手牌：画出来可点 = 点下去会被接住。
  const r = root();
  render(r, s, {});
  const roll = /<button data-roll="1"([^>]*)>([^<]*)<\/button>/.exec(r.dice.innerHTML);
  assert.ok(roll, '动作区的掷骰键必须还在（它承载这句话）');
  assert.ok(roll[1].includes('disabled'), '在押回合的掷骰键必须 disabled');
  assert.ok(roll[1].includes('data-custody="1"'), '这颗键要能被认出是「在押」而不是普通掷骰');
  assert.match(roll[2], /监狱中 · 第 \d+ 天能动/);
  const cards = [...r.cards.innerHTML.matchAll(/<button class="slice-card" data-card="\d+"([^>]*)>/g)];
  if (cards.length) {
    assert.ok(cards.every(m => m[1].includes('disabled')), '在押回合的手牌必须 disabled');
  } else {
    // seed 14 第 4 天手上是空的；空手时屏上不该出现任何可点的卡。
    assert.equal(r.cards.innerHTML.includes('data-card='), false, '空手时不许画出可点的手牌');
  }
});

test('出狱那天：只剩一句真话，不再「出来了」紧跟「跳过本回合」', async () => {
  const { s, human, frame } = await freezeOnCustodyDay(14, custody => custody.left === 0);
  assert.equal(frame.custody.left, 0);
  assert.equal(frame.custody.movesOnDay, frame.day + 1);
  const sameDay = frame.log.filter(l => l.day === frame.day && l.text.startsWith(human.name)).map(l => l.text);
  assert.equal(sameDay.some(t => /从监狱出来了/.test(t)), false,
    '出狱那天不能先说自由、再说被关');
  const sentence = sameDay.find(t => /跳过本回合/.test(t));
  assert.ok(sentence, `出狱那天必须有一句说清这回合仍不能动：${sameDay.join(' | ')}`);
  assert.match(sentence, /下一回合能动/);

  const insight = element();
  renderSliceInsight(insight, s, human);
  assert.match(insight.innerHTML, /这回合仍不能动/);
  assert.ok(insight.innerHTML.includes(`第 ${frame.day + 1} 天能动`));
});

test('不误伤：普通回合的掷骰键仍可用、仍写「掷骰 · 1–6 步」', () => {
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed: 14 }));
  s.phase = 'action';
  s.pending = null;
  s.mapPick = null;
  s.custody = null;
  const r = root();
  render(r, s, {});
  const roll = /<button data-roll="1"([^>]*)>([^<]*)<\/button>/.exec(r.dice.innerHTML);
  assert.ok(roll);
  assert.equal(roll[1].includes('disabled'), false);
  assert.equal(roll[2], '掷骰 · 1–6 步');
});
