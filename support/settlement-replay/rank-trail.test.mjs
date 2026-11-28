import test from 'node:test';
import assert from 'node:assert/strict';
import { gapTurningLine } from '../../src/ui/slice.js';

function result(values, { alive = true, skip = [], eliminatedDay } = {}) {
  const players = [
    { id: 'me', name: '我', controller: 'human', alive, ...(eliminatedDay == null ? {} : { eliminatedDay }) },
    { id: 'a', name: '甲', controller: 'ai', alive: true },
    { id: 'b', name: '乙', controller: 'ai', alive: true },
  ];
  const assetByDay = values.flatMap(([me, a, b = 30], i) => skip.includes(i + 1) ? [] : [{ day: i + 1, assets: { me, a, b } }]);
  const s = { players, slice: { assetByDay }, log: [] };
  return gapTurningLine(s).split('</p>')[0].replace(/<[^>]+>/g, '');
}

test('连续领先的末日不是夺回第一的日期；换一组快照不用第 12 天', () => {
  const text = result([[110,100],[90,105],[88,108],[112,110],[120,115],[121,120]]);
  assert.match(text, /第 2 天落到第 2 名.*第 4 天重回第一.*第 6 天日终独自领先/);
  assert.doesNotMatch(text, /第 6 天重回|第 12 天/);
});

test('追平、独自领先、再掉下去分别是不同的日子', () => {
  const text = result([[90,100],[100,100],[110,99],[90,130],[80,120,110]]);
  assert.match(text, /第 2 天追平第一名（同分）.*第 3 天升到第一（独自领先）.*第 4 天又落到第 2 名.*第 5 天日终第 3 名（落后 40）/);
});

test('追平后先掉一次，再独自领先又掉一次，按实际日序写', () => {
  const text = result([[90,100],[100,100],[99,100],[110,100],[99,120],[130,120]]);
  assert.match(text, /第 2 天追平.*第 3 天又落到.*第 4 天升到第一.*第 5 天又落到.*第 6 天日终独自领先/);
});

test('追平不冒充独自领先；收摊同分、全程同分都如实写', () => {
  const tie = result([[90,100],[100,100],[110,115],[120,120]]);
  assert.match(tie, /第 2 天追平第一名（同分）.*第 3 天又落到第 2 名.*第 4 天日终并列第一/);
  assert.doesNotMatch(tie, /独自领先/);
  assert.match(result([[90,90,90],[100,100,100]]), /每天都与别人并列第一/);
  assert.match(result([[100,90],[100,100]]), /每天都在第一或并列第一/);
  assert.match(result([[100,90],[101,99]]), /全程都在第一位/);
});

test('曾经领先但出局，保留回到第一日，不给出局后的零资产排名', () => {
  const text = result([[100,90],[90,100],[120,110],[0,120],[0,140]], { alive: false, eliminatedDay: 4 });
  assert.match(text, /第 3 天重回第一.*第 4 天资金耗尽出局/);
  assert.doesNotMatch(text, /第 5 天|日终第 3 名/);
  const live = result([[100,90],[0,100]], { alive: true });
  assert.doesNotMatch(live, /出局/);
});

test('缺日、非有限数字和只有一天时不编转折', () => {
  for (const text of [result([[100,90],[110,110],[115,110]],{skip:[2]}), result([[100,90],[NaN,110]]), result([[100,90]])]) {
    assert.match(text,/未记录完整/);
    assert.doesNotMatch(text,/第 \d+ 天|全程/);
  }
});
