import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession } from '../src/engine/flow.js';
import { render } from '../src/ui/render.js';

function preview(change = () => {}) {
  const state = startSession(createSliceConfig({ style: 'take', seed: 1, sliceContestedStreets: true }));
  const player = state.players.find(p => p.controller === 'human');
  state.pending = { type: 'diceValue', min: 1, max: 6 };
  change(state, player);
  const panel = () => ({ hidden: false, innerHTML: '', style: {}, querySelector: () => null, querySelectorAll: () => [],
    classList: { add() {}, remove() {}, toggle() {} }, getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0 }) });
  const root = Object.fromEntries('system players board log insight dice cards hand choice'.split(' ').map(k => [k, panel()]));
  const before = structuredClone(state.properties);
  render(root, state, {});
  assert.deepEqual(state.properties, before, 'a quote cannot change ownership, level or timers');
  return /data-dice-choice="1">(.*?)<\/button>/.exec(root.choice.innerHTML)?.[1] ?? '';
}

test('定步预览在 1 步的可买店旁，报买下才会有的同街涨租', () => {
  const row = preview();
  assert.match(row, /晨光街茶铺：可买 8,000；买下后，原有店单次租金 2,000 → 2,800/);
});

test('定步预览不把买不起、未开售、或停业的涨租报成当下机会', () => {
  const notEnough = preview((s, p) => { p.cash = 7_999; });
  assert.match(notEnough, /还差 1/);
  assert.doesNotMatch(notEnough, /原有店单次租金/);
  const notYet = preview(s => {
    s.map = { ...s.map, plots: s.map.plots.map(p => p.id === '4,1' ? { ...p, availableFromDay: 2 } : p) };
  });
  assert.match(notYet, /第 2 天开售/);
  assert.doesNotMatch(notYet, /原有店单次租金/);
  for (const id of ['3,1', '4,1']) {
    const closed = preview(s => { s.properties[id].closed = 2; });
    assert.match(closed, /晨光街茶铺：可买 8,000/);
    assert.doesNotMatch(closed, /原有店单次租金/);
  }
});
