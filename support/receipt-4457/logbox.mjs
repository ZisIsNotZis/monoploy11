const root = process.argv[2];
const { createSliceConfig } = await import(`${root}/src/data/slice.js`);
const { startSession, runGame } = await import(`${root}/src/engine/flow.js`);
const { aiAnswer } = await import(`${root}/src/engine/ai.js`);
const { render } = await import(`${root}/src/ui/render.js`);
const { rentGapSummary } = await import(`${root}/src/engine/rent-gap.js`);

class El {
  constructor() { this._html = ''; this.children = []; this.style = { setProperty() {} }; this.hidden = false;
    this.classList = { add() {}, remove() {}, toggle() {} }; this.dataset = {};
    this.clientWidth = 338; this.clientHeight = 28; this.value = '';
    this.scrollHeight = 0; this.scrollTop = 0; this.scrollLeft = 0; }
  set innerHTML(v) { this._html = v;
    this.scrollHeight = String(v).split('<li>').length - 1; }
  get innerHTML() { return this._html; }
  querySelectorAll() { return []; }
  // 给渲染里那些 onclick/data-* 挂接一个通用元素，别让 render 崩在假 DOM 上
  querySelector() { return new El(); }
  appendChild(n) { this.children.push(n); return n; }
  remove() {} addEventListener() {}
  getBoundingClientRect() { return { top: 0, left: 0, bottom: 0, right: 0, width: 338, height: 28 }; }
}
const makeRoot = () => Object.fromEntries(
  ['system', 'players', 'board', 'log', 'insight', 'dice', 'cards', 'hand', 'choice'].map(k => [k, new El()]));

const state = startSession(createSliceConfig({ human: true, seed: 8, style: 'take', sliceContestedStreets: true }));
const human = state.players.find(p => p.controller === 'human');
let done = false;

await runGame(state, {
  render() {}, async step() {}, async say() {},
  async ask(prompt) {
    const sum = rentGapSummary(state, human.name);
    if (!done && prompt.player === human && sum.hits && state.day === 13) {
      done = true;
      const r = makeRoot();
      render(r, state, new Proxy({}, { get: () => () => {} }));
      const lis = [...String(r.log.innerHTML).matchAll(/<li>([\s\S]*?)<\/li>/g)].map(m => m[1]);
      console.log(JSON.stringify({
        day: state.day,
        logEntriesTotal: state.log.length,
        renderedLi: lis.length,
        firstSix: lis.slice(0, 6),
        lastThree: lis.slice(-3),
        gapSentenceInLog: state.log.filter(e => /应付租金/.test(e.text)).slice(-2).map(e => `D${e.day} ${e.text}`),
      }, null, 1));
    }
    return aiAnswer(prompt, state);
  },
});
