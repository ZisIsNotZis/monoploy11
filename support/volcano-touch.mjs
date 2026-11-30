// node support/volcano-touch.mjs . .tmp/volcano-touch 1120x840
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openTouchBrowser } from './touch-browser.mjs';

const root = resolve(process.argv[2] ?? '.');
const out = resolve(process.argv[3] ?? '.tmp/volcano-touch');
const [width, height] = (process.argv[4] ?? '1120x840').split('x').map(Number);
mkdirSync(out, { recursive: true });
const b = await openTouchBrowser({ root, width, height });
const report = { entry: '/', seed: 2072, viewport: { width, height }, days: {}, errors: b.errors };
const routes = { 4:['2,8'], 5:['6,4'], 6:['6,4','5,2'], 7:['5,2'], 8:['3,5'], 9:['6,4','5,2'], 10:['5,2'], 12:['3,5'], 13:['6,4'], 14:['5,2'] };
const roll = '[data-roll="1"]';
const setupSelect = (sel, val) => { const el = document.querySelector(sel); el.value = val; el.dispatchEvent(new Event('change', { bubbles: true })); };
async function ready(day, selector, team = 't1') {
  return b.waitFor((day, sel, team) => {
    const visible = e => e.getClientRects().length && !e.disabled;
    return document.querySelector('#system .pill')?.textContent === `第 ${day} 天` &&
      document.querySelector('.player.cur .team')?.textContent === team &&
      (!sel || [...document.querySelectorAll(sel)].some(visible));
  }, [day,selector,team], 30000);
}
function frame(day) {
  return b.read(day => ({
    pill: document.querySelector('.volcano-pill')?.innerText ?? null,
    visible: (() => {
      const pill = document.querySelector('.volcano-pill');
      const r = pill?.getBoundingClientRect();
      return !!r && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth &&
        pill.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    })(),
    highlighted: !!document.querySelector('[data-plot="plot_b1"].volcano-closed'),
    plot: document.querySelector('[data-plot="plot_b1"]').title,
    marker: document.querySelector('[data-plot="plot_b1"] .mark.stop')?.getAttribute('aria-label') ?? null,
    position: document.querySelector('[data-cell]:has([data-player="p1"])')?.dataset.cell,
    balances: [...document.querySelectorAll('.player .pmeta')].map(e=>e.innerText.match(/^现 \S+ 存 \S+/)?.[0]),
    logs: [...document.querySelectorAll('#log li')].map(e=>e.innerText).filter(x=>x.startsWith(`D${day} `)),
  }), day);
}
async function snapshot(file, bill) {
  if (bill) await b.read(bill => {
    const row = [...document.querySelectorAll('#log li')].find(e=>e.textContent.includes(bill));
    const log = document.querySelector('#log');
    if (row) log.scrollTop += row.getBoundingClientRect().top - log.getBoundingClientRect().top;
  },bill);
  await b.screenshot(join(out,file));
  if (bill) await b.read(() => { const el = document.querySelector('#log'); el.scrollTop = el.scrollHeight; });
}

try {
  await b.navigate('/');
  await b.waitFor(() => document.querySelectorAll('.setup-player').length === 4);
  await b.tap('.advanced-setup summary');
  await b.read(setupSelect, '#count', '2');
  await b.waitFor(() => document.querySelectorAll('.setup-player').length === 2);
  await b.read(setupSelect, '#map', 'volcano');
  await b.read(setupSelect, '.setup-player:nth-child(1) .char', 'char:sunxiaomei');
  await b.read(setupSelect, '.setup-player:nth-child(2) .char', 'char:atubo');
  report.setup = await b.read(() => {
    document.querySelector('#seed').value = '2072';
    return { map: document.querySelector('#map').value, seed: document.querySelector('#seed').valueAsNumber,
      testCards: document.querySelector('#testcards').checked, seats: [...document.querySelectorAll('.setup-player')].map(r=>[r.querySelector('.char').value,r.querySelector('.ctrl').value]) };
  });
  assert.deepEqual(report.setup, {map:'volcano',seed:2072,testCards:false,seats:[['char:sunxiaomei','human'],['char:atubo','ai']]});
  await b.tap('#start');
  for (const day of [1,...Array.from({length:15},(_, i)=>4+i)]) {
    await ready(day,roll);
    const d = report.days[day] = { before: await frame(day), taps: [] };
    if ([12,16,17].includes(day)) await snapshot(`day-${day}-first.png`);
    d.taps.push(await b.tap(roll));
    const tap = async sel => {
      await ready(day,sel);
      // A transient character bubble can cover a route control; wait for it naturally.
      for (let i = 0;; i++) {
        try { d.taps.push(await b.tap(sel)); return; }
        catch (error) {
          if (i === 20 || !String(error).includes('Touch blocked')) throw error;
          await new Promise(resolve => setTimeout(resolve,100));
        }
      }
    };
    for (const route of routes[day] ?? []) await tap(`[data-dir-cell="${route}"]`);
    if ([4,7,10,14].includes(day)) await tap('#choice [data-act="leave"]');
    if (day===14) await tap('#choice [data-act="leave"]');
    if ([11,14].includes(day)) await tap('#choice [data-act="buy"]');
    const expected = ({12:['4,5','支付租金 0（西北商会 · 火山停业，第 17 天恢复）'],16:['3,5','支付租金 0（西北商会 · 火山停业，第 17 天恢复）'],17:['4,5','支付租金 6600（西北商会 · 恢复收租）']})[day];
    if (expected) {
      await b.waitFor((day,bill) => [...document.querySelectorAll('#log li')].some(e=>e.textContent.startsWith(`D${day} 孙小美 向 阿土伯 ${bill}`)),[day,expected[1]],20000);
      d.after = await frame(day);
      assert.equal(d.after.position,expected[0]);
      if (day===12 || day===16) {
        assert.equal(d.before.pill,'西北商会停业免租 · 第 17 天恢复');
        assert.equal(d.before.marker,'火山停业免租 · 第 17 天恢复');
        assert.equal(d.before.highlighted,true);
        assert.match(d.before.plot,/火山停业免租 · 第 17 天恢复/);
        if (day === 12) {
          assert.ok(d.after.logs.some(x=>x.includes('孙小美 在金钱格获得 13000')));
          assert.equal(d.before.balances[0],'现 89k 存 100k');
          assert.equal(d.after.balances[0],'现 102k 存 100k');
        } else assert.equal(d.before.balances[0],d.after.balances[0]);
      } else {
        assert.equal(d.before.pill,'西北商会 · 火山停业已解除');
        assert.equal(d.before.marker,null);
        assert.equal(d.before.balances[0],'现 110k 存 100k');
        assert.equal(d.after.balances[0],'现 103k 存 100k');
      }
      assert.equal(d.before.visible,true);
      await snapshot(`day-${day}.png`,`D${day} 孙小美 向 阿土伯 ${expected[1]}`);
    }
    if (day===12) assert.ok(d.before.logs.some(x=>x.includes('西北商会 第 12–16 天停业，不收租；第 17 天恢复')));
    if (day===17) assert.ok(d.before.logs.some(x=>x.includes('西北商会 火山停业解除（第 17 天）')));
    if (day===18) {
      assert.equal(d.before.pill,null);
      assert.equal(d.before.highlighted,false);
      assert.equal(d.before.marker,null);
      await ready(day,null,'t2');
      d.after = await frame(day);
      assert.ok(d.after.logs.some(x=>x.startsWith('D18 孙小美 掷出 3 点')));
      assert.equal(d.after.position,'6,6');
      assert.equal(d.before.balances[0],d.after.balances[0]);
      assert.ok(!d.after.logs.some(x=>x.startsWith('D18 孙小美 向 阿土伯 支付租金')));
      await snapshot('day-18.png');
    }
    console.log('PASS day',day,d.after?.position ?? '',d.after?.balances ?? '');
  }
  assert.deepEqual(b.errors,[]);
} finally {
  writeFileSync(join(out,'browser.json'), JSON.stringify(report,null,2)+'\n');
  await b.close();
}
