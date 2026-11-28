// Ordinary static entry only; immutable fixtures are the default opening and visible choices.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [origin, out, mode = 'candidate'] = process.argv.slice(2);
assert.match(origin ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
assert(out, 'Pass an unused output directory');
fs.mkdirSync(out);

async function run(browser, width, height, touch) {
  const ctx = await browser.newContext({viewport:{width,height}, isMobile: touch, hasTouch: touch});
  await ctx.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort());
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const choice = page.locator('#choice');
  const button = name => page.getByRole('button', {name, exact: typeof name === 'string'});
  const act = async target => touch ? target.tap() : target.click();
  const b = name => act(button(name));
  const move = /^(掷骰|出发)\s*·/;
  const shop = page.locator('#board [data-plot]').filter({hasText:'灯火街茶铺'});
  const highlighted = page.locator('#board [data-pick-plot]').filter({hasText:'灯火街茶铺'});
  const log = () => page.locator('#log li').allTextContents();
  const visibleState = async () => ({ players: await page.locator('#players').innerText(), shop: await shop.innerText(), log: await log() });
  const hand = () => page.locator('#cards button').allInnerTexts();
  const shot = stage => page.screenshot({path:`${out}/${width}-${stage}.png`});
  const data = { width, height, touch, errors: [] };
  page.on('pageerror', e => data.errors.push(String(e)));
  try {
    assert.equal((await page.goto(origin + '/')).status(), 200);
    await act(page.getByText('机会买家', {exact:true}));
    await b('开一局街角生意');
    await b(/^定步/); await b(/^1 步/); await b(move); await b('买下');
    await b(/^停业 整条街/);
    await act(page.locator('#board [data-pick-plot]').filter({hasText:'晚风街小店'}));
    await b(move); await b(/^向下/);
    await button(/^收购/).and(page.locator('button:enabled')).waitFor({state:'visible'});
    data.before = await visibleState();
    data.hand = await hand();
    assert.match(await page.locator('#system').innerText(), /第 3 天/);
    assert.match(data.before.shop, /街角店主/);
    assert.match(data.before.players, /机会买家\nt1\n现 37k 存 0 · 地 3/);
    assert.match(data.before.players, /街角店主\nt2\n现 38k 存 0 · 地 3/);
    assert(data.hand.some(card => card.startsWith('收购')));
    const buyCard = () => b(/^收购/);
    await buyCard();
    assert.match(await choice.innerText(), /灯火街茶铺[\s\S]*?10,000/);
    await shot('targets');
    assert.match(await highlighted.innerText(), /约 \+1,278/);
    if (mode === 'candidate') {
      const list = button(/^灯火街茶铺 成交价 10,000 租金每局约 1,278/);
      assert.equal(await list.isVisible(), true);
      assert.equal(await highlighted.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), true, 'The originally clicked plot must be reachable even with the chooser open');
    }
    await act(highlighted);
    if (mode === 'candidate') {
      const confirm = button('确认收购');
      const cancel = button('取消');
      await confirm.waitFor({state:'visible'});
      data.quote = await choice.innerText();
      data.preview = await visibleState();
      assert.deepEqual(data.preview, data.before, 'Preview does not change visible money, shop owner or public log');
      assert.match(data.quote, /灯火街茶铺/);
      assert.match(data.quote, /成交价\s*10,000/);
      assert.match(data.quote, /预估租金\s*每局约 1,278/);
      assert.match(data.quote, /用 1 张收购卡/);
      for (const control of [confirm, cancel]) {
        assert.equal(await control.evaluate(el => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height >= 36 && r.top >= 0 && r.bottom <= innerHeight &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }), true, 'Quote controls are fully on screen and hit-testable without scrolling');
      }
      await shot('quote');
      await act(cancel);
      await button(/^收购/).and(page.locator('button:enabled')).waitFor({state:'visible'});
      data.cancelled = await visibleState();
      data.cancelledHand = await hand();
      assert.deepEqual(data.cancelled, data.before, 'Cancel keeps money, owner and public log identical');
      assert.deepEqual(data.cancelledHand, data.hand, 'Cancel preserves the original hand');
      await shot('cancel');
      await buyCard();
      await b(/^灯火街茶铺 成交价 10,000 租金每局约 1,278/);
      assert.equal(await choice.innerText(), data.quote, 'Named shop opens the same quote as the board');
      assert.deepEqual(await visibleState(), data.before);
      await act(confirm);
    }
    await button(move).waitFor({state:'visible'});
    await page.waitForFunction(() => [...document.querySelectorAll('#log li')].some(li => li.innerText.includes('使用 收购')));
    data.after = await visibleState();
    data.afterHand = await hand();
    assert.match(data.after.shop, /机会买家/);
    assert.match(data.after.players, /机会买家\nt1\n现 27k 存 0 · 地 4/);
    assert.match(data.after.players, /街角店主\nt2\n现 48k 存 0 · 地 2/);
    assert.equal(data.afterHand.filter(x => x.startsWith('收购')).length, data.hand.filter(x => x.startsWith('收购')).length - 1);
    assert.match(data.after.log.join('\n'), /机会买家 向 街角店主 支付 10000 收购 灯火街茶铺/);
    assert.equal(data.after.log.filter(l => l.includes('使用 收购')).length, 1);
    assert.deepEqual(data.errors, []);
    await shot('bought');
    console.log(`${width}×${height} ${mode}: ${JSON.stringify({before:data.before.players, after:data.after.players})}`);
    return data;
  } catch (e) {
    data.failure = String(e);
    try { fs.writeFileSync(`${out}/${width}-failure.txt`, await page.locator('body').innerText()); await shot('failure'); } catch {}
    throw e;
  } finally {
    fs.writeFileSync(`${out}/${width}.json`, JSON.stringify(data,null,2)+'\n');
    await ctx.close();
  }
}

(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROME});
  try {
    const desktop = await run(browser, 1440, 900, false);
    if (mode === 'candidate') {
      const mobile = await run(browser, 360, 640, true);
      assert.deepEqual(mobile.before.log, desktop.before.log);
      assert.deepEqual(mobile.after.log, desktop.after.log);
      console.log('Desktop click and 360×640 touch passed; same public event log.');
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
