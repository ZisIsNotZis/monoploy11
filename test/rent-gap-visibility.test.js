import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { renderSliceInsight } from '../src/ui/slice.js';

// #4423（supervisor 在 360×640 实拍上抓到的缺口）：差额徽标虽然进了 DOM、也进了视口，
// 却落在面板条**自己的滚动盒外**（实测 #insight clientHeight 14、scrollHeight 168）——
// 玩家得滚动才看得到那个数，而这正是本片要解决的问题本身。
//
// 这一条能钉住两件事，也钉不住第三件（说清楚，别让它假装更强）：
//   ① 徽标必须拼在**标题行**上，不是第 2 行（第 2 行在 360 上面板条里必然被裁）；
//   ② 窄屏必须有一条「从棋盘借高度给侧栏」的规则，选择器要真的命中 `#insight [data-rent-gap]`
//      （第一版写成 `#hand … `，永远不命中 —— 那正是我这次踩的坑）。
//   ③ 钉不住的：CSS 存在≠在真浏览器里真的够。那件事由实拍回执
//      `docs/evidence/receipt-4423/after-360.json` 里的 `panel.inside` 给出，
//      并且做过红臂：删掉这条规则 → 同一探针读回 `inside:false`（见证据页第四节）。
//      所以下面的规则断言只守「有没有人把它删掉」，不冒充像素级验证。

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
// 去掉注释再找：本文件里那条规定自己带着大段说明，直接搜关键词会命中注释。
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');

const frame = () => {
  const s = startSession(createSliceConfig({ human: true, seed: 8, style: 'take', sliceContestedStreets: true }));
  const me = s.players.find(p => p.controller === 'human');
  s.over = true; s.phase = 'over';
  return { s, me };
};

test('差额徽标在标题行上（360×640 面板条只有一行高，第 2 行必然被裁）', () => {
  const { s, me } = frame();
  // 造一笔真少收：19,200 应付、12,800 实到、中间夹着破产行（引擎真实顺序）。
  s.log.push({ day: 12, text: '穿街高手 向 机会买家 应付租金 19200（街心书屋） · 旺季翻倍 · 现金不够，会破产' });
  s.log.push({ day: 12, text: '穿街高手 付不出 19200（租金），破产' });
  s.log.push({ day: 12, text: '穿街高手 实付租金 12800（街心书屋），机会买家 收到 12800' });

  const el = { innerHTML: '', hidden: false, scrollTop: 0 };
  renderSliceInsight(el, s, me);
  const html = el.innerHTML;
  const heading = /<div class="turn-heading"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
  assert.ok(heading, `没有渲染出标题行：${html.slice(0, 200)}`);
  assert.match(heading, /data-rent-gap="6400"/, `差额没拼进标题行（在第 2 行就会被裁）：${heading}`);
  assert.match(heading, /少收 6,400/);
  // 一个数字只出现一次：资产负债行里不许再重复同一个数（重复会让人以为是两笔）。
  const secondLine = /<p>[\s\S]*?已收租[\s\S]*?<\/p>/.exec(html)?.[0] ?? '';
  assert.doesNotMatch(secondLine, /data-rent-gap/, `同一差额在第二行又出现了一次：${secondLine}`);
});

test('窄屏有借高度给侧栏的规则，且选择器真的命中徽标所在的容器', () => {
  // ① 规则必须在窄屏媒体查询里（≥761px 的面板本来就有 183px，不需要借）。
  const media = bare.indexOf('@media (max-width: 760px)');
  assert.ok(media >= 0, 'styles.css 里找不到窄屏媒体查询');
  // ② 选择器必须锚在 #insight 里的 [data-rent-gap]；写成 #hand 就永远不命中（本片踩过）。
  const rules = [...bare.matchAll(/([^{}]*#insight (?:\[data-rent-gap\]|\[data-rent-gap\][^{}]*))\{([^}]*)\}/g)];
  assert.ok(rules.length > 0, '没找到以 #insight [data-rent-gap] 为条件的规则（徽标会在滚动盒外）');
  const decl = rules.map(r => r[2]).join(' ');
  assert.match(decl, /--gap-room:/, '规则存在但没有给出借用高度');
  assert.match(decl, /height:calc\(/, '没有把借用高度真的用在 #board/#side 上');
  // ③ 反向：不许留下一条以 #hand 为条件、内容为空转的同类规则（那正是这次写错的形态）。
  assert.doesNotMatch(bare, /#hand:not\(\.choice\) \[data-rent-gap\]/,
    '#hand 里没有这个徽标，这条选择器永远不命中 —— 它只会让人误以为已经修过');
});
