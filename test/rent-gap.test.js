import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { rentTransfers, rentGapRows, rentGapSentence, rentGapCause } from '../src/engine/rent-gap.js';
import { renderSliceInsight, sliceResults } from '../src/ui/slice.js';

// #4423：结算页写「你收租 14,200」，玩家看不出少收了 5,000、也不知道为什么。
//
// 钉三件事，每件都能真红：
//   ① 同源：面板与结算页那个「少收」来自同一份日志折行；
//   ② 已收租 = 日志里收款方是我的实付行合计（不拿应付冒充已付，也不另算一份）；
//   ③ 归因：把原因改成「停业」或「折扣」时，句子必须变，且不能再替我们说破产。

const take = seed => {
  const s = startSession(createSliceConfig({ human: true, seed, style: 'take', sliceContestedStreets: true }));
  return s;
};
const human = s => s.players.find(p => p.controller === 'human');
const playOut = async seed => {
  const s = take(seed);
  await runGame(s, { render() {}, async step() {}, async ask(p) { return aiAnswer(p, s); } });
  s.over = true; s.phase = 'over';
  return s;
};

// 独立数一遍：不复用 rentTransfers，逐条正则数「收款方是我」的实付行。
function earnedFromLog(state, name) {
  const paid = /^\S+ 实付租金 \d+（[^）]+），(\S+) 收到 (\d+)/;
  let sum = 0;
  for (const e of state.log ?? []) {
    const m = paid.exec(e.text);
    if (m && m[1] === name) sum += Number(m[2]);
  }
  return sum;
}

test('真实破产帧：take/seed 8 第 12 天应收 19,200、实到 12,800', async () => {
  const s = await playOut(8);
  const me = human(s);
  const rows = rentGapRows(s, me.name);
  assert.equal(rows.length, 1, `这一局应有且只有一笔少收：${JSON.stringify(rows)}`);
  const [r] = rows;
  assert.equal(r.day, 12);
  assert.equal(r.plot, '街心书屋');
  assert.equal(r.owed, 19_200, '应付必须来自引擎自己写的应付行');
  assert.equal(r.paid, 12_800, '实到必须来自引擎自己写的实付行');
  assert.equal(r.gap, 6_400);
  assert.equal(r.cause, 'bankrupt', `归因必须是破产，不是停业/折扣：${JSON.stringify(r)}`);
  assert.equal(r.payer, '穿街高手');
  assert.match(rentGapSentence(r), /应收 19,200 · 实到 12,800 · 差 6,400/);
  assert.match(rentGapSentence(r), /穿街高手只剩 12,800，付完即破产/);
});

test('同源①：面板与结算页的「少收」是同一个数，且等于日志差额', async () => {
  const s = await playOut(8);
  const me = human(s);
  const gaps = rentGapRows(s, me.name);
  const logGap = gaps.reduce((a, r) => a + r.gap, 0);
  assert.ok(logGap > 0, '夹具必须真有一笔少收，否则这条断言什么也没钉住');

  const el = { innerHTML: '', hidden: false, scrollTop: 0 };
  renderSliceInsight(el, s, me);
  // #4423：徽标现在拼在标题行上（360×640 的面板条只有一行高），带 class="gap-badge"。
  const panel = /<b[^>]*\bdata-rent-gap="(\d+)"[^>]*>/.exec(el.innerHTML);
  assert.ok(panel, `面板上没有少收这个数：${el.innerHTML.slice(0, 400)}`);
  assert.equal(Number(panel[1]), logGap, '面板的少收 ≠ 日志差额');

  const html = sliceResults(s);
  const recap = /data-rent-gap="(\d+)"/.exec(html);
  assert.ok(recap, '结算页没有少收这一段');
  assert.equal(Number(recap[1]), logGap, '结算页的少收 ≠ 日志差额');
  assert.equal(Number(panel[1]), Number(recap[1]), '同一局面下，面板与复盘读出的数必须相等');
});

test('同源②：结算页「你收租」= 日志里收款方是我的实付行合计', async () => {
  for (const seed of [8, 20, 21, 35]) {
    const s = await playOut(seed);
    const me = human(s);
    const fromLog = earnedFromLog(s, me.name);
    assert.equal(fromLog, me.sliceStats.rentEarned,
      `seed ${seed}：面板/结算的已收租与实付行合计不相等`);
    assert.match(sliceResults(s), new RegExp(`你收租 ${fromLog.toLocaleString()}，`));
    // 应付合计必须更大 —— 否则这几局根本没走到「付不出」那一档，断言会空过。
    const owed = rentTransfers(s).filter(r => r.owner === me.name).reduce((a, r) => a + r.owed, 0);
    if (rentGapRows(s, me.name).length) {
      assert.ok(owed > fromLog, `seed ${seed}：有少收，应付合计却不超过实付合计`);
    }
  }
});

test('负控：把归因改成「停业」，句子必须不再说破产（证明它在查原因）', () => {
  const gap = { payer: '甲', plot: '街心书屋', owed: 19_200, paid: 14_200, gap: 5_000,
    bustAmount: 19_200, cause: 'bankrupt', closed: false };
  const bankrupt = rentGapSentence(gap);
  assert.match(bankrupt, /付完即破产/);

  const relabelled = rentGapSentence({ ...gap, cause: 'closed' });
  assert.doesNotMatch(relabelled, /破产/, `把原因改成停业后仍在说破产：${relabelled}`);
  assert.match(relabelled, /停业/);

  const priced = rentGapSentence({ ...gap, cause: 'unknown' });
  assert.doesNotMatch(priced, /破产/, `没有证据时不许编破产：${priced}`);
  assert.match(priced, /没写下原因/);
});

test('负控：自称破产但破产行金额小于实到额 → 必须抛错，不许硬写一句', () => {
  assert.throws(() => rentGapSentence({
    payer: '甲', plot: '街心书屋', owed: 19_200, paid: 14_200, gap: 5_000,
    bustAmount: 12_000, cause: 'bankrupt', closed: false }), /破产行金额/);
});

test('没有少收时不多一行：这两个位置都不出现数字', async () => {
  const s = take(1);
  await runGame(s, { render() {}, async step() {}, async ask(p) { return aiAnswer(p, s); } });
  const me = human(s);
  if (rentGapRows(s, me.name).length) return; // 这一局碰巧有少收：不适用
  const el = { innerHTML: '', hidden: false, scrollTop: 0 };
  renderSliceInsight(el, s, me);
  assert.doesNotMatch(el.innerHTML, /data-rent-gap=/, '没有差额的面板不该多出这一句');
});

// 条数不随局变：只有付不出的那一笔才算，付清了的一笔（实到 = 应付）不算。
test('付清的一笔不算少收', () => {
  const s = take(1);
  s.log.push({ day: 5, text: '甲 向 乙 应付租金 4000（东巷小店）' });
  s.log.push({ day: 5, text: '甲 实付租金 4000（东巷小店），乙 收到 4000' });
  assert.deepEqual(rentGapRows(s, '乙'), [], '付清的一笔被当成少收');
});
