const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const [, , origin, out, mode='map'] = process.argv;
const variant=process.env.ROUTE || 'skip-bookstore';
const branch = process.env.REPLAY_TO;
assert(!branch || ['operate','same'].includes(branch), 'REPLAY_TO must be operate or same');
assert(origin && out && ['map','text'].includes(mode), 'node replay.cjs ORIGIN OUTPUT_DIR [map|text]');
assert(['skip-bookstore','pay-d16'].includes(variant), 'ROUTE must be skip-bookstore or pay-d16');
assert(/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(origin), 'use a local ordinary static origin');
const width=Number(process.env.VIEWPORT_W || 360), height=Number(process.env.VIEWPORT_H || 640);
const plan = [null,
 [['定步',1,'翻修','晨光街小店'],[],['buy']],
 [['停业','晚风街小店'],['4,3','3,5','2,4'],['buy']],
 [[],[],['build']],
 [['找机会接盘'],['5,2','7,3'],['skip']],
 [[],['8,5'],[]],
 [['定步',6],['10,6'],['buy']],
 [['找机会接盘'],[],[]],
 [[],[],[]],
 [[],['3,5'],[]],
 [['把生意做大','翻修','晨光街茶铺','旺季','晨光街小店'],['5,5','8,5'],[]],
 [['定步',4],['10,6'],['skip']],
 [[],[],[]],
 [['穿过危险街'],[],[]],
 [['停业','街心书屋'],['3,5'],[]],
 [[],['5,5','8,5'],[]],
 [['穿过危险街'],['10,4'],[]],
];
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
const norm = s => (s || '').replace(/\s+/g,' ').trim();
// Browser-side read only. A box can be geometrically in the viewport yet occluded
// by another element or clipped by a scroll ancestor. Text ranges get tested too.
function geometry(e) {
  const rect = r=>[r.left,r.top,r.right,r.bottom].map(n=>Math.round(n*10)/10);
  const hit=(x,y)=>x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&e.contains(document.elementFromPoint(x,y));
  const r=e.getBoundingClientRect();
  const points=[];
  for(const yf of [.5,.25,.75,.12,.88]) for(const xf of [.5,.25,.75]) {
    const x=Math.round(r.left+r.width*xf),y=Math.round(r.top+r.height*yf);
    if(hit(x,y)) points.push([x,y]);
  }
  const text=[];
  const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()) {
    const n=walker.currentNode;
    if(!n.textContent.trim()) continue;
    const range=document.createRange();range.selectNodeContents(n);
    const lines=[...range.getClientRects()].filter(r=>r.width>1&&r.height>1).map(r=>({rect:rect(r),visible:[.05,.5,.95].every(f=>hit(r.left+r.width*f,r.top+r.height*.5))}));
    text.push({value:n.textContent.trim(),part:n.parentElement.className || n.parentElement.tagName,lines});
  }
  return {rect:rect(r),hit:points[0]??null,text};
}
async function main(){
  await fs.mkdir(out,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.CHROME,headless:true,args:['--no-sandbox']});
  const mobile=!branch || width<600;
  const ctx=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1,locale:'zh-CN'});
  if (branch) await ctx.route('**/*', route => new URL(route.request().url()).origin === new URL(origin).origin ? route.continue() : route.abort());
  const page=await ctx.newPage();
  const cdp=await ctx.newCDPSession(page);
  const evidence={origin,mode,viewport:[width,height],variant,actions:[],forks:[],days:[],errors:[],handoffs:[]};
  page.on('pageerror',error=>evidence.errors.push(error.message));
  let day=0;
  const shot = name => page.screenshot({path:path.join(out,name+'.png'),timeout:4000});
  const active = sel=>page.locator(sel+':visible').first();
  const enabled = sel=>active(sel+':not(:disabled)');
  page.setDefaultTimeout(5000);
  const choiceTitle = async()=>norm(await active('#choice h3').textContent().catch(()=>''));
  const wait = async (sel,ms=15000)=>{await sel.waitFor({state:'visible',timeout:ms});return sel;};
  const matching = (sel,text)=>page.locator(sel+':not(:disabled):visible').filter({hasText:text}).first();
  const roll=()=>enabled('[data-roll]');
  async function swipe(x,y,dx,dy) {
    const touch = (type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    await touch('touchStart',[{x,y}]);
    for(let i=1;i<=10;i++){
      await pause(20);
      await touch('touchMove',[{x:x+dx*i/10,y:y+dy*i/10}]);
    }
    await touch('touchEnd',[]);await pause(170);
  }
  async function tap(sel,label,scroll) {
    await wait(sel);
    let g=await sel.evaluate(geometry);
    let swipes=0;
    if(!g.hit&&scroll){
      for(;!g.hit&&swipes<5;swipes++) {
        const host=await page.locator(scroll).evaluate(e=>{const r=e.getBoundingClientRect();return {x:Math.floor((r.left+r.right)/2),y:Math.min(innerHeight,r.bottom)-20,top:Math.max(0,r.top)};});
        if(scroll==='#cards') await swipe(width-35,host.y,-Math.min(width-65,245),0);
        else if(scroll==='#setup') await swipe(width-65,height-80,0,-320);
        else {
          const distance=Math.max(30,Math.min(host.y-host.top-13,140));
          if(g.rect[3]<host.top) await swipe(host.x,host.top+15,0,distance);
          else await swipe(host.x,host.y,0,-distance);
        }
        let previous, stable=0;
        for(let i=0;i<28&&stable<4;i++) {
          await pause(30);
          g=await sel.evaluate(geometry);
          const current=g.rect.join(',');
          stable=current===previous?stable+1:0;
          previous=current;
        }
      }
    }
    assert(g.hit,`D${day} ${label} no physical hit: ${JSON.stringify(g)}`);
    const shown=norm(await sel.innerText());
    evidence.actions.push({day,label,shown,swipes,point:g.hit});
    console.log(`D${day} ${label}${swipes?' swipe='+swipes:''}`);
    if (mobile) await page.touchscreen.tap(...g.hit); else await page.mouse.click(...g.hit);
  }
  const dcode=()=>String(day).padStart(2,'0');
  const card=key=>matching('#cards [data-card]',key);
  const plot=key=>matching('[data-pick-plot]',key);
  const turn=()=>page.locator('.turn-heading').first();
  async function readDay(){
    return await page.evaluate(()=>({players:document.querySelector('#players')?.innerText,log:[...document.querySelectorAll('#log li')].map(e=>e.textContent), plots:[...document.querySelectorAll('[data-plot]')].map(e=>[e.dataset.plot,e.title])}));
  }
  const floats=()=>page.evaluate(()=>[...document.querySelectorAll('.map-float')].map(e=>{
    const r=e.getBoundingClientRect();return {text:e.innerText,opacity:Number(getComputedStyle(e).opacity),rect:[r.left,r.top,r.right,r.bottom].map(Math.round)};
  }));
  try{
    await page.goto(new URL('/?slice=1&seed=2&style=cross',origin).href,{waitUntil:'load',timeout:15000});
    assert.equal(await page.locator('[name=sliceOpening]:checked').inputValue(),'contested');
    assert.equal(await page.locator('[name=sliceStyle]:checked').inputValue(),'cross');
    await page.evaluate(()=>{
      const intervals=[];let active;
      window.__normalUiWait=intervals;
      setInterval(()=>{
        const e=document.querySelector('.turn-heading');const text=e?.getClientRects().length?e.innerText.replace(/\s+/g,' ').trim():'';
        const now=performance.now();
        if(!/正在行动/.test(text)){active=null;return;}
        if(!active||active.title!==text){active={title:text,first:now,last:now,samples:0};intervals.push(active);}
        active.last=now;active.samples++;
      },50);
    });
    evidence.entry={url:page.url(), opening:'contested', style:'cross', business:await page.locator('[name=sliceBusiness]:checked').count() ? await page.locator('[name=sliceBusiness]:checked').inputValue() : 'default'};
    await shot('00-entry');
    await tap(enabled('#startSlice'),'开局','#setup');
    for(day=1;day<=16;day++){
      await page.waitForFunction(d=>new RegExp(`轮到你了.*第\\s+${d}\\s*/`).test(document.querySelector('.turn-heading')?.textContent||''),day,{timeout:25000});
      if(day>1){
        await wait(day===4||day===7||day===10||day===13||day===16 ? enabled('[data-supply]') : roll());
        evidence.handoffs.push({day,floats:await floats()});
        await shot(`D${dcode()}-handoff`);
      }
      evidence.days.push({day,...await readDay()});
      const [prep,dirs,land]=plan[day];
      for(let i=0;i<prep.length;i++){
        const action=prep[i];
        if(/^(找机会接盘|把生意做大|穿过危险街)$/.test(action)) await tap(matching('[data-supply]',action),'补给：'+action,'#choice');
        else {
          await tap(card(action),'用卡：'+action,'#cards');
          const target=prep[++i];
          if(action==='定步') await tap(enabled(`[data-dice-choice="${target}"]`),`定步：${target}`,'#choice');
          else await tap(plot(target),`目标：${target}`);
        }
      }
      await tap(roll(),'出发/掷骰');
      async function chooseFork(dir,i){
        await wait(active(`[data-dir-cell="${dir}"]`));
        await wait(active(`[data-dir="${dir}"]`));
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        const profile=async selector=>Promise.all((await page.locator(selector).all()).map(async el=>({id:await el.getAttribute(selector==='[data-dir]'?'data-dir':'data-dir-cell'),...await el.evaluate(geometry)})));
        evidence.forks.push({day,index:i+1,dir,title:await choiceTitle(),titleGeometry:await active('#choice h3').evaluate(geometry),floats:await floats(),routes:await profile('[data-dir]'),arrows:await profile('[data-dir-cell]'),scroll:await page.locator('#choice').evaluate(e=>[e.scrollTop,e.scrollHeight,e.clientHeight,e.parentElement.scrollTop])});
        await shot(`D${dcode()}-fork-${i+1}`);
        if(mode==='text') await tap(active(`[data-dir="${dir}"]`),'走：'+dir,'#choice');
        else await tap(active(`[data-dir-cell="${dir}"]`),'走：'+dir);
      }
      for(const [i,dir] of dirs.entries()) await chooseFork(variant==='pay-d16'&&day===16 ? '11,5' : dir,i);
      for(const action of land){
        const loc=enabled(`[data-act="${action}"]`);
        await wait(loc);
        const shown=await page.locator('#choice').innerText();
        evidence.actions.push({day,label:'落地提示',shown:norm(shown)});
        if(day===4) await shot('D04-bookstore');
        await tap(loc,`落地：${action}`,'#choice');
      }
    }
    await wait(enabled(branch ? '[data-replay="same"]' : '[data-replay]'),25000);
    evidence.settlement=norm(await page.locator('#choice').innerText());
    evidence.rank=await page.locator('#choice .rank tbody tr').evaluateAll(rows=>rows.map(row=>[...row.cells].map(cell=>cell.textContent.trim())));
    evidence.gaps=norm(await page.locator('#choice details').filter({hasText:'逐日落后第一名多少'}).locator('p').textContent());
    evidence.terminal=await readDay();
    evidence.terminalFloats=await floats();
    await shot('99-settlement');
    assert.equal(evidence.errors.length,0);
    if(variant==='skip-bookstore'){
      assert.match(evidence.settlement,/第 12 天从晨光街小店实收 22,400/);
      assert.deepEqual(evidence.rank,[['穿街高手','39,200','52,000','91,200'],['街角店主','1,000','90,000','91,000'],['机会买家','18,800','40,000','58,800']]);
    }else{
      assert(evidence.terminal.log.some(line=>line.includes('D16 穿街高手 实付租金 16000（东巷小店），机会买家 收到 16000')),'D16 player must actually pay 16,000');
      assert.equal(evidence.rank.length,3);
    }
    if (branch) {
      const hint = active('#next-mode-hint');
      assert.match(await hint.innerText(),/开局停在晨光街：不走，营业收 900；代价是本回合不移动。出门才有机会买店、领工资/);
      evidence.replayOptions = {};
      for (const target of ['same','operate']) {
        const button = enabled(`[data-replay="${target}"]`);
        const g=await button.evaluate(geometry);
        assert(g.hit && g.text.every(t=>t.lines.every(l=>l.visible)), `${target} not visible: ${JSON.stringify(g)}`);
        evidence.replayOptions[target]={label:await button.innerText(), ...g};
      }
      const hintGeometry=await hint.evaluate(geometry);
      assert(hintGeometry.text.every(t=>t.lines.every(l=>l.visible)), JSON.stringify(hintGeometry));
      await tap(enabled(`[data-replay="${branch}"]`), `下一局：${branch}`);
      await wait(active('#startSlice'));
      const qs = new URL(page.url()).searchParams;
      const experimental=branch==='operate';
      assert.equal(qs.get('seed'),'3');
      assert.equal(qs.get('slice'),'1');
      assert.equal(qs.get('style'),'cross');
      assert.equal(qs.get('cross'),'1');
      assert.equal(qs.get('operate'),experimental?'900':null);
      // The static form is visible before the module restores its preset radios.
      await wait(page.locator('[name=sliceStyle]:checked'));
      assert.equal(await page.locator('#operateRule').isChecked(),experimental);
      assert.equal(await page.locator('[name=sliceOpening]:checked').inputValue(),'contested');
      assert.equal(await page.locator('[name=sliceStyle]:checked').inputValue(),'cross');
      assert.equal(await page.locator('body').evaluate(e=>e.classList.contains('slice-mode')),false,'must wait at normal setup');
      evidence.replayEntry={url:page.url(), note:await page.locator('#sliceStyleNote').innerText(), experiment:experimental};
      if (experimental) assert.match(evidence.replayEntry.note,/实验.*已开启.*这回合不移动/);
      await shot('100-replay-setup');
      day=1;
      await tap(enabled('#startSlice'),'确认开第二局','#setup');
      await wait(roll());
      const offer=page.locator('[data-operate]:visible');
      evidence.secondOpening={...(await readDay()), operateCount:await offer.count()};
      await shot('101-replay-day1');
      if (experimental) {
        assert.match(await offer.innerText(),/开门营业.*900.*不走/);
        await tap(offer,'开门营业：原地拿 900');
        day=2;
        await page.waitForFunction(()=>/轮到你了.*第\s+2\s*\//.test(document.querySelector('.turn-heading')?.textContent||''),null,{timeout:25000});
        await wait(roll());
        evidence.operated=await readDay();
        assert(evidence.operated.log.some(line=>/D1 穿街高手 留在 晨光街 开门营业：1 层 × 900 = 900（本回合不移动）/.test(line)));
        assert(!evidence.operated.log.some(line=>/D1 穿街高手 .*掷出/.test(line)));
        await shot('102-replay-day2');
      } else assert.equal(await offer.count(),0);
      assert.equal(evidence.errors.length,0);
    }
  }catch(error){
    evidence.failure={message:error.message,day,heading:await turn().count()?await turn().innerText():null,ui:norm(await page.locator('#hand').innerText())};
    await shot('failure').catch(()=>{});
    throw error;
  }finally{
    evidence.wait=await page.evaluate(()=>window.__normalUiWait || []).catch(()=>[]);
    await fs.writeFile(path.join(out,'evidence.json'),JSON.stringify(evidence,null,2)+'\n');
    await browser.close();
  }
  console.log(`Finished: ${evidence.actions.filter(x=>x.point).length} touch inputs; ${evidence.forks.length} forks; ${evidence.wait.length} opponent intervals; ${Math.round(evidence.wait.reduce((s,r)=>s+r.last-r.first,0))} ms.`);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
