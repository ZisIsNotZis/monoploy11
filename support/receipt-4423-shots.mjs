// #4423：在真实浏览器里从普通首页把一局走到结算，只按录好的动作点，不注入状态。
// 用法：node support/receipt-4423-shots.mjs <root> <route.json> <outdir> <width> <height>
//   root = 被服务的那棵树（改后 = 本 worktree；改前 = 66f4053 的检出）
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openTouchBrowser } from './touch-browser.mjs';
import { awaitSlicePrompt, selectorFor } from './touch-selectors.mjs';

const [rootArg, routeArg, outArg, wArg, hArg] = process.argv.slice(2);
assert.ok(rootArg && routeArg && outArg, 'pass <root> <route.json> <outdir> [width] [height]');
const root = resolve(rootArg), out = resolve(outArg);
const width = Number(wArg ?? 360), height = Number(hArg ?? 640);
const route = JSON.parse(readFileSync(routeArg, 'utf8'));
mkdirSync(out, { recursive: true });

const b = await openTouchBrowser({ root, width, height });
const shot = name => b.screenshot(join(out, name));
const receipt = { root, width, height, entry: '', taps: 0, gapFrames: 0, errors: b.errors };
const text = s => (s ?? '').replace(/\s+/g, ' ').trim();

function setup() {
  const btn = document.querySelector('#startSlice');
  if (document.querySelector('#setup')?.hidden || !btn?.getClientRects().length) return false;
  const style = document.querySelector('[name="sliceStyle"]:checked')?.value;
  const opening = document.querySelector('[name="sliceOpening"]:checked')?.value;
  return style && opening && { seed: +document.querySelector('#seed').value, style, opening };
}
const panel = () => {
  const el = document.querySelector('#insight');
  if (!el) return null;
  const line = [...el.querySelectorAll('p')].map(e => e.textContent).find(t => t.includes('已收租'));
  return line ? line.replace(/\s+/g, ' ').trim() : null;
};
const panelBox = () => {
  const box = document.querySelector('#insight');
  const p = [...box.querySelectorAll('p')].find(e => e.textContent.includes('已收租'));
  if (!p) return null;
  const view = box.getBoundingClientRect(), r = p.getBoundingClientRect();
  return { panel: [Math.round(view.top), Math.round(view.bottom)], line: [Math.round(r.top), Math.round(r.bottom)],
    lineHeight: Math.round(r.height), paragraphHeight: Math.round(p.parentElement?.getBoundingClientRect().height ?? 0),
    scrollTop: Math.round(box.scrollTop), scrollable: box.scrollHeight > box.clientHeight + 1,
    inside: r.top >= view.top - 1 && r.bottom <= view.bottom + 1, inViewport: r.top >= 0 && r.bottom <= innerHeight };
};
const scrollPanelToGap = () => {
  const box = document.querySelector('#insight');
  const p = [...box.querySelectorAll('p')].find(e => e.textContent.includes('已收租'));
  if (p) p.scrollIntoView({ block: 'start', behavior: 'instant' });
  return box.scrollTop;
};const gapOnPanel = () => {
  const el = document.querySelector('#insight [data-rent-gap]');
  if (!el) return null;
  const shown = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return { shown, value: el.getAttribute('data-rent-gap') };
};
const settle = () => {
  const gap = document.querySelector('.recap-account, [data-rent-gap]');
  const head = document.querySelector('[data-recap-headline]');
  if (!head) return false;
  const clean = e => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const ours = document.querySelector('#choice [data-rent-gap]');
  const paras = ours ? [...ours.querySelectorAll('p')].map(clean) : [];
  return { headline: clean(head), gap: ours ? ours.getAttribute('data-rent-gap') : null,
    paragraphs: paras, advice: clean(document.querySelector('#choice [data-next-game]')) };
};

try {
  const entry = `/index.html?slice=1&style=${route.style}&seed=${route.seed}`;
  receipt.entry = entry;
  await b.navigate(entry);
  const s = await b.waitFor(setup);
  assert.equal(s.seed, route.seed, '设置页的种子与录制的不同');
  assert.equal(s.style, route.style, '设置页的起手与录制的不同');
  await b.tap('#startSlice');

  let panelShot = false;
  for (const a of route.actions) {
    const selector = selectorFor(a);
    await b.waitFor(awaitSlicePrompt, [{ ...a, handNames: undefined,
      hand: a.handNames ?? a.hand?.map(id => ({ worker: '翻修', inflate: '旺季', close: '停业', remotedice: '定步', buyland: '收购' })[id] ?? id) }, selector]);
    await b.tap(selector);
    receipt.taps++;
    // 面板上有少收的那一帧：整屏拍一张，作为「打卡面板也说了这件事」的证据。
    const gap = await b.read(gapOnPanel);
    if (gap && !panelShot) {
      receipt.gapFrames++;
      // 先量这一行到底在不在可视区：截图里被裁掉就不能当证据。
      receipt.panel = { ...gap, line: await b.read(panel), at: await b.read(panelBox) };
      await shot(`panel-gap-before-scroll-${width}.png`);
      await b.read(scrollPanelToGap);
      receipt.panelAfterScroll = await b.read(panelBox);
      await shot(`panel-gap-${width}.png`);
      panelShot = true;
    }
    // 第 12 天之后那一段：两侧都拍一张，便于对照「改前这一屏没有这句」。
    if (!receipt.panelAtDay13 && a.day >= 13) {
      receipt.panelAtDay13 = await b.read(panelBox);
      if (!panelShot) await shot(`panel-day13-${width}.png`);
    }
    // 每帧记一次面板段落盒（改前/改后对比「有没有多折一行」）。
    receipt.panelAtLast = (await b.read(panelBox)) ?? receipt.panelAtLast;
  }
  const res = await b.waitFor(settle);
  receipt.settlement = res;
  await shot(`settlement-top-${width}.png`);
  // 滚到「少收」那一段（改前没有这一段，滚到收租汇总行）。
  await b.read(() => {
    const gap = document.querySelector('#choice [data-rent-gap]');
    const line = [...document.querySelectorAll('#choice p')].find(e => /你收租/.test(e.textContent));
    (gap ?? line)?.scrollIntoView({ block: 'center', behavior: 'instant' });
  });
  await shot(`settlement-gap-${width}.png`);
} finally {
  receipt.errors = b.errors;
  await b.close();
  console.log(JSON.stringify(receipt, null, 1));
}
