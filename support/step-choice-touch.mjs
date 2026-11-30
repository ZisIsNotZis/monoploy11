// From checkout: node support/step-choice-touch.mjs . .tmp/step-choice-check
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { openTouchBrowser } from './touch-browser.mjs';

const root = resolve(process.argv[2] ?? '.');
const out = resolve(process.argv[3] ?? '.tmp/step-choice-check');
mkdirSync(out, { recursive: true });
const [width, height] = (process.argv[4] ?? '360x640').split('x').map(Number);
const b = await openTouchBrowser({ root, width, height });
const trace = { entry: '/', viewport: { width, height }, branch: {}, errors: b.errors };
let record;
const card = '#cards button[data-card]';
const enabled = selector => b.waitFor(s => [...document.querySelectorAll(s)].some(e => e.getClientRects().length && !e.disabled), [selector]);
async function tap(selector) {
  await enabled(selector);
  record.taps.push(await b.tap(selector));
}
function snapshot() {
  return b.read(() => ({
    heading: document.querySelector('#insight .turn-heading')?.innerText ?? '',
    log: document.querySelector('#log').innerText,
    shop: document.querySelector('[data-plot="3,1"]').innerText,
    tea: document.querySelector('[data-plot="4,1"]').innerText,
  }));
}
async function openStep() {
  const index = await b.waitFor(() => [...document.querySelectorAll('#cards button[data-card]')]
    .find(e => !e.disabled && e.getClientRects().length && e.querySelector('b')?.textContent === '定步')?.dataset.card);
  await tap(`${card}[data-card="${index}"]`);
  await enabled('#choice [data-step-cancel]');
  return index;
}
try {
  for (const branch of ['buy', 'roll']) {
    record = trace.branch[branch] = { taps: [] };
    await b.navigate('/');
    await tap('[name="sliceStyle"][value="take"]');
    record.setup = await b.read(() => ({ seed: +document.querySelector('#seed').value,
      opening: document.querySelector('[name="sliceOpening"]:checked').value }));
    assert.deepEqual(record.setup, { seed: 1, opening: 'contested' });
    await tap('#startSlice');
    const index = await openStep();
    record.preview = await b.read(() => {
      const back = document.querySelector('#choice [data-step-cancel]');
      const steps = [...document.querySelectorAll('#choice [data-dice-choice]')];
      const inView = e => {
        const r = e.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight && e.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
      };
      return { options: steps.map(e => e.innerText), backVisible: inView(back), firstVisible: inView(steps[0]) };
    });
    assert.ok(record.preview.backVisible && record.preview.firstVisible, 'exit and first step must be in initial mobile view');
    assert.equal(record.preview.options.length, 6);
    assert.match(record.preview.options[0], /晨光街茶铺：可买 8,000；买下后，原有店单次租金 2,000 → 2,800/);
    assert.equal(record.preview.options.filter(s => s.includes('2,000 → 2,800')).length, 1);
    if (branch === 'buy') {
      await b.screenshot(join(out, '01-preview.png'));
      await tap('#choice [data-dice-choice="1"]');
      await tap('#dice [data-roll="1"]');
      await enabled('#choice [data-act="buy"]');
      record.quote = await b.read(() => document.querySelector('#choice').innerText);
      assert.match(record.quote, /售价 8,000 · 买完剩 37,000/);
      await tap('#choice [data-act="buy"]');
      await b.waitFor(() => document.querySelector('#log').innerText.includes('机会买家 买下 晨光街茶铺（支付 8000）'));
      record.after = await snapshot();
      assert.match(record.after.log, /定步生效：本回合走 1 步/);
      assert.match(record.after.tea, /机会买家/);
      assert.match(record.after.shop, /租 2,800/);
      await b.screenshot(join(out, '02-bought.png'));
      await b.waitFor(() => {
        const heading = document.querySelector('#insight .turn-heading')?.innerText ?? '';
        return heading.includes('轮到你了') && heading.includes('第 2 / 16 天');
      });
      record.followUp = await b.read(() => {
        const summary = document.querySelector('#insight > details > summary');
        const receipt = summary.parentElement;
        const panel = receipt.parentElement;
        panel.scrollTop = panel.scrollHeight;
        const r = summary.getBoundingClientRect();
        return { shown: receipt.clientHeight > 0 && summary.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)),
          receipt: summary.innerText, closed: document.querySelector('.closed-shops')?.innerText };
      });
      assert.ok(record.followUp.shown, 'last turn receipt must be physically visible after scrolling');
      assert.match(record.followUp.receipt, /资金 -8,000 · 资产 \+0/);
      assert.match(record.followUp.closed, /晨光/);
      await b.screenshot(join(out, '05-day2-receipt.png'));
    } else {
      record.bottom = await b.read(() => {
        const panel = document.querySelector('#choice');
        panel.scrollTop = panel.scrollHeight;
        const reachable = selector => {
          const e = panel.querySelector(selector), r = e.getBoundingClientRect();
          return e.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
        };
        return { scrolled: panel.scrollTop > 0, lastStep: reachable('[data-dice-choice="6"]'), cancel: reachable('[data-step-cancel]') };
      });
      assert.deepEqual(record.bottom, { scrolled: true, lastStep: true, cancel: true });
      await b.screenshot(join(out, '04-scrolled.png'));
      await tap('#choice [data-step-cancel]');
      await enabled(`${card}[data-card="${index}"]`);
      record.afterCancel = await b.read(() => ({
        card: [...document.querySelectorAll('#cards button')].find(e => e.innerText.startsWith('定步'))?.innerText,
        dice: document.querySelector('#dice [data-roll="1"]')?.innerText,
        log: document.querySelector('#log').innerText,
      }));
      assert.match(record.afterCancel.card, /定步/);
      assert.match(record.afterCancel.dice, /掷骰/);
      assert.doesNotMatch(record.afterCancel.log, /使用定步/);
      await b.screenshot(join(out, '03-kept-card.png'));
      await tap('#dice [data-roll="1"]');
      await enabled('#choice [data-act="buy"]');
      record.quote = await b.read(() => document.querySelector('#choice').innerText);
      assert.match(record.quote, /售价 8,000 · 买完剩 37,000/);
      record.after = await snapshot();
      assert.match(record.after.log, /机会买家 掷出 1 点/);
      assert.doesNotMatch(record.after.log, /定步生效|机会买家 买下 晨光街茶铺/);
      assert.match(record.after.tea, /无主/);
      assert.match(record.after.shop, /租 2,000/);
      await tap('#choice [data-act="skip"]');
      await b.waitFor(() => document.querySelector('#log').innerText.includes('第 1 天 · 街角店主 的回合'));
      record.afterSkip = await snapshot();
      assert.doesNotMatch(record.afterSkip.log, /机会买家 买下 晨光街茶铺/);
    }
  }
  assert.deepEqual(b.errors, []);
  console.log('PASS: ordinary mobile entry, preview, fixed 1 + purchase vs cancel + natural 1 + skip');
} finally {
  writeFileSync(join(out, 'choices.json'), JSON.stringify(trace, null, 2) + '\n');
  await b.close();
}
