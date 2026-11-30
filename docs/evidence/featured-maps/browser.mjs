import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const root = resolve(process.argv[2] ?? '.');
const { openTouchBrowser } = await import(pathToFileURL(resolve(root, 'support/touch-browser.mjs')));
const chars = ['sunxiaomei', 'atubo', 'tangtang', 'wumi'];
const replay = fileURLToPath(new URL('./replay.mjs', import.meta.url));
const route = JSON.parse(execFileSync(process.execPath, [replay, root], { env: { ...process.env, SHOP_ROUTE: '1' }, encoding: 'utf8' }));
const out = resolve(process.argv[3] ?? '.tmp/featured-map-replay');
mkdirSync(out, { recursive: true });
const setup = async (b, id, shoot = false) => {
  await b.navigate('/');
  await b.waitFor(() => document.querySelectorAll('.setup-player').length === 4);
  await b.tap('.advanced-setup summary');
  const facts = await b.read(() => {
    const sel = document.querySelector('#map');
    return { default: sel.value, groups: [...sel.querySelectorAll('optgroup')].map(g => [g.label, [...g.children].map(c => c.value)]), guide: document.querySelector('#mapGuide').textContent.trim() };
  });
  assert.equal(facts.default, 'grand-hotel');
  assert.deepEqual(facts.groups[0][1], ['night', 'music']);
  assert.equal(new Set(facts.groups.flatMap(g => g[1])).size, 12);
  if (shoot) {
    await b.read(() => document.querySelector('#mapGuide').scrollIntoView({block:'start'}));
    await b.screenshot(`${out}/advanced-setup.png`);
  }
  await b.read((id, chars) => {
    function set(sel, val) { sel.value = val; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    set(document.querySelector('#map'), id);
    set(document.querySelector('#dayLimit'), '8');
    document.querySelectorAll('.setup-player').forEach((row, i) => {
      set(row.querySelector('.char'), `char:${chars[i]}`);
      set(row.querySelector('.ctrl'), 'human');
    });
  }, id, chars);
  await b.tap('#start');
  facts.intro = await b.waitFor(id => {
    if (!document.querySelector('#setup').hidden) return null;
    const log = document.querySelector('#log').innerText;
    const name = id === 'night' ? '不夜天' : '音乐之都';
    const intro = id === 'night' ? '偶数天宵禁' : '第 4、8、12…天是强拍日';
    return log.includes(`地图 ${name}`) && log.includes(intro) ? log : null;
  }, [id]);
  return facts;
};
const b = await openTouchBrowser({ root, width: 1120, height: 840 });
let last;
try {
  const music = await setup(b, 'music');
  const night = await setup(b, 'night', true);
  let displayed;
  for (const [i, p] of route.entries()) {
    last = {i, ...p};
    const sel = p.type === 'action' ? '[data-roll="1"]' : p.type === 'direction' ? `[data-dir-cell="${p.answer}"]` : p.type === 'buy' || p.type === 'build' ? `[data-act="${p.type}"]` : p.type === 'magic' ? `[data-magic="${p.answer.id}"]` : p.type === 'chooseBig' ? `[data-big="${p.answer}"]` : p.type === 'shop' && p.answer?.action === 'buy' ? `[data-shop="${p.answer.index}"]` : ['bank','lottery','stock'].includes(p.type) ? '[data-act="leave"]' : '[data-act="skip"]';
    await b.waitFor((sel, team) => document.querySelector('.player.cur .team')?.textContent === team && [...document.querySelectorAll(sel)].some(e => e.getClientRects().length && !e.disabled), [sel, `t${p.who.slice(1)}`]);
    if (p.type === 'shop' && p.answer?.action === 'buy') {
      displayed = await b.read(s => +document.querySelector(`${s} .shop-price`).textContent, sel);
      await b.read(() => document.querySelector('#choice').scrollIntoView({block:'nearest'}));
      await b.screenshot(`${out}/night-shop-quote.png`);
    }
    // DOM click chooses exactly the same public control as a pointer, without silent viewport-dependent overlap.
    await b.read(s => document.querySelector(s).click(), sel);
    console.log(i, p.day, p.who, p.type);
    await sleep(120);
  }
  const receipt = await b.waitFor(() => [...document.querySelectorAll('#log li')].map(li => li.textContent).find(line => /阿土伯 花 \d+ 买到 地雷卡/.test(line)));
  const charged = Number(receipt.match(/花 (\d+) /)[1]);
  assert.deepEqual({ displayed, charged }, { displayed: 3450, charged: 3450 });
  await b.read(line => [...document.querySelectorAll('#log li')].find(li => li.textContent === line)?.scrollIntoView({ block: 'nearest' }), receipt);
  await b.screenshot(`${out}/night-shop-receipt.png`);
  assert.deepEqual(b.errors, []);
  writeFileSync(`${out}/browser-output.json`, JSON.stringify({ music, night, receipt, displayed, charged, actions: route.length, errors: b.errors }, null, 2) + '\n');
  console.log('Browser Night shop quote matched receipt:', displayed, receipt);
} catch (e) {
  console.error(e, last, await b.read(() => ({ setup: document.querySelector('#setup').hidden, system: document.querySelector('#system').innerText, choice: document.querySelector('#choice').innerText, log: document.querySelector('#log').innerText.slice(0, 500) })));
  process.exitCode = 1;
} finally { await b.close(); }
