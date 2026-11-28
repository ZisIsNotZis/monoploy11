// Post-study regression, not open play. Uses only controls and visible DOM on local static pages.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [baseline, candidate, out] = process.argv.slice(2);
for (const origin of [baseline, candidate]) assert.match(origin ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
assert(out, 'Provide a new output directory');
fs.mkdirSync(out);

async function check(browser, origin, name, width, height, isMobile) {
  const fixed = name === 'candidate';
  const context = await browser.newContext({viewport:{width,height}, isMobile, hasTouch:isMobile});
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const id = `${out}/${name}-${width}`;
  const result = {origin,width,height,isMobile, actions:[], errors:[]};
  page.on('pageerror', e => result.errors.push(String(e)));
  const button = name => page.getByRole('button', {name, exact:typeof name === 'string'});
  const target = name => page.locator('[data-pick-plot]').filter({hasText:name});
  const move = /^(掷骰|出发)\s*·/;
  async function act(control, label) {
    console.log(name, width, label);
    await (isMobile ? control.tap() : control.click());
    result.actions.push(label);
  }
  const b = (name, label) => act(button(name), label ?? String(name));
  const choice = page.locator('#choice');
  const full = () => page.locator('body').innerText();
  const snapshot = async (key, locator) => {
    const text = await locator.innerText();
    result[key] = text;
    await page.screenshot({path:`${id}-${key}.png`});
    return text;
  };
  try {
    assert.equal((await page.goto(`${origin}/`)).status(),200);
    await act(page.getByText('机会买家', {exact:true}), 'visible starter: 机会买家');
    await b('开一局街角生意');
    await b(/^定步/); await b(/^1 步/); await b(move); await b('买下');
    const hand = await button(/^停业 整条街/).innerText();
    result.closeHand = hand;
    if (fixed) assert.match(hand, /点开比各街租金/);
    await b(/^停业 整条街/);
    const close = await snapshot('D2-close', choice);
    assert.match(close, /晚风街.*对手2间.*16,000→0/);
    if (fixed) {
      assert.match(close, /各店租金合计：现价→用卡后 · 点地图选街/);
      assert.doesNotMatch(close, /每次|对你最值/);
      const cancel = button('取消');
      result.cancelD2 = await cancel.evaluate(el => {
        const b = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(b.x + b.width/2,b.y + b.height/2));
      });
      assert.equal(result.cancelD2, true);
    } else assert.match(close, /每次踩到的租.*对你最值 \+16,000/);
    result.windShops = await target(/晚风街小店|晚风街茶铺/).allInnerTexts();
    assert.equal(result.windShops.length, 2);
    for (const shop of result.windShops) assert.match(shop, /租 8,000/);
    await b('取消'); await b(move);
    result.d2Forecast = await button(/^向右/).innerText();
    assert.match(result.d2Forecast, /3 步后.*租 8,000.*4 步后.*租 8,000/s);
    await b(/^向下/); await b(move); await b(/^向右/);
    await button(/^找机会接盘/).waitFor({state:'visible'});
    const packs = await snapshot('D4-supply', choice);
    if (fixed) {
      assert.match(packs, /晨光街各店租金合计：你\+5,600/);
      assert.match(packs, /晚风街各店租金合计：对手−8,000/);
      assert.doesNotMatch(packs, /每次/);
    } else assert.match(packs, /每次\+8,000（对手每次少收8,000）·晚风街/);
    await b(/^找机会接盘/); await b(/^定步/); await b(/^2 步/); await b(move); await b(/^向上/); await b('买下');
    await b(move); await b(/^向右/); await b(/^停业 整条街/);
    await act(target('东巷小店'), 'D6 target: 东巷小店');
    await b(move);
    const safe = await button(/^向下/).innerText();
    assert.match(safe, /东巷茶铺：街角店主 · 停业 · 不付租/);
    result.safeLanding = safe;
    await b(/^向下/); await b(/^把生意做大/); await b(/^翻修/);
    await act(target('街心书屋'), 'D7 target: 街心书屋');
    result.warmHand = await button(/^旺季 整条街/).innerText();
    if (fixed) assert.match(result.warmHand, /点开比各街租金/);
    await b(/^旺季 整条街/);
    const warm = await snapshot('D7-warm', choice);
    if (fixed) {
      assert.match(warm, /各店租金合计/);
      assert.match(warm, /书屋.*9,600→19,200/);
      assert.doesNotMatch(warm, /每次/);
    }
    await b('取消');
    result.log = await page.locator('#log li').allTextContents();
    assert(result.log.some(line => /D6 机会买家 使用 停业 → 东巷/.test(line)));
    assert.deepEqual(result.errors, []);
  } catch (e) {
    result.failure = String(e);
    try {
      fs.writeFileSync(`${id}-failure.txt`, await full());
      await page.screenshot({path:`${id}-failure.png`});
    } catch {}
    throw e;
  } finally {
    fs.writeFileSync(`${id}.json`, JSON.stringify(result,null,2)+'\n');
    await context.close();
  }
  return result;
}
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROME});
  try {
    const runs = [];
    const desktop = await check(browser,baseline,'baseline',1280,800,false);
    runs.push(desktop);
    for (const [width,height,mobile] of [[360,640,true],[390,844,true],[1280,800,false]]) {
      const run = await check(browser,candidate,'candidate',width,height,mobile);
      assert.deepEqual(run.log,desktop.log, 'Expected identical D0–D7 public event logs');
      runs.push(run);
    }
    fs.writeFileSync(`${out}/comparison.json`, JSON.stringify({status:'pass',identicalPublicLogs:true, publicLogLines:desktop.log.length, runs:runs.map(({origin,width,height,isMobile,actions,errors}) => ({origin,width,height,isMobile,actions:actions.length,errors}))},null,2)+'\n');
    console.log('Verified ordinary entry, both cards, supply, cancel, map and unchanged public logs.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
