// From the checkout: node support/tie-fork-replay.mjs <output-dir> [width]x[height] [style] [seed] [opening] [day]
// The browser consumes recorded legal choices; it never sees or writes session state.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openTouchBrowser } from './touch-browser.mjs';
import { selectorFor, awaitSlicePrompt, sliceCardNames } from './touch-selectors.mjs';

const out = resolve(process.argv[2] ?? '.tmp/tie-fork');
const [width, height] = (process.argv[3] ?? '360x640').split('x').map(Number);
const style = process.argv[4] ?? 'grow';
const seed = process.argv[5] ?? '1';
const opening = process.argv[6] ?? 'contested';
const wantDay = process.argv[7] ?? '3';
mkdirSync(out, { recursive: true });
const fixture = JSON.parse(execFileSync(process.execPath,
  ['support/tie-fork-record.mjs', style, seed, opening, wantDay], { encoding: 'utf8' }));
const entry = `/index.html?slice=1&style=${fixture.style}&seed=${fixture.seed}&cross=${opening === 'contested' ? 1 : 0}`;
const b = await openTouchBrowser({ root: resolve('.'), width, height });
const shot = name => b.screenshot(join(out, name));
const transcript = { entry, seed: fixture.seed, style: fixture.style, opening, viewport: { width, height },
  recordedChoices: fixture.actions.length, taps: [], fork: null, errors: b.errors };

// What the collapsed fork actually shows: per option the button line and the folded header/content.
const readFork = () => {
  const text = e => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const box = e => {
    const r = e.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) };
  };
  const panel = document.querySelector('#choice');
  const options = [...panel.querySelectorAll('.route-option')].map(o => ({
    dir: o.querySelector('button[data-dir]')?.dataset.dir,
    line: text(o.querySelector('button[data-dir]')),
    summary: text(o.querySelector('details > summary')),
    foldedOpen: o.querySelector('details')?.open ?? null,
    detail: text(o.querySelector('details > em')),
    box: box(o),
  }));
  const r = panel.getBoundingClientRect();
  return { heading: text(panel.querySelector('h3')), options,
    panel: { top: Math.round(r.top), bottom: Math.round(r.bottom),
      scrollHeight: panel.scrollHeight, clientHeight: panel.clientHeight },
    viewport: { width: innerWidth, height: innerHeight } };
};

try {
  await b.navigate(entry);
  const setup = await b.waitFor(() => {
    const btn = document.querySelector('#startSlice');
    const style = document.querySelector('[name="sliceStyle"]:checked')?.value;
    if (!btn?.getClientRects().length || !style) return false;
    return { seed: document.querySelector('#seed').value, style,
      opening: document.querySelector('[name="sliceOpening"]:checked')?.value };
  });
  assert.equal(setup.seed, String(fixture.seed));
  assert.equal(setup.style, fixture.style);
  assert.equal(setup.opening, opening);
  transcript.setup = setup;
  await b.tap('#startSlice');
  await b.waitFor(() => document.querySelector('#setup').hidden);
  for (const [index, a] of fixture.actions.entries()) {
    const sel = selectorFor(a);
    const before = await b.waitFor(awaitSlicePrompt,
      [{ ...a, humanName: fixture.humanName, hand: a.hand?.map(id => sliceCardNames[id]) }, sel]);
    transcript.taps.push({ index, type: a.type, answer: a.answer, ...before, ...await b.tap(sel) });
  }
  await b.waitFor(() => {
    const panel = document.querySelector('#choice');
    const heading = (panel?.querySelector('h3')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return !!panel && !panel.hidden && panel.querySelectorAll('.route-option').length > 0
      && /还剩 \d+ 步，往哪走/.test(heading);
  });
  transcript.fork = await b.read(readFork);
  await shot('fork-collapsed.png');
  // Open both folds and shoot again, so the evidence shows what the collapsed state hid.
  await b.read(() => { for (const d of document.querySelectorAll('#choice details.route-ahead')) d.open = true; return true; });
  transcript.forkOpened = await b.read(readFork);
  await shot('fork-expanded.png');
  transcript.ok = true;
  console.log(JSON.stringify({ ok: true, taps: transcript.taps.length,
    fork: transcript.fork, forkOpened: transcript.forkOpened }, null, 2));
} catch (error) {
  transcript.failure = String(error);
  await shot('failure.png').catch(() => {});
  throw error;
} finally {
  writeFileSync(join(out, 'fork.json'), JSON.stringify(transcript, null, 2) + '\n');
  await b.close();
}
