import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession } from '../src/engine/flow.js';
import { sliceResults, actualRentByPlot } from '../src/ui/slice.js';

// 根 #574 验收发现的真缺陷：停业封租时 `应付租金 0（店名）` 的行也会命中统计，
// 旧实现把它计成「被踩到」（hits+1, paid+0），而免费翻修的判定是 `hits > 0`
// ⇒ 会打出「实收 1 次 / 0 — 已回本」。
//
// 免费翻修只报到访与实收，停业到访不算收到租金。

function slice() {
  const s = startSession(createSliceConfig({ seed: 7, style: 'grow' }));
  s.over = true; s.phase = 'over';
  return s;
}

function humanWithHistory(state, lines) {
  const human = state.players.find(p => p.controller === 'human');
  state.slice.history.push({ day: 4, playerId: human.id, money: 0, assets: 0, cardsPlayed: 0, lines });
  return human;
}

test('0 元收租行被单列为 freeHits，不会被当成「收到钱」', () => {
  const s = slice();
  s.log.push({ day: 5, text: '甲 向 乙 应付租金 0（东巷小店）' });
  const r = actualRentByPlot(s).get('东巷小店');
  assert.equal(r.hits, 1, '走过一次应计入 hits');
  assert.equal(r.paid, 0, '封租那次不能算钱');
  assert.equal(r.freeHits, 1, '应单列为 freeHits');
});

test('免费翻修只撞上停业（0 元）时，不能说已回本', () => {
  const s = slice();
  const human = humanWithHistory(s, ['我 使用 翻修 → 东巷小店，升到 2 级']);
  void human;
  s.log.push({ day: 5, text: '甲 向 乙 应付租金 0（东巷小店） · 停业中，不计租' });
  const html = sliceResults(s);
  assert.equal(/已回本/.test(html), false, `一分钱没收却说已回本：${html}`);
  assert.doesNotMatch(html, /账面回本没兑现/);
  assert.match(html, /这一步没花钱；被踩 1 次，没收到租金/);
  assert.match(html, /1 次撞上停业/, '应说明原因');
});

test('免费翻修既收到租金又遭遇停业时，报告实收及停业次数，不判回本', () => {
  const s = slice();
  humanWithHistory(s, ['我 使用 翻修 → 晨光街茶铺，升到 2 级']);
  s.log.push({ day: 5, text: '甲 向 乙 应付租金 4200（晨光街茶铺）' });
  s.log.push({ day: 9, text: '甲 向 乙 应付租金 0（晨光街茶铺） · 停业中，不计租' });
  const html = sliceResults(s);
  assert.doesNotMatch(html, /已回本|收回本钱/);
  assert.match(html, /这一步没花钱；被踩 2 次，实收租金 4,200/);
  assert.match(html, /其中 1 次撞上停业/, '应标出哪几次没收钱');
});

test('付费加盖：两次都撞上停业，只算到访，不算收到租金', () => {
  const s = slice();
  humanWithHistory(s, ['我 将 东巷小店 升到 Lv.2（花费 15000）']);
  for (const day of [5, 6]) {
    s.log.push({ day, text: '甲 向 乙 应付租金 0（东巷小店） · 停业中，不计租' });
    s.log.push({ day, text: '甲 实付租金 0（东巷小店），乙 收到 0' });
  }
  const html = sliceResults(s);
  assert.match(html, /东巷小店（花 15,000 升到 2 级，第 4 天）：被踩 2 次（其中 2 次撞上停业）；收到租金 0 次，共 0 — 账面回本没兑现/);
  assert.doesNotMatch(html, /已回本|实收 2 次/);
});

test('付费加盖：停业、部分付款、对手没钱付各是一次到访，但只有部分付款算收到钱', () => {
  const s = slice();
  humanWithHistory(s, ['我 将 东巷小店 升到 Lv.2（花费 15000）']);
  s.log.push(
    { day: 5, text: '甲 向 乙 应付租金 0（东巷小店） · 停业中，不计租' },
    { day: 5, text: '甲 实付租金 0（东巷小店），乙 收到 0' },
    { day: 6, text: '甲 向 乙 应付租金 6000（东巷小店） · 现金不够，会破产' },
    { day: 6, text: '甲 实付租金 2500（东巷小店），乙 收到 2500' },
    { day: 7, text: '丙 向 乙 应付租金 6000（东巷小店） · 现金不够，会破产' },
    { day: 7, text: '丙 实付租金 0（东巷小店），乙 收到 0' },
  );
  assert.match(sliceResults(s), /被踩 3 次（其中 1 次撞上停业）；收到租金 1 次，共 2,500 — 还不够本/);
});
