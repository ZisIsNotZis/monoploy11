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
  // #4423（supervisor）：不能只验证「在 DOM 里」——量它在不在面板条的可视框内，
  // 以及面板条有没有横向溢出（徽标拼在标题行上，宽度不够时它会先被裁）。
  const box = document.querySelector('#insight');
  const view = box.getBoundingClientRect(), r = el.getBoundingClientRect();
  const inside = r.top >= view.top - 1 && r.bottom <= view.bottom + 1
    && r.right <= view.right + 1 && r.left >= view.left - 1;
  // 真正的裁剪祖先未必是 #insight（它的框只有 ~16px 高，而子元素画在它外面）。
  // 逐层算一遍，取第一个不再包含它的祖先 —— 那才是玩家真的看不到的原因。
  const chain = [];
  let anc = el.parentElement;
  while (anc && anc !== document.documentElement) {
    const a = anc.getBoundingClientRect();
    const c = el.getBoundingClientRect();
    chain.push({ who: `${anc.tagName.toLowerCase()}${anc.id ? '#' + anc.id : ''}`,
      rect: [Math.round(a.left), Math.round(a.top), Math.round(a.right), Math.round(a.bottom)],
      overflow: `${getComputedStyle(anc).overflowX}/${getComputedStyle(anc).overflowY}`,
      client: [anc.clientWidth, anc.clientHeight], scroll: [anc.scrollWidth, anc.scrollHeight],
      contains: c.top >= a.top - 1 && c.bottom <= a.bottom + 1 && c.left >= a.left - 1 && c.right <= a.right + 1,
      overflowX: anc.scrollWidth - anc.clientWidth });
    anc = anc.parentElement;
  }
  const clip = chain.find(x => !x.contains) ?? null;
  return { shown, value: el.getAttribute('data-rent-gap'),
    rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)],
    panel: [Math.round(view.left), Math.round(view.top), Math.round(view.right), Math.round(view.bottom)],
    inside, clip, chain,
    overflowX: box.scrollWidth - box.clientWidth,
    headingWraps: (() => { const h = document.querySelector('#insight .turn-heading');
      return h ? Math.round(h.getBoundingClientRect().height) : null; })(),
    // 借高度不能把 #3319b 的两条硬约束弄坏：三张卡中心必须仍命中自己，
    // 玩家条第一行必须仍在 #side 的可见区内。
    cards: [...document.querySelectorAll('#cards [data-card]')].map(e => {
      const c = e.getBoundingClientRect();
      const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
      return { hittable: !!hit && e.contains(hit), left: Math.round(c.left), right: Math.round(c.right), top: Math.round(c.top), bottom: Math.round(c.bottom), inViewportX: c.left >= 0 && c.right <= innerWidth };
    }),
    players: (() => { const row = document.querySelector('#players .player, #players > *');
      if (!row) return null;
      const r = row.getBoundingClientRect(), side = document.querySelector('#side').getBoundingClientRect();
      return { inside: r.top >= side.top - 1 && r.bottom <= side.bottom + 1,
        top: Math.round(r.top), bottom: Math.round(r.bottom), sideTop: Math.round(side.top) }; })() };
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
      // 面板高度是过渡出来的：点完立刻量会读到中间态。先等一帧稳定再量。
      await new Promise(r => setTimeout(r, 350));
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
