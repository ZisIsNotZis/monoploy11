import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig, SLICE_MAP } from '../src/data/slice.js';
import { startSession, runGame, buildPlot } from '../src/engine/flow.js';
import { sliceAnswer } from '../src/engine/slice-ai.js';
import { rentFor } from '../src/engine/economy.js';
import { render } from '../src/ui/render.js';
import { LANDING_STATS, buildForwardK, buildForwardLine, upgradeSteps, sliceResults } from '../src/ui/slice.js';

// #993：付费加盖**之前**要给一个可算的数。
//
// 为什么需要：981 已签，付费升级那一步屏上有话说，但全是过去式（本局被踩 N 次）。
// 玩家掏 10,000/15,000 那一刻手上没有任何可算的东西。
//
// 钉五件事：
//   1. K = ceil(cost / 升级后 rentFor)，且 unit 是真 rentFor，不写常数；
//   2. 提议框真的印出来了（真 render，不是拼字符串）；
//   3. 旧 hint 逐字节没动；
//   4. 停业时不说 K，照实说算不出；
//   5. 落地分布表的店名与棋盘一致，样例数之和等于局数（防有人改了棋盘忘了改表）。

function root() {
  const mk = () => ({ innerHTML: '', hidden: false, scrollTop: 0, scrollHeight: 0,
    querySelector: () => null, querySelectorAll: () => [], classList: { add() {}, remove() {}, toggle() {} },
    style: {}, getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0 }) });
  return new Proxy({}, { get: (t, k) => (t[k] ??= mk()) });
}
const noop = new Proxy({}, { get: () => () => {} });
const slice = (seed = 7, style = 'grow') => startSession(createSliceConfig({ seed, style }));

// 与 main.js:174 同一形状：pending 里是 cellId。
function renderBuild(state, cellId, cost) {
  const r = root();
  const saved = state.pending;
  state.pending = { type: 'build', cellId, cost, label: '小地产' };
  render(r, state, noop);
  state.pending = saved;
  return r.choice.innerHTML;
}

// #3391z（supervisor 在公开版 seed 3 第 6 天亲手撞到）：口径从「升级后的**全额**租金」
// 改成「这笔加盖的**增量**」。两者不是一回事：不盖也能收到原来那部分，所以它不算回本。
//
// 实例（就是 supervisor 那一笔）：月色街茶铺 Lv.1 租 2,800 → Lv.2 租 5,600，费用 10,000。
//   旧口径 ceil(10000/5600) = 2 次；新口径 ceil(10000/2800) = 4 次。
// 这条测试原来把旧口径钉成了断言 —— 它不是被新代码弄坏的，是它自己继承了错口径。
// 保留的本意：K 必须**现算**、不许写常数，且 buildForwardK 必须把等级恢复。
test('#3391z K 按「升级增量」独立算出的 ceil 一致（不写常数，等级要恢复）', () => {
  const s = slice();
  const [p] = s.players;
  const id = p.properties[0];
  s.properties[id].level = 1;
  const cost = 10000;
  const info = buildForwardK(s, id, cost);
  // 独立复算：分别读「升级前」与「升级后」，增量 = 后者 − 前者。
  const saved = s.properties[id].level;
  const before = rentFor(s, id);
  s.properties[id].level = saved + 1;
  const after = rentFor(s, id);
  s.properties[id].level = saved;
  const gain = after - before;
  assert.ok(gain > 0, '这条测试需要一个真能涨租的标的');
  assert.equal(info.unit, gain, 'unit 不是升级增量（after − before）');
  assert.equal(info.K, Math.ceil(cost / gain), 'K 不是 ceil(cost/增量)');
  assert.equal(info.before, before, 'before 必须是升级前的租金（两种账并列要用它）');
  assert.equal(info.after, after, 'after 必须是升级后的全额（两种账并列要用它）');
  // 旧口径会算出一个**更小**的 K —— 如果哪天代码回退，这一条会立刻报出来。
  assert.ok(info.K > Math.ceil(cost / after) || after === gain,
    'K 回到了「按全额算」的旧口径：那会让玩家以为比实际更早回本');
  assert.equal(buildForwardK(s, id, cost).unit, gain, 'buildForwardK 没把等级恢复（读两次不同）');
});

test('#993 升级后等级越高 K 越小，同一间店同一笔钱', () => {
  const s = slice();
  const [p] = s.players;
  const id = p.properties[0];
  s.properties[id].level = 1;
  const k1 = buildForwardK(s, id, 10000);
  s.properties[id].level = 2;
  const k2 = buildForwardK(s, id, 10000);
  assert.ok(k2.unit > k1.unit, '升级后租金没变，测不出差异');
  assert.ok(k2.K < k1.K, `等级高了 K 反而没变小：${k1.K} -> ${k2.K}`);
});

test('#993 提议框真的印出 K（真 render，不是拼串）', () => {
  const s = slice();
  const [p] = s.players;
  const id = p.properties[0];
  s.properties[id].level = 1;
  const html = renderBuild(s, id, 10000);
  const line = /data-forward-k>(.+?)<\/p>/.exec(html)?.[1];
  assert.ok(line, `提议框里没有前向 K：${html}`);
  const info = buildForwardK(s, id, 10000);
  // #3391z：这句现在必须同时给出**两种账**（增量 / 全额）并说清单位。
  assert.ok(line.includes(info.unit.toLocaleString()), `K 行没写「每次多收」的增量 ${info.unit}：${line}`);
  assert.ok(line.includes(info.after.toLocaleString()), `K 行没写升级后的全额 ${info.after}（读者拿全额算会得出更早回本）：${line}`);
  assert.ok(/满 \d+ 次一定回本/.test(line), `K 行没说「满 N 次一定回本」：${line}`);
  // 单位：数的是「被踩到的次数」，不是回合 —— supervisor 撞到的就是这个混淆。
  assert.ok(/不是回合/.test(line), `K 行没说清单位是次数不是回合：${line}`);
  // 上界而非下限：不许出现「才够本」「至少要」
  assert.equal(/才够本/.test(line), false, `把上界写成下限了：${line}`);
  assert.equal(/至少要/.test(line), false, `把上界写成下限了：${line}`);
  assert.equal(/至少/.test(line), false, `把上界写成下限了：${line}`);
});

test('#993 旧 hint 逐字未动（新行是追加的一段）', () => {
  const s = slice();
  const [p] = s.players;
  const id = p.properties[0];
  s.properties[id].level = 1;
  p.cash = 50000;
  const html = renderBuild(s, id, 10000);
  // #3334 重签：句尾的「估值增加 4,000」被删掉了。
  // 它不是无辜的背景——它是这一屏上唯一个金额，而它挑的是三个数里最好的那个：
  // 现金 -10,000、标价 +4,000、总资产 -6,000（.scratch/3334/net.mjs 用真 buildPlot 量过）。
  // 单印「估值增加 4,000」读起来像赚了 4,000。现在三个数并排由 buildOrderLine 给。
  // 其余部分逐字保留，这一条仍钉「旧 hint 没有被顺手改掉」。
  const OLD = `<p class="hint">升到 2 级；小店基础租金翻倍，最高 3 级。书屋按等级计租。剩余现金 40,000。</p>`;
  assert.ok(html.includes(OLD), `旧 hint 变了：${html}`);
});

test('#993 停业时不说 K，照实说算不出（不拿 0 当单价）', () => {
  const s = slice();
  const [p] = s.players;
  const id = p.properties[0];
  s.properties[id].level = 1;
  s.properties[id].closed = 2;
  const info = buildForwardK(s, id, 10000);
  assert.equal(info.unit, 0, '停业时 rentFor 应为 0');
  assert.equal(info.K, null, '停业时不该给出 K');
  assert.equal(info.closed, true, '没标出停业');
  const line = buildForwardLine(s, id, 10000);
  assert.ok(line.includes('停业'), `停业时没说出来：${line}`);
  assert.equal(/满 \d+ 次/.test(line), false, `停业时不该印 K：${line}`);
});

test('#993 停业句与 K 行不可互换：停业不写“一定够本”', () => {
  const s = slice();
  const [p] = s.players;
  const id = p.properties[0];
  s.properties[id].closed = 1;
  const line = buildForwardLine(s, id, 10000);
  assert.equal(line.includes('一定够本'), false, `停业句里出现了保证：${line}`);
});

test('#993 落地分布表的店名与切片棋盘一致（改棋盘不忘改表）', () => {
  const names = SLICE_MAP.plots.map(x => x.name).sort();
  assert.deepEqual(Object.keys(LANDING_STATS.table).sort(), names, '表的店名与棋盘不一致');
  for (const [name, a] of Object.entries(LANDING_STATS.table)) {
    assert.equal(a.reduce((x, y) => x + y, 0), LANDING_STATS.games, `${name} 的样例数之和不是 ${LANDING_STATS.games}`);
  }
});

test('#993 那句“被踩到 N 局”必须是真数据：表与实跑一致（抽样 1 间店）', async () => {
  // 只用 1 风格 × 6 seed 抽样，不作主证据（主证据在 .scratch/993-forward-k/landing-stats.json）；
  // 这里只钉“表不是编的”：抽样的 0 次占比落在表值的合理区间内。
  const plot = '街心书屋';
  let zero = 0, total = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const state = startSession(createSliceConfig({ seed, style: 'grow' }));
    let n = 0;
    await runGame(state, { render() {}, async step() {}, async say() {},
      async ask(q) { if (++n > 5000) throw new Error('limit'); state.pending = null; state.mapPick = null; return sliceAnswer(q, state); } });
    const { rentRowsFor } = await import('../src/ui/slice.js');
    total++;
    if (rentRowsFor(state).filter(r => r.plot === plot).length === 0) zero++;
  }
  const tableZero = LANDING_STATS.table[plot][0] / LANDING_STATS.games;
  assert.ok(Math.abs(zero / total - tableZero) <= 0.25, `抽样 0 次占比 ${zero}/${total} 与表 ${tableZero.toFixed(2)} 差太远`);
});
// 用真实日志复跑，防止测试夹具认得到翻修，而真实结束页漏掉了。
test('多局结算：免费翻修有独立的租金结果，不进入付费回本统计', async () => {
  const free = [];
  for (const style of ['grow', 'take', 'cross']) for (const seed of [1, 5, 7, 11, 13, 23, 42]) {
    const state = startSession(createSliceConfig({ seed, style }));
    let n = 0;
    await runGame(state, { render() {}, async step() {}, async say() {},
      async ask(q) { if (++n > 5000) throw new Error('limit'); state.pending = null; state.mapPick = null; return sliceAnswer(q, state); } });
    const html = sliceResults(state);
    const steps = upgradeSteps(state);
    const items = [...html.matchAll(/<li>(.*?)<\/li>/gs)].map(m => m[1]);
    assert.equal(items.length, steps.length);
    for (const [i, step] of steps.entries()) {
      if (step.paid) continue;
      const row = items[i];
      assert.equal(step.state, 'free');
      assert.match(row, /免费翻修 .*这一步没花钱；被踩 \d+ 次，(?:没收到租金|实收租金 [\d,]+)/);
      assert.doesNotMatch(row, /回本|收回本钱/);
      free.push(step);
    }
  }
  assert.ok(free.some(s => s.earned > 0), '复跑至少覆盖一条收到租金的免费翻修');
  assert.ok(free.some(s => s.earned === 0), '复跑至少覆盖一条没收到租金的免费翻修');
});
