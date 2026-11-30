import test from 'node:test';
import assert from 'node:assert/strict';

// 真人报告（360×640）：结算屏点「沿用本局规则」后回到轻量首页，开局键在 y=737、
// 视口高 640 —— 按钮在首屏外。读者以为「沿用」就会直接开下一盘，实际要先自己再找一次
// 开局键、还要往下滚一屏。窄屏盲玩者也报过同一处。
//
// 修法不动 index.html（首页长度被拦截测试逐字节钉住），也不改成自动开局
// （三种起手强度差很大，必须由玩家自己选）。只做两件事：
//   ① 从结算回来的这一帧，把开局键滚进视口并聚焦；
//   ② 把它的字面写成本次要开的下一局（沿用刚才的起手与布局），而不是同一句「开一局」。
// 这条测试用 ui-entry 同款 DOM 适配器执行真实 src/main.js。

class Element {
  constructor() { this.html = ''; this.children = []; this.style = { setProperty() {} }; this.classList = { add() {}, toggle() {} }; this.clientWidth = 360; this.clientHeight = 640; this.value = ''; this.hidden = false; this.textContent = ''; this.scrolled = null; this.focused = 0; }
  set innerHTML(value) {
    this.html = value; this.children = [];
    for (const match of value.matchAll(/<(?:button|div|span)\b([^>]*)>/g)) {
      if (!match[1].includes('data-')) continue;
      const child = new Element(); child.dataset = {}; child.attrs = {};
      for (const a of match[1].matchAll(/([\w-]+)="([^"]*)"/g)) { child.attrs[a[1]] = a[2]; if (a[1].startsWith('data-')) child.dataset[a[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = a[2]; }
      child.disabled = /\bdisabled\b/.test(match[1]); this.children.push(child);
    }
  }
  get innerHTML() { return this.html; }
  querySelectorAll(selector) { const m = selector.match(/\[([\w-]+)(?:="([^"]*)")?\]/); return m ? this.children.filter(c => m[1] in c.attrs && (m[2] === undefined || c.attrs[m[1]] === m[2])) : []; }
  querySelector(s) { return this.querySelectorAll(s)[0] ?? null; }
  addEventListener() {} appendChild() {} remove() {}
  scrollIntoView(opts) { this.scrolled = opts ?? {}; }
  focus() { this.focused += 1; }
}
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

async function boot(search) {
  const ids = ['sideGrip', 'system', 'players', 'board', 'log', 'insight', 'dice', 'cards', 'hand', 'choice', 'count', 'setupRows', 'sliceOpening', 'sliceStyles', 'sliceStyleNote', 'startSlice', 'start', 'setup', 'seed'];
  const elements = Object.fromEntries(ids.map(id => [id, new Element()]));
  elements.count.value = '4'; elements.seed.value = '3';
  const previous = { document: globalThis.document, window: globalThis.window, location: globalThis.location, localStorage: globalThis.localStorage, setTimeout: globalThis.setTimeout };
  let picked = null;
  const radios = { sliceStyle: null, sliceOpening: null };
  globalThis.document = {
    documentElement: new Element(), body: new Element(),
    querySelector: s => {
      const style = s.match(/name="sliceStyle"\]\[value="(\w+)"\]/);
      if (style) return { checked: picked === style[1], value: style[1] };
      const opening = s.match(/name="sliceOpening"\]\[value="(\w+)"\]/);
      if (opening) return { checked: radios.sliceOpening === opening[1], value: opening[1] };
      if (s.includes('sliceStyle:checked')) return picked ? { value: picked } : null;
      if (s.includes('sliceOpening:checked')) return radios.sliceOpening ? { value: radios.sliceOpening } : null;
      return s.startsWith('#') ? elements[s.slice(1)] ?? null : null;
    },
    querySelectorAll: s => s.includes('sliceOpening') ? [] : [],
    createElement: () => new Element(),
  };
  globalThis.window = { innerWidth: 360, innerHeight: 640, addEventListener() {}, removeEventListener() {} };
  globalThis.location = { search, href: `http://localhost:8000/${search}` };
  globalThis.localStorage = { getItem() { return null; } };
  globalThis.setTimeout = fn => { queueMicrotask(fn); return 1; };
  boot.count = (boot.count ?? 0) + 1;
  await import(`../src/main.js?cta=${boot.count}-${encodeURIComponent(search)}`);
  return { elements, restore: () => Object.assign(globalThis, previous), setPicked: v => { picked = v; }, setOpening: v => { radios.sliceOpening = v; } };
}

test('从结算沿用本局规则回来：开局键滚进视口、拿到焦点，并写明这是下一局', async () => {
  const { elements, restore } = await boot('?slice=1&style=take&cross=1&seed=3&next=1');
  try {
    await settle();
    assert.equal(elements.setup.hidden, false, '仍要停在第一屏，不自动开局');
    assert.equal(elements.board.innerHTML, '', '不得自动开局（三种起手要玩家自己选）');
    assert.ok(elements.startSlice.scrolled, '开局键没有被滚进视口：窄屏上仍在首屏之外');
    assert.ok(elements.startSlice.focused > 0, '开局键没有拿到焦点，键盘/读屏用户还要自己找');
    assert.match(elements.startSlice.textContent, /下一局/, `开局键没有说明这是下一局：${elements.startSlice.textContent}`);
    assert.match(elements.sliceStyleNote.textContent, /沿用|保留/, '没有一句说明这一局沿用了什么');
  } finally { restore(); }
});

test('普通首次进入不滚屏、不改字，仍是一句「开一局街角生意」', async () => {
  const { elements, restore } = await boot('?slice=1&seed=7');
  try {
    await settle();
    assert.equal(elements.startSlice.scrolled, null, '首次进入不该自己滚屏');
    assert.equal(elements.startSlice.focused, 0, '首次进入不该抢焦点');
    assert.doesNotMatch(elements.startSlice.textContent, /下一局/);
  } finally { restore(); }
});

// 牙：把「沿用」这条路降级成不滚屏时，上一条必须红。
test('牙：只写 URL、不做滚动与聚焦时，第一帧仍会在首屏外', async () => {
  const { elements, restore } = await boot('?slice=1&style=take&cross=1&seed=3');
  try {
    await settle();
    assert.equal(elements.startSlice.scrolled, null, '没有 next=1 时本来就不会滚屏 —— 这条牙说明差别来自那个标记本身');
  } finally { restore(); }
});
