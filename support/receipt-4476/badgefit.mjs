// #4476：徽标多了街名之后，它是否还装得进标题行？
// 旧口径（#4423）只写「少收 6,400」；现在写「少收 6,400 · 街心书屋」，多 6 个全角字。
// 量三件事：标题行有没有折行（高度）、徽标右缘有没有超出面板、面板有没有横向溢出。
// 用法：node support/receipt-4476/badgefit.mjs <root> <route.json> [width] [height]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openTouchBrowser } from '../touch-browser.mjs';
import { awaitSlicePrompt, selectorFor } from '../touch-selectors.mjs';

const [rootArg, routeArg, wArg, hArg] = process.argv.slice(2);
const root = resolve(rootArg);
const width = Number(wArg ?? 360), height = Number(hArg ?? 640);
const route = JSON.parse(readFileSync(resolve(routeArg), 'utf8'));

// 只在面板**真的画出来**时才算数：窄屏补给/决策屏会把 #insight 设成 display:none，
// 那一刻所有矩形都是 0 —— 拿那组数去说「装得下」等于什么也没量。
const isGap = () => {
  const head = document.querySelector('#insight .turn-heading');
  const badge = document.querySelector('#insight .gap-badge');
  if (!head || !badge) return false;
  if (!/少收/.test(head.textContent ?? '')) return false;
  const br = badge.getBoundingClientRect();
  const pr = document.querySelector('#insight').getBoundingClientRect();
  return br.width > 0 && br.height > 0 && pr.width > 0 && pr.height > 0;
};
const read = () => {
  const panel = document.querySelector('#insight');
  const head = document.querySelector('#insight .turn-heading');
  const badge = document.querySelector('#insight .gap-badge');
  if (!badge) return null;
  const pr = panel.getBoundingClientRect(), hr = head.getBoundingClientRect(), br = badge.getBoundingClientRect();
  const cs = getComputedStyle(panel);
  return {
    text: (badge.textContent ?? '').replace(/\s+/g, ' ').trim(),
    headingHeight: Math.round(hr.height),
    // 单行标题在 360 上是 19px（after-360.json 实测）。>26 就是折了。
    headingLines: Math.round(hr.height / 19),
    badge: [Math.round(br.left), Math.round(br.top), Math.round(br.right), Math.round(br.bottom)],
    panel: [Math.round(pr.left), Math.round(pr.top), Math.round(pr.right), Math.round(pr.bottom)],
    badgeInsidePanelX: br.left >= pr.left - 1 && br.right <= pr.right + 1,
    panelOverflowX: panel.scrollWidth - panel.clientWidth,
    panelOverflowY: panel.scrollHeight - panel.clientHeight,
    panelPadding: cs.padding,
    badgeWhiteSpace: getComputedStyle(badge).whiteSpace,
  };
};

const b = await openTouchBrowser({ root, width, height });
let got = null;
try {
  await b.navigate(`/index.html?slice=1&style=${route.style}&seed=${route.seed}`);
  // 必须等到起手/开局单选框都真的挂上，否则 tap 会落在还没就绪的开局键上，游戏根本不会开始。
  const s = await b.waitFor(() => {
    const btn = document.querySelector('#startSlice');
    if (document.querySelector('#setup')?.hidden || !btn?.getClientRects().length) return false;
    const style = document.querySelector('[name="sliceStyle"]:checked')?.value;
    const opening = document.querySelector('[name="sliceOpening"]:checked')?.value;
    return style && opening && { seed: +document.querySelector('#seed').value, style };
  });
  assert.equal(s.seed, route.seed, '设置页的种子与录制的不同');
  await b.tap('#startSlice');
  for (const a of route.actions) {
    await b.waitFor(awaitSlicePrompt, [{ ...a, hand: a.handNames ? undefined : a.hand }, selectorFor(a)]);
    // 先等「面板已画出且带少收徽标」这一帧，等到再读；等不到就照常往下点。
    const ready = await b.read(isGap).catch(() => false);
    if (ready) {
      await new Promise(x => setTimeout(x, 250));   // 面板高度是过渡出来的，先让它稳定
      const r = await b.read(read);
      if (r && !got) { got = r; break; }
    }
    await b.tap(selectorFor(a));
  }
} finally { await b.close(); }
assert.ok(got, '没有取到带少收徽标的那一帧');
console.log(JSON.stringify({ root, width, height, ...got }, null, 1));
if (got.headingLines > 1) console.log('WARN: 标题行折成了 ' + got.headingLines + ' 行');
if (!got.badgeInsidePanelX) console.log('WARN: 徽标超出面板右缘');
if (got.panelOverflowX > 0) console.log('WARN: 面板横向溢出 ' + got.panelOverflowX + 'px');
