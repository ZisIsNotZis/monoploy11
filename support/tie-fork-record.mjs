// Record legal answers from a naturally played engine session up to a tie fork.
// From the checkout: node support/tie-fork-record.mjs [style] [seed] [contested|whole] [day]
// The browser replay then consumes these answers; it never sees or writes session state.
//
// The ordinary entry defaults to the 争街 (contested) start table, so that is the default here
// too — a fork that only exists on the other table would not be reachable from the home screen.
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';

const style = process.argv[2] ?? 'grow';
const seed = Number(process.argv[3] ?? 1);
const opening = process.argv[4] ?? 'contested';
const wantDay = Number(process.argv[5] ?? 3);
const s = startSession(createSliceConfig({ human: true, seed, style, sliceContestedStreets: opening === 'contested' }));
const human = s.players.find(p => p.controller === 'human');
const actions = [];
const frames = [];
const stop = Symbol('tie fork reached');
try {
  await runGame(s, {
    render() {}, async step() {},
    async ask(prompt) {
      if (prompt.player !== human) return aiAnswer(prompt, s);
      if (prompt.type === 'direction') {
        // Where this fork actually is, so the replay can assert it landed on the same one.
        frames.push({ day: s.day, position: human.position, remaining: prompt.remainingSteps, options: prompt.options });
        // Stop on the day's fork that has two routes with steps left to spend.
        if (s.day === wantDay && prompt.remainingSteps >= 1) throw stop;
      }
      const answer = aiAnswer(prompt, s);
      const { type, kind, options, plot, plotIds, cardId, price, cost, offers } = prompt;
      actions.push({ day: s.day, position: human.position, type, answer, kind, options, plot: plot?.id, plotIds, cardId,
        price, cost, offers: offers?.map(o => o.id), hand: type === 'action' ? [...human.cards] : undefined });
      return answer;
    },
  });
} catch (error) { if (error !== stop) throw error; }
assert.ok(frames.some(f => f.day === wantDay && f.remaining >= 1), 'fork not reached');
console.log(JSON.stringify({ seed, style, opening, humanName: human.name, actions, frames }, null, 2));
