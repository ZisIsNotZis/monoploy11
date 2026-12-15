import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOperateParam, OPERATE_PER_LEVEL } from '../src/engine/operate.js';


const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('#3468 正式入口有「开门营业」的实验开关，默认关闭', () => {
  const html = read('index.html');
  assert.match(html, /id="operateRule"/, '入口上必须有这只开关的挂点');
  assert.equal(/id="operateRule"[^>]*\bchecked\b/.test(html), false,
    '默认必须不勾 —— 勾着就等于把实验规则当成正式玩法');
  // 文案要说清「放弃什么」，否则它就是一个只有收益的按钮（#1144 同一条规矩）。
  const label = /<label class="experiment-rule"[\s\S]*?<\/label>/.exec(html)?.[0] ?? '';
  assert.ok(label, '找不到实验开关那一块');
  assert.match(label, /放弃/, `开关文案没说放弃什么：${label}`);
  assert.match(label, /默认关闭|实验/, `开关没说清自己是实验档：${label}`);
});

test('#3468 开关排在开局键下面：开局键的几何不受影响', () => {
  // 首屏高度被窄视口卡过两次（390×844 开局键 718–754，360×640 已到 773）。
  // 所以开关只能加在开局键**之后**；加在它前面会把按钮往下推。
  const html = read('index.html');
  const cta = html.indexOf('id="startSlice"');
  const rule = html.indexOf('id="operateRule"');
  assert.ok(cta > 0 && rule > 0);
  assert.ok(rule > cta, '实验开关排在开局键之前 —— 会把开局键推出窄视口');
});

test('#3468 入口开关与地址栏回到同一处解析，勾上就是量过的那一档', () => {
  const main = read('src/main.js');
  const body = main.slice(main.indexOf('function readOperate'), main.indexOf('$(\'#count\').onchange'));
  assert.match(body, /parseOperateParam/, '开关必须走 operate.js 的解析');
  assert.equal(/return\s+1500|PER_LEVEL\s*=\s*1500/.test(main), false,
    'main.js 里又写死了一个默认档 —— 那正是上一版分家的方式');
  // 勾上 = 默认档；不勾 = 0。这两个值只能来自 parseOperateParam。
  assert.match(body, /parseOperateParam\('1'\)|parseOperateParam\(1\)/,
    '勾上必须落到 `parseOperateParam(1)` 那一档，而不是字面量');
  assert.equal(OPERATE_PER_LEVEL, 900, '默认档必须还是量过的 900');
  assert.equal(parseOperateParam('1'), 900);
});

test('#3468 带 ?operate 进来时勾选框被拨到那边（否则屏上与地址栏分叉）', () => {
  const main = read('src/main.js');
  assert.match(main, /operateBox\.checked\s*=\s*parseOperateParam\(qs\.get\('operate'\)\)\s*>\s*0/,
    '进场没有按 ?operate 拨勾选框：玩家会看到「没勾」而规则其实开着');
});
