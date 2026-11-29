import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { renderSliceInsight } from '../src/ui/slice.js';
import { render } from '../src/ui/render.js';

// #4071 独立试玩抓到的第四种「被跳过的回合」：**你自己出局之后**。
//
// 前三种（监狱/医院、梦游/冬眠、停留）都修成了「这一回合没有你的动作、第几天能动」，
// 但出局这条支路漏了：src/ui/slice.js 的 `out` 里带着 `p.controller!=='human'`，
// 于是轮到已出局的**人类自己**时，同一块屏写「轮到你了」+ 一颗灰骰子，
// 而同屏别的座位写着「你已出局」（实测 seed 17 grow D5 破产，D6/D7 两个这样的帧；
// 240 局扫描里 13 局出局、63 个这样的帧）。
//
// 更糟的是它不只是闪一下：flow.js 把 !alive 的回合也当「跳过」交给 ui.custody，
// 而 main.js 的钩子不看 custody 就停 1.8s（EXPERIENCE.slice.custodyMs），
// 于是一句不成立的话被稳稳停在屏上。所以这条测试钉两头：
//   · 出局后**任何**轮到人类的帧，标题不得写「轮到你了」，必须写「出局」，骰键 disabled；
//   · custody 为空的跳过回合，不许让 UI 停一屏。

const element = () => ({
  innerHTML: '', hidden: false, scrollTop: 0, clientWidth: 900, clientHeight: 700,
  style: { setProperty() {} }, classList: { toggle() {} }, dataset: {},
  getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0, left: 0, width: 0 }),
  addEventListener() {},
  querySelector: () => ({ onclick: null, dataset: {}, style: {}, addEventListener() {} }),
  querySelectorAll: () => [],
});
const root = () => Object.fromEntries(
  ['system', 'players', 'board', 'log', 'insight', 'dice', 'cards', 'hand', 'choice']
    .map(k => [k, element()]));
const strip = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// 跑一局到人类破产，然后再多走几步，收集出局后「轮到人类自己」的帧。
async function deadSeatFrames(seed = 17) {
  const s = startSession(createSliceConfig({ human: true, seed, style: 'grow' }));
  const human = s.players.find(p => p.controller === 'human');
  const frames = [];
  const STOP = Symbol('stop');
  try {
    await runGame(s, {
      render(state) {
        if (human.alive || state.order[state.turn] !== human.id) return;
        const insight = element();
        renderSliceInsight(insight, state, human);
        const r = root();
        render(r, state, { answerable: true });
        frames.push({ day: state.day, custody: state.custody,
          heading: strip(/data-custody-heading="[^"]*">([\s\S]*?)<span>/.exec(insight.innerHTML)?.[1] ?? ''),
          insight: insight.innerHTML, dice: r.dice.innerHTML, cards: r.cards.innerHTML });
        if (frames.length >= 3) throw STOP;
      },
      async step() {},
      async ask(prompt) { return aiAnswer(prompt, s); },
    });
  } catch (error) {
    if (error !== STOP) throw error;
  }
  return { s, human, frames };
}

test('出局后轮到自己的回合：不写「轮到你了」，写「出局」，骰键 disabled', async () => {
  const { human, frames } = await deadSeatFrames(17);
  assert.equal(human.alive, false, 'fixture drifted: seed 17 / grow 应当在局中破产');
  assert.ok(frames.length >= 2, `fixture drifted: 出局后至少还能轮到两次，实际 ${frames.length}`);
  for (const f of frames) {
    assert.equal(f.custody, null, '出局不是「在押」：这一回合的 custody 必须是空的');
    assert.equal(/轮到你了/.test(f.heading), false,
      `第 ${f.day} 天：出局的人轮到自己时不能写「轮到你了」（${f.heading}）`);
    assert.match(f.heading, /出局/, `第 ${f.day} 天：标题必须写清已出局（${f.heading}）`);
    // 骰键：不能画出可点，也不能在 360 窄屏唯一读得到的那行里写着「掷骰」。
    const roll = /<button data-roll="1"([^>]*)>([^<]*)<\/button>/.exec(f.dice);
    assert.ok(roll, `第 ${f.day} 天：动作区的骰键还在（它承载这句话）`);
    assert.ok(roll[1].includes('disabled'), `第 ${f.day} 天：出局回合的骰键必须 disabled`);
    assert.equal(/掷骰/.test(roll[2]), false,
      `第 ${f.day} 天：骰键不能写着「掷骰」却点不动（${roll[2]}）`);
    assert.match(roll[2], /出局/, `第 ${f.day} 天：骰键上要说清出局（${roll[2]}）`);
  }
});

test('出局那几帧与「别人回合」说的是同一件事（不再两种说法并存）', async () => {
  const { s, human, frames } = await deadSeatFrames(17);
  // 同一块屏、别的座位：既有行为（保留）。
  const insight = element();
  renderSliceInsight(insight, s, human);
  const other = s.players.find(p => p.id !== human.id && p.alive) ?? s.players.find(p => p.id !== human.id);
  const otherInsight = element();
  renderSliceInsight(otherInsight, s, other);
  assert.match(otherInsight.innerHTML, /你已出局/, '别的座位一直写「你已出局」，这条既有行为不能被改掉');
  // 而人类自己的帧现在也属于这一类。
  assert.ok(frames.every(f => /出局/.test(f.insight)), '人类自己的帧也必须说「出局」');
  // 局已结束时不许被出局文案盖掉（既有判据，这里顺带守住）。
  s.over = true;
  const over = element();
  renderSliceInsight(over, s, human);
  assert.match(over.innerHTML, /收摊结算/);
  assert.equal(/你已出局/.test(over.innerHTML), false, '结算屏不必再顶一行出局');
});

test('custody 为空的跳过回合不占一屏：钩子的等待必须有话可说', async () => {
  // 这条量的是 main.js 那道闸。它在浏览器里是 1.8s 的一屏，Node 测试不该真等，
  // 所以直接看源码里的守卫 —— 与 test/action-answer-gate.test.js 对 main.js 的做法一致。
  const text = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const start = text.indexOf('  async custody(');
  assert.ok(start > 0, 'src/main.js 里找不到 custody 钩子');
  const end = text.indexOf('\n  },', start);
  const body = text.slice(start, end > start ? end : start + 1200);
  assert.match(body, /if \(!state\.custody\) return;/,
    '出局回合没有 custody 可讲，钩子必须直接返回（否则 1.8s 停的是一块假屏）');
  assert.ok(body.indexOf('!state.custody') < body.indexOf('await wait('),
    '这道闸必须排在 await wait() 之前');
});

test('最后一回合不把「还剩 N 回合」和「不再有你」并排写', async () => {
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed: 41 }));
  const me = s.players.find(p => p.controller === 'human');
  const limit = s.config.dayLimit;
  s.day = limit;
  me.hospital = 2;
  s.custody = { kind: 'hospital', name: '医院', phrase: '在医院',
    day: limit, left: 1, movesOnDay: limit + 2, inGame: false };
  const insight = element();
  renderSliceInsight(insight, s, me);
  const heading = strip(/data-custody-heading="[^"]*">([\s\S]*?)<span>/.exec(insight.innerHTML)?.[1] ?? '');
  assert.match(heading, /在医院/, `最后一回合仍要说清在哪儿（${heading}）`);
  assert.match(heading, /本局结束前不会再有你的回合/, `要说清本局结束（${heading}）`);
  assert.equal(/还剩 \d+ 回合/.test(heading), false,
    `那些回合落在局长之外，「还剩 N 回合」与后半句互相拆台（${heading}）`);
});
