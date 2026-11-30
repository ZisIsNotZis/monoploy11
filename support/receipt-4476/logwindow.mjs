// #4476：在**普通入口**上逐帧读 #log 的可见区，不注入任何游戏状态、不改 DOM。
//
// 要回答的问题只有一个：标题行写「少收 N」的那一帧，差额对应的那几行到底在不在 #log
// 的可视带里、行号范围是多少、滚动位置在哪。答案必须能复跑，所以只读几何与文本。
//
// 用法：
//   node support/receipt-4476/logwindow.mjs <root> <route.json> <out.json> [width] [height]
//   root = 被服务的那棵树（改前 = f919c07 的检出；改后 = 本片分支）
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { openTouchBrowser } from '../touch-browser.mjs';
import { awaitSlicePrompt, selectorFor } from '../touch-selectors.mjs';
import { treeSource } from './source.mjs';

const [rootArg, routeArg, outArg, wArg, hArg] = process.argv.slice(2);
assert.ok(rootArg && routeArg && outArg, 'pass <root> <route.json> <out.json> [width] [height]');
const root = resolve(rootArg), out = resolve(outArg);
const width = Number(wArg ?? 360), height = Number(hArg ?? 640);
const route = JSON.parse(readFileSync(routeArg, 'utf8'));
mkdirSync(dirname(out), { recursive: true });

// 这一帧的读数。全部是布局事实，没有一条来自内部状态：
//   display/client/scroll —— 这个盒子此刻能不能滚、滚到哪
//   items —— 渲染出来的 <li> 总数与「落在可视带内」的那一段
//   heading —— 标题行原文与高度（高度 >20 就是折成了两行）
//   badge —— 徽标原文；它必须有指称物（街名/店名），不能只有一个数
//   rentRows —— 屏上真渲染出来的 li 里属于收租结算的那几行
const frame = (label) => {
  const log = document.querySelector('#log');
  if (!log) return { label, missing: true };
  const cs = getComputedStyle(log);
  const box = log.getBoundingClientRect();
  const items = [...log.querySelectorAll('li')];
  const text = e => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
  // 第一版这里用 li.offsetTop —— 那是相对 offset parent 的坐标，不是相对 <ol> 的滚动原点，
  // 于是可见带被算成空集（旧臂读回「一行都看不见」，而截图里明明露着两行）。量具自己说谎比产品红更坏。
  // 改用视口坐标：<ol> 自己的 client rect 就是它的滚动视口。
  const spans = items.map((e, i) => {
    const r = e.getBoundingClientRect();
    return { i: i + 1, top: Math.round(r.top), bottom: Math.round(r.bottom),
      inBand: r.bottom > box.top + 1 && r.top < box.bottom - 1,
      // 被盒子上下沿切掉一半也算「没完整看到」——盲读那一帧正是这种。
      fully: r.top >= box.top - 1 && r.bottom <= box.bottom + 1 };
  });
  const visible = spans.filter(s => s.inBand);
  const heading = document.querySelector('#insight .turn-heading');
  const badge = document.querySelector('#insight .gap-badge');
  const dayText = text(document.querySelector('#insight .turn-heading') ?? document.body);
  const m = /第 (\d+) \/ \d+ 天/.exec(dayText);
  return {
    label,
    display: cs.display,
    clientHeight: log.clientHeight,
    scrollHeight: log.scrollHeight,
    scrollTop: Math.round(log.scrollTop),
    boxTop: Math.round(box.top), boxBottom: Math.round(box.bottom),
    rendered: items.length,
    // 0 = 停在列表头部；≈scrollHeight-h = 停在最后一行。
    atBottomPx: Math.round(log.scrollHeight - log.scrollTop - log.clientHeight),
    visibleFirst: visible[0]?.i ?? null,
    visibleLast: visible.at(-1)?.i ?? null,
    visibleCount: visible.length,
    visibleFull: visible.filter(s => s.fully).length,
    visibleLines: visible.map(s => `${s.i}. ${text(items[s.i - 1]).slice(0, 80)}`),
    heading: heading ? text(heading) : null,
    headingHeight: heading ? Math.round(heading.getBoundingClientRect().height) : null,
    badge: badge ? text(badge) : null,
    rentRows: items.map((e, i) => ({ i: i + 1, t: text(e) }))
      .filter(x => /(应付租金|付不出|实付租金)/.test(x.t)).slice(-6),
    day: m ? Number(m[1]) : null,
    choiceOpen: !!document.querySelector('#hand.choice'),
  };
};

// #4551：拍摄前先记录「这是哪棵树」。故意在起浏览器**之前**读：那一刻的状态才是拍下这些字节的状态。
const source = treeSource(root);
const b = await openTouchBrowser({ root, width, height });
const receipt = { root, width, height, route: { style: route.style, seed: route.seed, human: route.humanName },
  entry: '', taps: 0, frames: [], errors: [] };
try {
  receipt.entry = `/index.html?slice=1&style=${route.style}&seed=${route.seed}`;
  await b.navigate(receipt.entry);
  const setup = await b.waitFor(() => {
    const btn = document.querySelector('#startSlice');
    if (document.querySelector('#setup')?.hidden || !btn?.getClientRects().length) return false;
    const style = document.querySelector('[name="sliceStyle"]:checked')?.value;
    const opening = document.querySelector('[name="sliceOpening"]:checked')?.value;
    return style && opening && { seed: +document.querySelector('#seed').value, style, opening };
  });
  assert.equal(setup.seed, route.seed, '设置页的种子与录制的不同');
  assert.equal(setup.style, route.style, '设置页的起手与录制的不同');
  await b.tap('#startSlice');

  for (const [k, a] of route.actions.entries()) {
    await b.waitFor(awaitSlicePrompt, [{ ...a, hand: a.handNames ? undefined : a.hand }, selectorFor(a)]);
    // 动作屏上先读一帧（这就是玩家做决定时看到的东西）。
    const label = `D${a.day}-${a.type}-${k}`;
    const before = await b.read(frame, label);
    if (before.heading?.includes('少收')) receipt.frames.push({ phase: 'before-tap', ...before });
    await b.tap(selectorFor(a));
    receipt.taps++;
    // 点完之后再读一帧：引擎可能刚推进到下一屏（翻页/换日），这才是「差额能不能看到」的落点。
    await new Promise(r => setTimeout(r, 140));
    const after = await b.read(frame, `${label}-after`);
    if (after.heading?.includes('少收') || after.day !== before.day) {
      receipt.frames.push({ phase: 'after-tap', ...after });
    }
  }
} finally {
  receipt.errors = b.errors;
  await b.close();
}
const stamp = p => { try { return createHash('sha256').update(readFileSync(resolve(root, p))).digest('hex').slice(0, 16); } catch { return null; } };
receipt.product = { 'src/ui/render.js': stamp('src/ui/render.js'), 'src/ui/slice.js': stamp('src/ui/slice.js'), 'styles.css': stamp('styles.css') };
// #4551：`kind` 与 `dirty` 是给人一秒看懂的；`head`/`branch`/`dirty_paths` 是给想细看的人核的。
// `pinned_by_head` 是唯一能当布尔门用的字段：false 就等于「这份回执不是某个提交的字节」。
receipt.source = source;
writeFileSync(out, JSON.stringify(receipt, null, 1) + '\n');
const gap = receipt.frames.filter(f => f.heading?.includes('少收'));
console.log(JSON.stringify({
  root, width, height, taps: receipt.taps, errors: receipt.errors.length, gapFrames: gap.length,
  source: { kind: source.kind, head: source.head, dirty: source.dirty, pinned_by_head: source.pinned_by_head },
  frames: gap.map(f => ({ label: f.label, day: f.day, display: f.display, client: f.clientHeight,
    scroll: f.scrollTop, atBottomPx: f.atBottomPx, rendered: f.rendered,
    visible: [f.visibleFirst, f.visibleLast], count: f.visibleCount,
    headingHeight: f.headingHeight, badge: f.badge,
    lines: f.visibleLines })),
  product: receipt.product,
}, null, 1));
