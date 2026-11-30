// #4476：拍「标题行第一次写少收 N」那一帧，同一棵树、同一路线、同一尺寸。
// 旧臂 / 新臂各跑一次，两张图就是本片的对照。
//
// 用法：node support/receipt-4476/gapframe-shots.mjs <root> <route.json> <out.png> [width] [height]
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openTouchBrowser } from '../touch-browser.mjs';
import { awaitSlicePrompt, selectorFor } from '../touch-selectors.mjs';

const [rootArg, routeArg, outArg, wArg, hArg] = process.argv.slice(2);
assert.ok(rootArg && routeArg && outArg, 'pass <root> <route.json> <out.png> [width] [height]');
const root = resolve(rootArg), out = resolve(outArg);
const width = Number(wArg ?? 360), height = Number(hArg ?? 640);
const route = JSON.parse(readFileSync(routeArg, 'utf8'));
mkdirSync(dirname(out), { recursive: true });

// 只在这件事为真时按快门：标题行带「少收」，且 #log 真的可见（display 不是 none）。
// 前者是这一片要解释的那一帧，后者保证截图里那块账本是玩家真能读到的那块，而不是被 CSS 藏起来的。
const isGapFrame = () => {
  const head = document.querySelector('#insight .turn-heading');
  const log = document.querySelector('#log');
  if (!head || !log) return false;
  const t = (head.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!t.includes('少收')) return false;
  return getComputedStyle(log).display !== 'none' && log.clientHeight > 0;
};
const readout = () => {
  const log = document.querySelector('#log');
  const head = document.querySelector('#insight .turn-heading');
  const badge = document.querySelector('#insight .gap-badge');
  const cs = getComputedStyle(log);
  const text = e => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const box = log.getBoundingClientRect();
  const items = [...log.querySelectorAll('li')];
  const vis = items.map((e, i) => ({ i: i + 1, r: e.getBoundingClientRect() }))
    .filter(x => x.r.bottom > box.top + 1 && x.r.top < box.bottom - 1);
  return {
    heading: text(head),
    badge: text(badge),
    log: { display: cs.display, clientHeight: log.clientHeight, scrollTop: Math.round(log.scrollTop),
      atBottomPx: Math.round(log.scrollHeight - log.scrollTop - log.clientHeight), rendered: items.length,
      boxTop: Math.round(box.top), boxBottom: Math.round(box.bottom) },
    visible: vis.map(x => ({ i: x.i, t: text(items[x.i - 1]).slice(0, 100),
      cutTop: Math.round(x.r.top - box.top), cutBottom: Math.round(box.bottom - x.r.bottom) })),
  };
};

const b = await openTouchBrowser({ root, width, height });
let shot = null;
try {
  await b.navigate(`/index.html?slice=1&style=${route.style}&seed=${route.seed}`);
  await b.waitFor(() => {
    const btn = document.querySelector('#startSlice');
    if (document.querySelector('#setup')?.hidden || !btn?.getClientRects().length) return false;
    return !!document.querySelector('[name="sliceStyle"]:checked')?.value;
  });
  await b.tap('#startSlice');
  for (const a of route.actions) {
    await b.waitFor(awaitSlicePrompt, [{ ...a, hand: a.handNames ? undefined : a.hand }, selectorFor(a)]);
    if (!shot && await b.read(isGapFrame)) {
      await new Promise(r => setTimeout(r, 200));
      const data = await b.read(readout);
      await b.screenshot(out);
      shot = data;
      break;   // 只要这一帧；后面的帧由 logwindow.mjs 的读数覆盖。
    }
    await b.tap(selectorFor(a));
  }
} finally {
  await b.close();
}
console.log(JSON.stringify({ root, width, height, shot: out, captured: !!shot, ...shot }, null, 1));
