import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { EXPERIENCE } from '../src/data/experience.js';


const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const start = src.indexOf('  async custody(');
assert.ok(start > 0, 'src/main.js 里找不到 custody 钩子');
const end = src.indexOf('\n  },', start);
assert.ok(end > start, '找不到 custody 钩子的结尾');

function compileHook() {
  const body = src.slice(start, end);
  const fnSource = body.replace(/^  async custody\(player\) \{/, 'async function hook(player) {') + '\n  }';
  return new Function('state', 'rerender', 'wait', 'EXPERIENCE', `return (${fnSource});`);
}

async function probe(seed, style, wanted) {
  const s = startSession(createSliceConfig({ human: true, seed, style }));
  const factory = compileHook();
  const log = [];
  let rerenders = 0;
  const waits = [];
  const STOP = Symbol('stop');
  try {
    await runGame(s, {
      render() {},
      async step() {},
      async ask(prompt) { return aiAnswer(prompt, s); },
      async custody(player, state) {
        if (!state.slice || player?.controller !== 'human') return;
        const hook = factory(state, () => { rerenders += 1; }, async ms => { waits.push(ms); }, EXPERIENCE);
        await hook(player);
        log.push({ day: state.day, alive: player.alive, custody: state.custody?.kind ?? null,
          rerenderCalls: rerenders, waitMs: waits.reduce((a, b) => a + b, 0) });
        rerenders = 0; waits.length = 0;
        if (log.length >= wanted) throw STOP;
      },
    });
  } catch (e) { if (e !== STOP) throw e; }
  return log;
}

test('出局后人类自己的回合：钩子不停、不重画（真函数体，不是 grep）', async () => {
  const rows = await probe(17, 'grow', 4);
  const dead = rows.filter(r => r.alive === false);
  assert.ok(dead.length >= 2, `夹具漂移：seed 17 应当有出局后的自回合，实际 ${JSON.stringify(rows)}`);
  for (const r of dead) {
    assert.equal(r.custody, null, `第 ${r.day} 天出局座位不该带 custody：${JSON.stringify(r)}`);
    assert.equal(r.waitMs, 0, `第 ${r.day} 天为一块假屏停了 ${r.waitMs}ms`);
    assert.equal(r.rerenderCalls, 0, `第 ${r.day} 天为一个没有话可说的回合重画了 ${r.rerenderCalls} 次`);
  }
});

test('在押回合仍然停一屏：这道闸没有把该停的屏一起关掉', async () => {
  const rows = await probe(41, 'grow', 3);
  const held = rows.filter(r => r.custody);
  assert.ok(held.length >= 1, `夹具漂移：seed 41 应当有在押回合，实际 ${JSON.stringify(rows)}`);
  const expect = EXPERIENCE?.slice?.custodyMs ?? 1800;
  for (const r of held) {
    assert.equal(r.waitMs, expect, `第 ${r.day} 天在押屏应当停 ${expect}ms，实际 ${r.waitMs}ms`);
    assert.ok(r.rerenderCalls >= 1, `第 ${r.day} 天在押屏一次都没重画，玩家看不到那一屏`);
  }
});
