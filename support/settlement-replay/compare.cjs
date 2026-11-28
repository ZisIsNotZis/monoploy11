const fs=require('node:fs');
const assert=require('node:assert/strict');
const [, ,aPath,bPath,reportPath]=process.argv;
assert(aPath&&bPath,'node compare.cjs BASELINE/evidence.json CANDIDATE/evidence.json');
const a=JSON.parse(fs.readFileSync(aPath,'utf8')),b=JSON.parse(fs.readFileSync(bPath,'utf8'));
const semantic=e=>e.actions.map(({day,label,shown})=>[day,label,label.startsWith('走：')?'':shown]);
const forks=e=>e.forks.map(f=>({day:f.day,n:f.index,target:f.dir,title:f.title,routeIds:f.routes.map(r=>r.id).sort(),arrowIds:f.arrows.map(r=>r.id).sort()}));
const wording=r=>r.text.filter(t=>t.part!=='route-inline-more').map(t=>t.value);
const routeWording=e=>e.forks.map(f=>Object.fromEntries(f.routes.map(r=>[r.id,wording(r)])));
const waitTotal=e=>e.wait.reduce((s,w)=>s+w.last-w.first,0);
const textVisible=(row)=>{
  const lines=row?.text.filter(n=>n.part!=='route-inline-more').flatMap(n=>n.lines);
  return Boolean(lines?.length&&lines.every(l=>l.visible));
};
const readable=row=>Boolean(row.hit&&textVisible(row));
const routeStats=e=>e.forks.map(f=>({day:f.day,n:f.index,target:f.dir,title:f.title,titleReadable:textVisible(f.titleGeometry),
  total:f.routes.length,hittable:f.routes.filter(r=>r.hit).length,readable:f.routes.filter(readable).length,
  targetReadable:f.routes.some(r=>r.id===f.dir&&readable(r)),arrows:f.arrows.filter(r=>r.hit).length,
  routeText:f.routes.map(r=>[r.id,wording(r).join(' / ')])}));
const turnBlock=s=>{
  const end=s.indexOf('全 16 天里');
  const start=s.lastIndexOf('22,400。',end)+'22,400。'.length;
  assert(end>start&&start>=8,'expected a visible settlement recap between confirmed sections');
  return {block:s.slice(start,end).trim(),outside:s.slice(0,start)+' '+s.slice(end)};
};
const gaps=e=>Object.fromEntries([...e.gaps.matchAll(/第 (\d+) 天 ([\d,]+)/g)].map(m=>[Number(m[1]),Number(m[2].replaceAll(',',''))]));
for(const e of [a,b]){
  assert(!e.failure&&e.errors.length===0,'replay incomplete or errored');
  assert.equal(e.actions.filter(x=>x.point).length,59,'opening + 58 game taps');
  assert.equal(e.forks.length,15);
  assert.equal(e.wait.length,32);
  assert.equal(e.days.length,16);
  assert.match(e.settlement,/第 12 天从晨光街小店实收 22,400/);
  assert(e.terminal.log.some(s=>s.includes('D12 街角店主 实付租金 22400（晨光街小店），穿街高手 收到 22400')),'rent event remains D12');
  assert(e.days.find(d=>d.day===5)?.log.some(s=>s.includes('D4 街角店主 买下 街心书屋（支付 26000）')),'bookstore purchase event remains D4');
}
assert.deepEqual(a.viewport,b.viewport,'compare timings at the same viewport');
assert.equal(a.variant,b.variant,'compare same route variant');
assert.deepEqual(semantic(a),semantic(b),'semantic normal inputs and non-route labels');
assert.deepEqual(a.days,b.days,'day-start rendered ledger and ownership');
assert.deepEqual(a.terminal,b.terminal,'terminal rendered ledger and ownership');
assert.deepEqual(a.rank,b.rank,'rank table, cash, property, and assets');
assert.equal(a.gaps,b.gaps,'public day-end leader gaps');
const aTurn=turnBlock(a.settlement),bTurn=turnBlock(b.settlement);
assert.equal(aTurn.outside,bTurn.outside,'settlement outside corrected turning-point recap');
const byDay=gaps(b), lead=/(回到|重回|回升|反超|夺回|升到|重登|领跑|领先|第一|第\s*1\s*名)/;
assert.equal(Object.keys(byDay).length,16);
assert.equal(byDay[11],30600);
for(let day=12;day<=15;day++) assert.equal(byDay[day],0);
assert.match(bTurn.block,new RegExp(`第\\s*12\\s*天[^。；;]{0,26}${lead.source}`),'D12 belongs to the restored lead itself, not just to the rent event');
assert.doesNotMatch(bTurn.block,/第\s*16\s*天[^。；;]{0,12}(又回到|重回|再次领先|重返|反超|夺回)/,'D16 must not be labeled the comeback');
if(b.variant==='pay-d16'){
  assert(b.terminal.log.some(s=>s.includes('D16 穿街高手 实付租金 16000（东巷小店），机会买家 收到 16000')),'changed D16 choice actually pays rent');
  assert.equal(byDay[16],15800);
  assert.match(bTurn.block,/第\s*16\s*天[^。；;]{0,20}(落到|跌到|掉到)[^。；;]{0,12}第\s*2\s*名/,'D16 drop to second must be explicitly dated');
}else{
  assert.equal(byDay[16],0);
  assert.match(aTurn.block,/第\s*16\s*天又回到过第一/,'baseline reproduces the original misleading day');
  assert.match(b.settlement,/你赢了/);
}
assert.deepEqual(forks(a),forks(b),'fork titles, option identities, and selected routes');
assert.deepEqual(routeWording(a),routeWording(b),'route wording excluding overflow helper');
assert.deepEqual(a.wait.map(w=>w.title),b.wait.map(w=>w.title),'opponent interval titles');
const stats=routeStats(b),base=routeStats(a);
const sum=(rows,key)=>rows.reduce((s,row)=>s+row[key],0);
const out={viewport:b.viewport,variant:b.variant,mode:b.mode,
  ledgerEqual:true,settlement:{ranks:b.rank,dayEndGap:byDay,baseRecap:aTurn.block,candidateRecap:bTurn.block},
  wait:{intervals:b.wait.length,baseMs:waitTotal(a),candidateMs:waitTotal(b),percentDrop:100*(1-waitTotal(b)/waitTotal(a)),shorter:b.wait.filter((w,i)=>w.last-w.first<a.wait[i].last-a.wait[i].first).length},
  baseline:{arrowHits:sum(base,'arrows'),atLeastTwoReadable:base.filter(f=>f.readable>=2).length},
  candidate:{handoffFrames:b.handoffs.length,floatsInInteractiveFrames:[...b.handoffs,...b.forks,{floats:b.terminalFloats}].reduce((s,f)=>s+f.floats.length,0),
    titleReadable:stats.filter(f=>f.titleReadable).length,totalRoutes:sum(stats,'total'),arrowHits:sum(stats,'arrows'),routeHits:sum(stats,'hittable'),routesReadable:sum(stats,'readable'),atLeastTwoReadable:stats.filter(f=>f.readable>=2).length},
  byFork:stats.map((f,i)=>({...f,baseHittable:base[i].hittable,baseReadable:base[i].readable})),
};
assert(stats.every(f=>f.titleReadable&&f.readable>=2&&f.arrows===f.total&&f.targetReadable),'fork title and at least two routes (including chosen route) fully visible; all map arrows hit');
assert(waitTotal(b)<waitTotal(a),'opponent wait must decrease');
if(b.mode==='text') assert(b.actions.filter(x=>x.label.startsWith('走：')).every(x=>x.swipes===0),'actual route buttons require no scrolling');
assert.equal(b.handoffs.length,15,'check all handoffs');
assert.equal(out.candidate.floatsInInteractiveFrames,0,'map floats must not linger into choice/handoff/settlement');
const report=JSON.stringify(out,null,2)+'\n';
if(reportPath) fs.writeFileSync(reportPath,report);
console.log(`${b.variant} ${b.viewport.join('x')} ${b.mode}: ${out.wait.baseMs.toFixed(0)} -> ${out.wait.candidateMs.toFixed(0)} ms; ${out.candidate.atLeastTwoReadable}/${stats.length} comparable forks; ${bTurn.block}`);
