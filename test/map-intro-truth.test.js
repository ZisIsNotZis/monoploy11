import test from 'node:test';
import assert from 'node:assert/strict';
import { MAP_LIST } from '../src/data/maps/index.js';
import { createGame } from '../src/engine/game.js';
import { tickMap } from '../src/engine/map-runtime.js';

import { rentFor } from '../src/engine/economy.js';

const FICTION = [
  ['坐船', /boat|ferry|坐船/i],
  ['单行', /oneway|one-way|单行/i],
  ['送回平台/港湾', /sendBack|platformReturn|送回最近平台|港湾/],
  // 上一版漏了这条：火山写「熔岩永久覆盖道路」，而运行时一格路都没变。
  // 玩家读到的是一张会改地图的地图，实际只埋一栋楼。
  ['永久改路', /永久覆盖|覆盖道路|改路(?!；)|熔岩封路/],
];

// 「封路」与「封店」是两件事，运行时也分在两处：
//   封路 = runtime.closed（closeEdge，玩家走不过去）
//   封店 = 用实际租金核对，火山停业与卡牌倒计时分开记录
const promisesEdges = map => /封(?:掉|路|边)|宵禁|桥.*(?:关|合)|涨潮/.test(String(map.intro ?? ''));
const promisesPlots = map => /埋|停租|停业/.test(String(map.intro ?? ''));

test('地图说明里不出现引擎没有的机制（坐船 / 单行 / 送回平台）', () => {
  for (const map of MAP_LIST) {
    const intro = String(map.intro ?? '');
    for (const [label, re] of FICTION) {
      assert.doesNotMatch(intro, re,
        `${map.id} 的说明提到了「${label}」，而引擎里没有对应实现：${intro}`);
    }
  }
});

test('说明承诺封路的地图，运行时真的会封边；没承诺的，不许无故封边', () => {
  for (const map of MAP_LIST) {
    if (!map.mechanic) continue;
    const s = createGame({ seed: 501, mapId: map.id, startingCards: 0 });
    let closedAnyDay = false;
    for (let d = 1; d <= 12 && !closedAnyDay; d++) {
      s.day = d; tickMap(s);
      closedAnyDay = s.map.runtime.closed.size > 0;
    }
    if (promisesEdges(map)) {
      assert.ok(closedAnyDay, `${map.id} 的说明承诺会封路，12 天内一次没封：${map.intro}`);
    } else {
      const log = s.log.filter(e => /封闭/.test(e.text)).slice(0, 2);
      assert.equal(closedAnyDay, false,
        `${map.id} 的说明没提封路，运行却在封边 —— 玩家会在没有解释的地方撞墙：${map.intro} ${JSON.stringify(log)}`);
    }
  }
});

test('说明承诺埋店（埋掉/停租）的地图，运行时真的会让一栋已建成的店停租', () => {
  const cases = MAP_LIST.filter(promisesPlots);
  assert.ok(cases.length > 0, '没有任何地图承诺埋店，这条判据什么也没钉住');
  for (const map of cases) {
    const s = createGame({ seed: 501, mapId: map.id, startingCards: 0 });
    // 真局里店是有主的：给人类一间已建成的店，再等到机关日。
    const me = s.players[0];
    const id = Object.keys(s.properties).find(k => !s.properties[k].big && !s.properties[k].ownerId);
    assert.ok(id, `${map.id}: 找不到可用于夹具的小店`);
    s.properties[id] = { ...s.properties[id], ownerId: me.id, level: 2 };
    const every = map.mechanic.eruptEvery ?? map.mechanic.lavaEvery;
    assert.ok(Number.isInteger(every));
    assert.ok(rentFor(s, id) > 0);
    for (let d = 1; d <= every; d++) { s.day = d; tickMap(s); }
    assert.equal(rentFor(s, id), 0, map.intro);
  }
});

test('每张地图的说明是一句能读懂的话，不是空串或占位符', () => {
  for (const map of MAP_LIST) {
    const intro = String(map.intro ?? '');
    assert.ok(intro.length >= 8, `${map.id} 的说明太短或缺失：${JSON.stringify(intro)}`);
    assert.doesNotMatch(intro, /TODO|TBD|待定/, `${map.id} 的说明还是占位符：${intro}`);
  }
});

// 天使岛特例：说明写「医院」，玩家在屏幕上看到的那格才真是医院。
test('天使岛：风暴落在 facility.hospital 上，说明也这么说', () => {
  const angel = MAP_LIST.find(m => m.id === 'angel');
  assert.ok(angel, '天使岛不见了');
  const s = createGame({ seed: 501, mapId: 'angel', startingCards: 0 });
  s.day = 8; tickMap(s);
  const hospital = s.map.facility.hospital;
  for (const p of s.players) {
    assert.equal(p.position, hospital, `${p.name} 没被风暴送到医院那格`);
  }
  assert.match(String(angel.intro), /医院/, `说明没说清落点是医院：${angel.intro}`);
});
