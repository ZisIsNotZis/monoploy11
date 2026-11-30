import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { render } from '../src/ui/render.js';
import { routePreview } from '../src/engine/insight.js';
import { reachableWithin } from '../src/engine/board-v2.js';

// #697：岔口「再往前可达」被截断到 4 条时，必须先保证代价（对手已建未停业）在前。
//
// 反例（改前）：grow/1 第4天 里
//   显示: 书屋（第4天开售）、西巷（可买8,000）、监狱（失去2回合）、东巷（可买8,000）
//   丢掉: 月色街（可买8,000）、晚风街（机会买家 · 租2,800）  ← 代价被挤掉
//
// 注意：**对手停业不是代价**（走过去不付钱），己方停业也不是收益（既不收也不付）。

class El {
  constructor() { this.html=''; this.children=[]; this.style={setProperty(){}}; this.hidden=false;
    this.classList={add(){},remove(){},toggle(){}}; this.clientWidth=1000; this.clientHeight=800; this.value=''; }
  set innerHTML(v) { this.html=v; this.children=[];
    for (const m of v.matchAll(/<(?:button|div|span)\b([^>]*)>/g)) {
      if (!m[1].includes('data-')) continue;
      const c=new El(); c.dataset={}; c.attrs={};
      for (const a of m[1].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
        if (!a[1]) continue; const val=a[2]??''; c.attrs[a[1]]=val;
        if (a[1].startsWith('data-')) c.dataset[a[1].slice(5).replace(/-([a-z])/g,(_,x)=>x.toUpperCase())]=val;
      }
      c.disabled=/\bdisabled\b/.test(m[1]); this.children.push(c);
    } }
  get innerHTML() { return this.html; }
  querySelectorAll(s){ const m=s.match(/\[([\w-]+)(?:="([^"]*)")?\]/);
    return m?this.children.filter(c=>m[1] in c.attrs&&(m[2]===undefined||c.attrs[m[1]]===m[2])):[]; }
  querySelector(s){ return this.querySelectorAll(s)[0]??null; }
  addEventListener(){} appendChild(){} remove(){}
}
const strip = s => s.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();

function applyPrompt(state, p) {
  state.pending = null; state.mapPick = null;
  if (!p) return;
  if (p.type === 'supply' || p.type === 'discard') { state.pending = { ...p, player: undefined }; return; }
  if (p.type === 'action') return;
  if (p.type === 'diceValue' || p.type === 'steps') { state.pending = { type: p.type, min: p.min, max: p.max }; return; }
  if (p.type === 'target') {
    if (p.kind === 'cell') {
      const cells = p.max ? [...reachableWithin(state.map, p.player.position, p.max)] : null;
      state.mapPick = { max: p.max, cells, cardId: p.cardId };
    }
    state.pending = { type: 'target', kind: p.kind, cardId: p.cardId, label: p.label, players: p.players }; return;
  }
  if (p.type === 'direction') { state.pending = { type:'direction', options:p.options, remainingSteps:p.remainingSteps }; return; }
  if (p.type === 'buy') { state.pending = { type:'buy', cellId:p.plot.id, price:p.price, label:'x', level:p.level??0, bigType:p.bigType??null }; return; }
  if (p.type === 'build') { state.pending = { type:'build', cellId:p.plot.id, cost:p.cost, label:'x' }; return; }
  if (p.type === 'chooseBig') { state.pending = { type:'chooseBig', cellId:p.plot.id }; return; }
  if (p.type === 'bank') { state.pending = { type:'bank' }; return; }
  if (p.type === 'stock') { state.pending = { type:'stock' }; return; }
  if (p.type === 'lottery') { state.pending = { type:'lottery' }; return; }
  if (p.type === 'shop'||p.type==='merchant'||p.type==='research') { state.shopOffer=p.offers; state.pending={type:p.type}; return; }
  if (p.type === 'response') { state.pending = { type:'response', cardId:p.cardId, response:p.response, label:p.label }; return; }
  if (p.type === 'magic') { state.pending = { type:'magic', options:p.options??[] }; return; }
}

const OPP = /（(机会买家|穿街高手|街角店主) · /;
const isCost = e => !/停业/.test(e) && OPP.test(e) && /租\s*[\d,]+/.test(e);

// 跑一局，收集每个方向帧的「真实显示」与「全量 outlook」
async function collect(style, seed) {
  const s = startSession(createSliceConfig({ seed, style }));
  const root = { system:new El(), players:new El(), board:new El(), log:new El(), insight:new El(),
    dice:new El(), cards:new El(), hand:new El(), choice:new El() };
  const rows = [];
  await runGame(s, {
    render(){}, async step(){}, async say(){},
    async ask(prompt) {
      applyPrompt(s, prompt);
      render(root, s, new Proxy({}, { get: () => () => {} }));
      if (prompt.type === 'direction' && prompt.player?.controller === 'human') {
        const me = prompt.player;
        const html = root.choice.innerHTML;
        // #4355c：「再往前」已从按钮里移到并列的 .route-ahead 折叠区，
        // 所以每条选项要取「按钮 + 它后面的折叠区」整块，否则代价覆盖判据会变成全 0（假绿）。
        // 同时单独抽出按钮里的 <span>（本回合落点那一行）：它没被折叠，里面的「付租 N」
        // 也是一条真实上屏的代价，不把它算进去会把大部分帧误判成「代价被藏」。
        const blocks = [...html.matchAll(/<div class="route-option">([\s\S]*?)<\/div>/g)].map(m => m[1]);
        const primaries = blocks.map(b => strip(/<span>([\s\S]*?)<\/span>/.exec(b)?.[1] ?? ''));
        const btnMatch = [...html.matchAll(/<button class="route-choice"[^>]*>([\s\S]*?)<\/button>\s*(?:<details class="route-ahead">([\s\S]*?)<\/details>)?/g)];
        // #4420：折叠区那一段要**单独**留着（下面要从它的 <summary>/<em> 里抽条目），
        // 所以先存原始 HTML，不要和按钮正文一起 strip 掉标签。
        const folds = btnMatch.map(m => m[2] ?? '');
        const btns = btnMatch.map(m => strip(
          // #719 D1：重文帧会在正文后追一句「下回合能往 X · 挨着 Y」。
          // 它属于“区分两条路”的补充信息，不是 outlook 条目；不剥掉会被当成
          // 最后一个代价条目的尾巴，把“代价是否可见”的数算错（实测误报 2 格）。
          // 只改解析，不改判据阈值。
          // #4355c：只能从**按钮那段**里剥；折叠区现在排在它后面，
          // 对整块做剥会连带吃掉整段沿途信息（实测覆盖率假跌到 88.9%）。
          String(m[1]).replace(/\s*(下回合能往|两条落点与后续一样)[\s\S]*$/, '') + (m[2] ?? '')));
        for (let k = 0; k < btns.length; k++) {
          // #710 新格式：「再往前：3 步后 A、B；5 步后 C」。
          // 判据语义不变：抽出所有条目，检查代价是否全在、是否排第一。
          // #4355c：「再往前」已折进 <details>，正文仍是同一串「N 步后 …」；
          // 判断语义不变（代价是否全在、是否排第一），只换定位前缀。
          // #4355c：第一行（本回合真停的那格与当场付多少）现在是主信息，
          // 它自己就写着「付租 N」；它没被折叠，所以同样算「显示里」。
          // 不把第一行算进去会把 83% 的帧误判成「代价被藏」（实测）。
          const primary = primaries[k] ?? '';
          // #4420：折叠区标题现在写的是「↳ 3 步后 晚风街（…租 2,000）」这类**首条后果**，
          // 不再是固定提示语。原标题里的那一条本来就在 <em> 里重复出现，所以下面仍按
          // 「N 步后 …」格式从整块（按钮 + 折叠区）里抽条目，判据与阈值一字未改。
          // 只多剥掉行首的「↳ 」（它属于标题装饰，不是条目内容）。
          // 标题与 <em> 里是同一条目（标题抬上来第一条，正文全都有），
          // 所以只从 <em> 抽，避免同一条被算两次。
          const foldHtml = folds[k] ?? '';
          const emM = /<em>([\s\S]*?)<\/em>/.exec(foldHtml);
          const shown = emM
            ? emM[1].split('；').map(g => g.replace(/\s*…还有\s*\d+\s*组\s*$/, '').replace(/^\s*\d+\s*步后\s*/, '').replace(/^↳\s*/, ''))
                .flatMap(g => g.split('、')).map(x => x.trim()).filter(Boolean)
            : [];
          const full = routePreview(s, me, me.position, prompt.options[k], prompt.remainingSteps ?? 0).outlook;
          rows.push({ shown, primary: primary.trim(), full, btnText: btns.join(' ') });
        }
      }
      s.pending = null; s.mapPick = null;
      return aiAnswer(prompt, s);
    },
  });
  return rows;
}

test('截断时不得把代价（对手已建未停业）挤到显示外', async () => {
  let checked = 0, bad = 0;
  const examples = [];
  for (const [style, seed] of [['grow',1],['grow',7],['keep',42]]) {
    for (const r of await collect(style, seed)) {
      if (!r.shown.length) continue;
      const costTotal = r.full.filter(isCost).length;
      if (costTotal === 0 || costTotal > 4) continue;  // 代价>4 时本单明确豁免（要另报）
      checked++;
      const costShown = r.shown.filter(isCost).length
        + (isCost(r.primary ?? '') ? 1 : 0);
      if (costShown < costTotal) {
        // 第一行里当场就付的那笔也算可见（它没被折叠）
        bad++;
        examples.push({ key: `${style}/${seed}`, shown: r.shown, full: r.full });
      }
    }
  }
  assert.ok(checked > 0, '应至少有一格代价总数 ≤4 且发生截断的情况（否则本断言无效）');
  assert.equal(bad, 0, `有 ${bad} 格把代价挤到显示外：${examples.slice(0,3).map(e => e.shown.join('/')).join(' | ')}`);
});

test('有代价时，代价必须出现在显示里（新排序：depth 优先）', async () => {
  // #710 把排序从「全局 tier 降序」改为「depth 升序 → 同 depth 内 tier 降序」
  // （根 #710 明确指定），所以「5 步后的代价」会排在「1 步后的风险」之后。
  // 这是有意的：玩家先要知道下一步撞什么。
  // 但保证不能丢：每个代价都得在屏上（前一条测试已盖），且在它所在的 depth 组内排第一。
  // 根 #719 把主判据定为**覆盖率**（≥≥），并允许单方向代价 >4 时用「还有 N 条」概括
  // （并点名其中金额最高的一条）。所以断言不是“逐条可见”，而是：
  //   ① 被概括的数量必须在文案里说出（不静默丢失）
  //   ② 覆盖率 ≥ 95%
  let checked = 0, shownTotal = 0, allTotal = 0, silentDrop = 0;
  for (const [style, seed] of [['grow',7],['grow',1],['take',5],['keep',42]]) {
    for (const r of await collect(style, seed)) {
      const costAll = r.full.filter(isCost);
      if (!costAll.length) continue;
      checked++;
      allTotal += costAll.length;
      // #4355c：第一行现在讲「本回合真停在哪、当场付多少」。它与 outlook 条目的文字不同
      // （「付租 2,800」vs「晚风街（机会买家 · 租 2,800）」），但金额是同一个数，
      // 所以按金额认它：这一笔确实写在了没被折叠的那一行上。
      // 只用金额认会撞车：两条不同的街可以同租（实测灯火街与晚风街都是 5,600），
      // 那样会把「被概括的那条」当成已显示（实测多算 1 格）。所以按「街名 + 金额」认。
      const key = e => {
        const name = /^([^（]+)（/.exec(e)?.[1] ?? '';
        const amount = (/(?:租|付租)\s*([\d,]+)/.exec(e)?.[1] ?? '').replace(/,/g, '');
        return amount ? `${name}|${amount}` : '';
      };
      const shownKeys = new Set((r.shown ?? []).map(key).filter(Boolean));
      const primary = String(r.primary ?? '');
      const primaryAmounts = [...primary.matchAll(/(?:付租|租)\s*([\d,]+)/g)].map(m => m[1].replace(/,/g, ''));
      const vis = costAll.filter(c => {
        if (shownKeys.has(key(c))) return true;
        const name = /^([^（]+)（/.exec(c)?.[1] ?? '';
        const amount = (/(?:租|付租)\s*([\d,]+)/.exec(c)?.[1] ?? '').replace(/,/g, '');
        // 第一行写的是店名（西巷茶铺），outlook 写街名（西巷）——允许前缀匹配
        return !!amount && primaryAmounts.includes(amount) && name && primary.includes(name);
      }).length;
      shownTotal += vis;
      // 被概括的数量，必须与文案里的“还有 N 条”一致
      const hidden = costAll.length - vis;
      if (hidden > 0) {
        const m = /还有\s*(\d+)\s*条/.exec(r.btnText || '');
        if (!m || Number(m[1]) !== hidden) silentDrop++;
      }
    }
  }
  assert.ok(checked > 0, '应至少有一格含代价');
  const cov = shownTotal / allTotal;
  assert.ok(cov >= 0.95, `覆盖率 ${(100*cov).toFixed(1)}% < 95%（${shownTotal}/${allTotal}）`);
  assert.equal(silentDrop, 0, `有 ${silentDrop} 格把代价静默丢失（没有“还有 N 条”或数字不对）`);
});

test('对手停业不算代价：不得被排到可买地之前（停业=不付租）', async () => {
  // 这是我自己先写错的一层：最初把对手停业当层 0，己方停业当层 2。
  // 现在规则：对手停业=0（安全，最后）、己方停业=1（与机会同级）。
  const rows = await collect('keep', 42);
  let bad = 0;
  for (const r of rows) {
    const oppClosedIdx = r.shown.findIndex(e => /（(机会买家|穿街高手|街角店主) · 停业/.test(e));
    const buyIdx = r.shown.findIndex(e => /可买\s*[\d,]+/.test(e));
    if (oppClosedIdx >= 0 && buyIdx >= 0 && oppClosedIdx < buyIdx) bad++;
  }
  assert.equal(bad, 0, `有 ${bad} 格把对手停业排在了可买地之前（停业不付租，不该优先）`);
});
