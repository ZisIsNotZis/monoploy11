// 核 D1 注释里那句「每个折叠标题抬的那条后果，必须真的在这条路的完整 5 步清单里」
// 到底有没有被量到：D1 的 cb 并不解构 eachDirectionFrame 已经算好的 `full`。
// 这里把 full 用上，数一下 HEAD 上如果真去断言会不会红。
const root = process.argv[2] ?? '../../.tmp/4423-recap';
const { createSliceConfig } = await import(`${root}/src/data/slice.js`);
const { startSession, runGame } = await import(`${root}/src/engine/flow.js`);
const { aiAnswer } = await import(`${root}/src/engine/ai.js`);
const { render } = await import(`${root}/src/ui/render.js`);
const { routePreview } = await import(`${root}/src/engine/insight.js`);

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

const out = { root, frames: 0, tieFrames: 0, distinguished: 0, silent: 0, saysSame: 0,
  summariesChecked: 0, summariesEmpty: 0, offList: [], noDetail: 0 };

for (const style of ['grow', 'take', 'cross']) {
  for (const seed of [5, 7, 11]) {
    const s = startSession(createSliceConfig({ seed, style }));
    await runGame(s, {
      render() {}, async step() {}, async say() {},
      async ask(prompt) {
        if (prompt.type === 'direction') {
          out.frames++;
          const r = makeRoot();
          const from = prompt.player.position;
          s.pending = { type: 'direction', options: prompt.options, remainingSteps: prompt.remainingSteps };
          s.phase = 'move';
          render(r, s, new Proxy({}, { get: () => () => {} }));
          s.pending = null;
          const html = String(r.choice.innerHTML ?? '');
          const foldFor = id => {
            const block = html.split('class="route-option"').find(x => x.includes(`data-dir="${id}"`)) ?? '';
            return (/<summary>([\s\S]*?)<\/summary>/.exec(block)?.[1] ?? '')
              .replace(/<[^>]*>/g, ' ').replace(/^\s*↳\s*/, '').replace(/\s+/g, ' ').trim();
          };
          const opts = r.choice.querySelectorAll('.route-choice').map(b => ({ to: b.attrs['data-dir'],
            body: b.text.replace(/^(向右|向左|向上|向下)\s*/, '').replace(/共 2 个方向 · 可逐项查看\s*/, '').trim(),
            raw: b.text, summary: foldFor(b.attrs['data-dir']) }));
          const full = prompt.options.map(id => (routePreview(s, prompt.player, from, id, prompt.remainingSteps ?? 0)
            .outlookDetail ?? []).map(it => `${it.depth} 步后 ${it.entry}`));
          for (const o of opts) if (/两条落点与后续一样/.test(o.raw)) out.saysSame++;
          const seen = new Map();
          for (const o of opts) { const k = `${o.summary} ‖ ${o.body}`; if (seen.has(k)) out.silent++; else seen.set(k, o); }
          for (let i = 0; i < opts.length; i++) for (let j = i + 1; j < opts.length; j++) {
            if (opts[i].body !== opts[j].body) continue;
            out.tieFrames++;
            if (opts[i].summary !== opts[j].summary) out.distinguished++;
          }
          for (let i = 0; i < opts.length; i++) {
            if (!opts[i].summary) { out.summariesEmpty++; continue; }
            if (!full[i]?.length) { out.noDetail++; continue; }
            out.summariesChecked++;
            if (!full[i].includes(opts[i].summary)) {
              out.offList.push({ style, seed, day: s.day, from, to: opts[i].to,
                summary: opts[i].summary, full: full[i] });
            }
          }
        }
        return aiAnswer(prompt, s);
      },
    });
  }
}
out.offListCount = out.offList.length;
console.log(JSON.stringify({ ...out, offList: out.offList.slice(0, 3) }, null, 1));
