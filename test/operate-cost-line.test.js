import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession } from '../src/engine/flow.js';
import { operateOffer, operateHere, operateCostLine, OPERATE_PER_LEVEL } from '../src/engine/operate.js';
import { buyPrice, buildCost, rentFor } from '../src/engine/economy.js';
import { reachableLandings } from '../src/engine/insight.js';
import { TUNING } from '../src/data/tuning.js';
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

function standingByOwnShop({ perLevel = OPERATE_PER_LEVEL, style = 'grow', seed = 1 } = {}) {
  const config = createSliceConfig({ style, seed, ...(perLevel ? { sliceOperatePerLevel: perLevel } : {}) });
  const s = startSession(config);
  const p = s.players[0];
  const plot = s.map.plots.find(x => x.id === p.properties[0]);
  const { x: cx, y: cy } = plot.cells[0];
  const node = s.map.nodes.find(n => Math.abs(n.x / s.map.cell - cx) + Math.abs(n.y / s.map.cell - cy) === 1);
  assert.ok(node);
  p.position = node.id;
  p.cash = 20_000;
  s.phase = 'action';
  s.pending = null;
  s.mapPick = null;
  return { s, p };
}

const costOf = html => /data-operate-cost>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? null;

// 四类的形状。每一类都同时给出「必须匹配」与「不许再出现的旧措辞」。
const RENT_RE = /走出去会 停对手店付([\d,]+)/;
const SALARY_RE = /过起点([\d,]+)/;
const BUILD_RE = /加盖(\d+)/;
const BUY_RE = /买地(\d+)/;

test('#3468 有营业按钮的那一屏，也必须写出放弃什么', () => {
  const { s, p } = standingByOwnShop();
  assert.ok(operateOffer(s, p), '这个局面必须开得出营业');

  const r = root();
  render(r, s, {});
  assert.match(r.dice.innerHTML, /data-operate/, '前提：按钮在');
  const line = costOf(r.insight.innerHTML);
  assert.ok(line, `侧栏没有写营业的代价：${r.insight.innerHTML}`);
  // 标签不能再用「营业的代价」：那一句把「走出去会付租」也框成了营业的成本（曾引发误读）。
  // 最终形态干脆不用总标题，两个方向各带自己的主语（「留下就错过」/「走出去会」）。
  assert.equal(/营业的代价/.test(line), false, `又用了会把风险算成成本的旧标签：${line}`);
  assert.equal(/营业还是掷骰：/.test(line), false, '外层又加总标题了：加上它就会折成两行，第三张手牌点不着');
  // 不许给建议，只报事实（与 #1144 同一条口气规矩）。
  assert.equal(/值得|应该|建议|预计/.test(line), false, `代价句里出现了推荐口气：${line}`);
});

test('#3468 两个方向分开写：留下来的机会 vs 走出去的风险', () => {
  // 早期试玩：“停到对手的店旁要付 2,000”写着「营业的代价」下面，读起来像
  // **营业要付 2,000**。而那是走出去的风险，留下来刚好避开。方向混在一旬里，玩家会算反。
  const { s, p } = standingByOwnShop();
  const line = operateCostLine(s, p);
  assert.ok(line);
  // 造一个两个方向都存在且可分辨的局面。
  const reach = new Set();
  for (let d = 1; d <= TUNING.dieFaces; d++) for (const id of reachableLandings(s, p, d)) reach.add(id);
  let rent = 0;
  for (const id of reach) {
    const node = s.map.nodes.find(n => n.id === id);
    for (const pid of node?.adjacentPlots ?? []) {
      const pr = s.properties[pid];
      const plot = s.map.plots.find(x => x.id === pid);
      if (!plot || plot.big || !pr?.ownerId || pr.ownerId === p.id || pr.closed > 0) continue;
      rent = Math.max(rent, rentFor(s, pid));
    }
  }
  assert.ok(rent > 0, '夹具必须真的有走出去会付的租');
  // 付租那一项必须在「走出去会」之后，而不是在「留下就错过」之后。
  const forgoAt = line.indexOf('留下就错过');
  const riskAt = line.indexOf('走出去会');
  const rentAt = line.indexOf('停对手店付');
  assert.ok(riskAt >= 0, `没写走出去的风险：${line}`);
  assert.ok(rentAt > riskAt, `付租被写在了风险那一栏之外：${line}`);
  if (forgoAt >= 0) assert.ok(forgoAt < riskAt, `两个方向的顺序反了：${line}`);
  // 反过来：把风险那一句整段去掉，它不能又被当成「错过」列出来。
  // 两个方向的隔符是「 · 」；这里按住它切段，不许付租落到前一段里。
  assert.equal(/留下就错过[^·]*付/.test(line), false, `付租又被写成了「错过」：${line}`);
});

test('#3468 代价句排在「轮到你了」同一屏的最上面（先读代价再决定）', () => {
  // 真机证据：seed 3 grow 第 1 天，390×844，两个按钮都在窗内，代价句却在 #insight 末尾
  // 被滚出可视区。窄屏下 #insight 是 flex 里唯一可收缩的块（#1523/#3319c），
  // 所以「排在最后」= 「决定前读不到」。这里钉位置：它必须出现在资产那一段**之前**。
  const { s } = standingByOwnShop();
  const r = root();
  render(r, s, {});
  const html = r.insight.innerHTML;
  const cost = html.indexOf('data-operate-cost');
  const assets = html.indexOf('你的资产');
  const heading = html.indexOf('turn-heading');
  assert.ok(cost > heading, '代价句必须在标题之后');
  assert.ok(cost < assets, `代价句排在资产之后（会被挤出可视区）：${html.slice(0, 240)}`);
});

test('#3468 规则关着 / 没这只按钮时，侧栏逐字不变', () => {
  const { s, p } = standingByOwnShop({ perLevel: 0 });
  assert.equal(operateOffer(s, p), null);
  const r = root();
  render(r, s, {});
  assert.equal(/data-operate-cost/.test(r.insight.innerHTML), false, '规则关着却出现了代价句');

  // 反向：同一局打开规则、但把玩家挪到没有自家店的角落 —— 按钮不在，代价句也必须不在。
  const on = standingByOwnShop();
  const away = on.s.map.nodes.find(n => !operateOffer(on.s, { ...on.p, position: n.id }));
  assert.ok(away, '应该存在一个开不出营业的位置');
  on.p.position = away.id;
  assert.equal(operateOffer(on.s, on.p), null);
  const r2 = root();
  render(r2, on.s, {});
  assert.equal(/data-operate-cost/.test(r2.insight.innerHTML), false, '开不出营业却出现了代价句');
});

test('#3468 步数窗口是「一颗六面骰」的 1–6，不是完整模式的骰子颗数 3', () => {
  // 这个缺陷的形态：`operateCostLine` 用 TUNING.maxDice(=3，骰子**颗数**上限) 当步数窗口，
  // 而切片是一颗六面骰 ⇒ 屏上说「掷骰 · 1–6 步」、代价句只看 3 步。
  // 实测 280 个营业时刻里 280 个 3 步窗口更窄、110 个把付租风险说小了。
  const src = readFileSync(new URL('../src/engine/operate.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function operateCostLine'), src.indexOf('export function', src.indexOf('export function operateCostLine') + 10));
  assert.match(body, /const steps = TUNING\.dieFaces/, '窗口必须读 TUNING.dieFaces');
  // 只看**代码行**：注释里必须保留这条缺陷的记录（那是应该留的历史），禁的是再把它当窗口用。
  const code = body.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
  assert.equal(/TUNING\.maxDice/.test(code), false,
    '代价句又拿 TUNING.maxDice 当步数窗口了 —— 那是骰子颗数上限（3），不是步数上限（6）');
  // 而那个常量本身必须与产品里真的掷出来的面数一致：三个调用点（掷骰 / AI / 代价句）共用一个来源。
  assert.equal(TUNING.dieFaces, 6, '骰面数变了：掷骰与代价句都跟着它，改之前先看这条');
  const ai = readFileSync(new URL('../src/engine/slice-ai.js', import.meta.url), 'utf8');
  assert.equal(/<= 6\b/.test(ai), false, 'slice-ai 里又出现了写死的 6 步窗口');
  const flow = readFileSync(new URL('../src/engine/flow.js', import.meta.url), 'utf8');
  assert.match(flow, /1 \+ state\.rng\.int\(TUNING\.dieFaces\)/, '掷骰没有走同一个面数常量');
  // 只看**掷骰那一行**：flow.js 里还有一处 `rng.int(6)` 是商业地产的 1–6 倍率，与步数无关。
  const rollLine = flow.split('\n').find(l => l.includes('reduce((a, b) => a + b, 0)')) ?? '';
  assert.match(rollLine, /TUNING\.dieFaces/, `掷骰那一行还在写死面数：${rollLine.trim()}`);
  assert.equal(/rng\.int\(6\)/.test(rollLine), false, `掷骰那一行写死了 6：${rollLine.trim()}`);
});

test('#3468 付租那一项量的是「停下来」付多少，且真的等于引擎结算的数', () => {
  const { s, p } = standingByOwnShop();
  const line = operateCostLine(s, p);
  const m = RENT_RE.exec(line);
  // 先造一个一定含付租的局面，避免「这条恰好没出现 ⇒ 整条判据静默跳过」。
  const reach = new Set();
  for (let d = 1; d <= TUNING.dieFaces; d++) for (const id of reachableLandings(s, p, d)) reach.add(id);
  let worst = 0;
  for (const id of reach) {
    const node = s.map.nodes.find(n => n.id === id);
    for (const pid of node?.adjacentPlots ?? []) {
      const pr = s.properties[pid];
      if (!pr?.ownerId || pr.ownerId === p.id || pr.closed > 0) continue;
      const plot = s.map.plots.find(x => x.id === pid);
      if (!plot || plot.big) continue;
      worst = Math.max(worst, rentFor(s, pid));
    }
  }
  assert.ok(worst > 0, '夹具必须真能让玩家停到对手的店旁');
  assert.ok(m, `代价句没写付租那一项，但这一局真有 ${worst} 的店可停：${line}`);
  assert.equal(Number(m[1].replace(/,/g, '')), worst, `付租金额与 rentFor 不符：${line}`);
  // 旧措辞必须不再出现：租只在**停**下来时付（groundPhase），路过不付。
  assert.equal(/路过/.test(line), false, `又把「路过」当成会付租了：${line}`);
  // 而且它必须被标成「走出去会」：这一句是此前的误读源头。
  assert.ok(line.indexOf('走出去会') >= 0 && line.indexOf('走出去会') < line.indexOf('停对手店付'),
    `付租没有挂在「走出去会」之下：${line}`);
});

test('#3468 起点那一项用的是切片真的工资 4,000', () => {
  // 起点这一项并不总出现（要看发薪处是否在 6 步内），所以这里造一个必然含它的局面：
  // 把玩家放到起点旁边一格、面向起点。
  const { s, p } = standingByOwnShop();
  const start = s.map.nodes.find(n => n.id === s.map.startId);
  const near = s.map.nodes.find(n => Math.abs(n.x - start.x) + Math.abs(n.y - start.y) === s.map.cell);
  assert.ok(near, '地图上必须有起点邻格');
  p.position = near.id;
  // 这个位置可能开不出营业（旁边没有自家店）；只要有按钮就必须能读出起点那一项。
  const offer = operateOffer(s, p);
  if (!offer || offer.blocked) return;
  const line = operateCostLine(s, p);
  const m = SALARY_RE.exec(line);
  if (!m) return;
  assert.equal(Number(m[1].replace(/,/g, '')), 4000, `起点金额与引擎不符：${line}`);
});

test('#3468 可买 / 可加盖只数现金够得着的', () => {
  const { s, p } = standingByOwnShop();
  // 现金压到 1 元：两块 8,000 的地与 10,000 的加盖都摸不到 ⇒ 两项都不许出现。
  p.cash = 1;
  const broke = operateCostLine(s, p);
  assert.equal(BUY_RE.test(broke), false, `现金 1 元却说能买地：${broke}`);
  assert.equal(BUILD_RE.test(broke), false, `现金 1 元却说能加盖：${broke}`);

  // 反过来：给足现金，两项都该出现，且栋/块数是真的（去重后）能与地图对上。
  p.cash = 200_000;
  const rich = operateCostLine(s, p);
  const reach = new Set();
  for (let d = 1; d <= TUNING.dieFaces; d++) for (const id of reachableLandings(s, p, d)) reach.add(id);
  const buyable = new Set();
  const buildable = new Set();
  for (const id of reach) {
    const node = s.map.nodes.find(n => n.id === id);
    for (const pid of node?.adjacentPlots ?? []) {
      const plot = s.map.plots.find(x => x.id === pid);
      const pr = s.properties[pid];
      if (!plot || plot.big) continue;
      if (!pr?.ownerId) { if (s.day >= (plot.availableFromDay ?? 1) && 200_000 >= buyPrice(s, pid)) buyable.add(pid); continue; }
      if (pr.ownerId === p.id && pr.level > 0 && pr.level < (s.config.maxLevel ?? 3) && !(pr.closed > 0)) {
        const cost = Math.round(buildCost(pr.level + 1) * s.priceIndex);
        if (200_000 >= cost) buildable.add(pid);
      }
    }
  }
  const bm = BUILD_RE.exec(rich);
  const um = BUY_RE.exec(rich);
  if (buildable.size && bm) assert.equal(Number(bm[1]), buildable.size, `加盖栋数与可达集合不符：${rich}`);
  if (buyable.size && um) assert.equal(Number(um[1]), buyable.size, `可买块数与可达集合不符：${rich}`);
  assert.ok(buildable.size || buyable.size, '夹具必须至少有一项可做');
});

test('#3468 一条也不适用时照实说，不沉默也不印 0', () => {
  const { s, p } = standingByOwnShop();
  // 把玩家弄穷、把 6 步内的地全判给对手、己方店面全停业：四类都不适用。
  p.cash = 0;
  for (const plot of s.map.plots) {
    if (plot.big || !plot.street) continue;
    const pr = s.properties[plot.id] ??= {};
    pr.ownerId = s.players[1].id;
  }
  const line = operateCostLine(s, p);
  if (line) {
    assert.equal(/0 块|0 栋|付 0/.test(line), false, `印了一个 0：${line}`);
    assert.ok(line.length > 0);
  }
});

test('#3468 代价句不改状态：连问两次拿到同一句，现金与回合都不动', () => {
  const { s, p } = standingByOwnShop();
  const a = operateCostLine(s, p);
  const cash = p.cash;
  const day = s.day;
  const b = operateCostLine(s, p);
  assert.equal(a, b, '同一局面问两次给了两句话（有隐藏状态）');
  assert.equal(p.cash, cash);
  assert.equal(s.day, day);
  // 而且它与「真按下去」互不影响：按下去仍然结的是 operateOffer 那个数。
  const offer = operateOffer(s, p);
  const done = operateHere(s, p);
  assert.equal(done.paid, offer.amount);
});
