// #4423：把一局完整对局的人类动作录下来，供浏览器按普通入口逐步点出去（不注入状态）。
// 人类座位由同一套 AI 出牌 —— 与 tools/play.mjs / balance-slice 同一做法。
// 用法：node support/record-receipt-4423-route.mjs take 8 > route.json
import { createSliceConfig } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { sliceCardNames } from './touch-selectors.mjs';

const style = process.argv[2] ?? 'take';
const seed = Number(process.argv[3] ?? 8);
const state = startSession(createSliceConfig({ human: true, seed, style, sliceContestedStreets: true }));
const human = state.players.find(p => p.controller === 'human');
const actions = [];
await runGame(state, {
  render() {}, async step() {},
  async ask(prompt) {
    const answer = aiAnswer(prompt, state);
    if (prompt.player === human) {
      actions.push({ day: state.day, position: human.position, type: prompt.type, kind: prompt.kind,
        answer, plot: prompt.plot?.id, options: prompt.options, cardId: prompt.cardId,
        humanName: human.name, hand: prompt.type === 'action' ? [...human.cards] : undefined,
        handNames: prompt.type === 'action' ? human.cards.map(id => sliceCardNames[id] ?? id) : undefined });
    }
    return answer;
  },
});
console.log(JSON.stringify({ style, seed, humanName: human.name, endDay: state.day, actions }, null, 1));
