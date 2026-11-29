import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig, SUPPLIES } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { reachableLandings } from '../src/engine/insight.js';

// #4071 第四轮 supervisor 的反例：侧栏说「那天补给选「接盘」拿定步，才落得到它旁边」，
// 读起来像唯一的路。他用真引擎走 30 局，第 4 天选「把生意做大」（没有定步）、用普通骰子，
// seed 9/16/25/30 都买到了书屋。
//
// 这里钉两件**事实**（不是措辞）：
//   ① 定步不是唯一的来源 —— 「穿过危险街」也带定步，所以「只有接盘」本身就错；
//   ② 第 4 天**不带定步**时，普通骰子 1–6 里确实有点数能落到书屋旁边。
// 文案必须与这两条一致；哪天引擎改了（比如把定步从 cross 里拿掉），这条会先红。

const MARKET = 'market';
const frontNodes = state => {
  const market = state.map.plots.find(p => p.id === MARKET);
  return state.map.nodes.filter(n => n.adjacentPlots?.includes(market.id)).map(n => n.id);
};

test('带定步的补给包不止一个：穿过危险街也带', () => {
  const carriers = SUPPLIES.filter(s => s.cards.includes('remotedice')).map(s => s.id);
  assert.ok(carriers.length >= 2, `只有 ${carriers.join('、')} 带定步；文案不能写「只有接盘」：${JSON.stringify(SUPPLIES)}`);
  assert.deepEqual(carriers.sort(), ['cross', 'take']);
});

test('第 4 天不带定步，普通骰子也能落到书屋旁边（真引擎，24 局 grow）', async () => {
  const SEEDS = 24;
  let sampled = 0, hittable = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const s = startSession(createSliceConfig({ human: true, seed, style: 'grow' }));
    const human = s.players.find(p => p.controller === 'human');
    const front = frontNodes(s);
    let probe = null;
    await runGame(s, {
      render() {},
      async step() {},
      async ask(prompt) {
        if (prompt.player === human && prompt.type === 'action' && s.day === 4 && !probe) {
          const faces = [];
          for (let n = 1; n <= 6; n++) {
            if (reachableLandings(s, human, n).some(id => front.includes(id))) faces.push(n);
          }
          probe = { faces };
        }
        return aiAnswer(prompt, s);
      },
    });
    if (!probe) continue;
    sampled += 1;
    if (probe.faces.length) hittable += 1;
  }
  assert.ok(sampled >= 15, `夹具漂移：只采到 ${sampled} 个第 4 天回合`);
  assert.ok(hittable >= sampled / 2,
    `只有 ${hittable}/${sampled} 个第 4 天回合能用普通骰子落到书屋旁边 —— 若真如此，文案可以写死，`
    + '但现在不是；supervisor 的 30 局复跑也不同意');
});

test('结算标题不把定步写成前提：条件只能拆成位置 + 钱', async () => {
  const { recapHeadline } = await import('../src/ui/slice.js');
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed: 6 }));
  const me = s.players.find(p => p.controller === 'human');
  s.properties.market.ownerId = s.players.find(p => p.id !== me.id).id;
  const line = recapHeadline(s);
  // 旧句的形状：「…拿定步，落到旁边、手里有 26,000 才买得到」——把定步摆进了
  // 「才买得到」的前提里。这个形状才是真正的问题，不是「只有/必须」这两个词。
  assert.doesNotMatch(line, /定步[^。]{0,20}才买得到/,
    `定步被写成了「才买得到」的前提；它只该是更稳的一个办法：${line}`);
  assert.doesNotMatch(line, /只有|唯一/, `不能把一条路说成唯一的一条：${line}`);
  assert.match(line, /落到?[^，。]{0,6}(旁边|旁)/, `位置条件必须还在：${line}`);
  assert.match(line, /26,000/, `钱的条件必须还在：${line}`);
});

test('开售前的侧栏提示不把定步写成唯一的路', async () => {
  const { renderSliceInsight } = await import('../src/ui/slice.js');
  const el = { innerHTML: '', hidden: false, scrollTop: 0, clientWidth: 900, clientHeight: 700,
    style: { setProperty() {} }, classList: { toggle() {} }, dataset: {},
    getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0, left: 0, width: 0 }),
    addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed: 7 }));
  s.day = 2;
  renderSliceInsight(el, s, s.players.find(p => p.controller === 'human'));
  // 旧句「那天补给选「接盘」拿定步，才落得到它旁边」是把定步当成落点的前提。
  assert.doesNotMatch(el.innerHTML, /定步[^。]{0,20}才落得到/,
    `侧栏把定步写成了落到的前提；普通骰子也能落到：${el.innerHTML}`);
  assert.doesNotMatch(el.innerHTML, /只有|唯一/, `侧栏不能把定步说成唯一的路：${el.innerHTML}`);
});
