// From the checkout root: node support/payback-touch.mjs . .tmp/payback-check
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { openTouchBrowser } from './touch-browser.mjs';

const root = resolve(process.argv[2]);
const out = resolve(process.argv[3]);
mkdirSync(out, { recursive: true });
const b = await openTouchBrowser({ root });
const trace = { entry: '/', taps: [], errors: b.errors };
async function tap(selector) { trace.taps.push(await b.tap(selector)); }
function prompt() {
  const result = document.querySelector('[data-recap-headline]');
  if (result) return { result: result.innerText };
  const controls = [...document.querySelectorAll('#choice button, #dice button[data-roll], #cards button[data-card]')]
    .filter(e => e.getClientRects().length && !e.disabled && getComputedStyle(e).visibility === 'visible');
  if (!controls.length) return false;
  const heading = document.querySelector('#insight .turn-heading')?.innerText;
  const day = Number(/第 (\d+) \/ 16 天/.exec(heading)?.[1]);
  const options = controls.map(e => {
    const data = [...e.attributes].find(a => /^data-(act|card|roll|dir|supply|pick-plot|dice-choice|discard)$/.test(a.name));
    return { selector: data ? `#${e.closest('#choice, #dice, #cards').id} button[${data.name}=${JSON.stringify(data.value)}]` : null,
      text: e.innerText.replace(/\s+/g, ' ').trim() };
  });
  if (options.every(x => x.selector?.startsWith('#cards'))) return false;
  return { day, title: document.querySelector('#choice h3')?.innerText ?? '', options };
}
try {
  await b.navigate('/');
  await b.waitFor(() => !!document.querySelector('[name="sliceStyle"][value="grow"]'));
  await tap('[name="sliceStyle"][value="grow"]');
  trace.setup = await b.read(() => ({ seed: +document.querySelector('#seed').value, opening: document.querySelector('[name="sliceOpening"]:checked').value, style: document.querySelector('[name="sliceStyle"]:checked').value }));
  assert.deepEqual(trace.setup, { seed: 1, opening: 'contested', style: 'grow' });
  await tap('#startSlice');
  let free = false, paid = false, target = false, turnedDown = false;
  for (let i = 0; i < 90; i++) {
    const p = await b.waitFor(prompt, [], 8000);
    if (p.result) { trace.result = p.result; break; }
    const choice = test => p.options.find(o => test(o.selector ?? '', o.text));
    let pick = !target && choice((s, t) => s.includes('[data-pick-plot=') && /^晨光街小店/.test(t));
    if (pick) { trace.free = pick.text; target = true; }
    else if (!free && (pick = choice((s, t) => s.includes('[data-card=') && /^翻修/.test(t)))) free = true;
    else if (!turnedDown && p.day === 2 && (pick = choice((s, t) => s.includes('[data-dir=') && /^向下/.test(t)))) turnedDown = true;
    else if (!paid && (pick = choice(s => s.includes('[data-act="build"]')))) {
      trace.paid = { day: p.day, title: p.title };
      paid = true;
    }
    else pick = choice(s => s.includes('[data-dir=')) ?? choice(s => s.includes('[data-act="skip"]')) ?? choice(s => s.includes('[data-supply=""]')) ?? choice(s => s.includes('[data-roll="1"]')) ?? choice(s => /\[data-act="(leave|no|news)"\]/.test(s));
    assert.ok(pick, JSON.stringify(p));
    await tap(pick.selector);
  }
  assert.ok(trace.result, 'must reach normal settlement');
  assert.ok(target && turnedDown && paid, 'required gameplay choices missing');
  assert.equal(trace.paid.day, 12);
  const table = '#choice > details:has(> ul)';
  const summary = `${table} > summary`;
  await b.waitFor(selector => document.querySelectorAll(selector).length === 1, [summary]);
  assert.equal(await b.read(selector => document.querySelector(selector).open, table), false);
  await tap(summary);
  trace.table = await b.read(selector => {
    const e = document.querySelector(selector);
    return { open: e.open, summary: e.querySelector('summary').innerText, rows: [...e.querySelectorAll('li')].map(row => row.innerText) };
  }, table);
  await b.read(selector => { document.querySelector(selector).scrollIntoView({ block: 'center', behavior: 'instant' }); }, table);
  await b.screenshot(join(out, '03-payback.png'));
  assert.equal(trace.table.open, true);
  assert.equal(trace.table.summary, '升级后的租金与付费回本（2 间店：付费 1 步，0 步回本；免费翻修 1 步；2 间升级后没被踩到）');
  assert.deepEqual(trace.table.rows, [
    '晨光街小店（免费翻修 升到 2 级，第 1 天）：这一步没花钱；被踩 0 次，没收到租金',
    '月色街茶铺（花 10,000 升到 2 级，第 12 天）：实收 0 次 / 0 — 这一步之后 0 次踩到 — 账面回本没兑现（本局这间店一共被踩 1 次，这次升级之后 0 次）',
  ]);
  assert.deepEqual(b.errors, []);
  console.log(`PASS ${trace.taps.length} touches: ${trace.table.summary}\n${trace.table.rows.join('\n')}`);
} catch (e) {
  trace.failure = String(e);
  await b.screenshot(join(out, 'failure.png')).catch(() => {});
  throw e;
} finally {
  writeFileSync(join(out, 'payback.json'), JSON.stringify(trace, null, 2) + '\n');
  await b.close();
}
