// node support/festival-touch.mjs . .tmp/festival-touch 1120x840
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openTouchBrowser } from './touch-browser.mjs';

const root = resolve(process.argv[2] ?? '.');
const out = resolve(process.argv[3] ?? '.tmp/festival-touch');
const [width, height] = (process.argv[4] ?? '1120x840').split('x').map(Number);
mkdirSync(out, { recursive: true });
process.env.TMPDIR = out; // The shared helper removes its browser profile in finally.
const b = await openTouchBrowser({ root, width, height });
const report = { entry: '/', seed: 590, viewport: { width, height }, branches: {}, errors: b.errors };
const roll = '[data-roll="1"]';
function waitTurn(day, team, selector) {
  return b.waitFor((day,team,sel) => document.querySelector('#system .pill')?.textContent === `第 ${day} 天` &&
    document.querySelector('.player.cur .team')?.textContent === team && (!sel || [...document.querySelectorAll(sel)].some(e => !e.disabled && e.getClientRects().length)), [day, team, selector], 60000);
}
function frame() {
  return b.read(() => ({
    zone: document.querySelector('.festival-pill')?.innerText,
    zones: document.querySelectorAll('.zone').length,
    bonusPlots: [...document.querySelectorAll('[data-plot]:has(.festival-rent-mark)')].map(e => [e.dataset.plot,e.title]),
    location: document.querySelector('[data-cell]:has([data-player="p1"])')?.dataset.cell,
    cash: document.querySelector('#players .player .pmeta')?.innerText,
    log: document.querySelector('#log').innerText,
  }));
}
try {
  for (const [branch, destination, cash, finish] of [['pay','21,5','84k','22,5'], ['avoid','20,6','100k','20,7']]) {
    const record = report.branches[branch] = { taps: [] };
    const tap = async selector => record.taps.push(await b.tap(selector));
    await b.navigate('/');
    await b.waitFor(() => document.querySelectorAll('.setup-player').length === 4);
    await tap('.advanced-setup summary');
    record.setup = await b.read(() => {
      const set = (sel, val) => { sel.value = val; sel.dispatchEvent(new Event('change', { bubbles: true })); };
      set(document.querySelector('#map'), 'festival');
      document.querySelector('#seed').value = '590';
      [...document.querySelectorAll('.setup-player')].forEach((row,i) => set(row.querySelector('.char'), `char:${['sunxiaomei','atubo','tangtang','wumi'][i]}`));
      return { testCards: document.querySelector('#testcards').checked, seed: document.querySelector('#seed').valueAsNumber,
        map: document.querySelector('#map').value, seats: [...document.querySelectorAll('.setup-player')].map(row => [row.querySelector('.char').value, row.querySelector('.ctrl').value]) };
    });
    assert.equal(record.setup.testCards, false);
    assert.equal(record.setup.map, 'festival');
    assert.deepEqual(record.setup.seats.map(x=>x[1]), ['human','ai','ai','ai']);
    await tap('#start');
    await waitTurn(1, 't1', roll);
    record.day1 = await frame();
    assert.equal(record.day1.zone, '狂欢区：西北区 · 租金 ×2');
    assert.equal(record.day1.zones, 1);
    assert.deepEqual(record.day1.bonusPlots, []);
    await tap(roll);
    await waitTurn(2, 't1', roll);
    await tap(roll);
    const target = `#choice [data-dir="${destination}"]`;
    await waitTurn(2, 't1', target);
    record.fork = await frame();
    record.fork.choices = await b.read(() => [...document.querySelectorAll('#choice [data-dir]')].map(e => [e.dataset.dir,e.innerText]));
    assert.equal(record.fork.location, '20,5');
    assert.equal(record.fork.zone, '狂欢区：东北区 · 租金 ×2');
    assert.equal(record.fork.zones, 1);
    assert.deepEqual(record.fork.bonusPlots.map(([id]) => id), ['plot_b2']);
    assert.deepEqual(record.fork.choices.map(([id])=>id), ['21,5','20,6']);
    assert.match(record.fork.choices[0][1], /向右\n东北饭店：付 16,000 · 狂欢区 ×2 · 另停留 2 回合/);
    assert.match(record.fork.choices[1][1], /向下\n停下不用付地产租金/);
    record.fork.inView = await b.read(() => {
      const visible = e => {
        const r = e.getBoundingClientRect();
        return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth &&
          e.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
      };
      return { options: [...document.querySelectorAll('#choice [data-dir]')].map(visible),
        badge: visible(document.querySelector('[data-plot="plot_b2"] .festival-rent-mark')) };
    });
    if (branch === 'pay') await b.screenshot(join(out,'01-fork.png'));
    assert.deepEqual(record.fork.inView, { options: [true, true], badge: true });
    await tap(target);
    await waitTurn(2, 't2');
    record.after = await frame();
    assert.equal(record.after.location, finish);
    assert.ok(record.after.cash.startsWith(`现 ${cash} `), record.after.cash);
    if (branch === 'pay') assert.match(record.after.log,/孙小美 向 阿土伯 支付租金 16000（东北饭店 · 狂欢区租金翻倍）/);
    else assert.doesNotMatch(record.after.log,/孙小美 向 阿土伯 支付租金/);
    await b.read(() => { const log = document.querySelector('#log'); log.scrollTop = log.scrollHeight; });
    await b.screenshot(join(out, branch === 'pay' ? '02-paid.png' : '03-avoided.png'));
    console.log('PASS', branch, record.after.cash);
  }
  assert.equal(b.errors.length, 0);
} finally {
  writeFileSync(join(out,'browser.json'), JSON.stringify(report,null,2)+'\n');
  await b.close();
}
