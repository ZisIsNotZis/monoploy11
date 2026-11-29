import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { recapHeadline, sliceResults, nextGameLine } from '../src/ui/slice.js';

// #4071g：结算首屏那一句「复盘建议」是数字墙（实测 90 局中位 120 字，86 局点名书屋）。
// 那一整句是已签的诚实性判据（每个常数紧跟来源），不能为了好读就删数字。
// 所以新增的是一句**人话**标题，排在那段之前：玩家此刻要做的决定是什么。
//
// 这条判据守两件事：
//   1. 标题短、且只出现一次决定（抢不抢书屋 / 拿到后拿它做什么）；
//   2. 原有那段建议**逐字未变** —— 不能借「加一句」把已签的口径顺手改掉。

const STRIP = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('标题是一句话，不是另一堵数字墙：≤ 45 字，且至多出现两个数字', () => {
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed: 1 }));
  const line = recapHeadline(s);
  assert.ok(line.length > 0, '开局局面下应当给出一句');
  assert.ok(line.length <= 45, `标题太长了（${line.length} 字）：${line}`);
  const nums = line.match(/\d[\d,]*/g) ?? [];
  assert.ok(nums.length <= 2, `标题里数字太多（${nums.join('、')}）：${line}`);
  assert.match(line, /书屋/, `标题必须点名这件事：${line}`);
});

// #4071 第三轮复核（PLAYTEST2.md §2.2）：只说「落到旁边才买得到」是**必要**条件，
// 读起来却像**充分**。实测真停在书屋旁边的 34 次里 21 次现金不够 26,000、按钮按不下去。
// 所以标题必须同时说出钱那一半 —— 换成别的措辞也成立，但两个条件都得在。
test('对手拿着书屋时，标题既说位置也说钱：只写位置会把「买不起」藏起来', () => {
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed: 6 }));
  const me = s.players.find(p => p.controller === 'human');
  s.properties.market.ownerId = s.players.find(p => p.id !== me.id).id;
  const line = recapHeadline(s);
  assert.match(line, /落到?[^，。]{0,8}(旁边|旁)/, `要说清位置条件：${line}`);
  assert.match(line, /26,000/, `要说清钱的条件（标价必须用引擎的数）：${line}`);
});

test('三种终局局面各说各的决定，且不说假话', async () => {
  const make = () => startSession(createSliceConfig({ human: true, style: 'grow', seed: 6 }));
  // (a) 书屋在对手手里
  const a = make();
  const meA = a.players.find(p => p.controller === 'human');
  const rival = a.players.find(p => p.id !== meA.id);
  a.properties.market.ownerId = rival.id;
  // #4071 复核：「去抢」被玩家读成「第 4 天就能买」。引擎只在你**停在书屋旁边**时才发 buy
  // 提问（实测 60 局 grow：42 局写着这句话，其中 36 局玩家整局一次没被问过）。
  //
  // #4071 第三轮：只写「得停在它旁边」还不够 —— supervisor 在同一屏上读完，下一局开工时
  // 仍不知道**自己能主动做哪件事**，而且下面那句签名建议还写着「开售就去拿」。
  // 玩家真有的杠杆是补给（第 4 天是补给日，「接盘」= 收购 + 定步，定步能自己挑 1–6 步）。
  // 所以这里钉的是「点名那个杠杆」，不是钉我这一版的措辞：
  //   必须出现补给/定步里的一种说法 + 必须说清只有落到旁边才买得到。
  assert.match(recapHeadline(a), /补给|定步/, `要说出玩家能主动做的那一步（补给/定步）：${recapHeadline(a)}`);
  assert.match(recapHeadline(a), /落到?[^，。]{0,6}(旁边|旁)|停在[^，。]{0,6}(旁边|旁)/, `要说清只有落到它旁边才买得到：${recapHeadline(a)}`);
  assert.doesNotMatch(recapHeadline(a), /去抢/, `不能再把开售写成「去抢」：${recapHeadline(a)}`);
  // (b) 书屋是我的
  const b = make();
  const meB = b.players.find(p => p.controller === 'human');
  b.properties.market.ownerId = meB.id;
  assert.match(recapHeadline(b), /拿它做什么/, `我拿着时应问拿它做什么：${recapHeadline(b)}`);
  // (c) 全程没人买
  const c = make();
  c.properties.market.ownerId = null;
  assert.match(recapHeadline(c), /开售/, `没人买时应说开售那天的事：${recapHeadline(c)}`);
});

test('标题与签名建议必须说同一件事：点名杠杆，且两句不能一劝一阻', async () => {
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed: 6 }));
  await runGame(s, { render() {}, async step() {}, async ask(p) { return aiAnswer(p, s); } });
  const html = sliceResults(s);
  const advice = nextGameLine(s);
  assert.ok(advice.length > 0, 'fixture drifted: this game should produce advice');
  assert.ok(html.includes(advice), '结算页必须原样包含 nextGameLine 的输出');
  assert.ok(html.includes('data-next-game>复盘建议：'), '原来的「复盘建议：」前缀必须保留');
  const headline = recapHeadline(s);
  assert.ok(headline, '结算首屏必须有人话标题');
  assert.ok(html.includes(headline), '标题要真的出现在结算页上');
  assert.ok(html.indexOf(headline) < html.indexOf(advice), '标题必须排在数字墙之前');
  assert.ok(headline.length < advice.length,
    `标题应当比那段建议短（标题 ${headline.length} / 建议 ${advice.length}）`);

  // #4071 第三轮的两处矛盾，在这里一次性钉住：
  //  (a) 标题说了条件（落到旁边），下面那句不能又说「开售就去拿」—— 那是两份指令；
  //  (b) 两句都必须点名**玩家能主动做的那一步**（补给 / 定步），否则读完还是不知道做什么。
  assert.doesNotMatch(advice, /开售就去拿|天就去拿/, `签名建议不能再写「开售就去拿」（与标题「落到旁边」矛盾）：${advice}`);
  // 杠杆只要在这**一对**句子里出现就够了（标题已经点名补给/定步，紧挨在它上面）。
  // 这里钉的是「两句合起来说得出那一件事」，不是强求两处都重复 —— 这一屏高度很紧。
  assert.match(headline + advice, /补给|定步/, `两句合起来必须点名玩家能主动做的那一步：${headline} / ${advice}`);
  assert.doesNotMatch(advice, /去抢/, `「去抢」同样不可执行：${advice}`);
});

// 数字一个都不能因为改写而丢：这段建议是已签的诚实性判据（每个常数紧跟来源）。
test('改写开头之后，签名建议里的每个常数仍然在', async () => {
  const s = startSession(createSliceConfig({ human: true, style: 'grow', seed: 6 }));
  await runGame(s, { render() {}, async step() {}, async ask(p) { return aiAnswer(p, s); } });
  const advice = nextGameLine(s);
  if (!/书屋/.test(advice)) return;   // 这一局没走到书屋那一支：本条不适用
  assert.match(advice, /72 局/, `丢了样本量：${advice}`);
  assert.match(advice, /\d{1,3}(,\d{3})+/, `丢了金额（标价/实收）：${advice}`);
  assert.match(advice, /第 \d+ 天/, `丢了日期：${advice}`);
});
