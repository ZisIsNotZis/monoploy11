import { createSliceConfig, SLICE_CARDS } from '../data/slice.js';
import { assetsOf, rentFor, buyPrice, buildCost, cheapestBuyable } from '../engine/economy.js';
import { poolShareLine, poolKLine, paybackAccount, seasonTerms, seasonLength, roundsToRecover } from '../engine/payback.js';
import { supplyWorth } from '../engine/insight.js';
import { startSession, streetBusinessStatus } from '../engine/flow.js';
import { OPERATE_PER_LEVEL, operateCostLine, operateOffer, operateRate } from '../engine/operate.js';
import { MARKET_LEDGER, MARKET_PLOT as LEDGER_MARKET_PLOT, holdLeversFacts, bigBuildCost } from '../engine/market-ledger.js';
// #4423：应收 / 实到 / 差多少 / 为什么 —— 面板与结算读同一份折行结果。
import { rentGapRows, rentGapSummary, rentGapSentence, rentGapCause, rentGapAdvice } from '../engine/rent-gap.js';
export const money = n => Math.round(n).toLocaleString();
export const signed = n => `${n>=0?'+':''}${money(n)}`;
export function sliceCardDescription(id) {return SLICE_CARDS[id]?.desc??'';}
export function sliceCardName(id) {return SLICE_CARDS[id]?.name??id;}

// #1398：动作屏（每回合真正站在岔路口那一屏）的卡面，要写**这一局此刻**的数。
//
// 改前实测（真 Edge，`decisions.mjs` 24 局）：动作屏每局 28.5 次，比第二多的岔路屏
// （12.5 次）多一倍多；其中 18.5 次手上有可用卡。但卡面只有通用效果
// 「免费让己方一栋已建房屋升 1 级」——这一局能升哪几栋、单栋涨多少、
// 这张收购现在要花多少、哪条街开旺季对你最值，一个字都没有。
// 同样这些数在点开之后的面板上都有（`panel-target` 亲测），但玩家得先点进去才知道值不值。
//
// 所以：卡面写成「效果的第一句 + · + 盘面此刻的数」。
// 数字全部来自 supplyWorth（内部 rentFor / buyPrice），与补给屏同源，不另写估算器；
// 不读随机数、不改 state —— 这条由 test/slice-card-line.test.js 守着。
//
// 为什么是同一行而不是另起一行：在未改码的真实 DOM 上量过（.scratch/1398-understand/variant.mjs，
// 1280×800）：另起一行把 #cards 从 225px 撑到 269px，第三张卡中心落到视口外、elementFromPoint
// 命中不到（就等于拿「多一句」换掉「少一个选项」）。同一行内追加是 243px，第三张卡仍可命中。
//
// 第二点很关键：**一行之内**换掉推销句，不是追加。第一版是「效果全文 + 追加数字」，
// 真 Edge seed 7 grow 第 1 天实测把第三张卡从 bottom=830（中心可命中）推到 862（中心出视口，
// elementFromPoint 命中不到）—— 那就是拿「多一句」换掉「少一个选项」。
// 现在只留效果的第一句（机制本体），后面的推销句换成盘面数：字不增、行不增。
export function sliceCardLine(state, player, id) {
  const effect = sliceCardDescription(id);
  // 非切片局 / 拿不到玩家：只给通用效果，不编数。
  if (!state?.slice || !player) return effect;
  // 定步不产生金额，但「有几步可选」是这一屏真实的选择面。
  if (id === 'remotedice') return '本回合走几步由你选 · 1–6 步各自落到哪，点开就列出来';
  // 逐店租金因街而异；在选街时比较，不把街级合计写成手牌的单次收益。
  if (id === 'inflate') return '整条街租翻倍 3 天，对手可封租 · 点开比各街租金';
  if (id === 'close') return '整条街停租 2 天，旺季计时照走 · 点开比各街租金';
  const w = supplyWorth(state, player, id);
  if (!w) return effect;
  if (id === 'worker') {
    if (!w.count) return effect;              // 没有可升的栋：交给「现在没有合法目标」那行说
    // 一张卡只升**一栋**（game.js 只改 pr.level +1），所以给区间而不是总和，也不写「每栋」。
    const lo = w.each[w.each.length - 1], hi = w.each[0];
    const each = lo === hi ? `单栋+${money(hi)}` : `单栋+${money(lo)}–${money(hi)}`;
    return `免费升己方一栋已建店 1 级（最高 3 级）· 现在可升 ${w.count} 栋，${each}`;
  }
  if (id === 'buyland') {
    if (!w.count) return effect;
    // #3332：这一屏必须分得开两种买卖，否则玩家拿同一个数比两个不同的东西。
    //   对手的店：125%，钱进对手口袋（他变富）；常常还是成对的街，抽一间把另一间
    //             的租金从 2,800 压到 2,000。
    //   空地：标价，钱离开牌桌，只买位置。
    // 旧文案只有一句「按标价 125% 收购别人的小店」，而合法目标里有 6/10 是空地 ——
    // 那句话对多数候选是假的，价钱也多算了 25%。
    const each = w.cheapest === w.dearest
      ? `每块 ${money(w.cheapest)}`
      : `每块 ${money(w.cheapest)}–${money(w.dearest)}`;
    // 书屋必须到场是规则（不能远程指定），这条不能为了省字删掉。
    // 「钱归原主」也不能省：这是这张卡与「走过去买空地」的唯一区别所在。
    return `买下别人已开张的小店，钱归原主；书屋须到场 · 现在能收购 ${w.count} 块，${each}`;
  }
  return effect;
}

// #1398：翻修选目标屏——每个候选地升完之后是多少。
//
// 为什么需要：那一屏原先只说「免费让己方一栋已建房屋升 1 级」，地图角标只说**当前**租，
// 两个候选都写着「租 2,800」——玩家要拿这一屏做选择，却看不到升完会变多少。
// 数字全走 rentFor（升后等级读一次，立刻恢复），与引擎同源。
// 多个候选升幅不同时逐块列出（不写成「每间 +X」，那在升幅不同时会高估）；只有一个时用短句。
function upgradedRent(state, id) {
  const pr = state.properties?.[id];
  if (!pr) return { before: 0, after: 0 };
  const before = rentFor(state, id);
  const saved = pr.level;
  let after = 0;
  try { pr.level = (saved ?? 0) + 1; after = rentFor(state, id); }
  finally { pr.level = saved; }
  return { before, after };
}

export function upgradeAfterLine(state, player, plotIds) {
  if (!state?.slice || !Array.isArray(plotIds) || !plotIds.length) return '';
  const rows = [];
  for (const id of plotIds) {
    const plot = state.map?.plots?.find(x => x.id === id);
    if (!plot || !state.properties?.[id]) continue;
    const { before, after } = upgradedRent(state, id);
    rows.push({ name: plot.name, before, after });
  }
  if (!rows.length) return '';
  // 停业中：before/after 都是 0，算不出到手价 —— 照实说，不编一个数（沿用 #993 的口径）。
  if (rows.every(r => r.after === 0)) return '这条街正在停业，升完也收不到租，停业结束才兑现';
  const gains = new Set(rows.map(r => r.after - r.before));
  if (gains.size === 1 && rows.length > 1) {
    const g = [...gains][0];
    const lo = Math.min(...rows.map(r => r.before));
    const hi = Math.max(...rows.map(r => r.after));
    return `升完每间 ${money(lo)}→${money(hi)}（单栋 +${money(g)}）`;
  }
  const shown = rows.slice(0, 3).map(r => `${r.name} ${money(r.before)}→${money(r.after)}`);
  const rest = rows.length - shown.length;
  return `升完：${shown.join('，')}${rest > 0 ? ` 等 ${rows.length} 块` : ''}`;
}

// #4030b：选目标那一屏的唯一答案曾经只有地图块本身。
// 360×640 实测（docs/evidence/RESULT-4030-SHIP.md 的量具）：一块地产在地图上只有
// **27.5×27.5px**（48px 格子 × 0.55 缩放），角标字 9px 缩完约 5px；而这一屏**不答就走不下去**。
// 收购屏（renderTakeover）早就有「点店名或地图」两份入口，其余五张地目标卡却没有。
// 所以这里给一份与地图等价的行：每行一个 ≥44px 的按钮，名字与那一刻的数都走引擎同一函数
// （rentFor / 升后等级试算），不在渲染层另算。
// 只读 state：临时改等级读 rentFor 后立刻恢复，与 upgradeAfterLine 同构。
export function pickTargetRows(state, player, pick) {
  if (!state?.slice || !pick?.plot) return [];
  const ids = pick.plotIds ?? [];
  const rows = [];
  for (const id of ids) {
    const plot = state.map?.plots?.find(x => x.id === id);
    const pr = state.properties?.[id];
    if (!plot || !pr) continue;
    const owner = pr.ownerId ? state.players.find(q => q.id === pr.ownerId) : null;
    const rent = rentFor(state, id);
    let value = rent > 0 ? `现在租 ${money(rent)}` : '现在停租';
    if (pick.cardId === 'worker') {
      // 升完多少：与 upgradeAfterLine 同一个函数，不在这里再写一份「临时升一级」。
      const { before, after } = upgradedRent(state, id);
      value = after > 0 ? `升完 ${money(before)}→${money(after)}` : '停业中，升完也收不到租';
      rows.push({ id, name: plot.name ?? '地产', owner: owner?.name ?? '无主', value, rent, afterGain: after - before });
      continue;
    } else if (!owner) {
      value = `购 ${money(buyPrice(state, id))}`;
    }
    rows.push({ id, name: plot.name ?? '地产', owner: owner?.name ?? '无主', value, rent, price: owner ? 0 : buyPrice(state, id) });
  }
  // 排序只用屏幕已有的数，与选街屏同一条规矩（#3319）：
  //   翻修 —— 升完多收得多的在前；收购 —— 便宜的在前；其余 —— 租高的在前。
  // 不排序的旧屏要求玩家把 10 行自己比一遍，而地图上这些数只有 5px。
  if (pick.cardId === 'worker') rows.sort((a, b) => (b.afterGain ?? 0) - (a.afterGain ?? 0));
  else if (pick.cardId === 'buyland') rows.sort((a, b) => (a.price || Infinity) - (b.price || Infinity));
  else rows.sort((a, b) => b.rent - a.rent);
  return rows;
}

// #1295：钱变了的**原因**必须在默认可见处。
//
// 现况（真 Edge 1280×800 实测）：侧栏只写「你上回合：资金 +2,000 · 资产 +2,000」，
// 原因全在 <details> 里要自己点开；而日志在动作屏上只有 39px 高、滚到底只看得到
// 「—— 第 3 天 · 街角店主的回合 ——」这一行。所以「钱为什么变」在屏上是不可答的。
//
// 这里只把**引擎自己已经写进日志的转账行**提到 summary 上，不另算、不新增数字。
// 为什么可以这样做：拿 30 种子 × 3 起手 = 90 局、1418 回合（其中 594 回合资金真变过）
// 逐回合对账，日志行累加与 lastTurn.money **100% 相等**（.scratch/1295-understand/coverage.mjs）。
// 两个坑：
//   ① 只认「实付租金」。「应付租金」是账单不是转账，破产时实付 800/应付 9,600，
//      按“应付”算会凭空多扣 5,800（seed 1 take D9 实测差 5,800）。
//   ② 对不上就不写。宁可仍让玩家点开折叠，也不把拼不齐的数说成明细。
const MONEY_MOVES = [
  { re: /^(\S+) 实付租金 (\d+)（([^）]+)），(\S+) 收到 (?:\d+)/, who: 1, money: 2, sign: -1,
    say: m => `向 ${m[4]} 付租 ${money(+m[2])}（${m[3]}）` },
  { re: /^(\S+) 买下 (\S+)（支付 (\d+)）/, who: 1, money: 3, sign: -1,
    say: m => `买下 ${m[2]} ${money(+m[3])}` },
  { re: /^(\S+) 向 (\S+) 支付 (\d+) 收购 (\S+)/, who: 1, money: 3, sign: -1,
    say: m => `收购 ${m[4]} ${money(+m[3])}` },
  { re: /^(\S+) 将 (\S+) 升到 Lv\.\d+（花费 (\d+)）/, who: 1, money: 3, sign: -1,
    say: m => `加盖 ${m[2]} ${money(+m[3])}` },
  { re: /^(\S+) 经过起点 \+(\d+)/, who: 1, money: 2, sign: 1,
    say: m => `过起点 +${money(+m[2])}` },
  { re: /^(\S+) 在(\S+)获得 (\d+)$/, who: 1, money: 3, sign: 1,
    say: m => `${m[2]}得 ${money(+m[3])}` },
];

// #1444：资金没变、但**资产变了**的那些回合也要写原因。
//
// 实测（611 帧动作屏，3 起手 × seed 1–8）：资金为 0 而资产变了的 44 帧（7.2%）**全部没有原因**——
// 因为下面那句 `!last.money` 直接返回 null。而这 44 帧正全是「免费翻修升一级」：
// 现金不动、地产标价 +4,000，屏上只写「资产 +4,000」，玩家看不出是翻了哪栋。
// `causegap.mjs` 证明 44/44 帧的日志里都有可提炼的来源，所以这不是数据缺失。
//
// 不改已签字符串：资金不为 0 时仍走原来那条路（逐字不变），只在资金为 0 时补资产侧。
const ASSET_MOVES = [
  { re: /^(\S+) 使用 翻修 → (\S+?)，升到 (\d+) 级/, say: m => `翻修 ${m[2]} 升到 ${m[3]} 级` },
  { re: /^(\S+) 将 (\S+) 升到 Lv\.(\d+)（花费 (\d+)）/, say: m => `加盖 ${m[2]} 到 Lv.${m[3]}` },
];

// 只在「资金 0 / 资产非 0」时用：从日志里挑出重估来源。没有任何一笔就不写（不编）。
export function assetCauseLine(last, humanName) {
  if (!last || !Array.isArray(last.lines)) return null;
  if (last.money) return null;          // 资金真的动过 —— 由 turnCauseLine 负责，不重复说
  const found = [];
  for (const raw of last.lines) {
    const text = String(raw).replace(/\s+/g, ' ').trim();
    for (const rule of ASSET_MOVES) {
      const m = rule.re.exec(text);
      if (!m) continue;
      if (String(m[1]).trim() !== humanName) break;
      found.push(rule.say(m));
      break;
    }
  }
  if (!found.length) return null;
  // 只在**资产确实向上**时用：这些行都是「升一级 = 标价 +N」的正向重估。
  // 若那一回合资产是跌的（例如资金净 0、里面既有买地资产下跌又有免费翻修），
  // 写「翻修 X 升到 2 级」会让人以为资产在涨 —— 方向说反比不说更坏。
  // 实测（`negcase`）：`assets -4000` + 这两行会输出「翻修 … 升到 2 级」，已改为不说。
  if (!(last.assets > 0)) return null;
  // 「条数 × 单级估值」至少要盖住资产涨幅，否则这幅账自己就不完整（不编）。
  const UNIT = name => (/书屋|酒店/.test(name) ? 8000 : 4000);
  const covered = found.reduce((a, s) => a + UNIT(s), 0);
  if (covered < last.assets) return null;
  return found.slice(0, 2).join(' + ') + (found.length > 2 ? ` 等 ${found.length} 笔` : '');
}

// #1478：落点的**后果**。两栏都是 0 的回合里，只有三类停得有后果，且日志里都已有原文：
//   ① 停在别人**停业**的店旁：引擎写「应付租金 0（X） · 停业中，不计租」；
//   ② 一进一出正好抵平：引擎写「在金钱格获得 N」+「应付租金 N」；
//   ③ 其余（占 92.8%）就是一段没有任何地产生意的路 —— 没有后果可写，也不编。
// 实测（1,131 个引擎回合 = 3 起手 × seed 1–24）：双 0 的 377 回合里，①26 ②1 ③350。
// 屏上用的是「封租」：它和停业卡同一套词（「对手可以封租」），且比「停业0租」省 1 个字。
//
// #1458：资金与资产**两栏都是 0** 的回合。这不改 #1295 的「资金 +0 恒不写」，
// 只是把日志里已经写着、玩家却一路滑过去的事实说出来：掷了几点、停在哪。
//
// 实测（1,812 帧动作屏 = 3 起手 × seed 1–24）：683 帧（37.7%）是「资金 +0 · 资产 +0」，
// 其中每一帧的日志里都有真动作。这一句只复用日志原文，不新造数字；
// 日志里挑不出我自己的动作就返回 null（宁可不写，不能把对手的动作说成我的）。
export function quietTurnLine(last, humanName) {
  if (!last || !Array.isArray(last.lines)) return null;
  if (last.money || last.assets) return null;   // 只负责两栏都是 0 的回合，别的不碰
  const plain = last.lines.map(l => String(l).replace(/\s+/g, ' ').trim());
  const mine = plain.filter(l => l.startsWith(`${humanName} `));
  const roll = mine.map(l => /掷出 (\d+) 点/.exec(l)).find(Boolean);
  const stay = mine.some(l => /停留，本回合移动 0 步/.test(l));
  // 一次移动可能落两次（果冻墙弹回会再落一次），取最后一次 —— 那才是回合结束的位置。
  // 落点行后面可能跟「，旁边是 X」或「，获得 1 张卡」，那句本行不需要，截掉（省行宽）。
  const landed = mine.filter(l => /^\S+ 停在 /.test(l)).at(-1);
  const parts = [];
  if (roll) parts.push(`掷出 ${roll[1]} 点`);
  else if (stay) parts.push('这回合原地不动');
  if (landed) parts.push(landed.slice(humanName.length).trim().split('，')[0]);
  // #1478：落点的后果。只有真在日志里出现过的那两种才写；都没有就回到「钱没动」。
  const consequence = landingConsequence(mine);
  if (!parts.length) {
    // 整个回合被跳过（在监狱/医院/梦游/停留），没掷骰也没落点。
    // 实测 683 帧里正好 1 帧是这种（seed 14 grow D5「从监狱出来后又被跳过」）。
    // 不说原因就只剩「资金 +0 · 资产 +0」，而日志里明明写着为什么。
    // 匹配前先去掉名字：mine 里每一行都以玩家名开头。
    // #4071：日志现在多两种形状 ——「在监狱中（还剩 1 回合），跳过本回合」与
    // 「这回合仍在监狱，跳过本回合；下一回合能动」，所以按状态词认，
    // 不再要求逗号紧跟「中」字（旧正则在新句上认不出任何一条）。
    const skip = mine.map(l => /^(在\S+?中|这回合仍在\S+|停留|正在\S+?)(（[^）]*）)?，跳过本回合/.exec(l.slice(humanName.length).trim())).find(Boolean);
    return skip ? `${skip[1]}；这回合钱没动` : null;
  }
  // 有后果时用它替掉「钱没动」：「X封租」本身就说明这一停没花钱，两个都写会翻行。
  return `${parts.join('，')}；${consequence ?? '这回合钱没动'}`;
}
// 从日志里认出「这一停有后果」。认不出就返回 null（调用方退回「钱没动」）。
// 只在两栏都是 0 时被调用，所以这里的 0 租金不是「钱变了但显示 0」，而是真的没收没付。
function landingConsequence(mine) {
  const closed = mine.map(l => /^\S+ 向 \S+ 应付租金 0（([^）]+)） · 停业中，不计租$/.exec(l)).find(Boolean);
  if (closed) return `${closed[1]}封租`;
  // 一进一出正好抵平：有进账、也有真租金，但两栏合计为 0。
  const gain = mine.some(l => /获得 \d+$/.test(l));
  const paid = mine.some(l => /实付租金 [1-9]/.test(l));
  if (gain && paid) return '收付相抵';
  return null;
}

// 从引擎写的日志行里挑出「钱的来源/去向」。返回 null 表示拼不齐，调用方不许编。
export function turnCauseLine(last, humanName) {
  if (!last || !Array.isArray(last.lines)) return null;
  // 资金与资产两栏都是 0 的回合：不改 #1295 已签的「资金 +0 恒不写」，
  // 而是补一句**日志里已经写着、玩家却滑过去**的事实（掷了几点、停在哪）。
  // 实测（1,812 帧动作屏）这种帧占 683 帧 / 37.7%，没有这一句就只剩「资金 +0 · 资产 +0」。
  // 只在确认这句不会把侧栏推出视口之后才接线（几何读数见 .scratch/1458-quiet/RESULT.md）。
  if (!last.money && !last.assets) return quietTurnLine(last, humanName);
  if (!last.money) return assetCauseLine(last, humanName);
  const items = [];
  let sum = 0;
  for (const raw of last.lines) {
    const text = String(raw).replace(/\s+/g, ' ').trim();
    for (const rule of MONEY_MOVES) {
      const m = rule.re.exec(text);
      if (!m) continue;
      if (String(m[rule.who]).trim() !== humanName) break;
      const amount = rule.sign * (+m[rule.money]);
      sum += amount;
      items.push(rule.say(m));
      break;
    }
  }
  // 对不上（少算/多算）就沉默：折叠里仍是原文，玩家能自己看，但屏上不出错的摘要。
  if (!items.length || sum !== last.money) return null;
  // 只留两笔，其余用「等 N 笔」概括 —— 这一行在 365px 宽侧栏里，超过两笔就换行成三排，
  // 会把下面的「还能用几张卡」挤出可视区。
  const shown = items.slice(0, 2).join(' + ');
  const rest = items.length - 2;
  return rest > 0 ? `${shown} 等 ${items.length} 笔` : shown;
}

// #4030：动作屏上那句「还能用 N 张卡」在**手牌是空的时候**是空的。
// 实测（.scratch/4030/handprobe.mjs，grow/take/cross × seed 1–6）：18 局里 12 局会出现
// 「手上 0 张、额度还剩 1」的动作回合 —— 第一次就在第 2–3 天。玩家看到的是一句
// 「还能用 2 张卡」，屏幕上一个能用的卡都没有，只能猜是自己没找到。
// 所以这句话只在**真有牌可打**时才报额度；空手时改说这一刻的真话：没有牌，下一步是掷骰/出发，
// 下一次补给在第几天。只读 player.cards / sliceCardsUsed / day，不改任何状态。
export function cardBudgetLine(state, player) {
  if (!state?.slice || !player) return '';
  // 额度只描述**你**的手牌。对手回合里 p 是对手，报它的张数就是在你的动作行里说别人的事。
  if (player.controller !== 'human') return '';
  const left = Math.max(0, 2 - (player.sliceCardsUsed ?? 0));
  // 空手：不再提「张卡」。这一行在掷骰键旁边，说的必须是此刻能做的那一件事。
  if (!player.cards?.length) return '手里没有卡了';
  // 牌比额度少时按牌数报：报额度会让玩家去找一张并不存在的卡（#4030 第 3 天正是如此）。
  return `还能用 ${Math.min(left, player.cards.length)} 张卡`;
}

// 空手时决策面板要说的整句话：这一步做什么、下一次补给在第几天。
// 有牌时返回 '' —— 那句已经由 cardBudgetLine 与后面的补给行说完了，不重复。
export function emptyHandLine(state, player) {
  if (!state?.slice || !player || player.cards?.length) return '';
  const next = state.day >= 16 ? '本局不再发牌。' : `下一次补给在第 ${1 + 3 * Math.ceil(state.day / 3)} 天。`;
  return `手里没有卡了：${player.diceValue == null ? '掷骰前进' : '按「出发」'}，${next}`;
}

// #3391t：玩家要能看见「营业进项真的入账了」。
// 判据必须来自引擎的累计（sliceStats.business，只有 settleStreetBusiness 会写），
// 而不是我从地图重算 —— 重算会掩盖「规则没开/没发」这种沉默（我在这一片反复犯的错）。
// 规则未开启时返回 ''，所以正式盘的侧栏逐字不变。
export function businessLine(state, human) {
  if (!state?.slice || !human) return '';
  const gained = human.sliceStats?.business ?? 0;
  const perShop = state.config?.streetBusinessPerShop ?? 0;
  if (!perShop) return '';
  // 已入账就先把数报出来；下面再补这一回合为什么可能没增加。
  const head = gained
    ? `营业进项已入 ${money(gained)}（每店每天 ${perShop}）`
    : `本页开着营业进项（每店每天 ${perShop}），你还没拿到过`;
  // 卡在哪一步，必须说清楚。真机现场：两间店都挂着停业，却没解释，
  // 屏上写着「还没凑齐过一条街」—— 玩家会去补地，而真正的原因是一张停业卡。
  const rows = streetBusinessStatus(state, human);
  if (rows.some(r => r.qualifies)) return `<p class="hint">${head}。</p>`;
  // 只挑最接近的那一条街来说，避免把六条街都列出来。
  // #3391t 自测抓到的错：第一版按「已持有 − 停业」排序，于是玩家刚花钱补齐的晨光街
  // （2/2 但两张停业卡正在生效）被排到了一条 1/2 的街后面，屏上提的是后者 ——
  // 玩家会以为自己买错了。排序必须先看**所有权进度**，停业只影响「什么时候到账」。
  const best = [...rows].sort((a, b) => b.owned - a.owned
    || Number(a.closed > 0) - Number(b.closed > 0)
    || b.total - a.total)[0];
  if (!best || !best.owned) return `<p class="hint">${head}：要先拿到一整条街（同一街的两间小店都归你）。</p>`;
  const gap = [];
  if (best.owned < best.total) gap.push(`还差 ${best.total - best.owned} 间`);
  if (best.closed) gap.push(`${best.closed} 间停业中（停业期满才结算）`);
  if (best.unbuilt) gap.push(`${best.unbuilt} 间还没开张`);
  return `<p class="hint">${head}：${best.street} ${best.owned}/${best.total} 间，${gap.join('、') || '条件已满足'}。</p>`;
}
// The credit is a recorded transfer; the remainder is a net, not an inferred card charge.
function operatingAccount(turn, compact = false) {
  const receipt = turn?.operatingReceipt;
  if (!receipt) return '';
  const other = turn.money - receipt.amount;
  // 3962 review：窄屏（360×640）账本只露 28px，玩家看得到 +900 却核不到手上还剩多少，
  // 也没法判断这笔值不值 —— 因为按下之前，#players 在这个视口里高度是 0（实测；
  // 发布版同样如此，属既有版面缺陷，不是本次引入），屏上读不到家底。
  // 所以回执写余额的**前后**：before 由回合报告严格反推（cash − money），
  // after 是报告里已记的 cash；两个都是已经发生的数，不重算、不改结算。
  // 宽度实测：120 局 / 1,667 个营业回合里最宽的一笔是「+2,700 / 其他 -20,000 / 26,100」，
  // 324px 一行只装得下「实收 / 其他 / 现金 A→B」；再带「营业」「回合末现金」就折行被裁。
  const b = compact ? '实收' : '营业实收';
  const span = Number.isFinite(turn.cash)
    ? ` · ${compact ? '现金' : '回合末现金'} <span data-operate-before="${turn.cash - turn.money}">${money(turn.cash - turn.money)}</span> → <b data-operate-cash="${turn.cash}">${money(turn.cash)}</b>`
    : '';
  // 紧凑形态让余额顶掉净额：净额只是前两个数相减（可推导），而余额不能。
  // 结算回看（非紧凑、宽屏）两者都留着。
  const net = !span || !compact ? ` · ${compact ? '净额' : '回合净变动'} <span data-operate-net="${turn.money}">${signed(turn.money)}</span>` : '';
  return `<b data-operate-day="${turn.day}" data-operate-paid="${receipt.amount}">${compact ? '' : receipt.street}${b} ${signed(receipt.amount)}</b>${other ? ` · ${compact ? '其他' : '其他收支'} <span data-operate-other="${other}">${signed(other)}</span>` : ''}${span}${net}`;
}

export function renderSliceInsight(el,state,p) {
  if(!el)return;
  el.hidden=!state.slice;
  if(!state.slice)return;
  const human=state.players.find(p=>p.controller==='human')??p;
  const last=human?.lastTurn;
  const rank=[...state.players].filter(q=>q.alive).sort((a,b)=>assetsOf(state,b)-assetsOf(state,a));
  const cause=last?.operatingReceipt ? null : turnCauseLine(last,human?.name);
  // #1458：两栏都是 0 时**换掉**这一行，而不是在后面再挂一句。
  // 实测（真 Edge 1280×800，同一帧、同一 365px 宽）：追加变 2 行（H 20.8→41.6），
  // 第三张卡中心从 elementFromPoint 命中变成 out-of-view（bottom 845.7→863.2）；
  // 换成「你上回合：掷出 6 点，停在 发薪处；这回合钱没动」仍是 1 行、第三张卡仍可点。
  // 「资金 +0 · 资产 +0」这两个数本来就什么也没说，换掉不丢信息。
  const bothZero=!!last&&!last.money&&!last.assets;
  const summary=last?.operatingReceipt?`展开上回合明细 · 资产 ${signed(last.assets)}`:bothZero&&cause?`你上回合：${cause}`
    :`你上回合：资金 ${signed(last?.money??0)} · 资产 ${signed(last?.assets??0)}${cause?`（${cause}）`:''}`;
  const report=last?`<details><summary>${summary}</summary><ul>${last.lines.map(t=>`<li>${t}</li>`).join('')}</ul></details>`:'';
  // 候选 C（#554）：书屋易主后，「谁在收、走邻街要付多少」必须在玩家下一次做决定时就在眼前。
  // 为什么放在侧栏而不是日志：书屋买卖只发生一次，而它的后果影响之后每一回合的路线选择。
  // 只用已有的 rentFor / properties 字段，不写状态、不消耗随机数（rentFor 是纯函数）。
  const bookPlot=state.map.plots.find(x=>x.big);
  const bookPr=bookPlot?state.properties[bookPlot.id]:null;
  const bookOwner=bookPr?.ownerId?state.players.find(q=>q.id===bookPr.ownerId):null;
  const bookRent=bookPlot?rentFor(state,bookPlot.id):0;
  // 数字用 rentFor（引擎同一个函数），所以与真实结算一致；
  // 但它随等级与旺季变（同一局里书屋从 4,000 涨到 19,200），所以必须写「现在」，
  // 否则玩家会把它当固定值。加了时效词就不再加别的字。
  // 结算页不再提示：「走邻街会付多少」是给下一回合用的，局已结束就只是噪声。
  const bookHint=!state.over&&bookOwner?`<p class="hint">书屋在 ${bookOwner.name}${bookOwner.id===human.id?'（你）':''} 手上，现在走邻街${bookPr.closed>0?`停业（还剩 ${bookPr.closed} 天）`:`付 ${money(bookRent)}`}${bookOwner.id!==human.id&&bookPr.closed<=0&&human.cash+human.deposit<bookRent?'（你付不起）':''}。</p>`:'';
  // 出局那一刻屏幕上必须能回答「我为什么停了」：否则标题只写「X 正在行动…」，
  // 玩家会以为游戏卡住（实测 seed1 take 出局时屏上只有「你的资产 0 · 当前第 — 名」）。
  // 只复用 turnCauseLine 已有的来源，不新增数字。
  // #4071 复核抓到的漏网：条件里原来还带 `p.controller!=='human'`，于是轮到**已出局的自己**时
  // 这一屏写「轮到你了」+ 灰骰子，而同屏别的座位写着「你已出局」（实测 seed 17 grow：240 局里
  // 13 局出局、63 个这样的帧）。同一个人、同一块屏，两种说法 —— 这正是本单要消灭的那类话。
  // 出局与「轮到谁」无关：只要人死了、局没结束，任何一帧都该说同一件事。
  const out=!state.over&&!human.alive;
  // #4071：在押的回合引擎不问任何决定（不进 playTurn），屏上却写「轮到你了」——
  // 玩家点什么都像没反应，也看不出哪天能动。实测 120 局 grow：在押帧 157 个、引擎提问 0 次。
  // 所以这一屏改说这一回合的真话：今天不能动、因为什么、还剩几回合、第几天能出门。
  const custody = !state.over && state.custody && state.order[state.turn] === human.id ? state.custody : null;
  // 三种停法共用一句话：都是「这个回合不能动」，差别只在还剩几回合。
  // 剩下的回合数由引擎按各自计时算好（见 flow.js beginTurn），UI 不自己推日期。
  // 能动日可能落在最后一回合之后（实测 seed 41 grow D16：屏上写「第 18 天能动」，而局长只到 16 天）。
  // 那天不会到来，写出来是空头承诺；引擎给的 inGame 就是这条界线，UI 不自己比天数。
  const canMoveLater = custody?.inGame !== false;
  // 最后一回合不能把「还剩 N 回合」和「不会再有你的回合」并排写：两半句互相拆台
  // （seed 41 D16 在医院：「还剩 1 回合不能动 · 本局结束前不会再有你的回合」）。
  // 那两个「剩余回合」落在局长之外，本来就不存在，所以这时整句不提它 ——
  // 只说这一屏要玩家知道的那件事：在哪儿、本局结束前没有你的回合了。
  const custodyWhere = custody ? `${custody.phrase ?? custody.name} · ` : '';
  const custodyText = custody
    ? canMoveLater
      ? `${custodyWhere}${custody.left > 0 ? `还剩 ${custody.left} 回合不能动` : '这回合仍不能动'} · 第 ${custody.movesOnDay} 天能动`
      : `${custodyWhere}本局结束前不会再有你的回合`
    : '';
  // 出局的人轮到自己的那一回合，标题要与别的座位一样，但要多说半句：这一回合没有你的动作。
  // 只写「剩下的回合只能看」会让人以为「这一回合还有事做」——那正是原来的毛病。
  const outText=p.controller!=='human'?'你已出局 · 剩下的回合只能看':'你已出局 · 这回合没有你的动作';
  const heading=state.over?'收摊结算':out?outText:custody?custodyText:p.controller==='ai'?`${p.name} 正在行动…`:'轮到你了';
  // #3468 复核补丁：营业按钮只写「+900 · 不走」——那说的是**得多少**，没说**放弃什么**。
  // 而「放弃什么」正是这一片要玩家看懂的那一半（#1144 同一条规矩）。
  // 只在**这一刻真有这只按钮**时才写：规则关着、或站在别处时，正式盘逐字不变。
  const operateCost=!state.over&&p.controller==='human'&&state.phase==='action'?operateCostLine(state,p):'';
  // 位置：紧跟在标题下面，而不是排在 #insight 末尾。
  // supervisor 真机（seed 3 grow 第 1 天、390×844）撞到的正是位置问题：宽屏它能露出半行，
  // 窄屏下 #insight 被压成可滚动的剩余高度（#1523/#3319c 的窄屏布局），这句话排在最后
  // ⇒ 决定了才滚到它。它说的是**按下去之前**必须读到的代价，所以必须与「轮到你了」同屏。
  // 标签从「营业的代价」改成「这一回合的两面」：原句把「停到对手店旁要付 2,000」也列在
  // 「代价」下，supervisor 真机读到会以为**做营业要付 2,000** —— 方向反了，那是留下来的好处。
  // 现在两个方向各带自己的前缀（见 operateCostLine），外层不再用一个会误读的总标题。
  // 3962：按下之前玩家只能在玩家条读到「现 46k」这种千位取整（那是既有口径，不改）。
  // 决定值不值要知道精确家底，所以把现金放在这句对照的最前面 ——
  // 实测 360×640：加前缀后仍是完整可见的一行（最宽组合也不会被裁，见 probe-cashline2）。
  const cashNow = p.controller==='human' && state.phase==='action' ? `<b data-cash-now="${human.cash+human.deposit}">现金 ${money(human.cash+human.deposit)}</b> · ` : '';
  const operateCostLineHtml=operateCost?`<p class="hint" data-operate-cost>${cashNow}${operateCost}</p>`:'';
  // #4423（supervisor 在 360×640 上抓到的产品缺口）：这一条在短屏下只有 ~16px 高，
  // 所以「少收 N」原来排在第 2 行（已收租/已付租那行）时根本不在可见条内 ——
  // 数字在 DOM 里、在视口里，却在面板条自己的滚动盒外，玩家得滚动才看得到。
  // 它必须坐在**第一行**（这一屏第一眼就是标题行），所以把徽标拼进标题行，
  // 并且不再在资产行重复同一个数（一个数字只出现一次）。
  el.innerHTML=`<div class="turn-heading" data-custody-heading="${custody ? '1' : '0'}">${heading} <span>第 ${Math.min(state.day,state.config.dayLimit)} / ${state.config.dayLimit} 天</span>${panelGapBadge(state, human)}</div>
    ${last?.operatingReceipt ? `<p class="hint" data-operate-account>上回合：${operatingAccount(last, true)}</p>` : ''}${operateCostLineHtml}
    <p>你的资产 <b>${money(assetsOf(state,human))}</b> · 当前第 ${human.alive?rank.indexOf(human)+1:'—'} 名<br>已收租 ${money(human.sliceStats.rentEarned)} · 已付租 ${money(human.sliceStats.rentPaid)}</p>
    ${businessLine(state,human)}
    ${state.day<4?'<p class="hint" data-book-lever>街心书屋第 4 天开售：带 26,000 停在它旁边。当天补给选「接盘」拿定步，普通骰也能走到。</p>':bookHint}
    ${!state.over&&!state.custody&&p.controller==='human'&&state.phase==='action'?`<p class="hint" data-card-budget>${p.cards?.length
      ? `${cardBudgetLine(state,p)}，随后${p.diceValue == null ? '掷骰' : '按「出发」'}。下次补给：${state.day>=16?'本局最后一天':`第 ${1+3*Math.ceil(state.day/3)} 天`}。<br>翻修 → 旺季；停业 → 定步。也可以留牌等时机。`
      : emptyHandLine(state,p)}</p>`:''}${report}`;
  // #4071e：这块面板在窄屏上是可滚动的剩余高度，而玩家上一屏（弃牌/补给/明细）可能把它留在
  // 半截滚过的位置。360×640 实测截图里，标题「在医院 · 本局结束前不会再有你的回合」被裁掉了
  // 上半行 —— 而这正是这一屏唯一要说的话。所以出这条提示时把面板滚回顶部。
  // 只在这一条提示上做：其它屏的用户滚动位置保持原样（那是既有的取舍，不在本次范围内改）。
  if (custody && el.scrollTop) el.scrollTop = 0;
}

// #574：把「账面回本」落到「本局真回本了吗」。
// 数据源是引擎的收租行（state.log），不另存一份状态 —— 避免两份真相分叉。
// 日志上限 400 行，实测本局全量 247 行不会被截断；若将来局变长被截断，
// 这里的数会偏小（宁可偏小也不编）。
export function actualRentByPlot(state) {
  const out = new Map();
  for (const entry of state.log ?? []) {
    const m = /^\S+ 向 \S+ 应付租金 (\d+)（([^）]+)）/.exec(entry.text);
    if (!m) continue;
    const amount = Number(m[1]);
    const plot = m[2];
    // 0 元行 = 人走过去了但那条街停业封租，不算收到钱。
    const row = out.get(plot) ?? { hits: 0, paid: 0, freeHits: 0 };
    row.hits += 1;
    row.paid += amount;
    if (amount === 0) row.freeHits += 1;
    out.set(plot, row);
  }
  return out;
}

// 一天只用末次资产快照。同分没有人严格领先，但仍与别人并列第一。
function assetRankRows(state) {
  const human = state.players.find(q => q.controller === 'human');
  if (!human || !hasUsableAssetByDay(state)) return null;
  return state.slice.assetByDay.map(({day, assets}) => {
    const values = state.players.map(q => assets[q.id]);
    const mine = assets[human.id];
    const gap = Math.max(...values) - mine;
    return {day, rank: values.filter(v => v > mine).length + 1, gap,
      tiedWith: gap === 0 ? values.filter(v => v === mine).length - 1 : 0};
  });
}

// #646：保留第一次掉出榜首的信息供差距窗口使用；它不是唯一的名次变化。
export function firstFallBehindDay(state) {
  const rows = assetRankRows(state);
  if (!rows) return null;
  const human = state.players.find(q => q.controller === 'human');
  const finalRow = rows[rows.length - 1];
  const firstRow = rows[0];
  let bestRank = Infinity, bestDay = null, lastRank1Day = null;
  let bestAlone = false, lastRank1Alone = false;
  for (const r of rows) {
    // 并列第一也算第 1 名，但“第一次达到”优先取独自第一的天，
    // 拿并列说“曾经领先”会误导（实测 keep/seed=99 第4天三人同分）。
    if (r.rank < bestRank || (r.rank === bestRank && !bestAlone && r.rank === 1 && r.tiedWith === 0)) {
      bestRank = r.rank; bestDay = r.day; bestAlone = r.tiedWith === 0;
    }
    if (r.rank === 1) { lastRank1Day = r.day; lastRank1Alone = r.tiedWith === 0; }
  }
  const busted = human.alive === false;
  const bustDay = busted ? realEliminationDay(state, human) : null;
  const tail = { bestRank, bestDay, lastRank1Day, firstDayRank: firstRow.rank,
    bestAlone, lastRank1Alone,
    finalRank: finalRow.rank, finalGap: finalRow.gap, finalDay: finalRow.day,
    busted, bustDay };
  // 首次由第一掉到非第一
  for (let k = 1; k < rows.length; k++) {
    if (rows[k - 1].rank === 1 && rows[k].rank > 1) {
      // before*：只看落在这一天「之前」的行，避免文案出现“之前曾…（晚于落下日的天）”。
      let beforeBestRank = Infinity, beforeBestDay = null, beforeBestAlone = false;
      for (let j = 0; j < k; j++) {
        const r = rows[j];
        if (r.rank < beforeBestRank || (r.rank === beforeBestRank && r.rank === 1 && r.tiedWith === 0)) {
          beforeBestRank = r.rank; beforeBestDay = r.day; beforeBestAlone = r.tiedWith === 0;
        }
      }
      return { day: rows[k].day, rank: rows[k].rank, gap: rows[k].gap,
        beforeBestRank, beforeBestDay, beforeBestAlone, ...tail };
    }
  }
  // 从未领先过：首日就不是第一（开局即落后）
  if (firstRow.rank > 1) {
    return { day: firstRow.day, rank: firstRow.rank, gap: firstRow.gap, fromStart: true, ...tail };
  }
  return null;
}

// #646：快照是否可用（天数够且每人每天都有数值）。
// 与 firstFallBehindDay 分开：后者返回 null 既可能是“一直领先”也可能是“数据不全”，
// 混用会让数据不全被说成“你全程第一”——那是编造。
export function hasUsableAssetByDay(state) {
  const days = state.slice?.assetByDay;
  if (!Array.isArray(days) || days.length < 2) return false;
  return days.every((e, i) => e?.day === i + 1
    && state.players.every(q => Number.isFinite(e.assets?.[q.id])));
}

// #912：离场屏此前只会说「追到第 N 名」或「一直没反超过」，说不出差距是在哪几天被拉开的。
// #879 已证伪「从第 N 天起开始输」这条路：同一直觉度量换一种定义就给出不同天数
// （21 局里 A=任意区间最大增量 与 C=最长连续不降段 有 14 局给出不同窗口，A 与 B 有 17 局不同），
// 写成确定转折点就是假因果。
// 所以这里只报一个能当场用盘面核对的**区间事实**：整局里 gap(j) - gap(i) 最大的那两天，
// 连同两天的落后额照写，差值让读者自己减。不写「开始输 / 反超后 / 因为 / 导致」。
// 并列时取终点天最早、再起点天最早：差距常在峰值平台停好几天，最早到达峰值那天才是「涨到顶」。
// 最大增量 <= 0（差距全期没有净增长）⇒ 返回 null，宁可不说不编一个窗口。
// 另一个不说的情况：最大增量没有**超过**全期最大单日回落。若拉开 15,000 而别处也一口气缩回 15,000，
// 「拉开得最多」就是在一对对称的起落里挑一边，玩家会把噪声当结论。实测 21 局里有 1 局（grow/13，
// 差距 3,000 冲上去又 3,000 回落，全程净变化 0）因此不说。
export function gapWideningWindow(state) {
  const rows = gapDailySeries(state);
  if (!rows) return null;
  let best = null;
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const inc = rows[j].gap - rows[i].gap;
      if (inc <= 0) continue;
      const better = !best || inc > best.inc
        || (inc === best.inc && rows[j].day < best.dayTo)
        || (inc === best.inc && rows[j].day === best.dayTo && rows[i].day < best.dayFrom);
      if (better) best = { inc, dayFrom: rows[i].day, dayTo: rows[j].day, fromGap: rows[i].gap, toGap: rows[j].gap };
    }
  }
  if (!best) return null;
  let maxDrop = 0;
  for (let k = 1; k < rows.length; k++) maxDrop = Math.max(maxDrop, rows[k - 1].gap - rows[k].gap);
  if (best.inc <= maxDrop) return null;
  return best;
}

// #646：离场屏那一句。有可用快照才说天数；否则降级为可见说明，不编。

// #926：窗口里差距涨得最多的那一天，是哪一步造成的。
//
// 为什么只写「一天」而不是「整个窗口主要因为 X」：实测 15 个说窗口的局里，
// 「整窗口主要因为 X」要同时过「两种定义（现金口径 / 资产口径）同型 + 主导类占比 ≥60%
// + 领先次类 ≥1.5 倍 + 窗口内领先者未换人」只有 4 局；
// 改成「差距涨得最多的那一天 + 当天最大单笔」后，同样苛刻的自对账下能写 8 局。
// 所以可写的只有日级句，不是窗口级归因。逐局分布见 .scratch/926-window-cause/RESULT.md。
//
// 四条硬条件，缺一不说（宁可不说，不编）：
//   ① 那天逐笔贡献加总必须正好等于当天差距增量（算术对账，不是叙事）——对不上就不写；
//      破产局几乎必然对不上（资产归零那一段没有对应的日志金额），所以自然被挡掉。
//      这也是唯一的「金额来源」保证：句子里的每个数都来自快照或该天日志行。
//   ② 当天领先者没有换人（换人时「谁涨的」会把账记到错的人头上）；
//   ③ 最大单笔占当天差距增量 ≥ 60%（否则那天不是由一步造成的）。
//      这一条同时排掉了「两笔并列」：当天增量>0 时，两笔绝对值相等必然使单笔占比 ≤50%，
//      根本过不了 60%。早先写过一条单独的并列规则，实测永远走不到，已删（留死代码比没规矩更坏）。
//
// 句子里只用两种数：快照里真实存在的天数，和那天的真实落后额。
// 不写「增量」（屏上不出现，玩家无法核），也不写「因为/导致/开始」。
// 逐日落后额仍由 gapDailySeries 提供，玩家可以自己加。
export function gapDayCauseLine(state) {
  if (!hasUsableAssetByDay(state)) return '';
  const win = gapWideningWindow(state);
  if (!win) return '';
  const days = state.slice.assetByDay;
  const human = state.players.find(q => q.controller === 'human');
  if (!human) return '';
  const gapOf = entry => Math.max(...state.players.map(q => entry.assets[q.id])) - entry.assets[human.id];
  const leaderOf = entry => state.players.reduce((a, b) => (entry.assets[b.id] > entry.assets[a.id] ? b : a));

  // 窗口内差距涨得最多的那一天
  let worst = null;
  for (let k = 1; k < days.length; k++) {
    const cur = days[k];
    if (cur.day <= win.dayFrom || cur.day > win.dayTo) continue;
    const d = gapOf(cur) - gapOf(days[k - 1]);
    if (d > 0 && (!worst || d > worst.dGap)) worst = { k, day: cur.day, dGap: d };
  }
  if (!worst) return '';
  const prev = days[worst.k - 1], cur = days[worst.k];
  const leaderNow = leaderOf(cur);
  // ② 当日领先者昨天不是最高（包括并列最高）⇒ 不说。
  // 用金额判而不是用「是不是同一个人」判：第 1 天常有三方并列，按身份判会把并列
  // 当成换人，把真能对账的句子一并挡掉（实测就是这样浪费了 2 个夹具）。
  // 金额差为 0 时，gap(昨天) 用的就是这个人昨天的资产，归因不会记错人。
  const swapAmount = Math.max(...state.players.map(q => prev.assets[q.id])) - prev.assets[leaderNow.id];
  if (swapAmount !== 0) return '';

  // 逐笔拆：领先者侧 +v，我这侧 −v。买下地（现金 −N、地产 +N）对资产净 0，不记。
  const steps = [];
  const num = s => Number(String(s).replace(/,/g, ''));
  // 升级带来的地产标价抬升：小店 +4,000/级，书屋 +8,000/级（buyPrice 口径）。
  const valStep = name => {
    const plot = state.map?.plots?.find(x => x.name === name);
    return plot?.big ? 8000 : 4000;
  };
  const add = (who, amount, label) => {
    if (!amount) return;
    if (who === leaderNow.name) steps.push({ label, s: amount, mine: false });
    else if (who === human.name) steps.push({ label, s: -amount, mine: true });
  };
  for (const entry of state.log ?? []) {
    if (entry.day !== worst.day) continue;
    const line = entry.text;
    let m;
    if ((m = /^(\S+) 实付租金 (\d+)（([^）]+)），(\S+) 收到 (\d+)/.exec(line))) {
      add(m[1], -num(m[2]), `向 ${m[4]} 付了「${m[3].trim()}」的租金`);
      add(m[4], num(m[5]), `收了 ${m[1]} 踩到「${m[3].trim()}」付的租金`);
      continue;
    }
    if ((m = /^(\S+) 经过起点 \+(\d+)$/.exec(line))) { add(m[1], num(m[2]), '经过起点'); continue; }
    if ((m = /^(\S+) 在\S*获得 (\d+)$/.exec(line))) { add(m[1], num(m[2]), '落在金钱格'); continue; }
    if ((m = /^(\S+) 纳税 (\d+)$/.exec(line))) { add(m[1], -num(m[2]), '纳税'); continue; }
    if ((m = /^(\S+) 向 (\S+) 支付 (\d+) 收购 (.+)$/.exec(line))) {
      const price = num(m[3]), mark = Math.round(price / 1.25);
      add(m[1], -price + mark, `收购「${m[4].trim()}」`);
      add(m[2], price - mark, `的「${m[4].trim()}」被买走`);
      continue;
    }
    if ((m = /^(\S+) 将 (.+?) 升到 Lv\.(\d+)（花费 (\d+)）/.exec(line))) {
      add(m[1], -num(m[4]) + valStep(m[2].trim()), `把「${m[2].trim()}」升到 Lv.${m[3]}`);
      continue;
    }
    if ((m = /^(\S+) 使用 翻修 → (.+?)，升到 (\d+) 级/.exec(line))) {
      add(m[1], valStep(m[2].trim()), `用翻修卡把「${m[2].trim()}」升到 ${m[3]} 级`);
      continue;
    }
    if ((m = /^新闻：所有人获得 (\d+)$/.exec(line))) {
      for (const q of state.players.filter(q => q.alive)) add(q.name, num(m[1]), '新闻里拿到一笔');
      continue;
    }
  }
  // ① 算术对账：逐笔合计必须正好等于当天差距增量
  const sum = steps.reduce((a, b) => a + b.s, 0);
  if (sum !== worst.dGap) return '';
  const sorted = steps.slice().sort((a, b) => Math.abs(b.s) - Math.abs(a.s));
  const top = sorted[0];
  if (!top) return '';
  // ③ 最大单笔至少占当天差距增量 60%
  if (Math.abs(top.s) * 10 < worst.dGap * 6) return '';

  const who = top.mine ? '你' : leaderNow.name;
  return `<p class="hint">差距涨得最多的是第 <b>${worst.day}</b> 天：那天${who}${top.label}，那天结束时你落后 ${money(gapOf(cur))}。</p>`;
}
// 真实退场只由付款当场写下的事实给出。旧快照可以凭当时留下的破产日志补日期，
// 但最后一天资产为 0、名下无资产都只说明“钱花完了”，不等于人已退场。
function realEliminationDay(state, human) {
  if (isEliminationDay(human.eliminatedDay)) return human.eliminatedDay;
  const idx = bustLogIndex(state, human);
  return idx < 0 ? null : state.log[idx].day;
}

// 用日终的真实名次变化串起回顾，不把最后一天仍领先当成那天才反超。
function gapTurningCore(state) {
  const rows = assetRankRows(state);
  const human = state.players.find(q => q.controller === 'human');
  const busted = human?.alive === false;
  const eliminatedDay = busted ? realEliminationDay(state, human) : null;
  const exit = busted ? (eliminatedDay == null ? '你已出局' : `第 <b>${eliminatedDay} 天</b>资金耗尽出局`) : '';
  if (!rows) {
    return '<p class="hint" data-rank-trail>本局未记录完整的逐日资产，无法指出从哪一天开始落后。'
      + (exit ? exit + '。' : '') + '</p>';
  }
  // 没有退场日期，就无法区分哪些日终名次仍然有效：只说已出局。
  if (busted && eliminatedDay == null) return `<p class="hint" data-rank-trail>${exit}。</p>`;
  const trail = busted ? rows.filter(row => row.day < eliminatedDay) : rows;
  const last = trail.at(-1);
  const firstBehind = trail.findIndex(row => row.rank > 1);
  const parts = [];
  let lastMentioned;
  const mention = (row, words) => { parts.push(`第 <b>${row.day} 天</b>${words}`); lastMentioned = row; };
  const behind = row => `落到第 ${row.rank} 名（落后 ${money(row.gap)}）`;

  if (firstBehind !== -1) {
    const fall = trail[firstBehind];
    mention(fall, firstBehind === 0 ? `就落后 ${money(fall.gap)}（第 ${fall.rank} 名）` : behind(fall));
    const after = trail.slice(firstBehind + 1);
    const recovered = after.find(row => row.rank === 1);
    const lead = after.find(row => row.rank === 1 && !row.tiedWith);
    const tie = after.find((row, i) => row.tiedWith && (!i || after[i - 1].rank > 1));
    const dropAfter = row => row && after.find(next => next.day > row.day && next.rank > 1);
    const drops = new Set([dropAfter(recovered), dropAfter(lead)]);
    // 首次追平和首次独自领先可能隔着几天，也可能根本没有追平、直接反超。
    const changes = [
      [tie, '追平第一名（同分）'],
      [lead, rows.slice(0, firstBehind).some(row => row.rank === 1 && !row.tiedWith)
        ? '重回第一（独自领先）' : '升到第一（独自领先）'],
      ...[...drops].filter(Boolean).map(row => [row, `又${behind(row)}`]),
    ];
    for (const [row, words] of changes.filter(([row]) => row).sort(([a], [b]) => a.day - b.day)) {
      mention(row, words);
    }
  } else if (firstBehind === -1 && !busted) {
    if (rows.every(row => !row.tiedWith)) return '<p class="hint" data-rank-trail>按日终资产，本局你全程都在第一位。</p>';
    if (rows.every(row => row.tiedWith)) return '<p class="hint" data-rank-trail>按日终资产，本局你每天都与别人并列第一。</p>';
    parts.push('你每天都在第一或并列第一');
  }

  if (busted) {
    parts.push(exit);
  } else if (lastMentioned !== last) {
    const ending = last.tiedWith ? '并列第一' : last.rank === 1 ? '独自领先' : `第 ${last.rank} 名（落后 ${money(last.gap)}）`;
    mention(last, `日终${ending}`);
  }
  return `<p class="hint" data-rank-trail>按日终资产：${parts.join('；')}。</p>`;
}

// 破产局不再追加差距窗口；快照不全时 gapWideningWindow 返回 null。
export function gapTurningLine(state) {
  const core = gapTurningCore(state);
  const human = state.players.find(q => q.controller === 'human');
  if (human?.alive === false) return core;
  const win = gapWideningWindow(state);
  if (!win) return core;
  // 不能把旧句重说一遍。旧句在「从第 D 天起落到第 R 名（当天落后 g）」里已经给了 D 和 g；
  // 若窗口恰好就是「第 1 天（还没落后）→ 第 D 天（落后 g）」，新句没有新信息，就只说旧句。
  // 实测 21 局里有 3 局命中这两条（grow/7；cross/7、cross/11 走的是「差距从 A 拉到 B」那句）；
  // 抑制后 15 局说、6 局不说（另 2 局破产、1 局对称摆动），逐局见 .scratch/912-gapwindow/RESULT.md。
  const hit = firstFallBehindDay(state);
  const firstDay = state.slice.assetByDay[0].day;
  if (hit) {
    // 情形一（旧句「你从第 D 天起落到第 R 名（当天落后 g），之前一直在第一位」）
    if (win.dayFrom === firstDay && win.fromGap === 0 && win.dayTo === hit.day && win.toGap === hit.gap) return core;
    // 情形二（旧句「这局你一直没反超过：第 1 天就落后 g1，结束时落后 gF」）
    if (hit.fromStart && win.dayFrom === firstDay && win.fromGap === hit.gap
        && win.toGap === hit.finalGap) return core;
  }
  // 「拉开得最多」是描述，不是因果断言：两个端点差距各自都是某一天的真实值，
  // 玩家拿屏上的逐日资产就能验；句子里刻意不写增量，免得与「金额必须来自某一天」的既有不变量冲突。
  // 起点常见是 0（第 1 天你本来就在第一位）。“第 1 天落后 0”读起来傻，
  // 但改写成“没有落后”也不用另一个数，信息量一样且更顺。
  // 起点为 0 时不说「落后 0」（读起来傻），但也**不说「在第一位」**：差距 0 只意味着没人高于你，
  // 可能是并列第一。本文件里并列从不写成“第一位”（见上面并列分支的注释），沿用同一标准。
  const startPart = win.fromGap === 0 ? '第 ' + win.dayFrom + ' 天你还没落后' : '第 ' + win.dayFrom + ' 天落后 ' + money(win.fromGap);
  const series = gapDailySeries(state);
  const detail = series
    ? `<details><summary>逐日落后第一名多少（可对着上面两个数看）</summary><p class="hint">${series.map(x => '第 ' + x.day + ' 天 ' + money(x.gap)).join(' · ')}</p></details>`
    : '';
  return core + `<p class="hint">全 ${state.slice.assetByDay.length} 天里，你和第一名的差距在第 <b>${win.dayFrom} 天到第 ${win.dayTo} 天</b>之间拉开得最多：${startPart}，第 ${win.dayTo} 天落后 ${money(win.toGap)}。</p>` + gapDayCauseLine(state) + detail;
}

// 逐日落后额，给上面那句提供可当场核对的底稿。只读快照。
// 两个使用方（找窗口 / 展开逐日）共用这一份计算，避免两处口径分叉。
export function gapDailySeries(state) {
  if (!hasUsableAssetByDay(state)) return null;
  const human = state.players.find(q => q.controller === 'human');
  if (!human) return null;
  return state.slice.assetByDay.map(entry => ({
    day: entry.day,
    gap: Math.max(...state.players.map(q => entry.assets[q.id])) - entry.assets[human.id],
  }));
}

// #949：把「你升级过的店」从**整局累计**改成**按升级那一步、按天对齐**。
//
// 改前口径（整局累计）有两个具体的错，实测 94 个升级步骤里踩到 8 次：
//   ① 升级前该店已经收到的租金被算进这一步（take/1 第 1 天付费升晨光街茶铺，整局 11,200 全来自第 4 天之后，
//      但按整局口径第 1 天那一步就已经「回本」）；
//   ② 同一间店升两次时，两次的花费被并成一次（后一步拿前一步的花费去比，反过来又拿前一步的租金去抵）。
// 所以「这一步值不值」根本读不出来 —— 玩家读到的是「这间店值不值」。
//
// 一步 = 一条升级日志行在 state.log 里的位置。它之后、同一间店下一次升级之前的租金才归它。
// 句子里的天数来自那条租金行的 day；金额来自日志原文（花费）或该段租金合计。
// 不给「值得 / 不值得」：只给现金花多少、到第几天收回、现金上还差多少。
const STEP_UP_PAID = /^(\S+) 将 (.+?) 升到 Lv\.(\d+)（花费 (\d+)）/;
const STEP_UP_FREE = /^(\S+) 使用 翻修 → (.+?)，升到 (\d+) 级/;
const STEP_RENT = /^(\S+) 实付租金 (\d+)（([^）]+)），(\S+) 收到 (\d+)/;
// 引擎每次收租写两行：先「应付租金 N（店）」（应缴），再「实付租金 N（店），O 收到 M」（实际过账）。
// 付租方现金不够时两者不等，实测真实 21 局 90 条实付行里 6 条不等（对方破产，按余额付）。
// 回本问的是「钱真到账了吗」，所以只能取实付；grow/13 第 9 天你那张街心书屋应缴 19,200、实收 14,000，
// 旧口径（读应付）把这一段多算了 5,200。
// 应付行只在没有对应实付行时兜底（老夹具与少数路径只写这一行），按同天同店同付款方配对，不重复计。
const STEP_OWE = /^(\S+) 向 (\S+) 应付租金 (\d+)（([^）]+)）/;

// 玩家每升一级，这条地在这条街上抬高多少标价（assetsOf → buyPrice 的同一口径）。
export function upgradeValueStep(state, plotName) {
  const plot = state.map?.plots?.find(x => x.name === plotName);
  return plot?.big ? 8000 : 4000;
}

// 一次踩到只记一行：{k, day, plot, paid, earned, zero, closed}，也保留没到账的到访。
// 实付行优先；应付行只在没有对上的实付行时兜底（按 天+店+付款方 配对）。
// 为什么要配对而不是相加：引擎两条都写，相加会把同一笔钱算两遍。
// 已签收的 actualRentByPlot 读的是应付，本函数刻意不复用它 —— 那个口径对「钱到没到账」偏大（见上面 6 条）。
export function rentRowsFor(state, human) {
  const log = state.log ?? [];
  const rows = [];
  const paidKeys = new Set();
  // 停业原因只写在「应付」行。实收为 0 也可能是对手没钱，不能据此推断停业。
  const closedKeys = new Set();
  const owed = [];
  log.forEach((e, k) => {
    const m = STEP_OWE.exec(e.text);
    if (!m) return;
    const plot = m[4].trim();
    const key = `${e.day}|${plot}|${m[1]}`;
    const closed = e.text.slice(m[0].length).startsWith(' · 停业中，不计租');
    if (closed) closedKeys.add(key);
    const amount = Number(m[3]);
    owed.push({ key, row: { k, day: e.day, plot, payer: m[1], owner: m[2],
      paid: amount, earned: amount, zero: amount === 0, closed } });
  });
  log.forEach((e, k) => {
    const m = STEP_RENT.exec(e.text);
    if (!m) return;
    const plot = m[3].trim();
    const key = `${e.day}|${plot}|${m[1]}`;
    paidKeys.add(key);
    rows.push({ k, day: e.day, plot, payer: m[1], owner: m[4],
      paid: Number(m[2]), earned: Number(m[5]), zero: Number(m[5]) === 0, closed: closedKeys.has(key) });
  });
  for (const { key, row } of owed) {
    if (!paidKeys.has(key)) rows.push(row); // 已有实付行，不重复计
  }
  rows.sort((a, b) => a.k - b.k);
  // 按店名切，不按收款人切：已签收的 actualRentByPlot 也只按店名，且实测 21 局里
  // 人类的店没被收购夺走过（0 条「你升级过的店收进别人口袋」），加一层过滤只会让两条口径分叉。
  // human 参数保留，只用于将来需要分人时；现在不用。
  void human;
  return rows;
}

// 把人类的每一次升级切成一步，并算出「这一步之后」的收租事实。
// 只读 state.log / state.slice.history；不写 state、不读随机数。
export function upgradeSteps(state) {
  const human = state.players?.find(q => q.controller === 'human');
  if (!human || !state.slice) return [];
  const log = state.log ?? [];
  const used = new Set();
  const steps = [];
  for (const h of state.slice.history ?? []) {
    if (h.playerId !== human.id) continue;
    for (const line of h.lines ?? []) {
      let m = STEP_UP_PAID.exec(line), paid = true, cost = 0, plot, level;
      if (m) { cost = Number(m[4]); plot = m[2].trim(); level = Number(m[3]); }
      else if ((m = STEP_UP_FREE.exec(line))) { paid = false; plot = m[2].trim(); level = Number(m[3]); }
      else continue;
      // 在日志里定位这一行：同日同文、跳过已用过的位置。找不到（历史里才有）就记 -1，
      // 这时只能按「升级天之后」切段，不能按位置切。
      let idx = -1;
      for (let k = 0; k < log.length; k++) {
        if (used.has(k) || log[k].text !== line) continue;
        idx = k; used.add(k); break;
      }
      steps.push({ line, paid, cost, plot, level,
        day: typeof h.day === 'number' ? h.day : (idx >= 0 ? log[idx].day : null), idx });
    }
  }
  // 同一间店的下一次升级是这一步的截止（含位置与天两层，任一可用就截）。
  steps.forEach((s, i) => {
    const next = steps.slice(i + 1).find(t => t.plot === s.plot);
    s.stopIdx = next?.idx >= 0 ? next.idx : Infinity;
    s.stopDay = next ? next.day : Infinity;
  });
  // 先把每条收租折成一行（真到账的金额），再去分配到各步。
  const rentRows = rentRowsFor(state, human);
  return steps.map(s => {
    const rows = rentRows.filter(r => {
      if (r.plot !== s.plot) return false;
      if (s.idx >= 0) return r.k > s.idx && r.k <= s.stopIdx;     // 位置切段：升级前的不算，下次升级之后不算
      // 没有位置可切（老夹具只有 history）时按天兜底：升级天及之后、下次升级天之前。
      if (typeof s.day === 'number' && r.day < s.day) return false;
      return r.day <= s.stopDay;
    });
    const hits = rows.length;
    const earned = rows.reduce((a, r) => a + r.earned, 0);
    const zeroHits = rows.filter(r => r.zero).length;
    const rentHits = hits - zeroHits;
    const closedHits = rows.filter(r => r.closed).length;
    // 免费翻修没有现金成本，只记到访和实收，不设回本门槛。
    const target = s.paid ? s.cost : null;
    const value = upgradeValueStep(state, s.plot);
    // 记分口径要收够的数：花出去的钱里有一部分变成了地产标价，仍在你的资产里。
    const cashNeed = s.paid ? Math.max(0, s.cost - value) : null;
    let firstDay = null, acc = 0;
    if (s.paid) {
      for (const r of rows) { acc += r.earned; if (acc >= s.cost) { firstDay = r.day; break; } }
    }
    const status = !s.paid ? 'free' : earned >= s.cost ? 'ok' : 'unread';
    const cashShort = status === 'unread' && cashNeed > 0 && earned >= cashNeed;
    // #981：付费档的「0 次踩到」必须能分清「没人来」和「来了但钱记在下一步」。
    // 只看整局两个数，不改窗口口径：wholeHits = 本局该店一共被踩几次；
    // afterUpHits = 这次升级之后（含下一次升级之后）一共几次。两个都只是数，不写因果。
    const wholeHits = rentRows.filter(r => r.plot === s.plot).length;
    const afterUpHits = rentRows.filter(r => r.plot === s.plot
      && (s.idx >= 0 ? r.k > s.idx : (typeof s.day !== 'number' || r.day >= s.day))).length;
    const step = { ...s, hits, earned, zeroHits, rentHits, closedHits, target, value, cashNeed, firstDay, state: status, cashShort,
      wholeHits, afterUpHits };
    step.verdict = stepVerdict(step);
    return step;
  });
}

// 只有付费且该段租金真的够本才写「已回本」，并在有记录时注明首次够本的日期。
function stepVerdict(step) {
  if (!step.paid) {
    const closeNote = step.closedHits ? `（其中 ${step.closedHits} 次撞上停业，没收钱）` : '';
    const rent = step.earned > 0 ? `实收租金 ${money(step.earned)}` : '没收到租金';
    return `这一步没花钱；被踩 ${step.hits} 次，${rent}${closeNote}`;
  }
  if (step.hits === 0) {
    // #981：并列给出两种次数，区分「没人来」和「人来了，但记在下一步」。
    return `账面回本没兑现`
      + `（本局这间店一共被踩 ${step.wholeHits} 次，这次升级之后 ${step.afterUpHits} 次）`;
  }
  if (step.earned === 0) return '账面回本没兑现';
  if (step.earned >= step.target) {
    const when = step.firstDay != null ? `，第 ${step.firstDay} 天收回本钱` : '';
    return `已回本${when}`;
  }
  if (step.cashNeed > 0 && step.earned >= step.cashNeed) {
    // 最容易被写成谎的一档：记分上已经不亏，但现金还没收回。必须两个都写。
    // 现金缺口只能是 花 − 已收（C − R）。写成 C − V − R 会把 V 和 R 各扣一次，
    // 得到负数的「现金还差 -1,000」—— 那既算错又读起来荒谬。这里 C − R > 0 由上面的分支保证。
    return `记分上不亏（花 ${money(step.cost)} 里 ${money(step.value)} 变成地产标价），`
      + `现金还差 ${money(step.cost - step.earned)}`;
  }
  return '还不够本';
}

// #993：加盖**之前**的可算数字。
// K = ceil(花费 / 升级后每次足额租金)，unit 现场用 rentFor 算（升级后等级），不写常数、不插值。
// K 是条件句：足额踩满 K 次就一定够本（算术上成立）；它**不是**「会有人来」的承诺。
// 所以旁边必须并排这张盘的实测落地分布 —— 否则玩家会把 K 读成预测。
// 分布来自 .scratch/993-forward-k/landing-stats.json：72 局（grow/take/cross × seed 1–24），
// 单位为「局」，不是百分比：写「0 次 52 局」比写「72%」更难被误读成概率。
// 这张表随 AI 策略/棋盘变化而失效；新增店必须重新生成，由 test/build-forward-k.test.js 守着。
export const LANDING_STATS = {
  games: 72, seeds: 'grow/take/cross × seed 1–24',
  note: '整局该店被踩到的次数（含撞上停业、没收钱的那次）',
  table: {
    '晨光街小店': [52, 18, 2], '晨光街茶铺': [57, 12, 3],
    '晚风街小店': [63, 7, 2], '晚风街茶铺': [59, 12, 1],
    '灯火街小店': [44, 25, 3], '灯火街茶铺': [35, 27, 10],
    '月色街小店': [63, 9, 0], '月色街茶铺': [66, 6, 0],
    '西巷小店': [64, 8, 0], '西巷茶铺': [63, 9, 0],
    '东巷小店': [65, 6, 1], '东巷茶铺': [63, 8, 1],
    '街心书屋': [30, 23, 19],
  },
};

// 升级“后”的每次足额租金：临时把等级 +1 读 rentFor，立刻恢复（与 flow.js 给加盖算回本同构）。
// 停业（closed>0）时 rentFor 给 0 —— 那时算不出每次到手价，必须照实说，不能编一个 K。
export function buildForwardK(state, plotId, cost) {
  const pr = state.properties?.[plotId];
  if (!pr) return null;
  // #3391z（supervisor 在公开版 seed 3 第 6 天亲手撞到的真缺陷）：
  // 这里以前用**升级后的全额租金**做 K，而这笔加盖真正多赚的是**增量**。
  // 实例：月色街茶铺 2,000 → 4,000，费用 10,000。
  //   旧算法 10,000 / 4,000 = **3 次**（屏上就这么写的）；
  //   正确 10,000 / 2,000 = **5 次**（这笔钱真正要多收几次才回来）。
  // 差在：不盖也能收到那 2,000，所以那部分不能算进「这笔投资」的回本。
  const saved = pr.level;
  let before = 0, after = 0;
  try {
    before = rentFor(state, plotId);
    pr.level = (saved ?? 0) + 1;
    after = rentFor(state, plotId);
  } finally { pr.level = saved; }
  const gain = after - before;
  if (!(gain > 0)) return { unit: 0, gain: 0, before, after, level: saved, K: null, closed: (pr.closed ?? 0) > 0 };
  // #3391zp3：level 带出去，让两句季节账用同一个「升级前等级」重新读一遍两种口径。
  // #3391zp4（复核 #3446 第⑤条）：K 不在这里自己 ceil —— 这个仓的规矩是
  // 「整个仓库只有一个 ceil 实现」（payback.roundsToRecover）。上一版让这一行又写了一遍。
  return { unit: gain, gain, before, after, level: saved, K: roundsToRecover(cost, gain), closed: false };
}

// 屏上那一行。返回 '' 表示“此刻没什么可说”（非切片模式 / 不知道这间店），
// 但**只要 unit 算得出或这条街在停业，就必须有话说** —— 沉默不是一种回答。
export function buildForwardLine(state, plotId, cost) {
  if (!state?.slice) return '';
  const plot = state.map?.plots?.find(x => x.id === plotId);
  if (!plot || !Number.isFinite(cost)) return '';
  const info = buildForwardK(state, plotId, cost);
  if (!info) return '';
  if (info.unit === 0) {
    return '这条街正在停业，此刻每次到手价是 0，算不出要几次 —— 停业结束前这笔本钱没有回收路径。';
  }
  const st = LANDING_STATS.table[plot.name];
  // #1143：这句也是 72 局常数，不能挂「本盘」。
  const dist = st
    ? `同规则 ${LANDING_STATS.games} 局里，这间店整局被踩到：0 次 ${st[0]} 局 / 1 次 ${st[1]} 局 / 2 次及以上 ${st[2]} 局（含撞上停业那次）。`
    : '这间店没有实测落地分布，“会不会来够”这盘没有数据。';
  // #1044：主句换成「值不值」，K 降为尾部上限说明。
  //
  // 为什么换（#998 实测）：K 是算术上成立的上界，但 21 局里 130 条提议、印 K 122 条，
  // K 被真达到 0 次（跨臂最多 4/354）。根因是账不是几何——真发生的付费升级花掉 990,000，
  // 而全场租金合计只有 468,600。把「满 K 次」放在主句，等于让玩家按一个不会发生的条件做决定。
  //
  // 现在的主句只陈述本盘实测的两个数：这一笔占整局全场租金多少、有几局的整局租金还不够这一笔。
  // K 句逐字保留在上界的位置（#993 已签的不变量：不许写成「才够本/至少要」，
  // 因为 grow/7 街心书屋 K=4 却在 2 次足额 + 1 次少付时就收回 37,000）。
  // #3450：这里紧跟着会印 0/1/2+ 分布，所以池子句不再重复那句「平均每局被踩 X 次」（同一个统计两遍）。
  const share = poolShareLine(cost, plot.name, { withHits: false });
  // #3391zp2：把 cost 传进去 —— 确认框里那句除法（花费 ÷ 每次多收）与流水行同源。
  // 上一版只传 (unit, K, full)，于是屏上有全额、却没有「拿哪个数去除」；
  // supervisor 重走 seed 3 时正是拿 4,000 去除了 10,000。
  // #3391zp3：把季节那两句也接上 —— 这一笔若是旺季价，读者必须知道旺季结束后要几次。
  // seasonLength 现读（不写死）：平常那一支要靠它说清「旺季只有几天，那几次得在这几天里踩到」。
  const kLine = poolKLine(info.unit, info.K, info.after, cost, seasonTerms(state, plotId, info.level), seasonLength(state));
  return `${share}${dist}${kLine}`
    + `这句不是“会有人来”的预测。`;
}

// #1144：加盖那一刻的**机会成本** —— 花这笔 vs 不花这笔能换到什么。
//
// 为什么要这一句：#1143 把主句换成了诚实的 72 局常数（「这一笔占全场租金 64.3%」），
// 玩家知道贵，却不知道**不花它**能换到什么，所以按下去之前仍然只有一个数在眼前。
// 这一句补的是另一边，且只收本局账本里的数（rentFor / buyPrice / cheapestBuyable / 现金）。
//
// 口径纪律（用户 #1144 判据第 1 条，会真触发）：
//   这句的每个数都来自**本局**，所以句首必须写「本局账本」，且必须明说它和上面那句 72 局常数不是一回事。
//   两句并排出现时，读者要能分出哪句在说这局、哪句在说 72 局。
//   因此本函数**只**返回本局侧的数，不去引用 RENT_POOL —— 换算就是把两个口径混起来。
//
// 40 种子实测（.scratch/1144-opportunity/probe-opp.mjs，默认盘 seed 1–40）：
//   261 条加盖提议，216 条能同时印出两边；同口径可比的 215 条里，
//   加盖每元换的每回合租金更高的 124 条、买地更高的 91 条、相等 0 条（中位比值 1.07）。
//   ⇒ 这一格真的会翻转决定，不是摆设。35 条此刻无替代地（照实说），14 条停业（由已签句说）。
//
// 只读 state：临时改等级/归属读 rentFor 后立刻恢复，与 buildForwardK / render.js:653 同构。
export function buildOpportunityLine(state, plotId, cost, viewer) {
  if (!state?.slice) return '';
  const plot = state.map?.plots?.find(x => x.id === plotId);
  // 看的人由调用方传：猜测「human 座位」会在无人类座位的局（批量评估）里静默返回空，
  // 而空返回值看不出是「没什么可说」还是「找错了人」——上一版就是这么全空的。
  const p = viewer ?? state.players?.find(q => q.controller === 'human');
  if (!plot || !p || !Number.isFinite(cost)) return '';
  // 只对「这间店的主人」说这笔账：别人屏幕上看到的是别人的选择，现金与替代物都不是他的。
  if (state.properties?.[plotId]?.ownerId && state.properties[plotId].ownerId !== p.id) return '';
  const pr = state.properties?.[plotId];
  if (!pr) return '';
  // 停业街交给已签的停业句（口径更准，不在这里重复说一遍）。
  if ((pr.closed ?? 0) > 0) return '';

  const before = rentFor(state, plotId);
  const savedLevel = pr.level;
  let after = 0;
  try { pr.level = (savedLevel ?? 0) + 1; after = rentFor(state, plotId); }
  finally { pr.level = savedLevel; }
  const gain = after - before;
  // 算不出增量（升级后仍然收不到租）时不许编，交给已签的 buildForwardLine 去说。
  if (!(gain > 0)) return '';

  // 句长受版面约束：加盖框已有 154px 的 72 局句，再加太长会把「加盖」按钮顶出可视区。
  // 所以写成一句紧凑话，不用「从…变成…（多…）」那种三段式。
  const head = `本局账本：花 ${money(cost)}，每次被踩到 ${money(before)}→${money(after)}（+${money(gain)}）。`;
  const tag = '以上是本局当场值，不是上面的 72 局常数。';

  const alt = cheapestBuyable(state, p);
  if (!alt) {
    // 判据第 4 条：没有替代物就照实说，不印 0、不留空。
    return `${head}此刻没有可买的无主地，这笔钱换不到地；不花就留着 ${money(p.cash)}。${tag}`;
  }

  const apr = state.properties[alt.id] ?? {};
  const savedAlt = { ownerId: apr.ownerId, level: apr.level };
  let altRent = 0;
  try {
    state.properties[alt.id] = { ...apr, ownerId: p.id, level: apr.level ?? 0 };
    altRent = rentFor(state, alt.id);
  } finally { state.properties[alt.id] = { ...apr, ...savedAlt }; }

  const short = (p.cash ?? 0) < alt.price;
  // 替代地是空地：买下收不到租，那是另一个决定（还要再花一笔加盖），不许写成等价选项。
  let altPart;
  if (short) {
    altPart = `现金 ${money(p.cash)}，还差 ${money(alt.price - p.cash)} 才够买 ${alt.name}（${money(alt.price)}）`
      + (altRent > 0 ? `，它每次被踩到收 ${money(altRent)}。` : '，那块地还是空地。');
  } else if (altRent > 0) {
    altPart = `不花它，现金 ${money(p.cash)} 够买 ${alt.name}（${money(alt.price)}），它每次被踩到收 ${money(altRent)}。`;
  } else {
    altPart = `不花它，现金 ${money(p.cash)} 够买 ${alt.name}（${money(alt.price)}），但那是空地，`
      + `买下收不到租，还要再花 ${money(buildCost(1))} 加盖才收租。`;
  }
  return `${head}${altPart}${tag}`;
}

// #3334：付费加盖那一屏，把「付」与「不付」到底换到什么的差**算出来**。
//
// 这一屏是正常首局最早的一处花钱决定（真入口 seed 1 三种起手都是第 2 个决策）：
// 停在自家小店旁，问你要不要花 10,000 把这间从 Lv1 升到 Lv2。改前它只说
// 「剩余现金 32,000，估值增加 4,000」—— 读起来像赚了 4,000，实际是现金 -10,000、
// 标价 +4,000，**总资产当场少 6,000**（.scratch/3334/net.mjs 用真 buildPlot 量过：
// 58,000 → 52,000，三种起手一样）。
//
// 更关键的是屏上没说这一下与手里那张「翻修」卡的关系：
//   playTurn 的顺序是 补给 → 出牌(actionPhase) → 移动 → 落地 → 这里的 build 提示，
//   所以提示出现时本回合出牌阶段**已经过去**，翻修卡只能下个回合用。
//   于是同一条街上真正有三条路，代价完全不同（引擎算，不是我推）：
//     付这 10,000，下回合翻修卡再升这间  → 两步到 Lv3，共花 10,000
//     不付，下回合翻修卡升这间          → 到 Lv2，共花 0；要到 Lv3 再付 15,000
//                                      ⇒ 「先付费再翻修」比「先翻修再付费」省 5,000
//     付这 10,000，翻修卡留给另一间      → 两间都 Lv2，共花 10,000
//   这三条的差价是真的（.scratch/3334/net.mjs order：paidFirst 花 10,000 / freeFirst 花 15,000，
//   都到 3 级），但改前屏上一个字都没有 —— 玩家只能看到「10,000 换 +4,000」。
//
// 口径：每个数都当场算（buyPrice / buildCost / rentFor 同源），不写常数；
// 只对店主人说（别人的店不是他的选择）；停业街由已签的停业句负责，不在这里重复。
// 只读 state：临时改等级读 buyPrice 后立刻恢复，与 buildForwardK / buildOpportunityLine 同构。
export function buildOrderLine(state, plotId, cost, viewer) {
  if (!state?.slice) return '';
  const plot = state.map?.plots?.find(x => x.id === plotId);
  const p = viewer ?? state.players?.find(q => q.controller === 'human');
  if (!plot || !p || !Number.isFinite(cost)) return '';
  const pr = state.properties?.[plotId];
  if (!pr) return '';
  if (pr.ownerId && pr.ownerId !== p.id) return '';
  if ((pr.closed ?? 0) > 0) return '';
  const max = state.config.maxLevel ?? 3;
  const lv = pr.level ?? 0;
  if (lv <= 0 || lv >= max) return '';

  // 标价增量：与 assetsOf / buyPrice 同一把尺子（临时升一级读价，立刻恢复）。
  const mark0 = buyPrice(state, plotId);
  const saved = pr.level;
  let mark1 = mark0;
  try { pr.level = saved + 1; mark1 = buyPrice(state, plotId); }
  finally { pr.level = saved; }
  const markGain = mark1 - mark0;
  const net = markGain - cost;              // 当场总资产变化（负数 = 这一下净变少）
  const after = lv + 1;

  // 第一段：这一下当场换了什么。三个数一起给，因为旧屏只给了中间那个（「估值增加 4,000」）。
  const head = `付这笔：现金 -${money(cost)}，标价 +${money(markGain)}，`
    + (net === 0 ? '总资产不变。' : `总资产 ${signed(net)}。`);

  // #3335：本局最后一天没有「下回合」—— 放弃之后直接收摊，再没有出牌阶段。
  // 主管在 90f15f9 的真机上抓到（seed 4 街角店主，第 16 天晨光街小店）：屏上仍写着
  // 「翻修卡下回合免费升」，按放弃后直接结算，那句话承诺的动作永远不存在。
  // 所以最后一天只说这局真的还能做的事，不写任何「下回合」。
  const lastDay = state.day >= (state.config?.dayLimit ?? Infinity);

  // 第二段：不付会怎样。翻修卡是免费一级，但它只能在**下个回合的出牌阶段**用
  // （本回合出牌阶段已过：flow.js 的 playTurn 顺序是 出牌 → 移动 → 落地 → 这个提示）。
  if (!p.cards?.includes('worker')) {
    if (lastDay) {
      return head + `这是本局最后一天，没有下回合：不付就停在 ${lv} 级。`;
    }
    const nextCost = after < max ? Math.round(buildCost(after + 1) * state.priceIndex) : null;
    return head + (nextCost
      ? `手上没有翻修卡，下一级还要付 ${money(nextCost)}。`
      : '手上没有翻修卡，这一下就到顶了。');
  }

  const others = state.players.filter(q => q.team === p.team)
    .flatMap(q => q.properties).filter(id => {
      const q = state.properties[id];
      return id !== plotId && q && (q.level ?? 0) > 0 && (q.level ?? 0) < max && !(q.closed > 0);
    });
  const otherId = others[0];
  const otherPlot = otherId ? state.map.plots.find(x => x.id === otherId) : null;
  // 卡打到另一间时升的是**它自己的**下一级，不是这间升完的等级 —— 别把两个数当成一个。
  // 这一句在 390×844 上是最贵的一段（#3264 已签：这一屏内容不滚），而实测它最弱：
  // grow 31 局里「卡给这间」与「卡给另一间」相等 24 局（.scratch/3334/three-arms.mjs）。
  // 所以只留「打到哪、到几级」两个事实，不留那句「两间都往前走一步」的解释。
  const otherAfter = otherId ? (state.properties[otherId].level ?? 0) + 1 : null;
  const otherPart = otherPlot ? `卡也可留给${otherPlot.name}（到 ${otherAfter} 级）。` : '';
  if (lastDay) {
    // 最后一天：卡还在手上也用不出去了 —— 别写「下回合」。对手另一间同样来不及。
    return head + `这是本局最后一天，没有下回合：不付就停在 ${lv} 级，翻修卡再也用不上。`;
  }
  if (after >= max) {
    // 到顶：不付，卡下回合也能免费送到同一级 —— 差别只剩「早一回合」。
    return head + `不付，翻修卡下回合也能免费把它送到 ${max} 级：这一下买到的只是「早一回合」。` + otherPart;
  }

  // 还能再升一级：顺序会改变总价（先付费升级便宜、先免费升级贵）。
  // 实测（真 buildPlot + 真 useCard）：先付再免费 10,000 到 3 级，先免费再付 15,000 到同一级。
  const paidThenFree = cost;                                                // 付 + 免费 → after+1
  const freeThenPaid = Math.round(buildCost(after + 1) * state.priceIndex);  // 免费 + 付 → 同一级
  const fork = `不付：翻修卡下回合免费升到 ${after} 级。`
    + `两步到 ${after + 1} 级，先付再免费 ${money(paidThenFree)}`
    + ` / 先免费再付 ${money(freeThenPaid)}（差 ${money(freeThenPaid - paidThenFree)}）。`;
  return head + fork + otherPart;
}

// 同店按时间切段。免费翻修留在升级时间线上，但不参与付费回本统计。
export function stepPaybackSection(state) {
  const steps = upgradeSteps(state);
  if (!steps.length) return '';
  const rows = steps.map(s => {
    const head = `${s.plot}（${s.paid ? `花 ${money(s.cost)}` : '免费翻修'} 升到 ${s.level} 级，第 ${s.day} 天）`;
    const closed = s.closedHits ? `（其中 ${s.closedHits} 次撞上停业）` : '';
    const result = s.paid
      ? `被踩 ${s.hits} 次${closed}；收到租金 ${s.rentHits} 次，共 ${money(s.earned)} — ${s.verdict}`
      : s.verdict;
    return `<li>${head}：${result}</li>`;
  }).join('');
  const plots = new Set(steps.map(s => s.plot));
  const zeroPlots = [...plots].filter(name => !steps.filter(s => s.plot === name).some(s => s.hits > 0)).length;
  const paid = steps.filter(s => s.paid);
  const done = paid.filter(s => s.state === 'ok').length;
  const paidSummary = paid.length ? `付费 ${paid.length} 步，${done} 步回本` : '无付费升级';
  const freeCount = steps.length - paid.length;
  const freeSummary = freeCount ? `；免费翻修 ${freeCount} 步` : '';
  return `<details><summary>升级后的租金与付费回本（${plots.size} 间店：${paidSummary}${freeSummary}；${zeroPlots} 间升级后没被踩到）</summary>`
    + `<ul>${rows}</ul>`
    + `<p class="hint">一步只算它之后、同一间店下次升级之前的租金；升级前那间店收的租不算在这一步里。`
    + `注意：一局只有 ${state.config.dayLimit} 天，很多店只是没等到人来，不一定是这一步选错。这里说的是本局实况，不是评价。</p></details>`;
}
// #3337：结算屏最后那句「下局试试」曾经是**三条按起手写死的推销句**，与本局发生了什么无关。
//
// 实测那三条里有一条是坑（300 seed 配对，真入口、同一套 AI）：
//   街角店主被建议「带现金收购别人养好的店」→ 强制第一次补给选收购并在之后用掉这张卡，
//   胜 126→60/300（McNemar onlyArm/onlyBase 28/94，chi²=34.63），终局资产均值 −20,945。
//   机会买家自己的招牌包同样：117→17/300（chi²=79.04）。
//   原因是引擎算术：收购价 = 标价 ×1.25，且全款进对手口袋（economy.acquisitionPrice），
//   而对手的店在整局里只被踩到 0.94 次。
//
// 更糟的是这三条**从来不提本局真正的杠杆**。整局事实（900 局，3 起手 × 300 seed）：
//   · 街心书屋（26,000，第 4 天开售）：45.6% 的局被人买下，47% 的局最后在对手手里，
//     7.4% 全程没人买；对手持有时每踩到一次收 9,374。
//     同 seed 配对：原本没买、这一臂买了的 40 局里，胜 12→32，终局资产 +19,805（chi²=15.04）。
//   · 80% 的局结束时有一条「只拿一半」的街；同街两间把 Lv1 的单次租金 2,000→2,800。
//   这两条都比「收购」值钱，而旧文案一个字都没提。
//
// 所以这里换成**一句话，全部数从本局 state/log 算**：本局把钱漏在哪、下一局那一步怎么不一样。
// 不给推荐口气，不预测输赢，不写本局没发生的事；数字一律来自引擎状态或日志原文。
// 判据：test/next-game-line.test.js（每个分支的数都可回算；「收购」不得出现在这句里）。
const MARKET_PLOT = 'market';

// 本局谁在哪天买下了某块地（日志原文，不是推算）。
function boughtLog(state, name) {
  for (const entry of state.log ?? []) {
    const m = /^(\S+) 买下 (.+?)（支付 (\d+)）/.exec(entry.text);
    if (!m || m[2] !== name) continue;
    return { by: m[1], day: entry.day, price: Number(m[3]) };
  }
  return null;
}

// 人类为某间店实付过的租金合计（与 rentRowsFor 同一口径：只认实付行）。
function rentPaidOn(state, human, name) {
  let sum = 0, hits = 0;
  for (const entry of state.log ?? []) {
    const m = /^(\S+) 实付租金 (\d+)（([^）]+)），(\S+) 收到 (\d+)/.exec(entry.text);
    if (!m || m[1] !== human.name || m[3] !== name) continue;
    sum += Number(m[2]); hits += 1;
  }
  return { sum, hits };
}

// 人类从某间店实收过的租金：金额与次数（同样只认实付行，只看收款方是不是我）。
function rentEarnedOn(state, human, name) {
  let sum = 0, hits = 0;
  for (const entry of state.log ?? []) {
    const m = /^(\S+) 实付租金 (\d+)（([^）]+)），(\S+) 收到 (\d+)/.exec(entry.text);
    if (!m || m[4] !== human.name || m[3] !== name) continue;
    sum += Number(m[5]); hits += 1;
  }
  return { sum, hits };
}

// #4423：收租被砍了多少、为什么 —— 面板与结算用同一句话（rent-gap.js 唯一实现）。
// 没有差额时返回空串：绝大多数局不该多一行。
// 一行只装得下第一笔；还有更多时用汇总句，不刷屏。
export function rentGapLine(state, human, { compact = false } = {}) {
  if (!human) return '';
  const sum = rentGapSummary(state, human.name);
  if (!sum.hits) return '';
  const first = sum.rows[0];
  const more = sum.hits > 1
    ? `（另有 ${sum.hits - 1} 笔，合计差 ${money(sum.gap)}）`
    : '';
  const text = `${rentGapSentence(first)}${more}`;
  if (compact) return `<span data-rent-gap="${sum.gap}">${text}</span>`;
  // 三句，对应玩家真正要问的三件事；金额与原因都来自上面那一行事实。
  return `<div class="hint" data-rent-gap="${sum.gap}"><p>收租少收过：${text}</p>`
    + `<p>${rentGapCause(first)}</p><p>${rentGapAdvice(first)}</p></div>`;
}

// 面板标题行的徽标：只多一个短句，且它是**第一行**（360×640 下这条带只有约 16px 高）。
// 差额与结算页那句出自同一个 rentGapSummary，所以两边不可能各报一个数（#4423 要的就是这个等式）。
//
// #4476：原来写「少收 6,400」—— 盲读的人（docs/evidence/receipt-4423/blind-4457-read.md）
// 读到的是「我的收入少了，但少了哪条街、少的是租金还是别的，屏上没给」。
// 所以徽标带上指称物：一笔时写店名（短屏最窄处也放得下），多笔时写「N 笔租」。
// 只加指称物，不加金额、不加原因 —— 原因仍只在结算页那三句里，一个数字仍然只出现一次。
function panelGapBadge(state, human) {
  const sum = rentGapSummary(state, human?.name);
  if (!sum.hits) return '';
  const short = sum.hits === 1 ? sum.rows[0].plot : `${sum.hits} 笔租`;
  return `<b class="gap-badge" data-rent-gap="${sum.gap}" data-rent-gap-plot="${sum.hits === 1 ? sum.rows[0].plot : ''}" title="应收减实到，百分点在结算页">少收 ${money(sum.gap)} · ${short}</b>`;
}

// 我自己停在某间店旁边几次。引擎里这一步只问「要不要加盖」，从不收租 ——
// 所以这个数正好是「我走了那条路却什么都没拿到」的次数（#3338）。
function ownStopsOn(state, human, name) {
  let hits = 0;
  for (const entry of state.log ?? []) {
    if (!new RegExp(`^${human.name} 停在 \\S+，旁边是 ${name}$`).test(String(entry.text))) continue;
    hits += 1;
  }
  return { hits };
}

// 人类付过的最大一笔租。这是「本局最贵的一停」，**不是**出局原因：它可能已经付清了。
function biggestRentPaid(state, human) {
  let best = null;
  for (const entry of state.log ?? []) {
    const m = /^(\S+) 实付租金 (\d+)（([^）]+)），(\S+) 收到 (\d+)/.exec(entry.text);
    if (!m || m[1] !== human.name) continue;
    const amount = Number(m[2]);
    if (!best || amount > best.amount) best = { amount, plot: m[3], day: entry.day };
  }
  return best;
}

// 破产那一刻到底发生了什么：应付多少、实际付得出多少、哪块地。只认引擎写的那两行。
//
// #3337b（supervisor 在 5ec96f8 上抓到的）：这一支原来用的是「人类付过的**最大**一笔租」，
// 于是 grow/seed 19 被写成「第 12 天你为街心书屋一次付了 9,600，付不出就出局了」——
// 而日志里那一笔**付清了**（实付 9,600），真正出局是第 16 天的同一间店：
// 应付 9,600、实付 4,400、日志里写着 `付不出 9600（租金），破产`。
// 两个数字都是真的，但句子把「最大的一笔」当成了「击穿的那一笔」——
// 这是编造因果，比不说更坏。
//
// 所以这里只读引擎自己写的破产行，再回头找同一笔的应付行与实付行来补全口径；
// 找不到就返回 null，让调用方降级到一句不含因果的话。
const BUST = /^(.+) 付不出 (\d+)（([^）]*)），破产$/;
const isEliminationDay = day => Number.isInteger(day) && day > 0;
const OWED = /^(\S+) 向 (\S+) 应付租金 (\d+)（([^）]+)）/;
const PAID = /^(\S+) 实付租金 (\d+)（([^）]+)），(\S+) 收到 (\d+)/;

function bustLogIndex(state, human) {
  // 旧日志只写名字，没有玩家 ID；同名时不能确认是哪一位。
  if (state.players.filter(p => p.name === human.name).length !== 1) return -1;
  const log = state.log ?? [];
  const recorded = isEliminationDay(human.eliminatedDay);
  return log.findIndex(({day, text}) => isEliminationDay(day) && (!recorded || day === human.eliminatedDay)
    && BUST.exec(text)?.[1] === human.name);
}

function bustEntry(state, human) {
  const idx = bustLogIndex(state, human);
  if (idx < 0) return null;            // 没写破产行：不编因果
  const log = state.log;
  const fail = BUST.exec(log[idx].text);
  const amount = Number(fail[2]);
  const reason = fail[3];
  const day = log[idx].day;
  // 同一天、同一付款方、同一金额的应付行给出店名；实付行给出真实付得出来的钱。
  let plot = null, paid = null;
  for (let k = Math.max(0, idx - 8); k < log.length; k++) {
    const e = log[k];
    if (e.day !== day) continue;
    const o = OWED.exec(e.text);
    if (o && o[1] === human.name && Number(o[3]) === amount && !plot) plot = o[4];
    const p = PAID.exec(e.text);
    if (p && p[1] === human.name && (plot ? p[3] === plot : true) && paid == null) paid = Number(p[2]);
  }
  return { day, amount, reason, plot, paid };
}

export function nextGameLine(state) {
  const human = state.players?.find(q => q.controller === 'human');
  const plots = state.map?.plots ?? [];
  if (!human || !plots.length) return '';
  const props = state.properties ?? {};

  // ① 破产：说出真正把它击穿的那一笔（应付 / 实付 / 哪块地），而不是「付过的最大一笔」。
  // 两者不是同一件事：#3337b 之前这句把一笔**付清了**的 9,600 说成了出局原因。
  if (human.alive === false) {
    const bust = bustEntry(state, human);
    if (bust && bust.amount != null) {
      const tail = bust.paid == null ? '' : `，你只付得出 ${money(bust.paid)}`;
      const where = bust.plot ? `为${bust.plot}` : '一笔租金';
      return `在这笔之前留够现金：第 ${bust.day} 天${where}应付 ${money(bust.amount)}${tail}，付不出就出局了。`;
    }
    return '先留住一次租金的现金再买地：这一局你的资金先耗尽了。';
  }

  // ② 街心书屋：本片测到最大的正杠杆（同 seed 配对 40 局：胜 12→32，资产 +19,805）。
  const market = plots.find(x => x.id === MARKET_PLOT);
  if (market) {
    const pr = props[MARKET_PLOT];
    const owner = state.players.find(q => q.id === pr?.ownerId);
    const name = market.name;
    const price = market.price ?? 0;
    const fromDay = market.availableFromDay ?? 1;
    const took = boughtLog(state, name);
    if (owner && owner.team === human.team) {
      // 我拿到了：本局拿到的不再是问题，下一局的问题是「拿到之后拿它做什么」。
      //
      // #3338 修的两个真缺陷（supervisor 在 a7564dd 的真机上抓到）：
      //
      // ① 价报错了一倍。书屋是 big：flow.js 的 buildPlot 与 groundPhase 的加盖询问都写
      //    `pr.big ? 30_000 : buildCost(...)`。这里原来用 buildCost(lv+1)，于是 2→3 级报 15,000，
      //    引擎实际扣 30,000（.scratch/3338/upcost.mjs：charged=30000）。现在走 bigBuildCost。
      //
      // ② 更糟的是那句「下一局把它放在你的路线上（停步的落点选它旁边）」。
      //    引擎里租金只在**别人**踩到时才收（flow.js groundPhase：自己站自己的店旁边只走
      //    「要不要加盖」的询问）。supervisor 那一局（grow/seed 9）他自己停在书屋旁边 7 次，
      //    一分钱也没收到，结算却叫他下次再走这条路 —— 玩家照做只会重复同一个空手。
      //    72 局实测（support/probe-3338/ledger-table.mjs，与 MARKET_LEDGER 同一批量）：
      //    我持有书屋的 31 局里，31 局都发生过「我自己停在它旁边」，合计 155 次；
      //    真到账全靠对手踩到（27/31 局至少 2 次）。所以变量是对手走位，不是我的落点。
      //    这一屏现在只说玩家真能改的两件：等级（已到顶就没了）与旺季卡（这条街租 ×2，3 天）。
      const max = state.config?.maxLevel ?? 3;
      const lv = pr?.level ?? 0;
      const levers = holdLeversFacts(state, human);
      if (lv > 0 && lv < max) {
        const cost = levers?.buildCostToTop ?? bigBuildCost(state);
        const now = levers?.rent ?? rentFor(state, MARKET_PLOT);
        const top = levers?.topRent ?? now;
        return `拿到${name}之后接着往上盖：从 ${lv} 级到 ${max} 级要花 ${money(cost)}（书屋每级都是这个价），`
          + `它每次被对手踩到的租金 ${money(now)} → ${money(top)}。`;
      }
      // 到顶了：再投钱也涨不上去。剩下的真变量只有两个，都得说出来：
      // 「对手踩到几次」——不由我决定；「旺季卡」——我手里唯一还能把这条街租金翻倍的牌。
      const earned = rentEarnedOn(state, human, name);
      const own = ownStopsOn(state, human, name);
      const m = MARKET_LEDGER.whenMine;
      const [z] = m.stoppedByRival;
      const where = earned.hits === 0
        ? `本局它一次没被对手踩到（72 局里这样的是 ${z} 局）`
        : `本局对手踩到它 ${earned.hits} 次、替你收了 ${money(earned.sum)}`;
      // 自己停旁边的次数照实说 —— 这正是 supervisor 被绕晕的那件事，不说清他会再试一次。
      const minePart = own.hits
        ? `你自己停在它旁边 ${own.hits} 次，那几次一分钱也没有（自己的店不收自己的租）。`
        : '';
      // #3358：旺季那一句必须说清「什么时候才有用」。supervisor 在 grow/4 上读到
      // 「每次 0 变 0」—— 终局那条街在停业，而停业时 rentFor 直接返回 0，
      // 旺季卡（inflate=3）根本盖不过它（game.js：close 设 closed=2，rentFor 先判 closed）。
      // 两个 0 相乘得 0 不是玩家的账，是我把两个不同状态混在一句里。
      const closed = levers?.closed ?? 0;
      const base = closed > 0 ? (levers?.reopened ?? 0) : (levers?.rent ?? 0);
      const inflated = closed > 0 ? (levers?.reopenedInflated ?? 0) : (levers?.inflatedRent ?? 0);
      // #4423：这一支原来无条件写「每次 A 变 B」，而 B 由 market-ledger 自己 ×2 得出，
      // 于是「这条街已在旺季」的局里复盘写 19,200 变 38,400，面板的街级行却写 19,200→19,200
      // （再打只重置计时；rentFor 只有 ×2 一档，不叠乘）。两张纸各算一次就分叉。
      // 现在 B 与面板同源（holdLeversFacts → seasonRentAfterCard → rentAfterStreetCard）。
      // 相等时说「不变」，并说清变的是什么（计时），不编一个不存在的第二次翻倍。
      const season = closed > 0
        ? `这条街结束时还在停业（${closed} 天），停业期间旺季也没用 —— 停业先结束，旺季才把 ${money(base)} 变 ${money(inflated)}。`
        : base === inflated
          ? `这条街结束时的旺季已经算进 ${money(base)}：再打一张不会加倍，只把计时重设成 3 天。`
          : `你手里还能改的是旺季卡：打在这条街上，每次 ${money(base)} 变 ${money(inflated)}，持续 3 天。`;
      return `${name}已经 ${lv} 级到顶，再投钱也涨不上去：${where}。${minePart}${season}`;
    }
    if (owner) {
      const paid = rentPaidOn(state, human, name);
      // economy.log 有 400 条上限（economy.js:241），真局最长 271 条（180 局实测），
      // 但一旦真的截断，从日志求和就会漏掉前面的行 —— 这时的「一次也没踩到」可能是假话。
      // 所以截断时改成不绝对的说法，宁少说一句也不说假话。
      const truncated = (state.log?.length ?? 0) >= 400;
      const mine = paid.sum
        ? `你踩到它 ${paid.hits} 次、付了 ${money(paid.sum)}`
        : truncated ? '' : '你一次也没踩到它';
      const who = took ? `${took.by}第 ${took.day} 天` : '对手';
      // #3338：这一支以前只说「第 4 天就去拿」。现在把买地屏那三行账的同一份数接上来：
      // 谁哪一天拿走的、本局你为它付了多少，以及 72 局里先拿到它的 31 局实收多少。
      // 两屏指的是同一份表（MARKET_LEDGER），所以不会再一屏劝退一屏劝买。
      const m = MARKET_LEDGER.whenMine;
      // #4071 第三轮：开头原来是「第 N 天开售就去拿X」—— 和上面那句标题并排读，
      // 就是「得站到它旁边」+「开售那天就去拿」，两份互相拆台的指令。
      // 改成与标题同一个条件（落到旁边才买得到）；「怎么主动做到」由标题里的补给/定步说，
      // 这里不再重复 —— 这一屏的高度刚好装下两个重开键，能不加行就不加行。
      // 数字一个不改：下面每个常数仍紧跟它的来源。
      return `第 ${fromDay} 天开售，落到${name}旁才买得到：本局${who}用 ${money(price)} 拿走了它`
        + (mine ? `，${mine}。` : '。')
        + `同规则 72 局里先拿到它的 ${m.games} 局，平均实收 ${money(m.earnedMean)}`
        + `（${m.earnedZero} 局一分没收到）—— 这笔钱不靠你停在旁边，靠对手停过来。`;
    }
    // 全程没人买：把它值多少用引擎自己的 rentFor 算出来，不用记忆里的「近一万」。
    const hypothetical = { ...state, properties: { ...props,
      [MARKET_PLOT]: { ...pr, ownerId: human.id, level: Math.max(1, pr?.level ?? 0) } } };
    const rent = rentFor(hypothetical, MARKET_PLOT);
    const m = MARKET_LEDGER.whenMine;
    return `第 ${fromDay} 天带 ${money(price)} 走到${name}旁边：本局它全程没人买，`
      + (rent ? `买下后每次被对手踩到你收 ${money(rent)}。` : '而它整局没人接手。')
      + `同规则 72 局里有 ${m.earnedZero} 个「我拿着它」的局一分没收到；这间店的钱靠对手走位，不靠你站旁边。`;
  }

  // ③ 兜底：本局我为对手那间店付租最多，而它本来只是标价。
  //
  // 这里原来还有一支「补齐只占一半的街」。删掉了：切片地图**永远**有街心书屋，
  // 所以上面 ② 总先命中，这一支在真局里一次也到不了 —— 留着的是一段永远不会执行的
  // 声称，而它在本片测到的证据里确实是第二好的杠杆（80% 的局结束时有半条街，
  // 同街两间把 Lv1 从 2,000 抬到 2,800）。要在屏上说它，得先让它在真局里能被选中
  // （例如书屋已归我时改说半条街），那是下一片的事，不是这一片的判据能盖住的。
  const top = biggestRentPaid(state, human);
  if (top) {
    const plot = plots.find(x => x.name === top.plot);
    const owned = plot && props[plot.id]?.ownerId;
    if (plot && !owned && plot.price) {
      return `在别人买之前拿下${top.plot}：它标价 ${money(plot.price)}，本局你为它付了 ${money(top.amount)}（第 ${top.day} 天）。`;
    }
    return `绕开${top.plot}：本局你为它付了 ${money(top.amount)}（第 ${top.day} 天，你付租最多的一笔）。`;
  }

  return '这一局你既没付过租也没收过租：换个起手，走一条会踩到别人地盘的路。';
}

// Only describe actions the player actually executed. In particular, choosing a
// fixed step is not moving (it can be held across an operating turn).
export function sliceRecapMoments(state, human) {
  const plots = new Map(state.map.plots.map(plot => [plot.name, plot]));
  const mine = `${human.name} `;
  const purchases = [], closures = [], renovations = [], seasons = [];
  const seasonByStreet = new Map();
  const rentByPlot = new Map();
  for (const {day, playerId, lines} of state.slice.history) {
    const closed = new Set();
    let inSeason;
    let fixed;
    for (const line of lines) {
      const season = /^.+? 使用 旺季 → (.+?)，租金翻倍 3 天$/.exec(line);
      if (season) {
        const window = {day, playerId, street:season[1], amount:0, hits:0, plots:new Set()};
        seasonByStreet.set(window.street, window);
        if (playerId === human.id) seasons.push(window);
      }
      const owed = / 应付租金 \d+（([^）]+)）(.*)$/.exec(line);
      if (owed) inSeason = owed[2].includes('旺季翻倍') ? owed[1] : null;
      // Use settled transfers, including partial payments. The actual payer may
      // go bust. Another card on the same street replaces the current window.
      const transfer = /^.+? 实付租金 (\d+)（([^）]+)），(.+?) 收到 (\d+)/.exec(line);
      if (transfer && transfer[3] === human.name && +transfer[4] > 0) {
        const plot = plots.get(transfer[2]);
        const amount = +transfer[4];
        const rent = rentByPlot.get(transfer[2]) ?? [];
        rent.push({day, amount});
        rentByPlot.set(transfer[2], rent);
        const active = seasonByStreet.get(plot?.street);
        if (plot?.name === inSeason && active?.playerId === human.id && day < active.day+3) {
          active.amount += amount;
          active.hits++;
          active.paidDay = day;
          active.plots.add(plot.name);
        }
      }
      if (transfer) inSeason = null;
      if (playerId !== human.id) continue;
      const step = /^定步生效：本回合走 ([1-6]) 步$/.exec(line);
      if (step) fixed = Number(step[1]);
      if (!line.startsWith(mine)) continue;
      const action = line.slice(mine.length);
      const close = /^使用 停业 → (.+?)，停租 2 天$/.exec(action);
      if (close) closed.add(close[1]);
      const free = /^向 .+? 应付租金 0（([^）]+)） · 停业中，不计租$/.exec(action);
      const street = free && plots.get(free[1])?.street;
      if (street && closed.has(street)) {
        closures.push({day, text:`你让${street}停业，走到${free[1]}旁没付租。`});
      }
      const bought = /^买下 (.+?)（支付 (\d+)）/.exec(action);
      if (bought && plots.has(bought[1])) {
        const [, name, cost] = bought;
        purchases.push({day, fixed, plot:name, cost:+cost, market:plots.get(name).id === MARKET_PLOT});
      }
      const renovated = /^使用 翻修 → (.+?)，升到 (\d+) 级/.exec(action);
      if (renovated && plots.has(renovated[1])) {
        renovations.push({day, text:`你免费把${renovated[1]}升到 ${renovated[2]} 级。`});
      }
    }
  }
  // Keep at most two days: a time-gated purchase and one other concrete play.
  // Don't label any selected event the cause of the player's rank.
  const purchase = purchases.find(p => p.market && p.fixed) ?? purchases.find(p => p.market)
    ?? purchases.find(p => p.fixed) ?? purchases[0];
  const events = [purchase].filter(Boolean);
  const seasonMoments = seasons.filter(w => w.amount > 0).sort((a,b) => b.amount-a.amount).map(w => {
    const plot = w.plots.size === 1 ? [...w.plots][0] : null;
    const name = plot ?? w.street;
    const when = w.paidDay === w.day ? '当天' : `第 ${w.paidDay} 天`;
    const text = w.hits > 1
      ? `你开了旺季，从${name}实收 ${money(w.amount)}（${w.hits} 笔）。`
      : `你打出旺季，${when}从${name}实收 ${money(w.amount)}。`;
    return {day:w.day, plot, text};
  });
  for (const event of [...seasonMoments, ...closures, ...renovations, ...purchases]) {
    if (events.length === 2) break;
    if (!events.some(e => e.day === event.day)) events.push(event);
  }
  return events.sort((a,b) => a.day-b.day).map(({day, text, fixed, plot, cost}) => {
    if (text) return {day, text};
    const start = `你${fixed ? `用定步走 ${fixed} 步，` : ''}花 ${money(cost)} 买下${plot}`;
    if (events.some(e => e.text && e.plot === plot)) return {day, text:`${start}。`};
    const sum = (rentByPlot.get(plot) ?? []).reduce((total, row) => total+(row.day >= day ? row.amount : 0), 0);
    return {day, text:`${start}，${sum ? `此后从它实收 ${money(sum)}` : '后来没收到它的租'}。`};
  });
}

function recapTurn(turn) {
  // The old broad “回合” filter also hid the exact step that made a purchase possible.
  const details = turn.lines.filter(t => t.startsWith('定步生效：') || !/回合|掷出|方向/.test(t)).join('<br>');
  if (!turn.operatingReceipt) return `<p>第 ${turn.day} 天 · 资金 ${signed(turn.money)} / 资产 ${signed(turn.assets)}<br>${details}</p>`;
  return `<p data-operate-day="${turn.day}">第 ${turn.day} 天 · ${operatingAccount(turn)} / 资产 ${signed(turn.assets)}${details ? `<br>${details}` : ''}</p>`;
}

function nextOpeningChoice(state, human) {
  const dayOne = state.slice.history.find(h => h.day === 1 && h.playerId === human.id);
  const operating = operateRate(state) > 0;
  const receipt = dayOne?.operatingReceipt;
  const bought = dayOne?.lines.find(line => line.startsWith(`${human.name} 买下 `))
    ?.match(/ 买下 (.+?)（支付 (\d+)）/);
  const wages = dayOne?.lines.reduce((sum, line) => line.startsWith(`${human.name} 经过起点 +`)
    ? sum + (Number(line.split('+')[1]) || 0) : sum, 0);
  const lastOpening = receipt?.amount > 0
    ? `这局第 1 天，你没出门，营业实收 ${money(receipt.amount)}。`
    : bought && state.map.plots.some(p => p.name === bought[1])
      ? `这局第 1 天，你出门花 ${money(+bought[2])} 买下${bought[1]}。`
      : wages > 0 ? `这局第 1 天，你出门领了 ${money(wages)} 工资。` : '';

  // Replay retains role and layout, but starts a new board. Quote that board,
  // not the properties still held at settlement.
  const opening = operating ? null : startSession(createSliceConfig({ style: human.style,
    sliceContestedStreets: state.config?.sliceContestedStreets,
    sliceOperatePerLevel: OPERATE_PER_LEVEL }));
  const offer = opening && operateOffer(opening, opening.players[0]);
  const trial = offer?.amount > 0
    ? `开局停在${offer.street}：不走，营业收 <strong>${money(offer.amount)}</strong>；代价是本回合不移动。`
    : '在自家小店旁，可放弃移动，留下营业赚现金。';
  const hint = operating
    ? '切回标准后，不能靠留店营业拿现金；出门才有机会买店、领工资。'
    : `${trial}出门才有机会买店、领工资。`;
  return `<section class="next-bar" aria-labelledby="next-opening-title">
    <h4 id="next-opening-title">下一局，第 1 天怎么开工？</h4>
    ${lastOpening ? `<p class="last-opening">${lastOpening}</p>` : ''}
    <p id="next-mode-hint">${hint}</p>
    <div class="next-actions">
      <button type="button" data-replay="same">沿用本局规则</button>
      <button type="button" data-replay="${operating ? 'standard' : 'operate'}" aria-describedby="next-mode-hint">${operating ? '切回标准规则' : '试试开门营业（实验）'}</button>
    </div>
    <p class="hint next-confirm">先回设置，保留角色和地权布局。</p>
  </section>`;
}

// Start with an observed moment, then one thing the player can try next time.
// None of these branches treats opening day, a route, or a card as a guarantee.
export function recapHeadline(state) {
  const human = state.players?.find(q => q.controller === 'human');
  const market = state.map?.plots?.find(p => p.id === MARKET_PLOT);
  if (!human || !market) return '';
  if (human.alive === false) return '下局买店前先留现金付租，别把钱全花在开店上。';

  const owner = state.players.find(q => q.id === state.properties?.[MARKET_PLOT]?.ownerId);
  if (owner?.team === human.team) {
    return `这局拿到了${market.name}。下局拿到后，先看有多少人停靠，再决定要不要加盖。`;
  }
  const day = market.availableFromDay ?? 1;
  const route = `下局第 ${day} 天留够 ${money(market.price)}，补给可拿定步，试着落到书屋旁。`;
  const visit = (state.slice?.marketVisits ?? []).find(v => ['shortCash', 'passed', 'occupied'].includes(v.outcome));
  if (visit?.outcome === 'shortCash') {
    return `这局到书屋时，现金不够 ${money(visit.price)}。下局先留够现金再去。`;
  }
  if (visit?.outcome === 'passed') {
    return '这局你有钱买书屋，但没买。下局再有机会，看看买完还剩多少现金。';
  }
  if (visit?.outcome === 'occupied') {
    return `这局到书屋时它已有主。${route}`;
  }
  if (state.slice?.marketVisits?.some(v => v.outcome === 'beforeSale')) {
    return `这局曾到书屋旁，但那时还没开售。${route}`;
  }
  return `下局第 ${day} 天书屋开售。留 ${money(market.price)}，可用定步落到书屋旁。`;
}

export function sliceResults(state) {
  const rank=[...state.players].sort((a,b)=>assetsOf(state,b)-assetsOf(state,a));
  const human=state.players.find(p=>p.controller==='human')??rank[0];
  const winner=rank.find(p=>p.team===state.winnerTeam)??rank[0];
  const gap=assetsOf(state,winner)-assetsOf(state,human);
  const moments=sliceRecapMoments(state,human);
  // One next move and both replay buttons come before the optional accounting.
  const advice = nextGameLine(state);
  const headline = recapHeadline(state);
  return `<h3>${winner.name} 的生意做到了最后</h3><p>${human.team===state.winnerTeam?'你赢了。':`你与获胜者相差 ${money(gap)} 资产。`}${human.alive === false?'你的资金耗尽，提前破产。':''}</p>
    ${headline ? `<p class="recap-headline" data-recap-headline>${headline}</p>` : ''}
    ${nextOpeningChoice(state, human)}
    ${advice ? `<details class="recap-account"><summary>查看复盘明细</summary><p class="hint" data-next-game>复盘建议：${advice}</p></details>` : ''}
    <table class="rank"><thead><tr><th>店主</th><th>资金</th><th>地产</th><th>总资产</th></tr></thead><tbody>${rank.map(p=>`<tr><td>${p.name}${p.alive === false?'（破产）':''}</td><td>${money(p.cash+p.deposit)}</td><td>${money(assetsOf(state,p)-p.cash-p.deposit)}</td><td>${money(assetsOf(state,p))}</td></tr>`).join('')}</tbody></table>
    ${moments.length ? `<section class="slice-recap" aria-labelledby="slice-recap-title"><h4 id="slice-recap-title">这局，你做了什么</h4>${moments.map(({day,text})=>`<p><b>第 ${day} 天</b> · ${text}</p>`).join('')}</section>` : ''}
    ${gapTurningLine(state)}
    <p class="hint">资产 = 现金 + 存款 + 地产当前标价。收购会转移店铺，也会把收购款交给原主人；翻修每层增加估值，小店 4,000 / 书屋 8,000。</p>
    <p>你收租 ${money(human.sliceStats.rentEarned)}，付租 ${money(human.sliceStats.rentPaid)}，用了 ${human.sliceStats.cardsPlayed} 张卡，完成 ${human.sliceStats.takeovers} 次接盘。</p>
    ${rentGapLine(state, human)}
    ${stepPaybackSection(state)}
    <details><summary>回看你改变局面的回合</summary>${state.slice.history.filter(h=>h.playerId===human.id&&(h.operatingReceipt||h.cardsPlayed||h.money!==0)).map(recapTurn).join('')}</details>`;
}
