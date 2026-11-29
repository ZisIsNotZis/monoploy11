import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { renderSliceInsight, sliceResults } from '../src/ui/slice.js';

// 3962 review：360×640 下账本只露 28px，玩家看得到「营业实收 +900」却核不到余额，
// 更判断不了这笔值不值 —— 按下之前这个视口里 #players 高度是 0，屏上读不到家底
// （发布版同样如此，属既有版面缺陷）。所以回执直接写余额的前后，玩家不需要先读一个数。
// 这一片做三件事：
//   ① 回合报告记下回合末现金（现金 + 存款，与 money 同一算法）——只记录，不参与结算；
//   ② 回执写「现金 前 → 后」，前值由 cash − money 严格反推；
//   ③ 账本只在玩家停在底部时跟随新行，他自己往上翻时不被对手那一步拽回。

const human = state => state.players.find(p => p.controller === 'human');
const lineOf = html => /<p class="hint" data-operate-account>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '';

// 真跑一局：第 1 天人类直接营业（生成期就站在自家小店旁）。
// 人类第 2 天再决策时停下，这样报告里的余额与我当场读到的钱之间没有别的插曲。
async function operateOnDayOne() {
  const state = startSession(createSliceConfig({ human: true, seed: 3, style: 'cross', sliceContestedStreets: true, sliceOperatePerLevel: 900 }));
  const me = human(state);
  const stop = { stop: true };
  let operated = false;
  let startCash = null;
  await runGame(state, {
    render() {},
    async ask(p) {
      if (operated && p.type === 'action') throw stop;
      if (p.type === 'action') {
        if (startCash === null) startCash = me.cash + me.deposit;
        if (p.player.id === me.id && !operated) { operated = true; return { action: 'operate' }; }
        return { action: 'roll', dice: 1 };
      }
      if (p.type === 'buy' || p.type === 'build') return false;
      if (p.type === 'direction') return p.options[0];
      if (p.type === 'supply') return p.options?.[0]?.id ?? p.options?.[0];
      if (p.type === 'chooseBig') return 'commercial';
      if (p.type === 'target') return null;
      if (p.type === 'bank' || p.type === 'stock' || p.type === 'lottery' || p.type === 'shop' || p.type === 'merchant') return { action: 'leave' };
      if (p.type === 'magic') return { id: 'cash' };
      return null;
    },
  }).catch(error => { if (error !== stop) throw error; });
  assert.equal(operated, true, '第 1 天没出现营业机会，测试前提不成立');
  return { state, me, startCash };
}

test('回执写余额前后：前值 = 回合前现金，后值 = 现金 + 存款', async () => {
  const { state, me, startCash } = await operateOnDayOne();
  const turn = state.slice.history.find(h => h.playerId === me.id && h.operatingReceipt);
  assert.ok(turn, '没有记下营业回执');
  assert.equal(turn.operatingReceipt.amount, 900);
  assert.equal(turn.money, 900, '这一回合只该有营业这一笔');
  assert.equal(turn.cash, startCash + 900, '报告里的余额 = 回合前现金 + 实收');
  assert.equal(turn.cash, me.cash + me.deposit, '报告里的余额必须是现金 + 存款');
  assert.equal(turn.cash - turn.money, startCash, '反推出来的「前」必须等于回合前现金');

  const el = { innerHTML: '', hidden: false };
  renderSliceInsight(el, state, me);
  const line = lineOf(el.innerHTML);
  assert.ok(line.includes(`data-operate-before="${startCash}"`), `回执没写前值：${line}`);
  assert.ok(line.includes(`data-operate-cash="${turn.cash}"`), `回执没写后值：${line}`);
  assert.match(line, new RegExp(`实收 \\+900</b> · 现金 <span data-operate-before="${startCash}">${startCash.toLocaleString()}</span> → <b data-operate-cash="${turn.cash}">${turn.cash.toLocaleString()}</b>$`));
  // 只有一个数在变时，净额就是那笔实收，不再重复
  assert.equal(/净额/.test(line), false, `唯一一笔时不该再写净额：${line}`);
});

test('有两笔收支的紧凑形态仍只占一行：余额前后顶掉可推导的净额', async () => {
  const { state, me } = await operateOnDayOne();
  const turn = state.slice.history.find(h => h.playerId === me.id && h.operatingReceipt);
  turn.money = 900 - 10000;
  turn.cash = 36900;
  me.lastTurn = turn;
  const el = { innerHTML: '', hidden: false };
  renderSliceInsight(el, state, me);
  const line = lineOf(el.innerHTML);
  // 前值仍是严格反推的：36,900 − (−9,100) = 46,000
  assert.match(line, /实收 \+900<\/b> · 其他 <span data-operate-other="-10000">-10,000<\/span> · 现金 <span data-operate-before="46000">46,000<\/span> → <b data-operate-cash="36900">36,900<\/b>$/);
  assert.equal(/净额/.test(line), false, `紧凑形态不该再写净额：${line}`);
});

test('结算回看（非紧凑）余额前后与净额都留着', async () => {
  const { state, me } = await operateOnDayOne();
  const turn = state.slice.history.find(h => h.playerId === me.id && h.operatingReceipt);
  state.over = true; state.phase = 'over';
  state.slice.history.push({ day: 3, playerId: me.id, lines: [], operatingReceipt: turn.operatingReceipt, money: -9100, cash: 36900 });
  const html = sliceResults(state);
  assert.match(html, /回合净变动 <span data-operate-net="-9100">-9,100<\/span>/);
  assert.match(html, /回合末现金 <span data-operate-before="46000">46,000<\/span> → <b data-operate-cash="36900">36,900<\/b>/);
});

test('旧报告没有 cash 字段时不编余额，净额照旧', async () => {
  const { state, me } = await operateOnDayOne();
  const turn = state.slice.history.find(h => h.playerId === me.id && h.operatingReceipt);
  delete turn.cash;
  me.lastTurn = turn;
  const el = { innerHTML: '', hidden: false };
  renderSliceInsight(el, state, me);
  const line = lineOf(el.innerHTML);
  assert.equal(/data-operate-(cash|before)=/.test(line), false, `没有记录就写了余额：${line}`);
  assert.match(line, /净额/, '没有余额时净额必须回来，否则这一行什么都不剩');
});
