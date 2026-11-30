const root = process.argv[2];
const { createSliceConfig } = await import(`${root}/src/data/slice.js`);
const { startSession, runGame } = await import(`${root}/src/engine/flow.js`);
const { aiAnswer } = await import(`${root}/src/engine/ai.js`);
const { rentGapSummary, rentGapSentence } = await import(`${root}/src/engine/rent-gap.js`);

const state = startSession(createSliceConfig({ human: true, seed: 8, style: 'take', sliceContestedStreets: true }));
const human = state.players.find(p => p.controller === 'human');
let printed = false;

await runGame(state, {
  render() {}, async step() {}, async say() {},
  async ask(prompt) {
    const sum = rentGapSummary(state, human.name);
    if (!printed && prompt.player === human && sum.hits) {
      printed = true;
      console.log(JSON.stringify({
        day: state.day,
        hits: sum.hits, owed: sum.owed, paid: sum.paid, gap: sum.gap,
        rows: sum.rows,
        sentence: rentGapSentence(sum.rows[0]),
        // 日志里所有租金行，标注是第几条（屏幕显示编号）
        logLines: state.log.map((e, i) => `${i + 1}. ${e.text}`).filter(t => /租金/.test(t)),
      }, null, 1));
    }
    return aiAnswer(prompt, state);
  },
});
