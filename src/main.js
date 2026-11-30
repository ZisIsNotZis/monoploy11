import { startSession, runGame } from './engine/flow.js';
import { render } from './ui/render.js?v=161';
import { CHARACTERS } from './data/characters.js';
import { BOSSES } from './data/bosses.js';
import { SEASON } from './data/maps/variants.js';
import { reachableWithin } from './engine/board-v2.js';
import { CARD_DEFS, teamColor } from './engine/game.js';
import { aiAnswer } from './engine/ai.js';
import { EXPERIENCE, aiPauseMs, CSS_TIMINGS } from './data/experience.js?v=152';
import { say, flushSpeech } from './ui/speech.js?v=150';
import { avatarSvg } from './ui/icons.js?v=150';
import { createSliceConfig, SLICE_STYLES, SLICE_CARDS } from './data/slice.js';
import { operateRate, parseOperateParam } from './engine/operate.js';
import { reachableLandings, takeoverModel } from './engine/insight.js';

const $ = s => document.querySelector(s);
// 右侧栏可拖动：宽度写进 CSS 变量，棋盘随之缩放。
const sideGrip = $('#sideGrip');
if (sideGrip) {
  let dragging = false;
  sideGrip.addEventListener('pointerdown', e => {
    dragging = true;
    sideGrip.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  window.addEventListener('pointermove', e => {
    if (!dragging) return;
    const w = Math.max(300, Math.min(620, window.innerWidth - e.clientX));
    document.documentElement.style.setProperty('--side-w', `${Math.round(w)}px`);
  });
  const stop = () => {
    if (!dragging) return;
    dragging = false;
    try { localStorage.setItem('monopoly11:side-w', getComputedStyle(document.documentElement).getPropertyValue('--side-w')); } catch {}
    if (state) rerender();
  };
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
  try {
    const saved = localStorage.getItem('monopoly11:side-w');
    if (saved) document.documentElement.style.setProperty('--side-w', saved);
  } catch {}
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
for (const [name, value] of Object.entries(CSS_TIMINGS)) document.documentElement.style.setProperty(name, value);
const root = {
  system: $('#system'), players: $('#players'), board: $('#board'),
  log: $('#log'), insight:$('#insight'), dice: $('#dice'), cards: $('#cards'), hand: $('#hand'), choice: $('#choice'),
};

let state = null;
let active = null; // { prompt, resolve }
let rollFocus = null;
function clearRollFocus() {
  const ticket = rollFocus;
  rollFocus = null;
  ticket?.watch.abort();
  return ticket;
}
function clearRollSession(session) {
  if (rollFocus?.state === session) clearRollFocus();
}
function sameRollTurn(ticket) {
  return !!ticket && ticket.state === state && !state.over && ticket.day === state.day &&
    ticket.turn === state.turn && state.order[state.turn] === ticket.player.id;
}
function armRollFocus(event) {
  clearRollFocus();
  const origin = event?.currentTarget;
  const player = active?.prompt.player;
  // A native keyboard activation uses the button's trusted, zero-detail click.
  if (!state?.slice || state.over || active?.prompt.type !== 'action' || player?.controller !== 'human' ||
      state.order[state.turn] !== player.id || !event?.isTrusted || event.detail !== 0 || event.pointerType ||
      !origin || origin !== document.activeElement || !document.hasFocus() || !root.dice.contains(origin)) return;
  const watch = new AbortController();
  rollFocus = {state, day: state.day, turn: state.turn, player, origin, watch};
  const options = {capture: true, signal: watch.signal};
  document.addEventListener('focusin', clearRollFocus, options);
  // A click on the nonfocusable board can leave BODY active and emit no focusin.
  document.addEventListener('pointerdown', e => { if (e.isTrusted) clearRollFocus(); }, options);
  window.addEventListener('blur', clearRollFocus, {signal: watch.signal});
}
function handoffRollFocus(ticket, prompt) {
  if (!sameRollTurn(ticket) || prompt.type !== 'direction' || prompt.player !== ticket.player ||
      state.pending?.type !== 'direction' || state.mapPick || root.choice.hidden || !document.hasFocus()) return;
  const activeElement = document.activeElement;
  if (activeElement !== ticket.origin && activeElement !== document.body) return;
  const first = [...root.choice.querySelectorAll('button[data-dir]:not(:disabled)')]
    .find(button => button.getClientRects().length && getComputedStyle(button).visibility === 'visible');
  first?.focus(); // Let native focus scroll the existing route layout; no scroll override.
}
let lastMoney = null;
let lastSnap = null;
let lastNews = 0;
const floatStack = new Map();

function spawnFloat(p, text, kind) {
  // At a decision or settlement the map and ledger take priority over transient feedback.
  if (state.slice && (active || state.over)) return;
  const duration = state.slice ? EXPERIENCE.slice.floatMs : EXPERIENCE.floatMs;
  const tok = document.querySelector(`[data-cell="${p.position}"] [data-player="${p.id}"]`);
  const rect = tok?.getBoundingClientRect();
  const span = document.createElement('span');
  span.className = `money-float map-float ${kind}`;
  span.textContent = text;
  if (rect) {
    const x = rect.left + rect.width / 2;
    const n = floatStack.get(p.id) ?? 0;
    floatStack.set(p.id, n + 1);
    const y = rect.top - 4 - Math.min(2, n) * 20;
    span.style.left = state.slice ? `clamp(56px, ${x}px, 100vw - 56px)` : `${x}px`;
    span.style.top = `${state.slice ? Math.max(y, 66 - Math.min(2, n) * 20) : y}px`;
    setTimeout(() => floatStack.set(p.id, Math.max(0, (floatStack.get(p.id) ?? 1) - 1)), duration);
  }
  if (state.slice) span.style.setProperty('--float-dur', `${duration}ms`);
  document.body.appendChild(span);
  setTimeout(() => span.remove(), duration);
}

function rerender() {
  if (rollFocus && !sameRollTurn(rollFocus)) clearRollFocus();
  if (!state) return;
  // 「画出来可点」必须等于「点了会被接住」：answerable 由答案槽 active 决定，
  // 气泡在播、回合已作答而引擎还没前进时，掷骰键与手牌就不该看起来能用。
  render(root, state, actions, {answerable: !!active});
  if (state.slice && (active || state.over)) document.querySelectorAll('.map-float').forEach(el => el.remove());
  if (state.lastNews?.seq && state.lastNews.seq !== lastNews) {
    lastNews = state.lastNews.seq;
    const side = document.querySelector('#side');
    side?.querySelectorAll('.news-banner').forEach(x => x.remove());
    const banner = document.createElement('div');
    banner.className = 'news-banner';
    banner.textContent = state.lastNews.text;
    side?.appendChild(banner);
    setTimeout(() => banner.remove(), EXPERIENCE.newsMs);
  }
  if (!lastMoney) {
    lastMoney = new Map(state.players.map(p => [p.id, p.cash + p.deposit]));
    lastSnap = new Map(state.players.map(p => [p.id, { cards: [...p.cards], god: p.god, status: p.status, jail: p.jail, hospital: p.hospital, props: p.properties.length, built: p.properties.reduce((n, id) => n + (state.properties[id]?.level ?? 0), 0) }]));
    return;
  }
  for (const p of state.players) {
    const prev = lastSnap.get(p.id);
    const built = p.properties.reduce((n, id) => n + (state.properties[id]?.level ?? 0), 0);
    const propertyChanged = !!prev && (p.properties.length > prev.props || built > prev.built);
    const old = lastMoney.get(p.id);
    const now = p.cash + p.deposit;
    if (old != null && now !== old) {
      const delta = now - old;
      spawnFloat(p, (delta > 0 ? '+' : '') + delta.toLocaleString(), delta > 0 ? 'up' : 'down');
      if (!propertyChanged && !state.slice) say(p, delta > 0 ? 'gain' : 'lose');
    }
    if (prev) {
      const gained = p.cards.filter((id, i) => !prev.cards.includes(id));
      const lost = prev.cards.filter((id, i) => !p.cards.includes(id));
      if (gained.length) { spawnFloat(p, '+' + ((state.slice?SLICE_CARDS:CARD_DEFS)[gained[0]]?.name ?? '卡'), 'card'); if(!state.slice) say(p, 'card'); }
      if (lost.length) spawnFloat(p, '-' + ((state.slice?SLICE_CARDS:CARD_DEFS)[lost[0]]?.name ?? '卡'), 'card');
      if (p.god !== prev.god) { spawnFloat(p, p.god ? '+' + p.god : '-' + (prev.god ?? '神'), 'status'); say(p, 'god'); }
      if (p.status !== prev.status) spawnFloat(p, p.status ? '+' + p.status : '-' + (prev.status ?? '状态'), 'status');
      if (p.jail !== prev.jail) { spawnFloat(p, p.jail > prev.jail ? '+监狱' : '-监狱', 'status'); if (p.jail > prev.jail) say(p, 'jail'); }
      if (p.hospital !== prev.hospital) { spawnFloat(p, p.hospital > prev.hospital ? '+医院' : '-医院', 'status'); if (p.hospital > prev.hospital) say(p, 'hospital'); }
    }
  }
  lastMoney = new Map(state.players.map(p => [p.id, p.cash + p.deposit]));
  lastSnap = new Map(state.players.map(p => [p.id, { cards: [...p.cards], god: p.god, status: p.status, jail: p.jail, hospital: p.hospital, props: p.properties.length, built: p.properties.reduce((n, id) => n + (state.properties[id]?.level ?? 0), 0) }]));
}

// 人类已出局、全局还没结束：剩下的回合玩家没有任何决定可做，只是陪看。
// 这时按 outMs 走（只缩短等待，不跳过回合、不改结算），否则出局之后还要以正常速度
// 陪 AI 打完剩几天（实测 seed1 take 13.5s、seed4 grow 15.8s）。
function watchingOnly(state) {
  if (!state?.slice || state.over) return false;
  const human = state.players.find(q => q.controller === 'human');
  return !!human && !human.alive;
}
const paceMs = (state, normalMs) => (watchingOnly(state) ? EXPERIENCE.slice.outMs : normalMs);

const ui = {
  render: rerender,
  say: (p, event) => state.slice?Promise.resolve():say(p, event),
  // #4071c：轮到玩家却被跳过（监狱/医院/梦游/冬眠/停留）时，引擎不会问任何决定，
  // 于是这一屏在渲染后立刻被下一位盖掉 —— 实测浏览器里**一帧都没有**画出来。
  // 玩家看到的只是「轮次溜走了」。这里让这一屏停住一段可读的时间：
  //   · 只对**人类**座位停；AI 被关着不该拖慢节奏（那只是旁观者的噪声）；
  //   · 时长用既有体验表的 outMs（陪看档），不新造第三个常数；
  //   · 不改变任何结算：引擎只是在两次 render 之间等一会儿。
  async custody(player) {
    if (!state.slice || player?.controller !== 'human') return;
    // #4071 复核：这个钩子的意思只该是「你被跳过了，但这一屏值得一眼」。
    // 出局的座位也被引擎当作跳过交给这里（beginTurn 对 !alive 直接 return true），
    // 而它没有 custody 可讲 —— 于是 1.8s 停的是一块说「轮到你了」的假屏。
    // 出局后的陪看节奏由 paceMs()/outMs 管，这里不重复停一次。
    if (!state.custody) return;
    rerender();
    await wait(EXPERIENCE.slice.custodyMs);
  },
  async step(_session, movingPlayer) {
    rerender();
    const sliceStepMs = movingPlayer?.controller === 'ai' ? EXPERIENCE.slice.aiStepMs : EXPERIENCE.slice.stepMs;
    await wait(state.slice ? paceMs(state, sliceStepMs) : EXPERIENCE.stepMs);
    // 移动途中触发的金钱/状态台词也会先播完，再走下一格。
    await flushSpeech();
  },
  async ask(prompt) {
    // #3278：人类这一屏要在气泡播完**之前**就画出来，并接住这段时间里的点击。
    //   旧顺序 `await flushSpeech()` → `active = {…}` 有两个洞：
    //   (a) 气泡期间（每句 1.2–1.8s）flow.js 早已 render 过本屏（phase='action'、pending=null）
    //       ⇒ 掷骰键/手牌画成可用，`answer()` 却因 active==null 静默丢掉每一次点击；
    //   (b) 上一屏留下的 active 会吞下这次点击，把旧答案再交回引擎（重渲染成同一屏）。
    //   现在：先换槽、画屏，再等气泡；气泡期间点中的答案立刻被接住，引擎在 settle 里
    //   等气泡播完再继续（引擎时序不变，点击不再丢）。
    const ticket = rollFocus;
    const takeHandoff = () => (ticket && ticket === rollFocus ? clearRollFocus() : null);
    if (prompt.player?.controller === 'ai') {
      // AI 分支原样：先等气泡，再按节奏作答。
      await flushSpeech();
      takeHandoff();
      await wait(state.slice?paceMs(state, EXPERIENCE.slice.aiMs):aiPauseMs(prompt.type));
      return aiAnswer(prompt, state);
    }
    return new Promise(resolve => {
      const settle = value => {
        // 人类点完按钮后也等当前气泡关闭，再让引擎继续。
        flushSpeech().then(() => resolve(value));
      };
      active = { prompt, resolve: settle };
      applyPromptToState(prompt);
      rerender();
      if (state.mapPick?.takeover) root.choice.querySelector('[data-takeover-heading]')?.focus();
      // 键盘续接等气泡播完再做（那时焦点还在原处）；气泡期间已作答就不再抢焦点。
      flushSpeech().then(() => {
        if (!active || active.prompt !== prompt) return;
        handoffRollFocus(takeHandoff(), prompt);
      });
    });
  },
};

function answer(value) {
  if (!active) return;
  const { resolve, prompt } = active;
  active = null;
  state.pending = null;
  state.mapPick = null;
  state.previewSteps=null;
  // #3278：槽空了就必须立刻改画面。action 屏在作答之后、引擎前进之前（settle 里还等着
  // 气泡播完）没有再画过一次，于是 roll/手牌继续 enabled 而点击被丢掉 —— 玩家在同一个屏上
  // 连点 20 次、每次都被静默吞掉（OUT-S-360-ask pressLog[40..59]，logLen 恒 3535）。
  // 只对 action 屏这么做：其它屏（direction/buy/...）若在这里抢先重画，会先把它们翻成
  // 动作屏再被引擎换掉，那是另一种闪烁，记在 RESULT 的残余里而不是顺手改。
  if (prompt?.type === 'action') rerender();
  // #3319c：上面的「只对 action」在补给/选街这类屏上留下同一个洞 —— 实测 D4 补给屏
  // 被连点 13 次、每次 hit=itself、logLen 恒 1314，直到气泡播完才关。原因不是节奏：
  // 点中的是**真的那颗按钮**，answer() 已经清了槽，但屏还画在那里，后面 12 次点击
  // 全部被 `if (!active) return;` 静默丢掉，玩家看不出「这一下已经收下了」。
  //
  // 修法与 action 屏同一条规矩（「画出来可点」必须等于「点了会被接住」）：
  // 作答后立刻把这一屏的按钮全部置灰。不改 DOM 结构、不换屏、不等引擎，
  // 引擎随后画出的屏会照常覆盖它。`disabled` 同时也让驱动器的 F6 判据
  // （「按下的控件自己有没有销账」）对非动作屏成立，那条判据此前只对动作屏发言。
  else if (prompt && prompt.type) {
    const panel = document.querySelector('#choice');
    panel?.querySelectorAll('button').forEach(b => { b.disabled = true; });
  }
  resolve(value);
}

function applyPromptToState(p) {
  state.pending = null;
  state.mapPick = null;
  if (!p) return;
  if(p.type==='supply'||p.type==='discard') {state.pending={...p,player:undefined};return;}
  if (p.type === 'action') return;
  if (p.type === 'diceValue' || p.type === 'steps') { state.pending = { type: p.type, min: p.min, max: p.max }; return; }
  if (p.type === 'target') {
    if (p.kind === 'cell') {
      const cells = p.max ? [...reachableWithin(state.map, p.player.position, p.max)] : null;
      state.mapPick = { max: p.max, cells, cardId: p.cardId };
    } else if (p.kind === 'street' || p.kind === 'plot') {
      // #3332：收购的四个候选价一样/等级一样，玩家要在拍板前看到「买哪一间更值」。
      // 模型与卡面、角标、面板同源（takeoverModel → rentFor × 72 局实测被踩频率）。
      state.mapPick = { plot: true, value: p.kind, filter: p.plotFilter, playerId: p.player?.id, cardId:p.cardId, plotIds:p.plotIds,
        takeover: p.cardId === 'buyland' ? takeoverModel(state, p.player) : null };
    }
    state.pending = { type: 'target', kind: p.kind, cardId: p.cardId, label: p.label, players: p.players };
    return;
  }
  if (p.type === 'buy') { state.pending = { type: 'buy', cellId: p.plot.id, price: p.price, label: p.plot.big ? '大空地' : '小地产', level: p.level ?? 0, bigType: p.bigType ?? null }; return; }
  if (p.type === 'build') { state.pending = { type: 'build', cellId: p.plot.id, cost: p.cost, label: p.plot.big ? '大空地' : '小地产' }; return; }
  if (p.type === 'chooseBig') { state.pending = { type: 'chooseBig', cellId: p.plot.id }; return; }
  if (p.type === 'direction') { state.pending = { type: 'direction', options: p.options, remainingSteps:p.remainingSteps }; return; }
  if (p.type === 'bank') { state.pending = { type: 'bank' }; return; }
  if (p.type === 'stock') { state.pending = { type: 'stock' }; return; }
  if (p.type === 'lottery') { state.pending = { type: 'lottery' }; return; }
  if (p.type === 'shop' || p.type === 'merchant' || p.type === 'research') {
    state.shopOffer = p.offers; state.shopBought = p.bought; state.shopLimit = p.limit;
    state.pending = { type: p.type };
    return;
  }
  if (p.type === 'response') { state.pending = { type: 'response', cardId: p.cardId, response: p.response, label: p.label }; return; }
  if (p.type === 'magic') { state.pending = { type: 'magic', options: p.options ?? [] }; return; }
}

function plotAllowed(plot) {
  if(state.mapPick?.plotIds && !state.mapPick.plotIds.includes(plot.id)) return false;
  const filter = state.mapPick?.filter;
  if (!filter) return true;
  const pr = state.properties[plot.id];
  const owner = pr?.ownerId ? state.players.find(q => q.id === pr.ownerId) : null;
  const playerId = state.mapPick?.playerId;
  const player = state.players.find(q => q.id === playerId);
  if (!player || !pr || plot.big || !(pr.level > 0)) return false;
  if (filter === 'teamBuiltSmall') return owner?.team === player.team && !pr.closed;
  if (filter === 'enemyBuiltSmall') return owner && owner.team !== player.team;
  return true;
}

const actions = {
  supply(id) {answer(id);},
  discard(index) {answer(index);},
  // 回到切片设置，保留本局的起手和地权布局；只有明确选了另一个玩法才切换营业规则。
  replay(mode) {
    const me = state.players?.find(p => p.controller === 'human');
    const style = me?.style ?? state.config?.participants?.[0]?.style;
    const url = new URL(location.href);
    url.searchParams.delete('start');
    url.searchParams.set('slice', '1');
    if (style) url.searchParams.set('style', style); else url.searchParams.delete('style');
    url.searchParams.set('seed', state.seed + 1);
    // #3344b：**开局也得带过去**。supervisor 在真入口手选「整条街」打完后点重开，
    // 起手与种子都对，发牌方式却悄悄回到了默认的争街 —— 于是他想「重开对比玩法」
    // 时比较的根本不是同两张盘，而屏上没有任何一处说这件事。
    // 这里把本局实际用的那张盘写进 URL；第一屏读它并把单选框拨到那边（见下面的 qs 分支），
    // 所以玩家既看得出沿用哪张，也能在开之前主动换掉。
    url.searchParams.set('cross', state.config?.sliceContestedStreets ? '1' : '0');
    // #4355b：回到第一屏后要把开局键拉到眼下。不自动开局（三种起手强度差很大，
    // 必须由玩家自己选），只用一个一次性标记让第一屏做「滚到开局键 + 聚焦 + 换字」。
    url.searchParams.set('next', '1');
    const operate = mode === 'operate' ? parseOperateParam('1') : mode === 'standard' ? 0 : operateRate(state);
    if (operate > 0) url.searchParams.set('operate', String(operate));
    else url.searchParams.delete('operate');
    location.href = url.href;
  },
  preview(n) {
    const p=state.players.find(p=>p.id===state.order[state.turn]);
    const ids=new Set(n==null?[]:reachableLandings(state,p,n));
    document.querySelectorAll('[data-cell]').forEach(el=>el.classList.toggle('landing-preview',ids.has(el.dataset.cell)));
  },
  roll(n, event) { armRollFocus(event); answer({ action: 'roll', dice: n }); },
  // #3468：开门营业 —— 一个会结束本回合（不移动）的答案，和掷骰同级。
  operate() { answer({ action: 'operate' }); },
  card(i) { answer({ action: 'card', index: i }); },
  openStock() { answer({ action: 'stock' }); },
  stock(id, qty, side) { answer({ action: side === 'buy' ? 'buy' : 'sell', stockId: id, qty }); },
  direction(id) { answer(id); },
  diceValue(n) { answer(n); },
  pickCell(id) { answer(id); },
  pickPlot(id) {
    const plot = state.map.plots.find(x => x.id === id);
    const pick = state.mapPick;
    if (!active || !pick?.plot || !plot || !plotAllowed(plot)) return;
    if (pick.takeover) {
      // Keep the target prompt pending: only confirmation can answer it with a plot id.
      if (pick.quoteId || !pick.takeover.rows.some(row => row.id === id)) return;
      pick.quoteId = id;
      rerender();
      root.choice.querySelector('[data-takeover-heading]')?.focus();
      return;
    }
    answer(pick.value === 'street' ? plot.street : id);
  },
  confirmTakeover() {
    const { takeover, quoteId } = state.mapPick ?? {};
    const prompt = active?.prompt;
    if (prompt?.type !== 'target' || prompt.cardId !== 'buyland' || !quoteId ||
        !takeover?.rows.some(row => row.id === quoteId)) return;
    answer(quoteId);
  },
  chooseBig(type) { answer(type); },
  magic(id) { answer({ id }); },
  lottery(number) { answer({ action: 'buy', number }); },
  shop(index) { answer({ action: 'buy', index }); },
  merchant(index) { answer({ action: 'buy', index }); },
  research(index) { answer({ action: 'buy', index }); },
  act(name) {
    if (!active) return;
    const p = active.prompt;
    if (name === 'buy' || name === 'build') return answer(true);
    if (name === 'skip') return answer(false);
    if (name === 'leave') return answer({ action: 'leave' });
    if (name === 'news') return answer(true);
    if (name === 'bank-confirm') return answer({ action: 'bank', keep: numberInput() });
    if (name === 'yes') return answer(true);
    if (name === 'no') return answer(false);
    if (name === 'cancel-pick') return answer(null);
  },
  openBank() {},
};

function numberInput() { return Number($('#amount')?.value ?? 0); }

const CHOICES = [
  { value: 'random', id: 'random', name: '随机角色' },
  ...CHARACTERS.map(c => ({ value: `char:${c.id}`, id: c.id, name: c.name })),
  ...BOSSES.flatMap(b => [1,2,3].map(t => ({ value: `boss:${b.id}:${t}`, id: b.id, name: `${b.name}·${['简单','普通','困难'][t-1]}` }))),
];
function choiceMeta(value) {
  if (value === 'random') return { id: 'random', name: '随机角色' };
  if (value.startsWith('boss:')) {
    const [, id, tier] = value.split(':');
    const b = BOSSES.find(x => x.id === id);
    return { id, name: `${b?.name ?? id}·${['简单','普通','困难'][Number(tier)-1]}` };
  }
  const id = value.slice(5);
  const c = CHARACTERS.find(x => x.id === id);
  return { id, name: c?.name ?? id };
}
function characterOptions(selected) {
  return CHOICES.map(c => `<option value="${c.value}" ${c.value === selected ? 'selected' : ''}>${c.name}</option>`).join('');
}
function renderSetupRows() {
  const count = Number($('#count').value);
  const box = $('#setupRows');
  box.innerHTML = Array.from({ length: count }, (_, i) => {
    const teams = Array.from({ length: count }, (_, j) => `<option value="t${j+1}" ${i === j ? 'selected' : ''}>队伍 ${j+1}</option>`).join('');
    return `<div class="setup-player">
      <div class="player-card-avatar" data-i="${i}"></div>
      <div class="player-card-fields">
        <select class="ctrl"><option value="human">人类</option><option value="ai" ${i > 0 ? 'selected' : ''}>AI</option></select>
        <select class="char">${characterOptions('random')}</select>
        <select class="team">${teams}</select>
      </div>
    </div>`;
  }).join('');
  box.querySelectorAll('.setup-player').forEach(row => {
    row.querySelector('.char').onchange = refreshSetupColors;
    row.querySelector('.team').onchange = refreshSetupColors;
  });
  refreshSetupColors();
}
function refreshSetupColors() {
  const rows = [...document.querySelectorAll('.setup-player')];
  const teams = [...new Set(rows.map(r => r.querySelector('.team').value))];
  rows.forEach(row => {
    const team = row.querySelector('.team').value;
    const members = rows.filter(r => r.querySelector('.team').value === team);
    const color = teamColor(teams.indexOf(team), members.indexOf(row), members.length);
    const meta = choiceMeta(row.querySelector('.char').value);
    const avatar = row.querySelector('.player-card-avatar');
    avatar.innerHTML = avatarSvg(meta.id, color, meta.name);
    avatar.style.borderColor = color;
  });
}

function readSetupSeed() {
  const seed = $('#seed').valueAsNumber;
  return Number.isFinite(seed) ? seed : 1;
}

function startGame() {
  clearRollFocus();
  const rows = [...document.querySelectorAll('.setup-player')];
  const used = new Set();
  const participants = rows.map((row, i) => {
    const controller = row.querySelector('.ctrl').value;
    const team = row.querySelector('.team').value;
    let value = row.querySelector('.char').value;
    if (value === 'random') {
      const pool = CHARACTERS.filter(c => !used.has(c.id));
      const c = pool.length ? pool[Math.floor(Math.random() * pool.length)] : CHARACTERS[i % CHARACTERS.length];
      value = `char:${c.id}`;
    }
    if (value.startsWith('boss:')) {
      const [, bossId, tier] = value.split(':');
      const b = BOSSES.find(x => x.id === bossId);
      return { name: b?.name ?? bossId, charId: bossId, team, controller, isBoss: true, bossId, bossTier: Number(tier) };
    }
    const charId = value.slice(5);
    const c = CHARACTERS.find(x => x.id === charId);
    used.add(charId);
    return { name: c?.name ?? charId, charId, team, controller };
  });
  const startingHand = $('#testcards').checked ? ['remotedice', 'roadblock', 'jelly', 'turn'] : undefined;
  const seed = readSetupSeed();
  state = startSession({
    seed, participants, startingHand,
    startingCash: Number($('#startingCash').value),
    startingDeposit: Number($('#startingDeposit').value),
    startingCards: Number($('#startingCards').value),
    handLimit: Number($('#handLimit').value),
    dayLimit: Number($('#dayLimit').value),
    moneyCap: Number($('#moneyCap').value),
    priceIndexStart: Number($('#priceStart').value),
    priceIndexStep: Number($('#priceStep').value),
    priceIndexEveryDays: Number($('#priceEvery').value),
    monthlyInterest: Number($('#interestRate').value) / 100,
    interestEveryDays: Number($('#interestEvery').value),
    hospitalTurns: Number($('#hospitalDays').value),
    jailTurns: Number($('#jailDays').value),
    lotteryTicket: Number($('#lotteryTicket').value),
    lotteryEveryDays: Number($('#lotteryEvery').value),
    lotteryJackpotBase: Number($('#lotteryBase').value),
    smallPlotPrice: Number($('#smallPrice').value),
    bigPlotPrice: Number($('#bigPrice').value),
    mapId: $('#map').value,
  });
  $('#setup').hidden = true;
  runGame(state, ui).then(() => ui.render(state));
}

function showSetup() { $('#setup').hidden = false; }

// #3344：发牌表选择。两块牌各写自己的实测后果 —— 不给「A / B」这种空名字，
// 因为玩家要选的是「哪条计划能成立」，而这句话本身就是两块牌的区别。
// 两行以内的提示：360×640 实测基线（没有这块牌时）开始键在 518–554，视口 640。
// 这块牌只能吃掉 ~80px，否则就把按钮推出视口 —— 所以它是一排**单行**的选择，
// 不做两行卡片。第一版做成两张牌（各 2 行）实测把开始键推到 700–737，判红后改小。
const OPENINGS = [
  // #3391：原文「有一半是别人的，买下另一半这条街就归你一个人」——两处不准：
  //   ① 玩家座位那两条街的另一半**开局 100% 是无主空地**（support/probe-3346/half-owners.mjs），
  //      「买下」是走过去按标价 8,000 买，不是收购；
  //   ② 「归你一个人」带来的同街加成最多 ×1.4，而补齐整条街实测是负期望
  //      （take 38.3%→11.7%，plans-vs-control.mjs）。不把它写成值得做的计划。
  { id: 'contested', name: '争街', tail: '每条街各占一半',
    line: '每家两间店分在两条街；另一半通常是空地，可按标价买齐' },
  { id: 'whole', name: '整条街', tail: '一条街两间都你的',
    line: '开局就独享，没有「补齐」这件事，只能往上盖' },
];
function renderOpeningChoice() {
  const box = $('#sliceOpening');
  if (!box) return;
  box.innerHTML = OPENINGS.map(o => `<label class="opening-choice" title="${o.name}：${o.line}"><input type="radio" name="sliceOpening" value="${o.id}"${o.id === 'contested' ? ' checked' : ''}><b>${o.name}</b><span>${o.tail}</span></label>`).join('');
}
function readOpening() {
  const picked = document.querySelector('[name="sliceOpening"]:checked')?.value;
  return OPENINGS.some(o => o.id === picked) ? picked : 'contested';
}
// #3391v：营业进项是**试验档**，只由地址栏 `?business=N` 打开，不占首屏。
//
// 为什么不给它首屏控件（上一版给过）：首屏高度已被窄视口卡过两次 ——
// 390×844 加这一排实测把「开一局」从 757 顶到 854（视口 844），360×640 从基线 773 到 813
// （support/compare/layout-smoke.mjs 的读数）。而这条规则在 RESULT-3391u 里已经判定：
// 它不是第二条打法，只在人类那张椅子上有效（三把椅子平均 0.0pp）。
// 它不配占首屏最贵的位置，所以退回地址栏：
//   ?slice=1&cross=1&business=250   开进项；省略或 business=0 就是正式规则。
// 换来的是入口屏与已发布版逐字节相同（index.html / styles.css 一个字没改）。
function readBusiness() {
  const picked = Number(new URLSearchParams(location.search).get('business') ?? 0);
  return Number.isFinite(picked) && picked > 0 ? picked : 0;
}
// #3468：「开门营业」与 #3391v 的营业进项同一条规矩 —— 试验档只由地址栏打开，不占首屏。
//   ?slice=1&operate=1      用默认档（= OPERATE_PER_LEVEL = 900/层，就是量过的那一档）
//   ?slice=1&operate=900    指定每层每天多少
// 省略 = 0 = 规则关闭，正式入口的行为与已发布版逐字节相同。
// 解析本身在 operate.js：默认档若在这里再写一遍，就会像上一版那样分家
//（地址栏给 1500、而全部读数在 900，于是默认档从没被任何一局量过）。
// 为什么还不给它首屏控件：首屏高度被窄视口卡过两次（support/compare/layout-smoke.mjs），
// 而这一档的数值还在量。等「两条路都能选」这条判据过了再决定它配不配占那一行。
// #3468：入口上那只勾选框（index.html 的 #operateRule）与地址栏是**同一件事**的两面：
// 勾上 = 打开量过的那一档（900/层），取消 = 关闭。
// 两处必须回到同一处解析：上一版的教训是默认档在两处各写一遍，于是地址栏给 1500、
// 而全部读数在 900，默认档从没被任何一局量过。
function readOperate() {
  const fromUrl = parseOperateParam(new URLSearchParams(location.search).get('operate'));
  const box = $('#operateRule');
  // 控件不在（旧页面 / 测试夹具）时退回地址栏，不改变任何旧行为。
  if (!box) return fromUrl;
  // 初值由进场时的 qs 拨过去（见文件末尾的 qs 分支）；之后勾选框就是玩家那一刻的选择。
  return box.checked ? (fromUrl || parseOperateParam('1')) : 0;
}
const mapSelector = $('#map');
const seasonRule = $('#season-rule');
if (seasonRule) {
  const showSeasonRule = () => {
    seasonRule.hidden = mapSelector.value !== SEASON.id;
    seasonRule.textContent = seasonRule.hidden ? '' : `${SEASON.name}：${SEASON.intro}`;
  };
  mapSelector.addEventListener('change', showSeasonRule);
  showSeasonRule();
}
$('#count').onchange = renderSetupRows;
$('#start').onclick = startGame;
// 三种起手强度不同，默认不勾任何一项：必须由玩家选一手再开局。
// #3330：三条起手的开工现金不一样，所以要在这里就写出来 —— 否则玩家选的是「感觉」，
// 而影响最大的是屏上没写的那个数。定金不写，因为它三家相同（都是 0）。
// 现金写在**名字同一行**：单独一行在 360×640 上把「开一局」从看得见（bottom 561）
// 顶到视口外（643）。这一行不加高度，实测两种画幅的底边逐像素不变。
// #3391v：三句起手说明写在这里，不写进 src/data/slice.js 的 `hook` 字段。
//
// 为什么搬：slice.js 是产品字节，改它会让 test/trailing-slash.test.js 里的 sha16
// 常量与 balance 表绑定的 sha 一起漂 —— 这两处与本次玩法交付无关，而候选只该含
// 玩法、说明与相应证据。文案本身要说的还是同一件事：只说手上真有的卡，
// 不写结果承诺、不做拿钱数的比较。
const HOOKS = {
  grow: '翻修 + 旺季：把自己的店升上去，让整条街收得更贵。',
  take: '收购 + 定步：别人的店能出价，自己的落点能自己挑。',
  cross: '停业 + 定步：压住一条街的租，再挑自己的落点。',
};
$('#sliceStyles').innerHTML=SLICE_STYLES.map(s=>`<label class="style-choice"><input type="radio" name="sliceStyle" value="${s.id}"><span class="style-head"><strong>${s.name}</strong><b class="style-cash">开工现金 ${s.cash.toLocaleString()}</b></span><span>${HOOKS[s.id] ?? s.hook}</span></label>`).join('');
function startSlice() {
  clearRollFocus();
  const picked=document.querySelector('[name="sliceStyle"]:checked')?.value;
  if(!SLICE_STYLES.some(s=>s.id===picked)) {
    const note=$('#sliceStyleNote');
    if(note) {note.hidden=false;note.textContent='先选一手起手（街角店主 / 机会买家 / 穿街高手），再开一局。';}
    return;
  }
  const style=picked;
  const seed=readSetupSeed();
  // #3344：发牌表是入口上的一个选择，存在那一排单选框里（默认＝争街）。
  // 为什么做成选择而不是直接换默认：两张表各自养着一批评据（旧表上跑真实整局建立的
  // grow/19 出局原因、收购目标扫描），换掉它们的前提会让那些结论不再描述玩家看到的东西。
  const contested = readOpening() === 'contested';
  // #3391s：「整条街营业进项」**默认关闭**，只有显式带 `?business=250` 才开。
  // 为什么不用一个开关默认打开：这条规则的量级还没定下来（RESULT 3d：
  // 200–350/店/天 能造出「两种打算」，但也把三起手差距从 10.8pp 拉宽到 24–33pp）。
  // 没定下来的东西不该改默认玩法，所以先做成可亲手试的一条，与 #3344 的开局选择同一个规矩。
  // 从**当前这一屏的选择**读，不从 qs：qs 是进场那一刻的快照，玩家可能在屏上改过它，
  // 那样「开局用的规则」与「地址栏记的规则」会静默分叉。
  const business = readBusiness();
  const operate = readOperate();
  state=startSession(createSliceConfig({style,seed,sliceContestedStreets:contested,
    ...(Number.isFinite(business) && business > 0 ? {streetBusinessPerShop: business} : {}),
    ...(operate > 0 ? { sliceOperatePerLevel: operate } : {})}));
  // #3344b：把**实际开局用的那张盘**写回地址栏。
  // 根因不是 replay() 漏了一个参数，是第一屏的单选从来不落到 URL 上：
  // 玩家手选「整条街」开局，地址栏里却什么都没有；于是重开时无据可循，
  // 只能回默认，而屏上没有任何一处说这件事（supervisor 当场撞到）。
  // 用 replaceState 而不是改 href：不产生历史记录，也不重新加载。
  // #3391t 修：上一版这里**只造了 URL、没有写回去** —— `const u = ...` 之后什么都没做，
  // 于是 supervisor 手选「整条街」开局，地址栏里根本没有 cross，再打开就回到默认争街。
  // 注释写着「用 replaceState」，代码里却一次都没调用；这正是「注释声称的行为 ≠ 代码」。
  // 现在真的写回，且把布局与规则一次写全（两者都是本局真实生效的东西）。
  try {
    const u = new URL(location.href);
    u.searchParams.set('slice', '1');
    // #4355b：一次性标记只属于「刚打完一局、回到第一屏」那一帧；真开了局就清掉。
    u.searchParams.delete('next');
    u.searchParams.set('cross', contested ? '1' : '0');
    if (business > 0) u.searchParams.set('business', String(business));
    else u.searchParams.delete('business');
    if (operate > 0) u.searchParams.set('operate', String(operate));
    else u.searchParams.delete('operate');
    if (u.href !== location.href) history.replaceState(null, '', u.href);
  } catch { /* 老浏览器或 file:// 下没有 history，不影响开局 */ }
  lastMoney=null;lastSnap=null;lastNews=0;
  document.body.classList.add('slice-mode');
  $('#setup').hidden=true;
  const session = state;
  runGame(session, ui).then(() => {
    clearRollSession(session);
    if (state === session) ui.render(session);
  }).catch(error => {
    clearRollSession(session);
    console.error(error);
    if (state !== session) return;
    root.choice.hidden = false;
    root.choice.textContent = `对局暂停：${error.message}`;
  });
}
$('#startSlice').onclick=startSlice;
renderOpeningChoice();
renderSetupRows();
showSetup();

const qs = new URLSearchParams(location.search);
if (qs.get('count')) { $('#count').value = qs.get('count'); renderSetupRows(); }
if (qs.get('seed')) $('#seed').value = qs.get('seed');
if (qs.get('testcards')) $('#testcards').checked = true;
// 三种起手强度差很大，必须由玩家自己选。带 slice 参数只停在第一屏，不再自动开局；
// 想直接指定起手可加 style=grow|take|cross，但仍需玩家点「开一局街角生意」。
if (qs.get('slice')) {
  document.body.classList.add('slice-entry');

  const syncOpeningNote = () => {
    const note = $('#sliceStyleNote');
    if (!note) return;
    const contested = readOpening() === 'contested';
    const operate = readOperate() > 0;
    note.hidden = !contested && !operate;
    if (operate) {
      note.textContent = '开门营业（实验）已开启：站在自家小店旁可留下收现金，这回合不移动。';
    } else if (contested) {
      // #3391：原来写「补齐另一半才独享整条街」，实测（support/probe-3346/half-owners.mjs，
      // 三个起手各 120 条「另一半」样本）你手上那两条街的另一半**100% 是无主空地**，
      // 走过去按标价 8,000 就能买 —— 跟收购卡无关。照实陈述，不暗示它值得做。
      note.textContent = '争街开局：每家两间店分在两条街。你那条街的另一半通常是空地，走过去按标价就能买齐。';
    }
  };

  const preset = qs.get('style');
  if (SLICE_STYLES.some(s => s.id === preset)) {
    const radio = document.querySelector(`[name="sliceStyle"][value="${preset}"]`);
    if (radio) radio.checked = true;
  }
  // `?cross=0|1` 与第一屏的选择是同一件事：带参数进来时把单选拨过去。
  // 顺序很要紧 —— 先拨单选，再让提示跟着它走；反过来会出现「选的是整条街、
  // 提示却说争街」那一帧。
  // 实验规则开关：带 `?operate` 进来就把勾选框拨到那边，否则保持默认不勾。
  // 与上面那排单选同一个顺序规矩：先拨控件、再让它决定开局。
  const operateBox = $('#operateRule');
  if (operateBox) operateBox.checked = parseOperateParam(qs.get('operate')) > 0;
  if (qs.get('cross') === '1' || qs.get('cross') === '0') {
    const want = qs.get('cross') === '1' ? 'contested' : 'whole';
    const radio = document.querySelector(`[name="sliceOpening"][value="${want}"]`);
    if (radio) radio.checked = true;
  }
  for (const radio of document.querySelectorAll('[name="sliceOpening"]')) {
    radio.addEventListener?.('change', syncOpeningNote);
  }
  operateBox?.addEventListener?.('change', syncOpeningNote);
  syncOpeningNote();
  // #4355b：刚打完一局、从「沿用本局规则」回来的这一帧。
  // 真人（360×640）实测：开局键在 y=737、视口 640，以为点完就能接着下，
  // 实际要自己再找一次按钮还要往下滚一屏。窄屏盲玩者也报了同一处。
  // 这里只把按钮拉到眼下，不自动开局 —— 三种起手强度差很大，必须由玩家自己选。
  // 首页 DOM 不动：它被拦截测试逐字节钉住了；所以换字发生在脚本里。
  if (qs.get('next') === '1') {
    const cta = $('#startSlice');
    const note = $('#sliceStyleNote');
    if (cta) {
      cta.textContent = '带上这手牌，开下一局';
      cta.scrollIntoView?.({ block: 'center' });
      cta.focus?.();
    }
    if (note) {
      const styleId = document.querySelector('[name="sliceStyle"]:checked')?.value;
      const style = SLICE_STYLES.find(s => s.id === styleId);
      const layout = readOpening() === 'contested' ? '争街' : '整条街';
      note.hidden = false;
      note.textContent = `已沿用上一局的${style ? style.name : '起手'}与${layout}布局，种子已换一个；直接开就是新的一盘。`;
    }
  }
} else if (qs.get('start')) startGame();
