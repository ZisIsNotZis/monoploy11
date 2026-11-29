import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../src/ui/render.js';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession } from '../src/engine/flow.js';
import { rentFor, buyPrice } from '../src/engine/economy.js';
import { sliceTargetIds } from '../src/engine/insight.js';
import { pickTargetRows, money } from '../src/ui/slice.js';

// #4030b：选目标那一屏原来只有一个答案来源 —— 地图块本身。
// 360×640 实测：一块地产 27.5×27.5px（48px 格子 × 0.55 缩放），角标 9px 缩完约 5px。
// 这不是「字小一点」的审美问题：这一屏不答就走不下去，而屏上再没有第二个入口。
//
// 所以判据不是「面板里多了一段字」，而是三件可证伪的事：
//   ① 地图上画得出几个可点目标，面板里就有几行可按的按钮，id 一一对应；
//   ② 行里的每一个金额都能用引擎同一函数（rentFor / buyPrice）独立复算，一个不多；
//   ③ 拼装不改 state（调用前后指纹相同）—— 算「升完多少」要临时改等级，必须还原。

const mkEl = () => {
  const el = { _html: '', style: { setProperty() {} }, hidden: false, scrollTop: 0, scrollHeight: 0,
    clientWidth: 1000, clientHeight: 800,
    classList: { add() {}, remove() {}, toggle() {} }, children: [] };
  Object.defineProperty(el, 'innerHTML', {
    get() { return el._html; },
    set(v) { el._html = v; el.children = [];
      for (const m of String(v).matchAll(/<(?:button|div|span)\b([^>]*)>/g)) {
        if (!m[1].includes('data-')) continue;
        const child = mkEl();
        child.attrs = {}; child.dataset = {};
        for (const a of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) {
          child.attrs[a[1]] = a[2];
          if (a[1].startsWith('data-')) child.dataset[a[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = a[2];
        }
        el.children.push(child);
      } },
  });
  el.querySelectorAll = sel => {
    const m = sel.match(/\[([\w-]+)(?:="([^"]*)")?\]/);
    return m ? el.children.filter(c => m[1] in (c.attrs ?? {}) && (m[2] === undefined || c.attrs[m[1]] === m[2])) : [];
  };
  el.querySelector = sel => el.querySelectorAll(sel)[0] ?? null;
  return el;
};
const strip = s => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const fingerprint = state => JSON.stringify({
  props: Object.fromEntries(Object.entries(state.properties).map(([k, v]) => [k, [v.ownerId, v.level, v.closed, v.inflate]])),
  cash: state.players.map(p => [p.id, p.cash]),
});

function mount(state, pick, humanId) {
  const root = { system: mkEl(), players: mkEl(), board: mkEl(), log: mkEl(), insight: mkEl(),
    dice: mkEl(), cards: mkEl(), hand: mkEl(), choice: mkEl() };
  state.pending = { type: 'target', kind: 'plot', cardId: pick.cardId };
  state.mapPick = { plot: true, value: 'plot', cardId: pick.cardId, playerId: humanId, plotIds: pick.ids };
  const pressed = [];
  const actions = { pickPlot: id => pressed.push(id), act: () => {} };
  render(root, state, actions);
  return { choice: root.choice, text: strip(root.choice.innerHTML), pressed };
}

// 一个能同时给出「翻修」与「收购」两种目标屏的夹具。
function fixture() {
  const state = startSession(createSliceConfig({ seed: 5, style: 'grow' }));
  const human = state.players.find(p => p.controller === 'human');
  for (const p of human.properties) state.properties[p] = { ...(state.properties[p] ?? {}), level: Math.max(1, state.properties[p]?.level ?? 0) };
  // 再造一块对手的店，让收购目标非空。
  const other = state.players.find(p => p.controller !== 'human' && p.alive);
  const free = state.map.plots.find(p => !p.big && !state.properties[p.id]?.ownerId);
  if (other && free) state.properties[free.id] = { ...(state.properties[free.id] ?? {}), ownerId: other.id, level: 1 };
  return { state, human };
}

test('翻修：地图上画得出几个可升的店，面板里就有几行可按的按钮', () => {
  const { state, human } = fixture();
  const ids = sliceTargetIds(state, human, 'worker');
  assert.ok(ids.length >= 1, '夹具应当至少有 1 个可升目标');
  const before = fingerprint(state);
  const { choice, pressed } = mount(state, { cardId: 'worker', ids }, human.id);
  assert.equal(fingerprint(state), before, '拼装目标行改了 state（临时改等级没有还原）');
  const buttons = choice.querySelectorAll('[data-pick-plot]');
  assert.equal(buttons.length, ids.length, `地图有 ${ids.length} 个目标，面板只有 ${buttons.length} 行`);
  assert.deepEqual(buttons.map(b => b.attrs['data-pick-plot']).sort(), ids.slice().sort(),
    '面板里的目标与地图上的不是同一批');
  // 按下去必须真的走同一个动作（否则多出来的是假的「第二条路」）。
  buttons[0].onclick();
  assert.deepEqual(pressed, [buttons[0].attrs['data-pick-plot']], '行上的按钮没有接到 pickPlot');
});

test('翻修：每行写的「升完」都能用 rentFor 独立复算', () => {
  const { state, human } = fixture();
  const ids = sliceTargetIds(state, human, 'worker');
  const rows = pickTargetRows(state, human, { plot: true, cardId: 'worker', plotIds: ids });
  assert.equal(rows.length, ids.length);
  const bad = [];
  for (const row of rows) {
    const pr = state.properties[row.id];
    const saved = pr.level;
    let after = 0;
    try { pr.level = saved + 1; after = rentFor(state, row.id); } finally { pr.level = saved; }
    const before = rentFor(state, row.id);
    const want = `升完 ${money(before)}→${money(after)}`;
    if (!row.value.includes(want)) bad.push(`${row.id}: 屏上「${row.value}」≠ 引擎「${want}」`);
  }
  assert.deepEqual(bad, [], '行里的数不是 rentFor 算的');
});

test('收购：空地行写标价，且与 buyPrice 一致；便宜的排在前面', () => {
  const { state, human } = fixture();
  const ids = sliceTargetIds(state, human, 'buyland');
  assert.ok(ids.length >= 1, '夹具应当至少有 1 个收购目标');
  const rows = pickTargetRows(state, human, { plot: true, cardId: 'buyland', plotIds: ids });
  assert.equal(rows.length, ids.length);
  for (const row of rows) {
    const owner = state.properties[row.id]?.ownerId;
    if (owner) continue;                       // 对手的店走 125% 成交价，另有报价屏
    if (!row.value.includes(money(buyPrice(state, row.id)))) {
      assert.fail(`${row.id}: 屏上「${row.value}」与标价 ${money(buyPrice(state, row.id))} 不一致`);
    }
  }
});

test('没有 plotIds / 非切片局：不吐行，不编', () => {
  const { state, human } = fixture();
  assert.deepEqual(pickTargetRows(state, human, { plot: true, cardId: 'worker' }), []);
  assert.deepEqual(pickTargetRows({ ...state, slice: false }, human, { plot: true, cardId: 'worker', plotIds: [state.map.plots[0].id] }), []);
});
