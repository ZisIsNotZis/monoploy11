// From repository root: node support/recap-touch.mjs <output-dir> [width] [height]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openTouchBrowser } from './touch-browser.mjs';
import { awaitSlicePrompt, selectorFor, sliceCardNames } from './touch-selectors.mjs';

assert.ok(process.argv[2], 'pass an output directory');
const out = resolve(process.argv[2]);
const width = Number(process.argv[3] ?? 360), height = Number(process.argv[4] ?? 640);
mkdirSync(out, { recursive: true });
const { first, second, control } = JSON.parse(execFileSync(process.execPath, ['support/record-recap-route.mjs'], { encoding: 'utf8' }));
const entry = `/index.html?slice=1&style=${first.style}&seed=${first.seed}`;
const b = await openTouchBrowser({ width, height });
const shot = name => b.screenshot(join(out, name));
const receipt = { entry, width, height, control, taps: [], errors: b.errors };
const tap = async (selector, context) => receipt.taps.push({ ...context, ...await b.tap(selector) });

function setup() {
  const btn = document.querySelector('#startSlice');
  if (document.querySelector('#setup')?.hidden || !btn?.getClientRects().length) return false;
  const style = document.querySelector('[name="sliceStyle"]:checked')?.value;
  const opening = document.querySelector('[name="sliceOpening"]:checked')?.value;
  return style && opening && { seed: +document.querySelector('#seed').value, style, opening };
}
function openingHint() {
  const p = document.querySelector('[data-book-lever]');
  if (!p) return false;
  const r = p.getBoundingClientRect(), panel = p.parentElement.getBoundingClientRect();
  const visible = r.height > 0 && r.top >= panel.top && r.bottom <= Math.min(panel.bottom, innerHeight)
    && [r.top + 2, r.bottom - 2].every(y => p.contains(document.elementFromPoint(r.x + r.width / 2, y)));
  return { text: p.innerText, visible, y: [r.top, r.bottom], panel: [panel.top, panel.bottom] };
}
function result() {
  const headline = document.querySelector('[data-recap-headline]');
  if (!headline) return false;
  const check = el => {
    const r = el.getBoundingClientRect(), panel = document.querySelector('#choice').getBoundingClientRect();
    const visible = r.top >= Math.max(0, panel.top) && r.bottom <= Math.min(panel.bottom, innerHeight)
      && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    return { text: el.innerText, visible, y: [r.top, r.bottom] };
  };
  return { headline: check(headline), replay: [...document.querySelectorAll('[data-replay]')].map(check),
    accountingClosed: !document.querySelector('.recap-account').open,
    choiceScroll: document.querySelector('#choice').scrollTop };
}
async function play(route, game) {
  for (const a of route.actions) {
    const selector = selectorFor(a);
    const before = await b.waitFor(awaitSlicePrompt, [{ ...a, hand: a.hand?.map(id => sliceCardNames[id]) }, selector]);
    if (game === 1 && a.type === 'action' && !receipt.opening) {
      receipt.opening = await b.read(openingHint);
      assert.ok(receipt.opening.visible, JSON.stringify(receipt.opening));
      assert.match(receipt.opening.text, /第 4 天开售.*26,000.*定步/);
      await shot('01-first-opening.png');
    }
    if (game === 2 && a.day === 4 && a.type === 'diceValue') {
      assert.equal(a.answer, second.steps);
      assert.match(before.control, /街心书屋/);
      await shot('03-second-fixed-steps.png');
    }
    if (game === 2 && a.type === 'buy' && a.plot === 'market' && a.answer === true) {
      receipt.secondOffer = await b.read(() => document.querySelector('[data-buy-lead]')?.innerText);
      assert.match(receipt.secondOffer, /售价 26,000/);
      await shot('04-second-bookshop-offer.png');
    }
    await tap(selector, { game, day: a.day, type: a.type, answer: a.answer, ...before });
  }
}

try {
  await b.navigate(entry);
  receipt.firstSetup = await b.waitFor(setup);
  assert.deepEqual(receipt.firstSetup, { seed: first.seed, style: first.style, opening: 'contested' });
  await tap('#startSlice', { game: 1, type: 'start' });
  await play(first, 1);
  receipt.result = await b.waitFor(result);
  assert.equal(receipt.result.headline.text, first.headline);
  assert.ok(receipt.result.headline.visible && receipt.result.replay.length === 2
    && receipt.result.replay.every(x => x.visible) && receipt.result.accountingClosed && receipt.result.choiceScroll === 0,
    JSON.stringify(receipt.result));
  await shot('02-first-recap.png');
  await tap('[data-replay="same"]', { game: 1, type: 'replay' });
  receipt.secondSetup = await b.waitFor(setup);
  assert.deepEqual(receipt.secondSetup, { seed: second.seed, style: second.style, opening: 'contested' });
  await tap('#startSlice', { game: 2, type: 'start' });
  await play(second, 2);
  receipt.purchase = await b.waitFor(() => {
    const log = document.querySelector('#log')?.innerText;
    return log?.match(/街角店主 买下 街心书屋（支付 26000）[^\n]*/)?.[0] ?? false;
  });
  assert.ok(receipt.secondOffer);
  assert.deepEqual(b.errors, []);
  receipt.ok = true;
  console.log(`PASS ${width}×${height}: ${first.seed} → ${second.seed}; ${receipt.taps.length} touches; ${receipt.purchase}`);
} catch (error) {
  receipt.failure = String(error);
  await shot('failure.png').catch(() => {});
  throw error;
} finally {
  writeFileSync(join(out, 'recap.json'), JSON.stringify(receipt, null, 2) + '\n');
  await b.close();
}
