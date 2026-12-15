// Change only the first human supply choice. Subsequent decisions follow the
// same public-information policy, though actions and random draws can diverge.
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { assetsOf } from '../src/engine/economy.js';

const packs = ['grow', 'take', 'cross'];
async function play(style, seed, pack) {
  const state = startSession(createSliceConfig({ style, seed, sliceContestedStreets: true }));
  const human = state.players.find(p => p.controller === 'human');
  let opening;
  await runGame(state, {
    render() {}, async step() {},
    async ask(prompt) {
      if (prompt.player === human && prompt.type === 'supply' && state.day === 4) {
        assert.equal(opening, undefined);
        assert.ok(prompt.options.some(o => o.id === pack));
        opening = JSON.stringify(state.players.map(p => [p.position, p.cash, p.properties, p.cards]));
        return pack;
      }
      return aiAnswer(prompt, state);
    },
  });
  const rivals = state.players.filter(p => p !== human);
  const streetEffects = state.slice.history.filter(t => t.day === 4)
    .flatMap(t => t.lines).filter(line => /使用 (停业|旺季)|金钱格获得/.test(line));
  return { opening, streetEffects, win: state.winnerTeam === human.team,
    margin: assetsOf(state, human) - Math.max(...rivals.map(p => assetsOf(state, p))) };
}

for (const style of packs) {
  const results = { style, compared: 0, skipped: 0, changedWinnerStatus: 0, soleWins: [0,0,0] };
  for (let seed = 201; seed <= 230; seed++) {
    const games = await Promise.all(packs.map(pack => play(style, seed, pack)));
    assert.ok(games.every(g => g.opening === games[0].opening));
    if (!games[0].opening) { results.skipped++; continue; }
    results.compared++;
    const wins = games.filter(g => g.win).length;
    if (wins === 1) results.soleWins[games.findIndex(g => g.win)]++;
    if (wins > 0 && wins < 3) {
      results.changedWinnerStatus++;
      results.example ??= { seed, margins: games.map(g => g.margin), day4: games.map(g => g.streetEffects) };
    }
  }
  console.log(JSON.stringify(results));
}
