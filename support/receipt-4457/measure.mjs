// 一次量齐：grow/take/cross × seed 5/7/11，两棵树，按「帧」计数。
// 用法：node measure.mjs <root>
const root = process.argv[2];
const { createSliceConfig } = await import(`${root}/src/data/slice.js`);
const { startSession, runGame } = await import(`${root}/src/engine/flow.js`);
const { aiAnswer } = await import(`${root}/src/engine/ai.js`);
const { render } = await import(`${root}/src/ui/render.js`);
const { routePreview } = await import(`${root}/src/engine/insight.js`);
const { buildAdj } = await import(`${root}/src/engine/board-v2.js`);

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
const strip = h => String(h ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const m = { root, styles: [], resolved: {}, frames: 0, tieFrames: 0, distinguished: 0,
  sameFrames: 0, sameFramesWithDifferentFull: 0, silentFrames: 0, tieWithIdenticalFull: 0 };

for (const style of ['grow', 'take', 'cross']) {
  m.styles.push(style);
  for (const seed of [5, 7, 11]) {
    const cfg = createSliceConfig({ seed, style });
    m.resolved[style] = m.resolved[style] ?? new Set();
    m.resolved[style].add(cfg.participants[0].style);
    const s = startSession(cfg);
    await runGame(s, {
      render() {}, async step() {}, async say() {},
      async ask(prompt) {
        if (prompt.type === 'direction') {
          m.frames++;
          const r = makeRoot();
          const from = prompt.player.position;
          s.pending = { type: 'direction', options: prompt.options, remainingSteps: prompt.remainingSteps };
          s.phase = 'move';
          render(r, s, new Proxy({}, { get: () => () => {} }));
          s.pending = null;
          const html = String(r.choice.innerHTML ?? '');
          const foldFor = id => {
            const block = html.split('class="route-option"').find(x => x.includes(`data-dir="${id}"`)) ?? '';
            return strip(/<summary>([\s\S]*?)<\/summary>/.exec(block)?.[1] ?? '').replace(/^↳\s*/, '');
          };
          const opts = r.choice.querySelectorAll('.route-choice').map(b => ({ to: b.attrs['data-dir'],
            body: b.text.replace(/^(向右|向左|向上|向下)\s*/, '').replace(/共 2 个方向 · 可逐项查看\s*/, '').trim(),
            raw: b.text, summary: foldFor(b.attrs['data-dir']) }));
          const full = prompt.options.map(id => (routePreview(s, prompt.player, from, id, prompt.remainingSteps ?? 0)
            .outlookDetail ?? []).map(it => `${it.depth} 步后 ${it.entry}`));
          const saysSame = opts.some(o => /两条落点与后续一样/.test(o.raw));
          if (saysSame) {
            m.sameFrames++;
            const [fa, fb] = full;
            if (JSON.stringify(fa) !== JSON.stringify(fb)) m.sameFramesWithDifferentFull++;
          }
          const seen = new Map();
          let dup = false;
          for (const o of opts) { const k = `${o.summary} ‖ ${o.body}`; if (seen.has(k)) dup = true; else seen.set(k, o); }
          if (dup && !saysSame) m.silentFrames++;
          for (let i = 0; i < opts.length; i++) for (let j = i + 1; j < opts.length; j++) {
            if (opts[i].body !== opts[j].body) continue;
            m.tieFrames++;
            if (opts[i].summary !== opts[j].summary) m.distinguished++;
            if (JSON.stringify(full[i]) === JSON.stringify(full[j])) m.tieWithIdenticalFull++;
          }
        }
        return aiAnswer(prompt, s);
      },
    });
  }
}
m.resolved = Object.fromEntries(Object.entries(m.resolved).map(([k, v]) => [k, [...v]]));

// 整张地图枚举：每个分叉节点 × 每条入边（lastNode）× 剩余 1–4 步，
// 问「是否存在两条出口方向的完整 5 步清单逐字相同」。
const s = startSession(createSliceConfig({ seed: 1, style: 'grow' }));
const human = s.players.find(p => p.controller === 'human');
const adj = buildAdj(s.map);
let enumFrames = 0, enumTies = 0, enumBranches = 0;
for (const from of Object.keys(adj)) {
  const outs = adj[from].map(e => e.to);
  if (outs.length < 2) continue;
  enumBranches++;
  for (const back of adj[from].map(e => e.to)) {
    for (let remaining = 1; remaining <= 4; remaining++) {
      enumFrames++;
      const fulls = outs.map(id => JSON.stringify((routePreview(s, { ...human, lastNode: back }, from, id, remaining)
        .outlookDetail ?? []).map(it => `${it.depth} 步后 ${it.entry}`)));
      let tie = false;
      for (let i = 0; i < fulls.length; i++) for (let j = i + 1; j < fulls.length; j++) if (fulls[i] === fulls[j]) tie = true;
      if (tie) enumTies++;
    }
  }
}
m.enumBranches = enumBranches;
m.enumFrames = enumFrames;
m.enumTies = enumTies;
console.log(JSON.stringify(m));
