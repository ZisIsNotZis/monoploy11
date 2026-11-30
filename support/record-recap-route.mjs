// Rebuild the ordinary-entry recap touch fixture from deterministic legal decisions.
// node support/record-recap-route.mjs
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { reachableLandings } from '../src/engine/insight.js';
import { recapHeadline } from '../src/ui/slice.js';

const seed = Number(process.argv[2] ?? 5);
const style = 'grow';
const stop = Symbol('bookshop bought');
async function play(seed, applyAdvice) {
  const s = startSession(createSliceConfig({ human: true, seed, style, sliceContestedStreets: true }));
  const human = s.players.find(p => p.controller === 'human');
  const front = new Set(s.map.nodes.filter(n => n.adjacentPlots.includes('market')).map(n => n.id));
  const actions = [], custody = [];
  let steps, buy;
  try {
    await runGame(s, {
      render() {}, async step() {},
      async custody(p) { if (p === human && s.custody) custody.push({ ...s.custody }); },
      async ask(prompt) {
        if (prompt.player !== human) return aiAnswer(prompt, s);
        const { type, kind, options, plot, plotIds, cardId } = prompt;
        let answer;
        if (applyAdvice && s.day === 4) {
          if (type === 'supply') answer = 'take';
          if (type === 'action') {
            const index = human.cards.indexOf('remotedice');
            steps ??= [1, 2, 3, 4, 5, 6].find(n => reachableLandings(s, human, n).some(id => front.has(id)));
            if (!steps) throw stop;
            answer = human.diceValue == null && index >= 0 ? { action: 'card', index } : { action: 'roll' };
          }
          if (type === 'diceValue') answer = steps;
          if (type === 'direction') answer = options.find(id => front.has(id));
          if (type === 'buy' && plot.id === 'market' && human.cash >= prompt.price) {
            buy = { day: s.day, cash: human.cash, price: prompt.price };
            answer = true;
          }
        }
        answer ??= aiAnswer(prompt, s);
        actions.push({ day: s.day, position: human.position, type, answer, kind, options, plot: plot?.id, plotIds, cardId,
          hand: type === 'action' ? [...human.cards] : undefined });
        return answer;
      },
      async say(p, kind) {
        if (applyAdvice && buy && p === human && kind === 'buy' && s.properties.market.ownerId === human.id) throw stop;
      },
    });
  } catch (error) { if (error !== stop) throw error; }
  return { seed, style, actions, custody, headline: recapHeadline(s), visits: s.slice.marketVisits ?? [], buy, steps };
}
const first = await play(seed, false);
const second = await play(seed + 1, true);
const unchanged = await play(seed + 1, false);
assert.equal(first.visits.some(v => v.outcome === 'beforeSale'), true);
assert.ok(second.visits.some(v => v.day === 4 && v.outcome === 'bought'));
const sameOpening = arm => arm.actions.filter(a => a.day < 4);
assert.deepEqual(sameOpening(second), sameOpening(unchanged));
assert.match(first.headline, /定步/);
assert.equal(second.buy?.day, 4, `seed ${seed + 1} missed purchase`);
assert.ok(!unchanged.visits.some(v => v.day === 4 && v.outcome === 'bought'), 'control already bought on day 4');
const control = { bookshopVisitsOnDay4: unchanged.visits.filter(v => v.day === 4), choicesOnDay4: unchanged.actions.filter(a => a.day === 4) };
console.log(JSON.stringify({ first, second, control }, null, 2));
