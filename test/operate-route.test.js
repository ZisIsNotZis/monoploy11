import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession } from '../src/engine/flow.js';
import { operateOffer, operateHere, OPERATE_PER_LEVEL } from '../src/engine/operate.js';
import { render } from '../src/ui/render.js';
import { money } from '../src/ui/slice.js';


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

// 造一个「站在自家店旁」的局面：把人类放到它第一间店的邻格上。
function standingByOwnShop({ perLevel = OPERATE_PER_LEVEL } = {}) {
  const config = createSliceConfig({ style: 'grow', seed: 1, ...(perLevel ? { sliceOperatePerLevel: perLevel } : {}) });
  const s = startSession(config);
  const p = s.players[0];
  const plotId = p.properties[0];
  const plot = s.map.plots.find(x => x.id === plotId);
  const { x: cx, y: cy } = plot.cells[0];
  const node = s.map.nodes.find(n => Math.abs(n.x / s.map.cell - cx) + Math.abs(n.y / s.map.cell - cy) === 1);
  assert.ok(node, '这块店必须有邻格');
  p.position = node.id;
  p.cash = 20_000;
  s.phase = 'action';
  s.pending = null;
  s.mapPick = null;
  return { s, p, plotId, node };
}

test('#3468 规则默认关闭：没有配置时营业不存在，一分钱不发', () => {
  const { s, p } = standingByOwnShop({ perLevel: 0 });
  assert.equal(operateOffer(s, p), null, '未配置时不该给出任何营业选项');

  const before = p.cash;
  const r = operateHere(s, p);
  assert.equal(r, null);
  assert.equal(p.cash, before, '未配置时不许发钱');
});

test('#3468 地址栏的默认档就是量过的那一档，不是另一个数', async () => {
  // 复核抓到的真缺陷：上一版 `?operate=1` 给 1,500，而 RESULT-3468 的每一局、每一张表、
  // 真实入口 smoke 都在 900 上。于是「默认打开」测的是一条从没被量过的规则，而且 1,200
  // 起就被自己判为「钱变多的开始」。默认档只许有一个来源。
  const { parseOperateParam } = await import('../src/engine/operate.js');
  assert.equal(parseOperateParam('1'), OPERATE_PER_LEVEL, '?operate=1 必须是默认档常数');
  assert.equal(OPERATE_PER_LEVEL, 900, '默认档必须是量过的那一档（RESULT-3468 §2b 选了 900）');
  assert.equal(parseOperateParam('900'), 900, '显式档位要原样生效');
  assert.equal(parseOperateParam('1200'), 1200);
  assert.equal(parseOperateParam(null), 0, '省略 = 关闭');
  assert.equal(parseOperateParam(''), 0);
  assert.equal(parseOperateParam('0'), 0);
  assert.equal(parseOperateParam('abc'), 0, '乱填不该静默变成一档钱');
  assert.equal(parseOperateParam('-900'), 0, '负数不是档位');

  // 负对照：产品入口不许自己再算一遍默认档（上一版就是这里写成 1500 的）。
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /parseOperateParam\(/, 'main.js 必须走 operate.js 的解析');
  assert.equal(/raw === '1'\)\s*return\s+\d/.test(main), false,
    'main.js 里出现第二处「?operate=1 → 某个数」就会与量过的档位分家');
});

test('#3468 金额只有一个来源：按钮上写的数 = 引擎实收的数', () => {
  const { s, p } = standingByOwnShop();
  const offer = operateOffer(s, p);
  assert.ok(offer, '站在自家店旁应能开出营业');
  assert.ok(offer.amount > 0);

  // 按钮（真实 render 路径）上必须出现这个数，且必须同时写出「不移动」。
  const r = root();
  render(r, s, {});
  const html = r.dice.innerHTML;
  const btn = /<button data-operate="1"[^>]*>([\s\S]*?)<\/button>/.exec(html);
  assert.ok(btn, `动作屏没有营业按钮：${html}`);
  assert.ok(btn[1].includes(money(offer.amount)), `按钮金额与 operateOffer 不一致：${btn[1]} vs ${offer.amount}`);
  // 文案与几何耦合：这只按钮必须**单行**，否则骰子行被抬高、第三张手牌出视口
  // （support/compare/operate-entry-smoke.mjs 实测 845.7→900）。所以代价写成行内的「不走」；
  // 「不移动、不过起点、不落地」的完整说法在 title 与日志里。
  assert.match(btn[1], /不走/, '按钮必须当场写出代价（不走）');
  assert.match(html, /本回合不移动、不过起点、不落地/, '完整代价必须仍在 title 里');

  // 实收必须逐字等于按钮上那个数。
  const before = p.cash;
  const done = operateHere(s, p);
  assert.equal(done.paid, offer.amount);
  assert.equal(p.cash - before, offer.amount);

  // 规则只该有一处算这个金额：operate.js。
  assert.equal(offer.amount, offer.levels * s.config.sliceOperatePerLevel);
});

test('#3468 代价是真的：营业真的结束这个回合，玩家少走一次', async () => {
  const { createDebugSession } = await import('../src/debug/session.js');
  const config = createSliceConfig({ style: 'grow', seed: 1,
    sliceContestedStreets: false, sliceOperatePerLevel: OPERATE_PER_LEVEL });
  const session = await createDebugSession(config);
  const before = session.observe();
  assert.equal(before.prompt.type, 'action');
  const player = before.players[0];
  assert.equal(before.prompt.player.id, player.id);
  const after = await session.answer({ action: 'operate' });
  assert.notEqual(after.currentPlayerId, player.id);
  assert.equal(after.players[0].position, player.position);
  // 整条街开局，晨光街有两间一级店。
  assert.equal(after.players[0].cash - player.cash, 2 * OPERATE_PER_LEVEL);
});
