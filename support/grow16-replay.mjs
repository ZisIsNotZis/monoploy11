// From the checkout: node support/grow16-replay.mjs <output-dir>
// The browser consumes recorded legal choices; it never sees or writes session state.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openTouchBrowser } from './touch-browser.mjs';
import { selectorFor, awaitSlicePrompt, sliceCardNames } from './touch-selectors.mjs';
assert.ok(process.argv[2], 'pass an output directory');
const out = resolve(process.argv[2]);
mkdirSync(out, { recursive: true });
const fixture = JSON.parse(execFileSync(process.execPath, ['support/grow16-record.mjs'], { encoding: 'utf8' }));
const entry = `/index.html?slice=1&style=${fixture.style}&seed=${fixture.seed}`;
const b = await openTouchBrowser();
const shot = name => b.screenshot(join(out, name));
const transcript = { entry, seed: fixture.seed, style: fixture.style, opening: 'whole', recordedChoices: fixture.actions.length,
  viewport: { width: 360, height: 640, dpr: 2 }, setup: [], taps: [], custody: [], errors: b.errors };
function awaitCustody(day) {
  const heading = document.querySelector('#insight [data-custody-heading="1"]');
  const roll = document.querySelector('#dice button[data-roll]');
  if (!heading || !roll || !heading.textContent.includes(`第 ${day} / 16 天`)) return false;
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!heading.isConnected) return resolve(false);
    const panel = document.querySelector('#insight');
    const h = heading.getBoundingClientRect(), p = panel.getBoundingClientRect(), r = roll.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    resolve({ day, heading: heading.textContent.replace(/\s+/g, ' ').trim(), roll: roll.textContent.trim(),
      headingVisible: h.top >= Math.max(p.top, 0) - 0.5 && h.bottom <= Math.min(p.bottom, innerHeight) + 0.5,
      rollOnScreen: r.top >= 0 && r.bottom <= innerHeight && roll.contains(hit),
      rollDisabled: roll.disabled && roll.hasAttribute('data-custody'),
      enabledCards: document.querySelectorAll('#cards button[data-card]:enabled').length });
  })));
}
try {
  await b.navigate(entry);
  const setup = await b.waitFor(() => {
    const btn = document.querySelector('#startSlice');
    if (!btn?.getClientRects().length || !document.querySelector('[name="sliceOpening"]:checked')) return false;
    return { seed: document.querySelector('#seed').value, style: document.querySelector('[name="sliceStyle"]:checked')?.value,
      opening: document.querySelector('[name="sliceOpening"]:checked')?.value };
  });
  assert.deepEqual(setup, { seed: '16', style: 'grow', opening: 'contested' });
  transcript.setup.push({ ...setup, ...await b.tap('#sliceOpening label:has([value="whole"])') });
  await b.waitFor(() => document.querySelector('[name="sliceOpening"]:checked')?.value === 'whole');
  await shot('setup.png');
  transcript.setup.push(await b.tap('#startSlice'));
  await b.waitFor(() => document.querySelector('#setup').hidden && new URLSearchParams(location.search).get('cross') === '0');
  for (const [index, a] of fixture.actions.entries()) {
    const sel = selectorFor(a);
    const before = await b.waitFor(awaitSlicePrompt, [{ ...a, hand: a.hand?.map(id => sliceCardNames[id]) }, sel]);
    transcript.taps.push({ index, type: a.type, answer: a.answer, ...before, ...await b.tap(sel) });
  }
  for (const { day } of fixture.custody) {
    const frame = await b.waitFor(awaitCustody, [day]);
    frame.screenshot = `custody-day${day}.png`;
    await shot(frame.screenshot);
    transcript.custody.push(frame);
    assert.match(frame.heading, /医院.*本局结束前/);
    assert.doesNotMatch(frame.heading + frame.roll, /第\s*\d+\s*天能动/);
    assert.ok(frame.headingVisible && frame.rollOnScreen && frame.rollDisabled && frame.enabledCards === 0, JSON.stringify(frame));
    console.log(`D${day}: ${frame.heading} / ${frame.roll}`);
  }
  transcript.settlement = await b.waitFor(() => {
    const rank = document.querySelector('#choice:not([hidden]) table.rank');
    return rank?.getClientRects().length && { heading: document.querySelector('#choice h3')?.textContent, rank: rank.innerText };
  });
  await shot('settlement.png');
  assert.ok(transcript.custody.some(f => f.day === 16));
  assert.ok(!readFileSync(join(out, 'settlement.png')).equals(readFileSync(join(out, 'custody-day16.png'))));
  assert.deepEqual(b.errors, []);
  transcript.ok = true;
  console.log(`PASS: ${transcript.taps.length} real touches after setup; D16 custody and settlement`);
} catch (error) {
  transcript.failure = String(error);
  await shot('failure.png').catch(() => {});
  throw error;
} finally {
  writeFileSync(join(out, 'custody.json'), JSON.stringify(transcript, null, 2) + '\n');
  await b.close();
}
