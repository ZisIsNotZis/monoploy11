// node replay.mjs CHECKOUT OUTPUT baseline|season
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = resolve(process.argv[2] ?? '.');
const out = resolve(process.argv[3] ?? '.tmp/season-replay');
const fixed = process.argv[4] === 'season';
const width = 1120, height = 840;
const { openTouchBrowser } = await import(pathToFileURL(join(root, 'support/touch-browser.mjs')));
mkdirSync(out,{recursive:true});
const chars = ['sunxiaomei','atubo','tangtang','wumi'];
const seed = 41;
const report = { entry: '/', seed, width, height, fixed, actions: [] };
const b = await openTouchBrowser({root,width,height});
const plan = [[1,'roll','6,12'], [2,'roll','6,12','5,9'], [3,'roll','5,9','2,8','leave'],
  [4,'roll','2,4','buy','buy'], [5,'roll','leave'], [6,'roll','6,6'], [7,'roll'], [10,'roll','24,8'], [11,'roll','24,8']];
const selector = a => a === 'roll' ? '#dice [data-roll="1"]' : a.includes(',') ? `[data-dir-cell="${a}"]` : `#choice [data-act="${a}"]`;
const wait = (day, sel) => b.waitFor((day,sel) => document.querySelector('#system .pill')?.innerText === `第 ${day} 天` &&
  document.querySelector('.player.cur .team')?.innerText === 't1' && [...document.querySelectorAll(sel)].some(e=>e.getClientRects().length&&!e.disabled), [day,sel], 90000);
const state = () => b.read(() => {
  const signal = document.querySelector('#season-now');
  const r = signal?.getBoundingClientRect();
  const inView = r && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
    signal.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  return { system: document.querySelector('#system').innerText, signal: signal?.innerText ?? null, signalInView: Boolean(inView),
    cash: document.querySelector('#players .player .pmeta')?.innerText,
    plot: document.querySelector('[data-plot="plot_b2"]')?.title,
    location: document.querySelector('[data-cell]:has([data-player="p1"])')?.dataset.cell,
    options: [...document.querySelectorAll('[data-dir-cell]')].map(e=>e.dataset.dirCell).sort(),
    log: document.querySelector('#log').innerText.split('\n') };
});
try {
  await b.navigate('/');
  await b.waitFor(() => document.querySelectorAll('.setup-player').length === 4);
  await b.tap('.advanced-setup summary');
  report.menu = await b.read(() => ({ default: document.querySelector('#map').value,
    options: [...document.querySelectorAll('#map option')].map(e=>[e.value,e.innerText]),
    guide: document.querySelector('#mapGuide').innerText }));
  assert.equal(report.menu.default,'grand-hotel');
  assert.equal(report.menu.options.length,12);
  report.setup = await b.read((chars, seed) => {
    const set = (sel,v) => { sel.value = v; sel.dispatchEvent(new Event('change',{bubbles:true})); };
    const map = document.querySelector('#map');
    set(map,'season');
    document.querySelector('#seed').value = seed;
    [...document.querySelectorAll('.setup-player')].forEach((r,i)=>set(r.querySelector('.char'),`char:${chars[i]}`));
    return { map:map.value, rules:document.querySelector('#season-rule:not([hidden])')?.innerText ?? null,
      testCards:document.querySelector('#testcards').checked,
      seats:[...document.querySelectorAll('.setup-player')].map(r=>r.querySelector('.ctrl').value) };
  },chars,seed);
  assert.deepEqual(report.setup.seats,['human','ai','ai','ai']);
  assert.equal(report.setup.testCards,false);
  assert.equal(report.setup.map,'season');
  if(fixed) assert.match(report.setup.rules,/第 11、21、31、41…天换季/);
  else assert.equal(report.setup.rules,null);
  await b.screenshot(join(out,'01-menu.png'));
  await b.tap('#start');
  for(const [day,...actions] of plan) for(const [index,action] of actions.entries()) {
    const sel=selector(action);
    await wait(day,sel);
    if(index===0 && [1,10,11].includes(day)) {
      const before = report[`day${day}`] = await state();
      if(day===1) assert.ok(before.log.some(t=>t.includes('地图 锦绘时代')));
      if(fixed) {
        const rents = day===11 ? '1.15' : '1', shops = day===11 ? '0.9' : '1', next = day===11 ? '21' : '11';
        assert.equal(before.signal,`锦绘时代 · 常规租金 ×${rents} · 买卡 ×${shops} · 第 ${next} 天换季`);
        assert.ok(before.signalInView,'Current season must be visible before roll');
      } else assert.equal(before.signal,null);
      if(day===11) await b.screenshot(join(out,'02-before-roll.png'));
    }
    if(day===11 && index===1) {
      report.fork=await state();
      assert.deepEqual(report.fork.options,['23,9','24,10','24,8']);
      assert.equal(report.fork.signal,report.day11.signal);
      if(fixed) assert.ok(report.fork.signalInView,'Current season must remain visible at the fork');
      await b.screenshot(join(out,'03-fork.png'));
    }
    await b.waitFor(()=>!document.querySelector('.speech-bubble'));
    const tap = await b.tap(sel);
    report.actions.push({day,action,tap});
    console.log(day,action);
  }
  const receipt=await b.waitFor(()=>{
    const messages=document.querySelector('#log').innerText.split('\n');
    return messages.slice(messages.findLastIndex(t=>t.includes('第 11 天 · 孙小美'))).find(t=>t.includes('孙小美 向 糖糖 支付租金 22080'));
  });
  report.receipt=receipt;
  report.after=await state();
  assert.equal(report.after.location,'23,5');
  assert.match(report.day11.cash,/^现 70k /);
  assert.match(report.after.cash,/^现 48k /);
  await b.read(receipt=>[...document.querySelectorAll('#log li')].find(row=>row.innerText===receipt)?.scrollIntoView({block:'nearest'}),receipt);
  await b.screenshot(join(out,'04-paid.png'));
  assert.deepEqual(b.errors,[]);
  console.log('PASS', receipt, report.day11.cash, '→', report.after.cash);
} catch(e) {
  console.error(await state());
  throw e;
} finally {
  report.errors=b.errors;
  writeFileSync(join(out,'browser.json'),JSON.stringify(report,null,2)+'\n');
  await b.close();
}
