import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../src/ui/render.js';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession } from '../src/engine/flow.js';

// #4476：「少收 N」在屏上没有任何可见邻居。
//
// 360×640 普通入口实测（take/seed 8，support/receipt-4476/logwindow.mjs，68 次点击，0 报错）：
//   旧臂 20 个可见帧的 #log 一律 scrollTop=31、离底部 2,533–3,037px，
//        可见的只有列表**头部**第 1–3 行，那些行属于第 5–7 天；
//        差额那三行是第 116–119 项（第 12 天），离可见带 **79–115 项**。
//   新臂 一律停在最后一行（atBottomPx=0），第 13 天那一帧差额行离可见带 **1 项**。
//
// 这一条钉两件事，各有一个能红的断言：
//   ①  轮到玩家时账本停在新行（而不是列表头部）；
//   ②  ②-a 不许把 3962 修掉的行为退回去：玩家自己在往上翻时，重绘不许把他拽回底部。
//   ③  徽标必须带指称物（哪条街/哪笔租），不能只留一个数。
//
// 钉不住的（写清楚，别让它假装更强）：Node 里量不了像素，所以「停在最后一行」这里
// 用 scrollTop === scrollHeight 的赋值来守，真几何由上面那份浏览器读数给出。

const mkEl = () => {
  const el = { _html: '', style: { setProperty() {} }, hidden: false,
    scrollTop: 0, scrollHeight: 0, clientHeight: 0,
    classList: { add() {}, remove() {}, toggle() {} }, clientWidth: 360, clientHeight: 640 };
  Object.defineProperty(el, 'innerHTML', { get() { return el._html; }, set(v) { el._html = v; } });
  // renderHand 会对 root.dice.querySelector('[data-roll]') 挂 onclick，并读 root.cards 等。
  // 返回一个能吃赋值的桩，而不是 null —— 否则这条测的是我假 DOM 的厚度，不是产品行为。
  const stub = () => ({ onclick: null, dataset: {}, textContent: '', hidden: false,
    classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} },
    getClientRects: () => [], addEventListener() {}, querySelector: () => stub(), querySelectorAll: () => [] });
  el.querySelector = () => stub();
  el.querySelectorAll = () => [];
  el.addEventListener = () => {};
  return el;
};
const mkRoot = () => ({ system: mkEl(), players: mkEl(), board: mkEl(), log: mkEl(), insight: mkEl(),
  dice: mkEl(), cards: mkEl(), hand: mkEl(), choice: mkEl() });
const noop = new Proxy({}, { get: () => () => {} });

// 一个「能看到账本」的动作屏：窄屏补给/决策屏会把 #log 设成 display:none，
// 那一刻浏览器会丢掉 scrollTop 赋值 —— 所以这里必须 clientHeight>0，否则测的是假场景。
function actionScreen() {
  const state = startSession(createSliceConfig({ human: true, seed: 8, style: 'take', sliceContestedStreets: true }));
  const human = state.players.find(p => p.controller === 'human');
  // 真实引擎顺序：第 12 天这一笔应付 19,200、付不出、实付 12,800（receipt-4423 §二）。
  state.log.push({ day: 12, text: '穿街高手 向 机会买家 应付租金 19200（街心书屋） · 旺季翻倍 · 现金不够，会破产' });
  state.log.push({ day: 12, text: '穿街高手 付不出 19200（租金），破产' });
  state.log.push({ day: 12, text: '穿街高手 实付租金 12800（街心书屋），机会买家 收到 12800' });
  const root = mkRoot();
  root.log.clientHeight = 28;
  root.log.scrollHeight = 3000;
  return { state, human, root };
}

test('① 轮到玩家时账本停在最新一行，而不是列表头部', () => {
  const { state, root } = actionScreen();
  render(root, state, noop);
  // scrollTop 必须被推到 scrollHeight（= 最后一行）；旧臂这里是 0/31 这种「停在头部」。
  assert.equal(root.log.scrollTop, root.log.scrollHeight,
    `轮到玩家时账本没有落到最新一行（scrollTop=${root.log.scrollTop}，scrollHeight=${root.log.scrollHeight}）——`
    + '差额那几行就又落在可见带以外');
  // 而最新一行正是差额那一笔：断言屏上真渲染了它，不只是数字动了。
  assert.match(root.log.innerHTML, /实付租金 12800（街心书屋）/, '最新一行不是差额那笔，落位落错了地方');
});

test('② 不许退回 3962：玩家自己翻上去时，重绘不许把他拽回底部', () => {
  const { state, root } = actionScreen();
  render(root, state, noop);          // 进入这一回合：落位一次
  const parked = root.log.scrollTop;
  // 玩家往上翻，并且**对手走了一步**（日志变长）。
  root.log.scrollTop = 100;
  root.log.scrollHeight = 3100;
  state.log.push({ day: 13, text: '街角店主 掷出 3 点' });
  render(root, state, noop);
  assert.equal(root.log.scrollTop, 100,
    `重绘把玩家翻上去的位置拽走了（${root.log.scrollTop} ≠ 100）—— 这正是 #3962 修掉的实观「四次拖动只滚 15px」`);
  assert.notEqual(parked, 100, '前置条件：第一次渲染应当真的落过位，否则上面那条断言什么也没测');
});

test('③ 徽标带指称物：一笔时点出那条街，多笔时点出笔数', () => {
  const { state, root } = actionScreen();
  render(root, state, noop);
  const html = root.insight.innerHTML;
  assert.match(html, /少收 6,400 · 街心书屋/,
    `标题行的徽标只有一个数字，读不出是哪条街/哪笔租：${html.slice(0, 300)}`);
  assert.match(html, /data-rent-gap-plot="街心书屋"/, '徽标没有把指称物作为可核对的属性留下');
});
