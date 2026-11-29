import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession } from '../src/engine/flow.js';
import { cardBudgetLine, emptyHandLine, renderSliceInsight } from '../src/ui/slice.js';

// #4030：普通试玩里玩家在第 3 天停在这里 —— 屏上写「还能用 2 张卡」，
// 而手里一张卡都没有，翻修/旺季/定步按钮整排不存在。玩家只能猜「是不是我没滚到」。
// 实测（.scratch/4030/handprobe.mjs，grow/take/cross × seed 1–6）：18 局里 12 局有
// 「手牌 0、额度还剩」的动作回合，最早第 2 天。所以这句话必须由**手里真的有牌**决定。

const session = () => {
  const state = startSession(createSliceConfig({ seed: 3, style: 'grow', sliceContestedStreets: true }));
  const human = state.players.find(p => p.controller === 'human');
  return { state, human };
};

test('空手时掷骰键旁不再出现「N 张卡」', () => {
  const { state, human } = session();
  state.day = 3; human.cards = []; human.sliceCardsUsed = 1; human.diceValue = null;
  const line = cardBudgetLine(state, human);
  assert.equal(/张卡/.test(line), false, `空手时不该再出现「N 张卡」：${line}`);
  assert.match(line, /没有卡/);
});

test('空手时面板说清这一步与下一次补给', () => {
  const { state, human } = session();
  state.day = 3; human.cards = []; human.sliceCardsUsed = 1; human.diceValue = null;
  const line = emptyHandLine(state, human);
  assert.match(line, /没有卡/);
  assert.match(line, /掷骰前进/);
  assert.match(line, /第 4 天/, `下一次补给要说准：${line}`);
  // 最后一天不再有补给，不能报一个不存在的天数。
  state.day = 16;
  assert.equal(/第 \d+ 天/.test(emptyHandLine(state, human)), false, '本局最后一天不该再报补给日');
});

test('有牌时按手里真有的张数报，不报拿不到的额度', () => {
  const { state, human } = session();
  human.cards = ['worker']; human.sliceCardsUsed = 0;
  // 额度 2、手上只有 1 张：说 2 会让玩家去找那张并不存在的卡。
  assert.equal(cardBudgetLine(state, human), '还能用 1 张卡');
  human.cards = ['worker', 'inflate']; human.sliceCardsUsed = 1;
  assert.equal(cardBudgetLine(state, human), '还能用 1 张卡');
  human.sliceCardsUsed = 2;
  assert.equal(cardBudgetLine(state, human), '还能用 0 张卡');
  // 有牌时面板不重复说空手那句
  assert.equal(emptyHandLine(state, human), '');
});

test('对手回合不报它的手牌数（#4030 复核抓到的第二处）', () => {
  const { state } = session();
  const rival = state.players.find(p => p.controller !== 'human');
  // 掷骰行拿的是**当前行动者** p。对手回合里 p 是对手；旧写法把你的动作行
  // 旁边的额度换成了对手的手牌（真机第 3 天：「还能用 1 张卡」而你一张都没有）。
  rival.cards = ['worker', 'inflate'];
  assert.equal(cardBudgetLine(state, rival), '', '对手的手牌不该出现在你的动作行里');
  // 你自己的座位仍然照常报
  const human = state.players.find(p => p.controller === 'human');
  human.cards = ['worker'];
  assert.equal(cardBudgetLine(state, human), '还能用 1 张卡');
});

test('决策面板那颗屏也用同一句话', () => {
  const { state, human } = session();
  human.cards = []; human.sliceCardsUsed = 1;
  const el = { innerHTML: '', hidden: false };
  renderSliceInsight(el, state, human);
  const budget = /<p class="hint" data-card-budget>([\s\S]*?)<\/p>/.exec(el.innerHTML)?.[1] ?? '';
  assert.match(budget, /没有卡/, `面板里没有改口：${budget}`);
  assert.equal(/\d+ 张卡/.test(budget), false, `面板仍在报额度：${budget}`);
  // 「留牌等时机」是给有牌的人的建议；空手时它和屏幕互相打脸。
  assert.equal(/留牌等时机/.test(budget), false, `空手却在劝留牌：${budget}`);
});
