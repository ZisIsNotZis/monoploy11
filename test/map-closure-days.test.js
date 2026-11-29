import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/engine/game.js';
import { tickMap, isEdgeClosed } from '../src/engine/map-runtime.js';

// #4071 第三轮：地图封闭的天数口径。
//
// 两处真缺陷，玩家都能看到：
//   ① 每条封闭都比日志多关一天（暴雪写「2 天」，实测第 6、7、8 天都关着）。
//   ② 不夜天的宵禁每两个偶数天重关一次 1 天；期限按「当天 + 1」写、判定却是 >=，
//      于是 39 天里那条路一次没开过 —— 地图说明里的「偶数天宵禁」实际是「永久封路」。
// 根因是同一个：结束日是排他的，判定用成了包含。
//
// 这条判据数的是**引擎自己**：逐日 tickMap，问 isEdgeClosed 到今天为止关着几天，
// 再和日志里写的那句「封闭 N 天」比。换实现也成立。

const DAILY = tickMap;

function closureRuns(mapId, a, b, days = 40) {
  const s = createGame({ seed: 501, mapId, startingCards: 0 });
  const all = [];
  for (let d = 1; d <= days; d++) {
    s.day = d; DAILY(s);
    all.push({ day: d, closed: isEdgeClosed(s.map, a, b) });
  }
  const runs = [];
  for (const { day, closed } of all) {
    if (!closed) continue;
    const last = runs[runs.length - 1];
    if (last && day === last.at(-1) + 1) last.push(day); else runs.push([day]);
  }
  // 窗口末尾可能把一次封闭截断（第 40 天关着的还有一半在窗口外）——那不是缺陷，不能算进判据。
  const truncated = runs.length > 0 && runs.at(-1).at(-1) === days;
  return { runs: truncated ? runs.slice(0, -1) : runs, days: all, s };
}

test('每条封闭的实际天数 = 日志里宣告的天数（不夜天 / 雪国 / 云上庭院 / 水乡 / 机械迷宫）', () => {
  const cases = [
    ['snow', '6,5', '6,6', 2],
    ['night', '2,4', '2,5', 1],
    ['sky', '11,7', '11,8', 2],
    ['water', '6,9', '6,10', 2],
    ['machine', '13,5', '13,6', 1],
  ];
  for (const [mapId, a, b, announced] of cases) {
    const { runs } = closureRuns(mapId, a, b);
    assert.ok(runs.length > 0, `${mapId}: 这条边一次都没关过，判据什么也没钉住`);
    assert.ok(runs.length >= 2, `${mapId}: 只关过一次，看不出它是否会重开：${JSON.stringify(runs)}`);
    for (const run of runs) {
      assert.equal(run.length, announced,
        `${mapId}: 日志写「封闭 ${announced} 天」，实测第 ${run.join('、')} 天都关着（${run.length} 天）`);
    }
  }
});

test('宵禁会重新开放：关的是偶数天，奇数天那条路是通的', () => {
  const { days } = closureRuns('night', '2,4', '2,5', 12);
  for (const { day, closed } of days) {
    assert.equal(closed, day % 2 === 0,
      day % 2 === 0 ? `第 ${day} 天是偶数天，宵禁应当关着` : `第 ${day} 天是奇数天，宵禁不应当还关着（玩家看到的是永久封路）`);
  }
});

test('日志与判定说的是同一件事：关着的那几天，日志里那天确实有一条封闭记录', () => {
  const { runs, s } = closureRuns('snow', '6,5', '6,6');
  const first = runs[0];
  const logged = s.log.filter(e => first.includes(e.day) && /6,5–6,6 封闭/.test(e.text));
  assert.equal(logged.length, 1, `第 ${first.join('、')} 天应当只有一条这条边的封闭记录：${JSON.stringify(logged)}`);
  assert.match(logged[0].text, /封闭 2 天/);
});
