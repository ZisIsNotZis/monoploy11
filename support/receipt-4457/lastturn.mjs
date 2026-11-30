const root = process.argv[2];
const { createSliceConfig } = await import(`${root}/src/data/slice.js`);
const { startSession, runGame } = await import(`${root}/src/engine/flow.js`);
const { aiAnswer } = await import(`${root}/src/engine/ai.js`);
const { rentGapSummary } = await import(`${root}/src/engine/rent-gap.js`);

const state = startSession(createSliceConfig({ human: true, seed: 8, style: 'take', sliceContestedStreets: true }));
const human = state.players.find(p => p.controller === 'human');
let done = false;

await runGame(state, {
  render() {}, async step() {}, async say() {},
  async ask(prompt) {
    const sum = rentGapSummary(state, human.name);
    if (!done && prompt.player === human && sum.hits && state.day === 13) {
      done = true;
      console.log(JSON.stringify({
        day: state.day,
        gap: sum.gap,
        lastTurn: human.lastTurn ? {
          summaryNum: { money: human.lastTurn.money, assets: human.lastTurn.assets },
          lines: human.lastTurn.lines,
        } : null,
      }, null, 1));
    }
    return aiAnswer(prompt, state);
  },
});
