// 按 style 分开数「明说两条一样」的帧，用来解释 14 与 12 的来源差别。
const root = process.argv[2];
const { createSliceConfig } = await import(`${root}/src/data/slice.js`);
const { startSession, runGame } = await import(`${root}/src/engine/flow.js`);
const { aiAnswer } = await import(`${root}/src/engine/ai.js`);
const { render } = await import(`${root}/src/ui/render.js`);

class El {
  constructor() { this.html = ''; this.children = []; this.style = { setProperty() {} }; this.hidden = false;
    this.classList = { add() {}, remove() {}, toggle() {} }; this.clientWidth = 1000; this.clientHeight = 800; this.value = ''; }
  set innerHTML(v) { this.html = v; this.children = [];
    for (const m of v.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
      const c = new El(); c.attrs = {};
      c.text = m[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      for (const a of m[1].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) { if (!a[1]) continue; c.attrs[a[1]] = a[2] ?? ''; }
      this.children.push(c);
    } }
  get innerHTML() { return this.html; }
  querySelectorAll(q) {
    if (/^\.[\w-]+$/.test(q)) return this.children.filter(c => String(c.attrs.class ?? '').split(/\s+/).includes(q.slice(1)));
    const m = q.match(/\[([\w-]+)(?:="([^"]*)")?\]/);
    return m ? this.children.filter(c => m[1] in c.attrs && (m[2] === undefined || c.attrs[m[1]] === m[2])) : [];
  }
  querySelector(q) { return this.querySelectorAll(q)[0] ?? null; }
  appendChild(n) { this.children.push(n); return n; }
  remove() {} addEventListener() {}
  getBoundingClientRect() { return { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 }; }
}
const makeRoot = () => Object.fromEntries(
  ['system', 'players', 'board', 'log', 'insight', 'dice', 'cards', 'hand', 'choice'].map(k => [k, new El()]));

const out = {};
for (const style of ['grow', 'take', 'cross', 'build']) {
  const row = out[style] = { resolved: null, frames: 0, tieFrames: 0, sameFrames: 0 };
  for (const seed of [5, 7, 11]) {
    const cfg = createSliceConfig({ seed, style });
    row.resolved = row.resolved ?? cfg.participants[0].style;
    const s = startSession(cfg);
    await runGame(s, {
      render() {}, async step() {}, async say() {},
      async ask(prompt) {
        if (prompt.type === 'direction') {
          row.frames++;
          const r = makeRoot();
          const from = prompt.player.position;
          s.pending = { type: 'direction', options: prompt.options, remainingSteps: prompt.remainingSteps };
          s.phase = 'move';
          render(r, s, new Proxy({}, { get: () => () => {} }));
          s.pending = null;
          const opts = r.choice.querySelectorAll('.route-choice').map(b => ({
            body: b.text.replace(/^(向右|向左|向上|向下)\s*/, '').trim(), raw: b.text }));
          if (opts.some(o => /两条落点与后续一样/.test(o.raw))) row.sameFrames++;
          for (let i = 0; i < opts.length; i++) for (let j = i + 1; j < opts.length; j++) {
            if (opts[i].body === opts[j].body) row.tieFrames++;
          }
        }
        return aiAnswer(prompt, s);
      },
    });
  }
}
console.log(JSON.stringify(out, null, 1));
