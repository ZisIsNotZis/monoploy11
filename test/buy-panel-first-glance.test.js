import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../src/ui/render.js';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession } from '../src/engine/flow.js';
import { rentFor, buyPrice } from '../src/engine/economy.js';
import { buyLedgerFacts, buyLedgerLines } from '../src/engine/market-ledger.js';
import { money } from '../src/ui/slice.js';

// #4030c：一次独立触屏试玩（360×640）买下第一块空地时，报告了两件事：
//  ① 「对手停到你这条街的任一店，单次租金从 4,000 涨到 5,600」与同句里的
//     「这间自己…付 2,800」互相打架 —— 前一句对刚买下的这间是**假的**。
//  ② 同一组租金/现金数在好几段里重复，玩家要在几段里自己认哪句算数。
// 这一条把①变成可证伪的判据，把②变成「第一行必须就是那三个数」。

const mkEl = () => {
  const el = { _html: '', style: { setProperty() {} }, hidden: false, clientWidth: 1000, clientHeight: 800,
    classList: { add() {}, remove() {}, toggle() {} },
    querySelectorAll: () => [], querySelector: () => null };
  Object.defineProperty(el, 'innerHTML', { get() { return el._html; }, set(v) { el._html = v; } });
  return el;
};
const strip = s => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

function buyScreen(state, plotId) {
  const root = { system: mkEl(), players: mkEl(), board: mkEl(), log: mkEl(), insight: mkEl(),
    dice: mkEl(), cards: mkEl(), hand: mkEl(), choice: mkEl() };
  const plot = state.map.plots.find(p => p.id === plotId);
  state.pending = { type: 'buy', cellId: plotId, price: buyPrice(state, plotId),
    label: plot.big ? '大空地' : '小地产', level: state.properties[plotId]?.level ?? 0 };
  state.phase = 'action';
  render(root, state, new Proxy({}, { get: () => () => {} }));
  const html = root.choice.innerHTML;
  const first = /<p class="buy-lead"[^>]*>([\s\S]*?)<\/p>/.exec(html);
  return { html, text: strip(html), lead: first ? strip(first[1]) : null };
}

// 争街开局：买下第二间才能「补齐一条街」，也正是报告里那一屏。
function contested() {
  const state = startSession(createSliceConfig({ human: true, seed: 2, style: 'cross', sliceContestedStreets: true }));
  const me = state.players.find(p => p.controller === 'human');
  const target = state.map.plots.find(plot => !plot.big && !state.properties[plot.id].ownerId
    && state.map.plots.some(x => x.id !== plot.id && !x.big && x.street === plot.street
      && state.players.find(q => q.id === state.properties[x.id].ownerId)?.team === me.team));
  assert.ok(target, '争街夹具里应当有一块能补齐的空地');
  // 报告里那一屏是「原来那间 Lv.2」，所以合计（4,000→5,600）与刚买下这间（2,800）
  // 确实不同。两边同为 Lv.1 时两个数恰好相等，「任一店」那句话碰巧为真 ——
  // 那种夹具会让这条判据永远绿，什么也证明不了。
  const mine = state.map.plots.find(x => !x.big && x.street === target.street
    && state.players.find(q => q.id === state.properties[x.id].ownerId)?.team === me.team);
  state.properties[mine.id] = { ...state.properties[mine.id], level: 2 };
  return { state, me, target, mine };
}

test('A 第一行就是三个决定所需的数：售价 / 买完剩 / 这间店对手停上来付你多少', () => {
  const { state, me, target } = contested();
  const { lead } = buyScreen(state, target.id);
  assert.ok(lead, '买地屏第一行不是那段账（data-buy-lead 不见了）');
  const facts = buyLedgerFacts(state, target.id, me);
  assert.ok(lead.includes(money(facts.price)), `第一行没有售价：${lead}`);
  assert.ok(lead.includes(money(facts.cashAfter)), `第一行没有「买完剩多少」：${lead}`);
  assert.ok(lead.includes(money(facts.rent)), `第一行没有「对手停到这间付你多少」：${lead}`);
  // 这三个数必须排在同一行（不是分三段），且在第一段说明之前。
  const { html } = buyScreen(state, target.id);
  assert.ok(html.indexOf('data-buy-lead') < html.indexOf('买下就归你'),
    '第一行不在说明段落之前 —— 玩家又要在几段里找哪句算数');
});

test('B 「补齐」那一行不许把一条街的合计说成「任一店」', () => {
  const { state, me, target } = contested();
  const facts = buyLedgerFacts(state, target.id, me);
  assert.ok(facts.streetMineCount >= 1 && facts.streetGain > 0, `夹具没触发补齐行情：${JSON.stringify(facts)}`);
  // 这条街原来那几间的合计与「刚买下这间」的钱**不同**时，「任一店」就是一个假命题。
  // （相等时那句话刚好为真，不能拿它当反例 —— 所以这里先确认两个数确实不同。）
  assert.notEqual(facts.streetAfter, facts.rent,
    `夹具里合计 ${facts.streetAfter} 恰好等于单间 ${facts.rent}，这条判据区分不了两种说法`);
  const line = buyLedgerLines(state, target.id, me).find(l => /^这条路是补齐/.test(l));
  assert.ok(line, '没有印出补齐那一行');
  assert.doesNotMatch(line, /任一店/, `把一条街的合计说成了「任一店」：${line}`);
  // 两群店必须各自点名：原来那几间（合计）与刚买下的这间。
  assert.match(line, /原来那 ?\d+ ?间/, `没说清 before→after 是哪几间的合计：${line}`);
  // #4030c 第二次复验：同一句里两个租金数必须各自点名是哪间店，否则读者以为同一条街自相矛盾。
  assert.match(line, new RegExp(`这间（${state.map.plots.find(p => p.id === target.id).name}）`),
    `新买这间没有点名（两个租金数会看起来互相矛盾）：${line}`);
  assert.ok(line.includes(facts.streetMineName), `原来那间店名没写出来：${line}`);
  // 每个数都能用 rentFor 复算 —— 合计是合计、单间是单间，不会互相冒充。
  assert.ok(line.includes(money(facts.streetBefore)) && line.includes(money(facts.streetAfter)),
    `合计数字不全：${line}`);
  assert.ok(line.includes(money(facts.rent)), `这间自己的数不在同一句里：${line}`);
});

test('C 同一组租金/现金数不在「决定行」与「支持段落」里各说一遍', () => {
  const { state, me, target } = contested();
  const { text } = buyScreen(state, target.id);
  const facts = buyLedgerFacts(state, target.id, me);
  // 「买完剩 N」是决定数：只许出现在第一行的那一处。
  const cashHits = (text.match(new RegExp(`买完剩 ${money(facts.cashAfter).replace(/,/g, ',')}`, 'g')) ?? []).length;
  assert.equal(cashHits, 1, `「买完剩」在屏上出现了 ${cashHits} 次（决定数只该说一遍）`);
  // 售价同理：第一行 + 「本局账本…地产标价 +N」是两本不同的账（现金 vs 标价），
  // 但**售价本身**（"售价 8,000"）只该有一次。
  const priceHits = (text.match(/售价 /g) ?? []).length;
  assert.equal(priceHits, 1, `「售价」出现了 ${priceHits} 次`);
  // 这间店的租金是决定数，也不许在下面支持段落再复述一遍（合计那句不算：那是另一群店）。
  const rentHits = (text.match(new RegExp(`付你 ${money(facts.rent)}`, 'g')) ?? []).length;
  assert.equal(rentHits, 1, `这间店的租金出现了 ${rentHits} 次`);
});

test('E 这条街停业时，第一行不许写「对手停到这间付你 0」', () => {
  const { state, me, target } = contested();
  for (const p of state.map.plots) if (p.street === target.street) {
    state.properties[p.id] = { ...state.properties[p.id], closed: 2 };
  }
  const { lead } = buyScreen(state, target.id);
  assert.ok(lead, '停业时第一行不见了');
  assert.doesNotMatch(lead, /付你 0\b/, `把「收不到租」写成了「付你 0」：${lead}`);
  assert.match(lead, /收不到租/, `停业时必须说这间收不到租：${lead}`);
});

test('D 买不起时第一行说缺口，而不是一个负数「买完剩」', () => {
  const { state, me, target } = contested();
  const price = buyPrice(state, target.id);
  me.cash = Math.max(0, price - 3000);
  const { lead } = buyScreen(state, target.id);
  assert.ok(lead, '买不起时第一行不见了');
  assert.match(lead, /现金不足/, `买不起时没说现金不足：${lead}`);
  assert.doesNotMatch(lead, /买完剩 -/, `把负数当成「买完剩」印出来了：${lead}`);
});
