// Record legal answers from a naturally played engine session; no session mutation.
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { buildAdj, edgeUsable } from '../src/engine/board-v2.js';
const seed = 16, style = 'grow';
const s = startSession(createSliceConfig({ human: true, seed, style, sliceContestedStreets: false }));
const human = s.players.find(p => p.controller === 'human');
const danger = id => ['jail', 'jailGate', 'hospital', 'hospitalGate'].includes(s.map.nodes.find(n => n.id === id)?.kind);
const actions = [], custody = [];
const pick = prompt => {
  if (prompt.type === 'direction' && s.day >= 12) {
    const exit = prompt.options?.find(danger);
    if (exit != null) return exit;
  }
  if (prompt.type === 'diceValue' || prompt.type === 'steps') {
    const edgeToDanger = (buildAdj(s.map)[human.position] ?? []).some(e => edgeUsable(s.map, s.day, e) && danger(e.to));
    return s.day >= 12 && edgeToDanger ? prompt.min ?? 1 : 6;
  }
  return aiAnswer(prompt, s);
};
await runGame(s, {
  render() {}, async step() {},
  async ask(prompt) {
    if (prompt.player !== human) return aiAnswer(prompt, s);
    const answer = pick(prompt);
    const { type, kind, options, plot } = prompt;
    actions.push({ day: s.day, position: human.position, type, answer, kind, options, plot: plot?.id,
      hand: type === 'action' ? [...human.cards] : undefined });
    return answer;
  },
  async custody(player, state) {
    if (player === human && state.custody) custody.push({ ...state.custody });
  },
});
assert.deepEqual(custody.map(f => [f.day, f.kind, f.inGame, f.movesOnDay]), [
  [15, 'hospital', false, 17], [16, 'hospital', false, 17],
]);
assert.equal(actions.length, 63);
assert.ok(s.over);
console.log(JSON.stringify({ seed, style, actions, custody }, null, 2));
