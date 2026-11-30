import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession } from '../src/engine/flow.js';
import { renderSliceInsight } from '../src/ui/slice.js';
import { rentFor, assetsOf } from '../src/engine/economy.js';

// #554 候选 C：书屋易主后，玩家下一次做决定时必须在该屏看到「书屋在谁手上 + 走邻街付多少」。
//
// 为什么需要一个单独的测试：
//   这句提示是渲染层的一行字符串，删掉它不会让任何现有测试变红 ——
//   而它正是 #542 里「最贵的一次误会」（书屋买卖只写一句「支付 26000」）。
//
// 钉三件事：
//   1. 有主时侧栏出现书屋归属与金额，且金额 === rentFor（不能是写死的常量）；
//   2. 停业时不是报租金，而是报停业还剩几天（否则玩家被误导为会掉钱）；
//   3. 第 4 天前仍报「开售」提示，不被书屋提示顶掉（两段不能互相吞）。

class FakeEl { constructor() { this.innerHTML = ''; this.hidden = false; } }

function render(state, p) {
  const el = new FakeEl();
  renderSliceInsight(el, state, p ?? state.players.find(x => x.controller === 'human'));
  return el.innerHTML;
}

test('书屋未开售时，侧栏说的是开售日期，不是归属', () => {
  const s = startSession(createSliceConfig({ seed: 7, style: 'grow' }));
  s.day = 1;
  const html = render(s);
  assert.match(html, /第 4 天开售/, '第 1 天应提示开售');
  assert.equal(/走邻街/.test(html), false, '第 1 天书屋无主时不该出现邻街租金提示');
});

// #4071 第三轮：开售前的提示原来写「先经营，或留钱抢位置」——「抢位置」在引擎里没有对应动作
// （只有落在书屋旁边才会被问买不买，见 flow.js groundPhase）。玩家读完不知道自己**能做什么**。
// 这条钉「提示里有一个可执行的动作」，不钉我这一版的措辞。
//
// #4071 第四轮：第一版还要求提示里出现「落到旁边才买得到」。supervisor 用真引擎反驳了
// 这个要求：第 4 天不带定步、用普通骰子，19/23 局也能落到书屋旁边（seed 9/16/25/30 真买到了）。
// 所以「落到旁边」不是定步专属的条件，不能要求提示把它与定步绑在一起 ——
// 这里只要求：点名一个可执行动作 + 不把任何一条路说成唯一。
test('开售前的提示要说出玩家能做的那一步（补给/定步），不是「留钱抢位置」', () => {
  const s = startSession(createSliceConfig({ seed: 7, style: 'grow' }));
  s.day = 2;
  const html = render(s);
  assert.match(html, /第 4 天开售/, '应提示开售日');
  assert.match(html, /当天补给选「接盘」拿定步/, `要在同一句里交代哪天、在哪选到定步：${html}`);
  assert.doesNotMatch(html, /抢位置/, `「抢位置」在引擎里没有对应动作：${html}`);
  assert.doesNotMatch(html, /定步[^。]{0,20}才落得到/,
    `定步不能写成落到的前提：普通骰子也能落到（${html}）`);
  assert.match(html, /赌掷骰|掷骰也行|普通骰/, `要点明还有骰子这条路：${html}`);
  // #4071 第五轮 supervisor：第一局开售前他只看得到这块侧栏，结算屏还没出现。
  // 所以「得停在旁边、手里有钱」这条必须在这里就说，否则要打完一局才知道第一局怎么打。
  assert.match(html, /停在它旁边|停在旁边|落到旁边/, `开售前就要说清得停在书屋旁边：${html}`);
  assert.match(html, /26,000/, `开售前就要说清要多少钱：${html}`);
});

test('书屋有主后，侧栏写明归属与当前邻街租金，且等于 rentFor', () => {
  const s = startSession(createSliceConfig({ seed: 7, style: 'grow' }));
  s.day = 8;
  const human = s.players.find(p => p.controller === 'human');
  const bookId = s.map.plots.find(p => p.big).id;
  s.properties[bookId].ownerId = s.players[1].id;
  const html = render(s);
  const rent = rentFor(s, bookId);
  assert.match(html, /书屋在/, '缺少书屋归属');
  assert.ok(html.includes(s.players[1].name), '没写出书屋主人的名字');
  assert.match(html, /走邻街/, '缺少走邻街的后果');
  assert.ok(html.includes(rent.toLocaleString()), `金额不等于 rentFor（${rent}）：${html}`);
  // 数字必须带时效词，否则玩家会当成固定值（同局里书屋从 4,000 涨到 19,200）。
  assert.match(html, /现在走邻街/, '金额没标「现在」，会被当成固定值');
  assert.equal(human.id === s.players[1].id, false);
});

test('书屋停业时报「停业还剩 N 天」，不报会让玩家误以为要掉钱的金额', () => {
  const s = startSession(createSliceConfig({ seed: 7, style: 'grow' }));
  s.day = 8;
  const bookId = s.map.plots.find(p => p.big).id;
  s.properties[bookId].ownerId = s.players[1].id;
  s.properties[bookId].closed = 2;
  const html = render(s);
  assert.match(html, /剩 2 天/, '停业剩余天数没写出来');
  // 注意：这里必须写 .test(html)。第一版写成 assert.equal(/走邻街付/, false)，
  // 是拿正则对象跟 false 比，永远不等 ⇒ 必然失败（不是实现错）。
  assert.equal(/走邻街付/.test(html), false, `停业时不该写「会付 X」：${html}`);
});

test('书屋是自己的时候标（你），且仍给出金额', () => {
  const s = startSession(createSliceConfig({ seed: 7, style: 'grow' }));
  s.day = 8;
  const human = s.players.find(p => p.controller === 'human');
  const bookId = s.map.plots.find(p => p.big).id;
  s.properties[bookId].ownerId = human.id;
  const html = render(s);
  assert.match(html, /（你）/, '自己的书屋没标（你）');
  assert.match(html, /走邻街/);
});

test('局已结束时不再提示邻街租金（那时已经没有下一回合可用）', () => {
  const s = startSession(createSliceConfig({ seed: 7, style: 'grow' }));
  s.day = 8;
  const bookId = s.map.plots.find(p => p.big).id;
  s.properties[bookId].ownerId = s.players[1].id;
  s.over = true; s.phase = 'over';
  const html = render(s);
  assert.equal(/走邻街/.test(html), false, `结算页还在说邻街租金，属于噪声：${html}`);
  assert.match(html, /收摊结算/, '结算标题应仍在');
});

test('渲染不改状态：调用前后书屋租金与资产完全相同（侧栏不能消耗随机数或写状态）', () => {
  const s = startSession(createSliceConfig({ seed: 7, style: 'grow' }));
  s.day = 8;
  const bookId = s.map.plots.find(p => p.big).id;
  s.properties[bookId].ownerId = s.players[1].id;
  const human = s.players.find(p => p.controller === 'human');
  const before = JSON.stringify({ rent: rentFor(s, bookId), assets: assetsOf(s, human), rng: s.rng?.state ?? null });
  render(s);
  render(s);
  const after = JSON.stringify({ rent: rentFor(s, bookId), assets: assetsOf(s, human), rng: s.rng?.state ?? null });
  assert.equal(after, before, '渲染改变了状态（或随机数），侧栏必须是只读的');
});
