// #4476：三位序号的列表标记在 28px 账本里被裁掉多少？要多少 padding 才装得下？
// 只在「账本真有 100+ 行」的帧上量，所以先按录好的路线走到第 13 天。
// 用法：node support/receipt-4476/marker.mjs <root> <route.json> [width] [height]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openTouchBrowser } from '../touch-browser.mjs';
import { awaitSlicePrompt, selectorFor } from '../touch-selectors.mjs';

const [rootArg, routeArg, wArg, hArg] = process.argv.slice(2);
const root = resolve(rootArg);
const width = Number(wArg ?? 360), height = Number(hArg ?? 640);
const route = JSON.parse(readFileSync(resolve(routeArg), 'utf8'));

const atDay13 = () => {
  const head = document.querySelector('#insight .turn-heading');
  const log = document.querySelector('#log');
  if (!head || !log) return false;
  const m = /第 (\d+) \/ \d+ 天/.exec(head.textContent ?? '');
  return !!m && Number(m[1]) >= 13 && getComputedStyle(log).display !== 'none' && log.clientHeight > 0;
};

const measure = () => {
  const log = document.querySelector('#log');
  const cs = getComputedStyle(log);
  const items = [...log.querySelectorAll('li')];
  log.scrollTop = log.scrollHeight;
  const last = items.at(-1);
  const box = log.getBoundingClientRect();
  const r = last.getBoundingClientRect();
  // 造一个和真实标记同字号的探针来读「三位序号+点」的宽度。
  const probe = document.createElement('span');
  probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${cs.font};`;
  probe.textContent = `${items.length}.`;
  document.body.appendChild(probe);
  const markerW = probe.getBoundingClientRect().width;
  probe.remove();
  return {
    rendered: items.length,
    paddingLeft: cs.paddingLeft,
    fontSize: cs.fontSize,
    markerText: `${items.length}.`,
    markerWidthPx: Math.round(markerW * 10) / 10,
    logLeft: Math.round(box.left),
    liLeft: Math.round(r.left),
    // 标记画在 content box 左侧（padding 区），ol 的 overflow:auto 会把它裁掉。
    // 需要的最小 padding = 标记宽 + 一个词间距（约 0.5em）。
    neededPaddingPx: Math.round(markerW + parseFloat(cs.fontSize) * 0.5),
    clippedIfPadding: Math.max(0, Math.round(markerW + parseFloat(cs.fontSize) * 0.5 - parseFloat(cs.paddingLeft))),
    lastLineText: (last.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
    scrollTopApplied: Math.round(log.scrollTop),
  };
};

const b = await openTouchBrowser({ root, width, height });
let out = null;
try {
  await b.navigate(`/index.html?slice=1&style=${route.style}&seed=${route.seed}`);
  await b.waitFor(() => {
    const btn = document.querySelector('#startSlice');
    if (document.querySelector('#setup')?.hidden || !btn?.getClientRects().length) return false;
    return !!document.querySelector('[name="sliceStyle"]:checked')?.value
      && !!document.querySelector('[name="sliceOpening"]:checked')?.value;
  });
  await b.tap('#startSlice');
  for (const a of route.actions) {
    await b.waitFor(awaitSlicePrompt, [{ ...a, hand: a.handNames ? undefined : a.hand }, selectorFor(a)]);
    if (await b.read(atDay13)) { out = await b.read(measure); break; }
    await b.tap(selectorFor(a));
  }
} finally { await b.close(); }
assert.ok(out, '没有走到第 13 天的可滚账本帧');
console.log(JSON.stringify({ root, width, height, ...out }, null, 1));
