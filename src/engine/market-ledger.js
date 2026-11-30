// #3338：买地这一笔到底动了什么账 —— 全仓只有这一份取数，买地屏与结算屏都从这里读。
//
// 为什么必须只有一份：上一版两屏各说一套，方向相反。
//   买地屏（render.js 的 buy 框）拿这 26,000 去比**全场租金池**，印出
//     「72 局里有 56 局的整局租金还不够这一笔」——读起来是「这笔收不回来，别买」。
//   结算屏（slice.js 的 nextGameLine）却说「第 4 天就去拿街心书屋」。
// 玩家在同一局里先后读这两句，只能得出「有一句在骗人」。
//
// 根因不是文案，是口径错了：买地是**资产换手**，不是花掉。
//   economy.assetsOf 把地产按 buyPrice 计入总资产，而无主地的 buyPrice 就是它的标价
//   ⇒ 现金 −26,000、地产 +26,000，总资产一分不变。
// 实测（.scratch/3338/ledger.mjs：真 buyPlot 前后读 assetsOf，三种起手 × 四个 seed，
// 全是 60,000 → 60,000，dAssets 0）。所以「整局租金够不够这一笔」这个问法本身不成立：
// 租金要覆盖的不是那 26,000（它还在你的资产里），而是**这笔现金被占住的机会成本**。
//
// 玩家当场真正要权衡的是三件事，这里就量这三件：
//   ① 记分：总资产变多少（无主地恒为 0，有主地不走这条路）；
//   ② 现金压力：买完剩多少、对手店里此刻最贵的一次租是多少 ⇒ 还能被踩几次不破产；
//   ③ 对手走位：72 局里我拿到它之后，别人踩到它几次、真到账多少（这部分不由我决定）。
//
// 表的来源与口径同 RENT_POOL / LANDING_STATS：grow/take/cross × seed 1–24 = 72 局，
// 同一套 AI（人类座位也由 AI 出牌），三个起手都走真入口。
// 复跑：node support/probe-3338/ledger-table.mjs 24
// 表随 AI/棋盘/数值变化而失效；test/market-ledger.test.js 逐值重算，不读探针输出。
import { assetsOf, rentFor, buyPrice } from './economy.js';
import { RENT_POOL } from './payback.js';
import { streetBusinessStatus } from './flow.js';
import { rentAfterStreetCard } from './insight.js';

export const MARKET_PLOT = 'market';
export const MARKET_SOURCE = '同规则 72 局（grow/take/cross × seed 1–24）';

// 街心书屋（26,000，第 4 天开售）在 72 局终局时的归属，以及**我持有时**的实况。
//   stoppedByRival = 我持有时「对手停在它旁边」的局数分布 [0 次, 1 次, 2 次及以上]
//   earnedMean     = 我持有时整局真到账租金的均值（只认实付行里收到 >0 的）
//   earnedZero     = 我持有时一分租金都没收到的局数
//   myOwnStops     = 我自己停在它旁边却一分钱没收到：31/31 局都发生过，合计 155 次。
//                   引擎里 rentFor 只在**付款那一路**被读（flow.js groundPhase 的对手分支）；
//                   自己的店只走「要不要加盖」的询问，所以自己站旁边永远收不到租。
export const MARKET_LEDGER = {
  games: 72,
  ownership: { mine: 31, rival: 37, nobody: 4 },
  whenMine: {
    games: 31,
    stoppedByRival: [1, 3, 27],
    earnedMean: 11_948,
    earnedZero: 5,
    myOwnStops: { games: 31, total: 155 },
  },
  whenRival: { games: 37, earnedMean: 7_811 },
};
const n0 = n => Math.round(n).toLocaleString();

// 买下这块地当场动了什么。三个数都从引擎读，不写常数。
// assetsDelta 用真 assetsOf 前后差算（临时改归属后立刻恢复，与 buildForwardK 同构）。
export function buyLedgerFacts(state, plotId, viewer) {
  const p = viewer ?? state.players?.find(q => q.controller === 'human');
  const plot = state.map?.plots?.find(x => x.id === plotId);
  const pr = state.properties?.[plotId];
  if (!state?.slice || !p || !plot || !pr) return null;
  if (pr.ownerId) return null;                       // 有主的地不走这条路（收购是另一套价）
  const price = buyPrice(state, plotId);
  if (!Number.isFinite(price) || price <= 0) return null;

  const before = assetsOf(state, p);
  const saved = { ...pr };
  let after = before, rent = 0;
  try {
    state.properties[plotId] = { ...pr, ownerId: p.id };
    after = assetsOf(state, p);
    rent = rentFor(state, plotId);
  } finally { state.properties[plotId] = saved; }

  // 现金压力的量具：对手店里此刻最贵的一次租（自己的店踩到不付钱，无主地还没人收）。
  let rivalMaxRent = 0, rivalName = null;
  for (const other of state.map.plots) {
    const opr = state.properties?.[other.id];
    if (!opr?.ownerId || other.id === plotId) continue;
    const owner = state.players.find(q => q.id === opr.ownerId);
    if (!owner || owner.team === p.team) continue;
    const r = rentFor(state, other.id);
    if (r > rivalMaxRent) { rivalMaxRent = r; rivalName = other.name; }
  }
  // #3343：这块地对**同街其他已开张的店**做了什么。
  // 同街乘数是 1 + 0.4 × (本队该街已建店数 − 1)，所以买下这条街的第二间，
  // 自己那条街的每一间都会涨 —— 这是「补齐一条街」真正的收益。
  // 旧屏只印这一块自己的 rent，等于把这条计划的一半藏起来（实测 2,000 → 2,800）。
  const sameStreet = state.map.plots.filter(x => x.id !== plotId && !x.big && x.street === plot.street);
  const mineOnStreet = sameStreet.filter(x => {
    const o = state.properties?.[x.id];
    const owner = state.players.find(q => q.id === o?.ownerId);
    return owner && owner.team === p.team && (o.level ?? 0) > 0;
  });
  let streetBefore = 0, streetAfter = 0, streetClosedNow = false;
  if (mineOnStreet.length) {
    // 量的是**结构上的**涨租：临时把这条街上各店的「停业」当 0，算完逐字段放回原对象。
    // #3343 真入口撞到的缺陷就在这里：这条街**停业**时 rentFor 两侧都是 0，
    // 于是「补齐」那一行被静默漏掉 —— 而停业恰恰是最需要说清「这条路是哪一种」的时候。
    // 前后两次量都在同一前提下（本条街按开业计），否则会把停业差算成涨租。
    const closedSaved = mineOnStreet.map(x => state.properties[x.id].closed);
    const target = state.properties[plotId];
    const targetClosed = target.closed;
    try {
      mineOnStreet.forEach(x => { state.properties[x.id].closed = 0; });
      state.properties[plotId] = { ...target, closed: 0 };
      for (const x of mineOnStreet) streetBefore += rentFor(state, x.id);
      state.properties[plotId] = { ...target, closed: 0, ownerId: p.id };
      for (const x of mineOnStreet) streetAfter += rentFor(state, x.id);
    } finally {
      state.properties[plotId] = target;
      mineOnStreet.forEach((x, i) => { state.properties[x.id].closed = closedSaved[i]; });
    }
  }
  // 这条街此刻是不是停业（只影响措辞：数字说的是开业时的账）。
  streetClosedNow = (pr.closed ?? 0) > 0 || mineOnStreet.some(x => (state.properties[x.id].closed ?? 0) > 0);
  const cashAfter = (p.cash ?? 0) - price;
  return {
    id: plotId, name: plot.name, price, rent,
    cashBefore: p.cash ?? 0, cashAfter,
    assetsBefore: before, assetsAfter: after, assetsDelta: after - before,
    rivalMaxRent, rivalName, big: !!plot.big,
    streetName: plot.street,
    streetMineCount: mineOnStreet.length,
    // #4030c：屏上同一句话里出现两个租金数时，读者必须能看出各是哪间店的。
    // 之前那句只写「你这条街」，于是「这间 5,600」与「这条街 5,600」看起来像互相矛盾。
    streetMineName: mineOnStreet.map(x => x.name).join('、'),
    streetBefore, streetAfter, streetGain: streetAfter - streetBefore, streetClosedNow,
    // 买完的现金够被踩几次（只按此刻这一个租金档次算；租金会随等级和旺季涨，句中要写明「此刻」）。
    hitsCovered: rivalMaxRent > 0 ? Math.floor(cashAfter / rivalMaxRent) : null,
  };
}

// 买地屏用：三行，每行口径各自标明。返回数组，调用方逐行挂到 <p data-ledger>。
// 这一屏**不印**「整局租金够不够这一笔」——那笔钱没有消失，它变成了同价的地。
export function buyLedgerLines(state, plotId, viewer) {
  const f = buyLedgerFacts(state, plotId, viewer);
  if (!f) return [];
  const lines = [];

  // ⓪ 买不起时先说买不起（#3358 supervisor 在 grow/19 上抓到的真缺陷）：
  // 那一屏现金 13,000、标价 26,000，而字还在算「现金 13,000 → -13,000」
  // 与「够付 -3 次」—— 两句都是算术真、可用假。玩家的问题不是「买完剩多少」，
  // 是「差多少」。所以这一支只报缺口 + 那份 72 局表（后者对他下局有用），
  // 不印任何「买完」的数。
  if (f.cashAfter < 0) {
    lines.push(`买不起：现金 ${n0(f.cashBefore)}，还差 ${n0(-f.cashAfter)} 才够 ${n0(f.price)}。`
      + `这笔账要等你真付得出来那天才算数。`);
    pushWalkingLine(lines, f);
    return lines;
  }

  // ① 记分：三个数并排写出来，玩家自己能加减。
  lines.push(`本局账本：现金 ${n0(f.cashBefore)} → ${n0(f.cashAfter)}，地产标价 +${n0(f.price)}，`
    + (f.assetsDelta === 0 ? '总资产不变。' : `总资产 ${f.assetsDelta > 0 ? '+' : ''}${n0(f.assetsDelta)}。`));

  // ⓪′ 这条路是哪一种：补齐自己那条街，还是开一条新的。
  // 这是 #3343 缺口：屏上原来只有「这一块自己的租金」，于是「补齐一条街」
  // 与「买一块陌生的地」看起来一模一样 —— 而前者在引擎里还带着整条街的乘数。
  // 数字全部现算（rentFor 前后差），不写常数。
  if (f.big) {
    // 书屋不属于任何一条小店街（street 就是「书屋」），说「这座城市你一间店都没有」是噪音。
  } else if (f.streetMineCount > 0 && f.streetGain > 0) {
    // #3343 supervisor 判据：一个没看过账本的人要能照这屏说对它。
    // 上一版写「每轮到手 +800」是错的：引擎里租金只在**对手停到那块地上**时才收
    // （flow.js 的「实付租金」行只在 landingPhase 写），没有每回合进账这回事。
    // 所以这句必须说「谁」「什么时候」「多收多少」，而不是一个叫「每轮到手」的数。
    // 停业时用的是「再次开业时」的价（否则两个数都是 0，等于什么都没说）。
    const when = f.streetClosedNow ? '、这条街再次开业时' : '，现在';
    // #4030c：这一句曾经把**已经属于你的那几间的合计**写成了「街上任一店」。
    // 真入口（360×640，cross/2 D1）读出来是：「对手停到你这条街的任一店，单次租金从
    // 4,000 涨到 5,600」又说「这间自己…付 2,800」—— 前一句对刚买下的这间是假的，
    // 而玩家正是拿这两句在判断买不买。现按**谁收多少**分开写：
    //   · 你原有的那几间：合计 before → after（每个数都能用 rentFor 复算）；
    //   · 这间新的：它自己多少。两句话各说一群店，不再互相冒充。
    const mineLabel = f.streetMineCount === 1 ? `你原来那 1 间（${f.streetMineName}）`
      : `你原来那 ${f.streetMineCount} 间（合计）`;
    const ownBit = f.rent > 0
      ? `；这间（${f.name}）单独算：对手停到它上面付 ${n0(f.rent)}`
      : `；这间（${f.name}）此刻停业，收不到`;
    lines.push(`这条路是补齐：${f.streetName}你已有 ${f.streetMineCount} 间。`
      + `补齐后${when}，对手停到${mineLabel}，单次租金从 ${n0(f.streetBefore)} 涨到 ${n0(f.streetAfter)}`
      + `（同一次多收 ${n0(f.streetGain)}）${ownBit}。`
      + '租金只在对手停过来时收，不是每回合收。');
  } else if (f.streetMineCount === 0) {
    lines.push(`这条路是开新的：${f.streetName}上你一间店都没有，`
      + (f.rent > 0
        ? `对手停到这间付你 ${n0(f.rent)}，没有同街加成。`
        : '这间此刻停业，买下也收不到租，没有同街加成。')
      + '租金只在对手停过来时收；下次再买这条街的另一间，同街加成才会出现。');
  }

  // ⓪‴ #3391t（supervisor 的真机反馈）：买地确认页整屏只说「踩中后收租」，
  // 而「补齐这条街会新增每天的营业进项」是他入账后才从日志看到的。
  // 规则开着时，这笔支出换来的另一半收益必须在**决定之前**说出来。
  // 数字用引擎同一套条件现算（streetBusinessStatus），不看同一前提之外的东西：
  // 先把「买下这一块」当作已发生的局面试算，算完逐字恢复。
  const businessLine = streetBusinessIncrement(state, f, plotId);
  if (businessLine) lines.push(businessLine);

  // ② 现金压力：这才是这笔钱真正的代价。
  if (f.rivalMaxRent > 0) {
    // 「够付 0 次」在算术上对，但读起来像个 bug（supervisor 在 grow/4 上也提到了）。
    // 0 次就是「一次都付不起」，直接用这句话。
    const hits = f.hitsCovered === 0
      ? `连一次都付不起（一次租就是 ${n0(f.rivalMaxRent)}）`
      : `够付 ${f.hitsCovered} 次`;
    // #4030c：「买完剩 N」已经写在第一行了，这里不再复述一遍（supervisor 原话：
    // 「the equivalent rent and cash numbers recur in several paragraphs」）。
    // 这一段真正要给的是**派生**的那一个数：这笔现金够付几次最贵的租。
    lines.push(`现金压力：此刻对手店里最贵的一次租是 ${n0(f.rivalMaxRent)}`
      + `（${f.rivalName}），买完这笔钱${hits} —— 等级和旺季都会把租金再抬高。`);
  } else {
    lines.push('现金压力：此刻对手的店里还没有能收租的，先来自他们后头涨价。');
  }

  // ③ 对手走位：不由我决定的那一半，用局数说（与结算屏同一份表）。
  pushWalkingLine(lines, f);
  return lines;
}

// #3391t：买下这一块会让「整条街营业进项」每天多多少。
//
// 为什么要试算而不是直接读现有值：玩家要的是「这笔钱换来什么」，而进项的条件是
// 「这条街每一间都归我、都开张、都没停业」—— 买下前一间还差一间时，现在的进项是 0，
// 光印 0 等于什么都没说。所以临时把这块地记给自己试算一次，再逐字段放回。
// 同时必须说清它什么时候**不会**入账（停业期间不结算），否则玩家会按月预期一笔不来的钱。
export function streetBusinessIncrement(state, facts, plotId) {
  const perShop = state.config?.streetBusinessPerShop ?? 0;
  if (!perShop || !state.slice || !facts || facts.big) return '';
  const p = state.players?.find(q => q.controller === 'human');
  if (!p) return '';
  const before = streetBusinessStatus(state, p).find(r => r.street === facts.streetName);
  const saved = state.properties[plotId];
  // #3424（复核）：`p.properties` 之前用 `p.properties = savedMine` 恢复 —— 内容对了，
  // **数组身份换了**。目前所有读取点都是当场 reduce/map/length，所以没有活 bug；
  // 但这条函数每次渲染都跑，而「恢复」不恢复同一个对象，是给后来人埋的雷。
  // 现在记长度、就地 push、按长度截断：内容与身份都还原。
  const mineLen = p.properties.length;
  let after = null;
  try {
    state.properties[plotId] = { ...saved, ownerId: p.id, closed: 0,
      level: saved.level > 0 ? saved.level : 1 };
    if (!p.properties.includes(plotId)) p.properties.push(plotId);
    after = streetBusinessStatus(state, p).find(r => r.street === facts.streetName);
  } finally {
    state.properties[plotId] = saved;
    p.properties.length = mineLen;
  }
  if (!after) return '';
  const a = (before?.qualifies ? before.payout : 0) * perShop;
  const b = (after.qualifies ? after.payout : 0) * perShop;
  // #3391t 自测抓到的缺陷：这条街此刻停业时，`after.qualifies` 为假 ⇒ b = 0 ⇒
  // 这一行被静默漏掉 —— 而停业恰恰是最需要说清「买下会多多少、什么时候才到账」的时候
  // （与 #3343 同一个坑，只是换了位置）。所以把「所有权凑齐」与「此刻能否结算」分开。
  const ownsAll = after.owned === after.total && after.unbuilt === 0;
  if (!ownsAll) {
    const short = after.total - after.owned;
    return `营业进项：买下后还差 ${short} 间才能凑齐${facts.streetName}，那时每店每天 ${perShop}。`;
  }
  if (b <= a && !after.closed) return '';
  // 这时刻到底能不能结算：两家都开张且不停业才算。
  const blocked = after.closed > 0;
  if (blocked) {
    // 停业时按「开业后会拿到多少」说，并明确它现在不入账。
    const full = after.ids.reduce((s, id) => s + perShop * Math.max(1, state.properties[id].level), 0);
    return `营业进项：买下后${facts.streetName}就凑齐了，开业后每天结算 ${n0(full)}`
      + `（比现在多 ${n0(full - a)}，每店每天 ${perShop}×等级）；但这条街现在停业，停业期满前不入账。`;
  }
  return `营业进项：买下后${facts.streetName}就凑齐了，每天结算 ${n0(b)}`
    + `（比现在多 ${n0(b - a)}，每店每天 ${perShop}×等级）`
    + (blocked ? '；但这条街现在停业，停业期满后才开始入账。' : '；需要两间都开着张，停业期间不入账。');
}

// 走位那一行：买得起、买不起两种局面都说同一件事，所以单独拆出来。
function pushWalkingLine(lines, f) {
  if (f.id === MARKET_PLOT) {
    const m = MARKET_LEDGER.whenMine, [z, one, many] = m.stoppedByRival;
    lines.push(`${MARKET_SOURCE}：先拿到它的 ${m.games} 局里，对手踩到 0 次 ${z} 局 / 1 次 ${one} 局`
      + ` / 2 次及以上 ${many} 局，平均实收 ${n0(m.earnedMean)}（${m.earnedZero} 局一分没收到）。`);
  } else {
    // 小店的走位频率只存一份：payback.RENT_POOL.meansPerPlot（同一批 72 局）。
    const hits = RENT_POOL.meansPerPlot[f.name];
    if (hits != null) {
      lines.push(`${MARKET_SOURCE}：这间店整局被踩到 ${hits.toFixed(2)} 次/局`
        + `（13 间店平均 ${(RENT_POOL.rentRows / RENT_POOL.games / 13).toFixed(2)} 次）。`);
    }
  }
}

// 结算屏用：我持有时「租金从哪来」的实话。
// 引擎规则：rentFor 只在对手踩到的那一路被读；自己停在自己店旁边收不到租。
// 所以下一局能改的只有两件——等级（到顶就到顶了）与旺季卡（这条街租金 ×2，持续 3 天）。
export function holdLeversFacts(state, viewer) {
  const p = viewer ?? state.players?.find(q => q.controller === 'human');
  const pr = state.properties?.[MARKET_PLOT];
  if (!state?.slice || !p || !pr || pr.ownerId !== p.id) return null;
  const max = state.config?.maxLevel ?? 3;
  const lv = pr.level ?? 0;
  const rent = rentFor(state, MARKET_PLOT);
  const saved = pr.level;
  let topRent = rent;
  if (lv < max) {
    try { pr.level = max; topRent = rentFor(state, MARKET_PLOT); }
    finally { pr.level = saved; }
  }
  // #3358：停业中 rentFor 返回 0，于是「每次 0 变 0」是一句真数字、假结论的话
  // （supervisor 在 grow/4 终局停业时读到）。旺季卡本身也改不了停业：
  // game.js 里 close 设 closed=2、inflate 设 inflate=3，而 rentFor 先判 closed>0 就直接返回 0。
  // 所以这里把停业说清，并把「停业结束后」的租金算出来 —— 那才是旺季能不能用的前提。
  const closed = pr.closed ?? 0;
  let reopened = rent;
  if (closed > 0) {
    const savedClosed = pr.closed;
    try { pr.closed = 0; reopened = rentFor(state, MARKET_PLOT); }
    finally { pr.closed = savedClosed; }
  }
  // #4423：这里原来是 `rent * 2` / `reopened * 2`，而面板的街级行是 `rentAfterStreetCard`
  // （照引擎改一次计时器再读同一个 rentFor）。两张纸各算一次，于是在「这条街已在旺季」的局里分叉：
  // 面板写「你 19,200→19,200」（再打只重置计时），复盘写「每次 19,200 变 38,400」——
  // 后者是不可能发生的第二次翻倍（rentFor 只有 ×2 一档，不叠乘）。
  // 现在两边读同一个函数：已在旺季就是不变；停业中先撤掉 closed 再问旺季。
  const street = pr.street ?? state.map?.plots?.find(x => x.id === MARKET_PLOT)?.street;
  return { level: lv, max, rent, topRent,
    inflatedRent: seasonRentAfterCard(state, street, rent),
    closed, reopened,
    reopenedInflated: seasonRentAfterCard(state, street, reopened, { reopen: closed > 0 }),
    buildCostToTop: lv < max ? bigBuildCost(state) : null };
}

// 这条街打一张旺季之后是多少 —— 唯一的实现，面板的街级行与复盘那句都从这里取。
// reopen=true 时先撤掉 closed 再问（停业中 rentFor 直接返回 0，旺季盖不过它）。
function seasonRentAfterCard(state, street, fallback, { reopen = false } = {}) {
  if (!street) return fallback;
  const plots = state.map.plots.filter(x => x.street === street);
  const saved = plots.map(x => ({ id: x.id, pr: state.properties[x.id],
    closed: state.properties[x.id]?.closed, inflate: state.properties[x.id]?.inflate }));
  try {
    if (reopen) for (const s of saved) if (s.pr) s.pr.closed = 0;
    const post = rentAfterStreetCard(state, street, 'inflate');
    return post?.get(MARKET_PLOT) ?? fallback;
  } finally {
    for (const s of saved) {
      if (!s.pr) continue;
      if (s.closed === undefined) delete s.pr.closed; else s.pr.closed = s.closed;
      if (s.inflate === undefined) delete s.pr.inflate; else s.pr.inflate = s.inflate;
    }
  }
}

// 书屋加盖的真实价钱：flow.js 的 buildPlot 与加盖询问都写 `pr.big ? 30_000 : buildCost(...)`。
// #3338 修的真缺陷：结算屏原来用 buildCost(lv+1) 报「从 2 级到 3 级要花 15,000」，
// 而引擎对书屋（big）固定扣 30,000 —— 差一倍。实测 charged=30000。
export function bigBuildCost(state) {
  return Math.round(30_000 * (state.priceIndex ?? 1));
}
