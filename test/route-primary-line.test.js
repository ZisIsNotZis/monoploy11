import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession } from '../src/engine/flow.js';
import { landingText, reachableLandings, routePreview } from '../src/engine/insight.js';
import { render } from '../src/ui/render.js';

// 真人报告（360×640）：岔路上每个方向同时堆出即时落点与四五个后续位置，
// 「这一回合会停在哪儿、当场付多少」被淹在「再往前」里，得读完一整块才敢点。
//
// 目标只定一件事：**第一行必须是本回合真会走到的那一格与当场后果**。
// 「再往前」仍然要能查（它解决过两条路说明完全相同的真问题），但不能挡在第一行前面。

const element = () => ({ innerHTML: '', hidden: false, clientWidth: 1000, clientHeight: 800, style: {}, classList: { toggle() {} }, querySelector() { return { onclick: null }; }, querySelectorAll() { return []; } });
const root = () => Object.fromEntries(['system', 'players', 'board', 'log', 'insight', 'dice', 'cards', 'hand', 'choice'].map(k => [k, element()]));

function fork(remaining) {
  const s = startSession(createSliceConfig({ seed: 7, style: 'grow' }));
  const p = s.players.find(x => x.controller === 'human');
  p.position = '4,2'; p.lastNode = '3,2'; p.facing = '5,2';
  return { s, p, options: ['5,2', '4,3'], remaining };
}

const buttons = html => [...html.matchAll(/<button class="route-choice"[^>]*>([\s\S]*?)<\/button>/g)].map(m => m[1]);

test('第一行就是本回合真会停下的那一格与当场后果', () => {
  for (const remaining of [1, 2, 3, 6]) {
    const { s, p, options } = fork(remaining);
    const r = root();
    s.pending = { type: 'direction', player: p, options, remainingSteps: remaining };
    render(r, s, {});
    const btns = buttons(r.choice.innerHTML);
    assert.equal(btns.length, 2, r.choice.innerHTML);
    for (let i = 0; i < 2; i++) {
      // 本回合的真实落点集合（与引擎同一条 reachableLandings，不是改写的新规则）
      const clone = { ...p, position: options[i], lastNode: p.position, facing: null };
      const landings = remaining > 0 ? reachableLandings(s, clone, Math.max(0, remaining - 1)) : [options[i]];
      const expected = [...new Set(landings.map(id => landingText(s, p, id)))].join('；');
      // 第一行 = 第一个 <span>（后续位置在 <em>「再往前」里，或折叠区里）
      const firstSpan = /<span>([\s\S]*?)<\/span>/.exec(btns[i]);
      assert.ok(firstSpan, `第 ${i} 条路线没有第一行：${btns[i]}`);
      assert.equal(firstSpan[1], expected,
        `remaining=${remaining} 第 ${i} 条路线的第一行不是本回合真实落点`);
    }
  }
});
test('「再往前」排在落点之后、折在 <details> 里，且标题自己就写着后果（不能因为折叠就丢信息）', () => {
  const { s, p, options } = fork(3);
  const r = root();
  s.pending = { type: 'direction', player: p, options, remainingSteps: 3 };
  render(r, s, {});
  const html = r.choice.innerHTML;
  // #4420：标题曾经是固定一句「再往前能碰到什么」，平局帧上两条逐字相同 ——
  // 也就是说收起时屏上没有任何一处能分出两条路。现在标题必须带**这条路径的首条后果**。
  // 只要求形状（↳ + N 步后 + 金额/状态），不钉具体街道：同一分叉点在不同种子上不同。
  assert.match(html, /<details class="route-ahead"><summary>↳ \d+ 步后 [^<]*（[^）]*）<\/summary>/);
  const b = buttons(html)[0];
  const spanAt = b.indexOf('<span>');
  // #4355c：折叠区是按钮的兄弟节点（<details> 不能嵌在 <button> 里），
  // 所以要在整块 HTML 里比较位置，而不是在按钮 HTML 里。
  const block = html.slice(html.indexOf('class="route-option"'));
  const aheadAt = block.indexOf('route-ahead');
  assert.ok(aheadAt > spanAt, `「再往前」跑到落点前面去了：${block.slice(0, 200)}`);
  // 折叠不等于删：明细仍在 DOM 里、仍带金额/状态，展开就能读到
  const shown = /<details[\s\S]*?<em>([\s\S]*?)<\/em><\/details>/.exec(html)?.[1] ?? '';
  assert.match(shown, /租\s*[\d,]+|可买\s*[\d,]+|停业|开售|失去\s*\d+\s*回合/,
    `「再往前」丢了金额/状态：${shown}`);
  // 默认收起：第一行之外的部分不在 <span> 里（窄屏不用滚动就能读到本回合后果）
  const firstLine = /<span>([\s\S]*?)<\/span>/.exec(b)?.[1] ?? '';
  assert.ok(!/再往前|↳/.test(firstLine), `第一行里还夹着沿途信息：${firstLine}`);
});
test('第一行相同时，收起状态下仍能分出两条路（不靠走法提示）', () => {
  // #4420：这一条原来是「相同就必须出现『下回合能往 / 挨着』」。那是错的标准 ——
  // 那句话说的是**走法**，不是后果，盲读者正是把它当成了唯一的区别。
  // 现在的标准：收起时屏上要么写着各自的后果，要么明说两条一样。
  // 只有「两个方向词」算区别是不合格的。
  for (const remaining of [1, 2, 3, 4, 5, 6]) {
    const { s, p, options } = fork(remaining);
    const r = root();
    s.pending = { type: 'direction', player: p, options, remainingSteps: remaining };
    render(r, s, {});
    const html = r.choice.innerHTML;
    const btns = buttons(html).map(b => /<span>([\s\S]*?)<\/span>/.exec(b)?.[1]);
    if (btns[0] !== btns[1]) continue;
    const folds = [...html.matchAll(/<details class="route-ahead"><summary>([\s\S]*?)<\/summary>/g)].map(m => m[1]);
    const saysSame = /两条落点与后续一样/.test(html);
    // 收起状态下必须能读到一个后果，或者被告知两条一样
    const distinguishes = folds.length > 0 || saysSame;
    assert.ok(distinguishes, `remaining=${remaining} 第一行相同，收起时却没有任何后果可读：${html}`);
    // 而且不允许再用走法当区分句（这是本片要拆掉的那句话）
    assert.doesNotMatch(html, /下回合能往/,
      `remaining=${remaining} 还在拿走法当两条路的区别`);
  }
});

test('routePreview 的 text（第一行来源）只描述本回合落点，不含后续位置', () => {
  const { s, p, options } = fork(4);
  const pv = routePreview(s, p, p.position, options[0], 4);
  for (const entry of pv.outlook) {
    // outlook 是沿途；若 text 里混进了 outlook 独有的条目，说明两层又并回一层
    assert.ok(!pv.text.includes(entry) || entry.startsWith('街道'), `第一行混进了沿途条目：${entry}`);
  }
});
