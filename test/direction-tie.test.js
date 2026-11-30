import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig, SLICE_STYLES } from '../src/data/slice.js';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { render } from '../src/ui/render.js';
import { buildAdj } from '../src/engine/board-v2.js';
import { readFileSync } from 'node:fs';
import { nextTurnWords, nextTurnStreetNames, routePreview } from '../src/engine/insight.js';

// #719 D1：玩家在岔口点之前，两个方向不能显示同一句话。
//
// 真实读数（本文件两个用例现算，不抄别的页面）：
//   矩阵 = `SLICE_STYLES` 的三个 id（grow / take / cross）× seed 5/7/11。
//
//   **#4457 更正**：这里原写的第三个起手是 `build`。`build` 不是起手 id（它是加盖动作的
//   提示类型）；`createSliceConfig` 对未知 style 回退到 `SLICE_STYLES[0]`，于是那张矩阵
//   实际是 grow 跑两遍、cross 一次没跑（333 帧里有 112 帧是 grow 的重复）。证据页上的
//   「327 帧」是按真矩阵量的、「14 帧」是按那张错矩阵量的 —— 两个数不同源，根因就是这个。
//   现在矩阵由 `SLICE_STYLES` 派生，并且有一条用例从 `createSliceConfig` 回读实际生效的
//   起手 id 来断言「三个起手真的都跑到了」。
//
//   按真矩阵重算：
//     direction 帧                       327（grow 112 / take 109 / cross 106）
//     首行（按钮正文）逐字相同的帧       111
//     改前 59f66fc 明说「两条一样」的帧  12（grow 5 / take 4 / cross 3）
//       这 12 帧的完整 5 步清单两两都不同 ⇒ 那句话 12/12 都是假的
//     改后 a7785fb 明说「两条一样」的帧  0
//     全图分叉 × 入边 × 剩余 1–4 步      360 帧里真平局 0
//
// 旧文件头的「345 帧 / 改前 15 帧」与上面任何一组都对不上：它是 #4420 换判据（从「按钮正文
// 相同」改成「收起时屏上读不到的差异」）之前量的，原样不可复现 —— 已删。引用旧数请连同
// 提交与当时的判据一起引，别引这个文件。
// 典型（改前）grow/seed=5 第1天 从 7,2 出发 剩余 1 步：
//   向左 → 6,2「街心书屋：第 4 天开售」
//   向下 → 7,3「街心书屋：第 4 天开售」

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
  ['system','players','board','log','insight','dice','cards','hand','choice'].map(k => [k, new El()]));

const dirWord = (state, from, to) => {
  const a = state.map.nodes.find(n => n.id === from), b = state.map.nodes.find(n => n.id === to);
  return b.x > a.x ? '向右' : b.x < a.x ? '向左' : b.y > a.y ? '向下' : '向上';
};

// 跑真局，在每个 direction 帧上取「玩家实际看到的每个选项文本」与方向词。
async function eachDirectionFrame(cb) {
  let frames = 0;
  for (const style of SLICE_STYLES.map(s => s.id)) {
    for (const seed of [5, 7, 11]) {
      const s = startSession(createSliceConfig({ seed, style }));
      await runGame(s, {
        render() {}, async step() {}, async say() {},
        async ask(prompt) {
          if (prompt.type === 'direction') {
            frames++;
            const r = makeRoot();
            const from = prompt.player.position;
            s.pending = { type: 'direction', options: prompt.options, remainingSteps: prompt.remainingSteps };
            s.phase = 'move';
            render(r, s, new Proxy({}, { get: () => () => {} }));
            s.pending = null;
            const html = String(r.choice.innerHTML ?? '');
            // 每个 .route-option 块里，折叠区标题 + 「这条没有额外代价」的说明都算屏上可读内容。
            // #4438：把**折叠标题**与**route-none 说明**分开收。
            // 上一版把两者拼成一个 fold 字符串，而 route-none 那句按设计带方向名
            // （「↳ 走向左沿途没有…」），于是两侧永远不等 ⇒ declared 恒空 ⇒ 那条断言恒真。
            // 现在：summary 只留标题（标题里的方向词也剥掉，它只是装饰）；
            // none 单独存、也剥掉方向词，只在「两侧都真的没有后果」时用来判同。
            const foldFor = id => {
              const block = html.split('class="route-option"')
                .find(x => x.includes(`data-dir="${id}"`)) ?? '';
              const summary = (/<summary>([\s\S]*?)<\/summary>/.exec(block)?.[1] ?? '')
                .replace(/<[^>]*>/g, ' ').replace(/^\s*↳\s*/, '').replace(/\s+/g, ' ').trim();
              const none = (/class="route-none">([\s\S]*?)<\/p>/.exec(block)?.[1] ?? '')
                .replace(/<[^>]*>/g, ' ').replace(/^\s*↳\s*走[向]?[^沿]*沿途/, '沿途')
                .replace(/\s+/g, ' ').trim();
              return { summary, none };
            };
            const opts = r.choice.querySelectorAll('.route-choice').map(b => ({
              to: b.attrs['data-dir'],
              dir: dirWord(s, from, b.attrs['data-dir']),
              // 去掉方向词后的正文：两个方向词不同不是区分，正文不同才是
              // 去掉方向词后的正文：两个方向词不同不是区分，正文不同才是。
              // 还要去掉 .route-inline-more 这条**提示**（styles.css 里 display:none，
              // 只在 (320..420 宽 且 ≤500 高) 且 .route-choice 有 :focus-visible 时才 inline）。
              // 它拼在 <b> 内、选项 0 上，永不属于正文；不剥掉的话选项 0 恒比选项 1 多一段，
              // D1 会变成恒绿（真重文被这层提示挡住），这正是 #3264 抓到的量具缺陷。
              body: b.text.replace(/^(向右|向左|向上|向下)\s*/, '')
                .replace(/共 2 个方向 · 可逐项查看\s*/, '').trim(),
              raw: b.text,
              // #4420：收起时玩家**读得到**的第一块差异现在在折叠区标题里。
              // 只比按钮正文会把「标题已经写出各自后果」的帧退回到 D1 红（量具落后于界面）。
              ...foldFor(b.attrs['data-dir']),
            }));
            cb({ style, seed, day: s.day, from, remaining: prompt.remainingSteps, opts,
              // #4438：每条路的完整 5 步清单也带上 —— 折叠标题抬的那一条必须真的在里面。
              full: prompt.options.map(id => (routePreview(s, prompt.player, from, id, prompt.remainingSteps ?? 0).outlookDetail ?? [])) });
          }
          return aiAnswer(prompt, s);
        },
      });
    }
  }
  return frames;
}

// #4457：矩阵真的覆盖了三个起手吗？
// 上一版矩阵写着 `build`（不是起手 id），被静默回退成 grow ⇒ 三个起手实际只量了两个，
// 而所有断言照旧全绿。这条从 createSliceConfig 回读实际生效的 style，不读输入字符串。
test('#4457 矩阵里的每个起手 id 都真的生效（未知起手会静默回退成第一个）', () => {
  const ids = SLICE_STYLES.map(s => s.id);
  assert.ok(ids.length >= 3, `起手少于 3 个，矩阵覆盖不了：${ids}`);
  for (const style of ids) {
    const cfg = createSliceConfig({ seed: 5, style });
    assert.equal(cfg.participants[0].style, style,
      `起手「${style}」被回退成了「${cfg.participants[0].style}」——矩阵会悄悄少量一个起手`);
  }
  // 负控：同一段代码喂一个不存在的起手，必须能看到回退（否则这条判据测不到东西）。
  const bogus = createSliceConfig({ seed: 5, style: 'build' });
  assert.notEqual(bogus.participants[0].style, 'build', '未知起手被原样接受，这条判据测不到回退');
});

test('#719 D1：327 个真实岔路帧里，玩家点之前总能分出两条路（首行或折叠标题各写差异）', async () => {
  // #4438 把这一条重写了。旧版有两个毛病，都是 supervisor 用同一矩阵跑出来的：
  //   ① 它守的「明说一样」那句话本身是假的（见下面 declared 为空的下界断言）；
  //   ② 那句断言的量具把 route-none 的方向词算进 fold，两侧恒不等 ⇒ declared 恒空 ⇒
  //      断言恒真（那批帧一帧都进不了它）。那正是 #3264 抓过的空断言。
  //
  // 现在只钉屏上真的能读到的东西，并**同时**钉住它的依据：
  //   · 收起状态（按钮正文 + 折叠标题）必须能分开两条路 —— 静默 0 帧；
  //   · 每个折叠标题抬的那条后果，必须真的在这条路的完整 5 步清单里（不许指向不存在的条目）；
  //   · 「两条落点与后续一样」这句话不许再出现在任何一帧（改前它出现 12 次、12 次都假；真平局 0 个）。
  const silent = [];
  const saysSame = [];
  const leadOffList = [];
  const framesByStyle = {};
  let tieFrames = 0, distinguished = 0;
  const frames = await eachDirectionFrame(({ style, seed, day, from, remaining, opts, full }) => {
    framesByStyle[style] = (framesByStyle[style] ?? 0) + 1;
    // #4457：注释一直说「折叠标题抬的那条必须在这条路的完整清单里」，但回调从没拿到 full。
    // 这里补上，并按落点 id 配对（options 与 DOM 顺序不一定同，按 id 才不会错配）。
    // full[i] 是 routePreview 的原始条目（{entry, depth, tier}），summary 是格式化后的串；
    // 两边必须按同一口径格式化再比，否则量具自己造出 687 条「假不在清单里」。
    const shapeOf = it => `${it.depth} 步后 ${it.entry}`;
    const fullByTo = new Map(opts.map((o, i) => [o.to, (full[i] ?? []).map(shapeOf)]));
    for (const o of opts) {
      if (!o.summary) continue;
      const list = fullByTo.get(o.to) ?? [];
      leadOffList.push({ style, seed, day, from, to: o.to, summary: o.summary, list });
    }
    for (const o of opts) {
      if (/两条落点与后续一样/.test(o.raw)) saysSame.push({ style, seed, day, from, dir: o.dir });
    }
    const seen = new Map();
    for (const o of opts) {
      const key = `${o.summary} ‖ ${o.body}`;
      if (seen.has(key)) silent.push({ style, seed, day, from, a: seen.get(key), b: o });
      else seen.set(key, o);
    }
    // 首行相同（这一刀的工作域）：折叠标题必须彼此不同。
    for (let i = 0; i < opts.length; i++) for (let j = i + 1; j < opts.length; j++) {
      if (opts[i].body !== opts[j].body) continue;
      tieFrames++;
      if (opts[i].summary !== opts[j].summary) distinguished++;
    }
  });
  assert.ok(frames >= 300, `帧数异常：${frames}`);
  assert.deepEqual(silent.map(t => `${t.style}/${t.seed} D${t.day} @${t.from}: ${t.a.dir} vs ${t.b.dir}`), [],
    '这些帧收起时玩家分不出两条路');
  assert.deepEqual(saysSame, [], '「两条落点与后续一样」又出现了（这句话在真实帧里从没成立过）');
  // #4438 覆盖率下界：这一条是为了防「判据恒真」。上一版 declared 恒空，断言一次都没执行。
  // 现在要求**首行相同的帧真的存在**（这是这一刀唯一的工作对象），并且它们的折叠标题
  // 必须逐帧都不一样 —— 否则“静默 0 帧”只是因为没有这种帧而已。
  assert.ok(tieFrames >= 1, '一个首行相同的帧都没有 —— 这条判据测不到东西');
  // #4457：矩阵是否真的覆盖了三个起手，只能由「每个起手都产出了帧」来证。
  // 上一版矩阵写 `build`，它被静默回退成 grow ⇒ cross 一帧都没有，而所有断言照旧全绿。
  const ids = SLICE_STYLES.map(s => s.id);
  assert.deepEqual(Object.keys(framesByStyle).sort(), [...ids].sort(),
    `矩阵没有真的覆盖所有起手：只量到 ${JSON.stringify(framesByStyle)}（应有 ${JSON.stringify(ids)}）`);
  for (const id of ids) assert.ok(framesByStyle[id] >= 1, `起手 ${id} 一帧都没量到`);
  // #4457：折叠标题抬的那一条必须真在**这条路**的完整 5 步清单里（不许指向不存在的条目）。
  // 这条以前只写在注释里，D1 从没量过；量到的量级见下面 checked 的下界。
  const leadChecked = leadOffList.length;
  assert.ok(leadChecked >= 300, `折叠标题样本太少（${leadChecked}），这条判据测不到东西`);
  const offList = leadOffList.filter(t => !t.list.includes(t.summary));
  assert.deepEqual(offList.map(t => `${t.style}/${t.seed} D${t.day} @${t.from} → ${t.to}: 「${t.summary}」不在 ${JSON.stringify(t.list)}`),
    [], '折叠标题指向了那条路里不存在的条目');
  assert.ok(distinguished >= tieFrames * 0.9,
    `首行相同的帧里有 ${tieFrames - distinguished} 帧的折叠标题仍一样（只差 ${distinguished}/${tieFrames}）`);
});

test('#4438 红臂：把「首条差异」换回「最近一条」，覆盖率断言必须变红', () => {
  // 上一版抬的是**最近的那条**（两条路常共享第一落点 ⇒ 标题又一样），不是「两边第一个不一样」。
  // 这里用同一帧、两种口径各算一次，直接证明下面那条覆盖率断言有真东西可量。
  const s = startSession(createSliceConfig({ seed: 5, style: 'grow' }));
  const p = s.players.find(x => x.controller === 'human');
  p.position = '7,2'; p.lastNode = '7,1';
  const from = '7,2';
  const full = id => (routePreview(s, p, from, id, 1).outlookDetail ?? []).map(it => `${it.depth} 步后 ${it.entry}`);
  const shape = it => `${it.depth} 步后 ${it.entry}`;
  const [a, b] = ['6,2', '7,3'];
  const detailA = routePreview(s, p, from, a, 1).outlookDetail ?? [];
  const detailB = routePreview(s, p, from, b, 1).outlookDetail ?? [];
  // 修后口径：两边第一个不一样的条目。
  const rivals = new Set([...detailA, ...detailB].map(shape));
  const leadA = detailA.find(it => !full(b).includes(shape(it)));
  // 修前口径：最近的那条。
  const nearestA = detailA[0] ?? null;
  assert.ok(leadA && nearestA, '夹具里两条路都没有可抬的条目，这条负控什么也证明不了');
  assert.notEqual(shape(leadA), shape(nearestA),
    '新旧口径在这一帧碰巧同一条，换一帧再验（否则红臂恒真）');
  // 更要紧的：完整清单里确实有“只有一条路有”的条目 —— 这就是「一样」那句话被删的理由。
  assert.ok(leadA, `两条路的完整 5 步清单在这里应当不同：${JSON.stringify({ a: full(a), b: full(b) })}`);
  void rivals;
});

test('#719 C2：首行相同时，两条路的折叠标题必须各自写一条真后果（且不再编「一样」）', () => {
  // #4438：旧版这里是「后果相同的平局帧两条都该明说一样」。那句话被删了，因为它比的是
  // 筛过的代价层：实测改前那 12 帧的完整清单两两都不同，真平局 0 个。
  // 现在这一条改钉两件事：
  //   ① 首行相同的帧，收起时两条折叠标题必须**不一样**（玩家点前就能分开）；
  //   ② 每条标题抬的那一条，必须真的在那条路的完整 5 步清单里（不许指向不存在的条目）。
  const frame = (style, seed, pos, lastNode, options, remainingSteps) => {
    const s = startSession(createSliceConfig({ seed, style }));
    const p = s.players.find(x => x.controller === 'human');
    p.position = pos; p.lastNode = lastNode;
    const r = makeRoot();
    s.pending = { type: 'direction', options, remainingSteps };
    s.phase = 'move';
    render(r, s, new Proxy({}, { get: () => () => {} }));
    const html = String(r.choice.innerHTML ?? '');
    const bodies = r.choice.querySelectorAll('.route-choice').map(b => b.text
      .replace(/^(向右|向左|向上|向下)\s*/, '').replace(/共 2 个方向 · 可逐项查看\s*/, '').trim());
    const summaries = options.map(id => {
      const block = html.split('class="route-option"').find(x => x.includes(`data-dir="${id}"`)) ?? '';
      return (/<summary>([\s\S]*?)<\/summary>/.exec(block)?.[1] ?? '')
        .replace(/<[^>]*>/g, ' ').replace(/^\s*↳\s*/, '').replace(/\s+/g, ' ').trim();
    });
    const fulls = options.map(id => (routePreview(s, p, pos, id, remainingSteps).outlookDetail ?? [])
      .map(it => `${it.depth} 步后 ${it.entry}`));
    return { bodies, summaries, fulls, html };
  };

  // 首行真的相同的那一帧（grow/seed=5 第 1 天，从 7,2 出发，剩余 1 步）。
  const tied = frame('grow', 5, '7,2', '7,1', ['6,2', '7,3'], 1);
  assert.equal(tied.bodies[0], tied.bodies[1], `这个用例本该首行相同：${JSON.stringify(tied.bodies)}`);
  assert.notEqual(tied.summaries[0], tied.summaries[1],
    `首行相同但两条折叠标题仍一样：${JSON.stringify(tied.summaries)}`);
  for (let i = 0; i < 2; i++) {
    assert.ok(tied.fulls[i].includes(tied.summaries[i]),
      `折叠标题「${tied.summaries[i]}」不在那条路的完整 5 步清单里：${JSON.stringify(tied.fulls[i])}`);
  }
  assert.doesNotMatch(tied.html, /两条落点与后续一样/, '那句假平局又回来了');

  // 不重文的帧：同一对方向但剩余步数不同 ⇒ 首行就不同，本来就不需要补话。
  const free = frame('grow', 5, '7,2', '7,1', ['6,2', '7,3'], 3);
  assert.notEqual(free.bodies[0], free.bodies[1], `这个用例本该首行不同：${JSON.stringify(free.bodies)}`);
});

test('#3264 P1：「共 2 个方向 · 可逐项查看」在 390×844 上不可见，且不是正文', () => {
  // 这条守的是 C2/D1 剥离规则的**前提**，不只是文案。render.js 把这段 cue 拼在选项 0 的 <b> 里，
  // 所以它一直出现在抓取的 DOM 文本中（OUT-10/OUT-11 的 record-2-summary.json 里能看到）。
  // 它之所以不算正文，是因为 styles.css 默认 display:none，且唯一把它变 inline 的规则
  // 要求 (320..420 宽 且 高度 ≤500) 且 .route-choice 处于 :focus-visible。
  // 若有人让它在常见手机上可见，玩家会读到一句「共 2 个方向」的空话，
  // 而 C2/D1 的剥离规则会让测试仍然绿 —— 那就是静默跑偏。这条先红。
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

  // ① 默认必须是隐藏的（剥了空白再比，免得排版差异骗过判定）。
  const bare = css.split('.route-inline-more').length - 1;
  assert.ok(bare > 0, 'styles.css 里找不到 .route-inline-more 规则');
  assert.ok(css.includes('.route-inline-more { display: none; }'),
    '.route-inline-more 不再默认 display:none —— 那段 cue 会进入玩家正文');

  // ② 唯一让它可见的规则必须仍关在「高度 ≤ 500px」的媒体查询里。
  const shown = [];
  for (const m of css.matchAll(/@media([^{]*)\{([\s\S]*?)\n\}/g)) {
    const [, query, body] = m;
    if (body.includes('.route-inline-more') && body.includes('display: inline')) {
      shown.push({ query: query.trim(), body });
    }
  }
  assert.ok(shown.length > 0, '没找到让 .route-inline-more 可见的规则（文案会永远不可达）');
  for (const s of shown) {
    // 用纯字符串取数：这个查询串里既有空格，又经过一层转义，正则两样都吃过亏。
    const at = s.query.indexOf('max-height:');
    assert.ok(at >= 0, '让它可见的媒体查询没有 max-height 上限：' + s.query);
    const rest = s.query.slice(at + 'max-height:'.length).trimStart();
    const digits = rest.slice(0, rest.indexOf('px'));
    const px = Number(digits.trim());
    assert.ok(Number.isFinite(px) && px <= 500,
      `让它可见的媒体查询上限 ${digits}px 太高，390×844 这类常见手机会读到空话：` + s.query);
  }
});

test('#719 C1：补上的差异是几何事实，与 buildAdj 现算一致', () => {
  const s = startSession(createSliceConfig({ seed: 5, style: 'grow' }));
  s.day = 1;
  const adj = buildAdj(s.map);
  for (const id of ['10,4', '10,6', '6,2', '7,3', '7,2']) {
    const from = s.map.nodes.find(n => n.id === id);
    const expect = (adj[id] ?? []).map(e => {
      const to = s.map.nodes.find(n => n.id === e.to);
      return to.x > from.x ? '右' : to.x < from.x ? '左' : to.y > from.y ? '下' : '上';
    });
    assert.equal(nextTurnWords(s, id), expect.join('/'), id);
  }
  // 街道名：10,4 不挨地，10,6 挨 11,6 那条街
  assert.equal(nextTurnStreetNames(s, '10,4'), '');
  assert.notEqual(nextTurnStreetNames(s, '10,6'), '');
});

test('#719 C3：任选项正文不超过 260 字（单方向）', async () => {
  const over = [];
  await eachDirectionFrame(({ style, seed, day, opts }) => {
    for (const o of opts) if (o.raw.length > 260) over.push(`${style}/${seed} D${day} ${o.dir} ${o.raw.length} 字`);
  });
  assert.deepEqual(over, []);
});

// ---- #719 溢出提示：数字必须来自实测几何，不能凭 options.length 编 ----
//
// 真浏览器读数（1280×800，真实 10,5 三方向帧）：
//   #choice clientH=369 scrollH=460 ⇒ 1 个选项被 #choice 裁；
//   但父 #hand overflow:auto 的底边 790 比 #choice 底边 882 更早裁 ⇒ 实际 2 个不可见。
// 所以边界必须取「所有裁切祖先 + 视口」的最小值。上一版取 #choice 自己的 882，
// 说出「还有 1 个」（少数一个），且提示自己也落在 #hand 的裁切线之外 ⇒ 完全看不见。

// 可造布局的假 element：容器 + 子项矩形都由测试给定。
function fakeScroller({ rect, clientHeight, overflow = 'auto', parent = null, id = '' }) {
  const el = {
    id, parentElement: parent, children: [],
    clientHeight,
    _rect: rect,
    getBoundingClientRect() { return this._rect; },
    _overflowY: overflow,
    querySelectorAll(sel) {
      if (sel === '.route-choice') return this.children;
      if (sel === '[data-overflow-hint]') return this.children.filter(c => c._hint);
      return [];
    },
    appendChild(n) { this.children.push(n); if (n._hint) { n.parentElement = this; } return n; },
    remove() {
      if (!this.parentElement) return;
      const a = this.parentElement.children;
      const i = a.indexOf(this); if (i >= 0) a.splice(i, 1);
    },
    hasAttribute() { return false; },
  };
  return el;
}

function fakeOverflowEnv({ outerBottom, innerBottom, itemHeights, innerTop = 100 }) {
  // #hand（外层裁切者）与 #choice（内层）分开造，复现实测的「内层底边更靠下」
  const hand = fakeScroller({ rect: { top: outerBottom - 300, bottom: outerBottom, height: 300 }, clientHeight: 300, id: 'hand' });
  const choice = fakeScroller({ rect: { top: innerTop, bottom: innerBottom, height: innerBottom - innerTop }, clientHeight: innerBottom - innerTop, parent: hand, id: 'choice' });
  hand.children.push(choice);
  let y = innerTop;
  for (const h of itemHeights) {
    const item = { _rect: { top: y, bottom: y + h, height: h }, getBoundingClientRect() { return this._rect; } };
    choice.children.push(item);
    y += h;
  }
  return { hand, choice };
}

test('#719 C4：mountOverflowHint 的数字按「所有裁切祖先的最小可见底边」算', (t) => {
  // 上一版这条只测了 hiddenOptionCount / visibleBounds 两个函数，
  // 而错的是**调用点**（mountOverflowHint 里用 #choice 自己的 bottom 当边界）。
  // 把调用点短路回错的那版时，测试仍然全绿 ⇒ 这条没有牙。
  // 现在直接走 mountOverflowHint（真实现），再断言它写进 DOM 的那个数字。
  const prevGCS = globalThis.getComputedStyle;
  globalThis.getComputedStyle = node => ({ overflowY: node?._overflowY ?? '', overflow: node?._overflowY ?? '' });
  const prevDoc = globalThis.document;
  const hints = [];
  globalThis.document = {
    body: {}, documentElement: {},
    createElement() {
      const h = { _hint: true, attrs: {}, textContent: '', style: { cssText: '' },
        setAttribute(k, v) { this.attrs[k] = v; },
        getAttribute(k) { return this.attrs[k] ?? null; },
        getBoundingClientRect() { return { top: 0, bottom: 30, height: 30 }; },
        remove() {} };
      hints.push(h);
      return h;
    },
  };
  t.after(() => {
    if (prevGCS === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = prevGCS;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  });

  // 真浏览器实测形状（10,5 三方向，1280×800）：
  //   选项 576..711 / 711..815 / 815..919；#choice 底边 879；#hand 底边 790
  //   真可见底边 790 ⇒ 第 2、3 项越界 ⇒ 应写 2
  const env = fakeOverflowEnv2({
    handBottom: 790, choiceBottom: 879, choiceTop: 495,
    items: [[576, 711], [711, 815], [815, 919]],
  });
  const out = mountOverflowHint(env.choice);
  assert.ok(out, '真溢出，应该出提示');
  assert.equal(out.n, 2, `提示应写 2（用 #hand 的 790 算），却写 ${out.n}（那是用 #choice 的 879 少数一条）`);
  const hint = hints.at(-1);
  assert.equal(hint.getAttribute('data-overflow-hint'), '2');
  assert.equal(hint.textContent, '↓ 还有 2 个方向在下面');
  // 反证：若错用 #choice 的 879 当边界只得 1
  assert.equal(hiddenOptionCount({ top: 495, height: 879 - 495 }, env.choice.children.map(c => c.getBoundingClientRect())), 1,
    '反证本身要成立：用错边界会少数一条');
});

test('#719 C4b：不溢出时 mountOverflowHint 不出提示', (t) => {
  const prevGCS = globalThis.getComputedStyle;
  globalThis.getComputedStyle = node => ({ overflowY: node?._overflowY ?? '', overflow: node?._overflowY ?? '' });
  const prevDoc = globalThis.document;
  globalThis.document = { body: {}, documentElement: {}, createElement() { throw new Error('不应该建提示'); } };
  t.after(() => {
    if (prevGCS === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = prevGCS;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  });
  // #878 订正：这里 handBottom=900 ⇒ #hand 自身顶边是 600，所以**可见带上沿是 600**（取各裁切祖先最大顶边），
  //   不是 choiceTop=500。原夹具 items=[[500,600],[600,700]] 两项其实都在带上沿之外，
  //   #878 之前它一直绿只因为旧代码从不数上沿。这里换成真正完整在带内的几何。
  //   「全列都在带上沿外」这一情形由 test/hint-sides.test.js S5 专门覆盖。
  const env = fakeOverflowEnv2({ handBottom: 900, choiceBottom: 900, choiceTop: 500, items: [[620, 720], [730, 830]] });
  assert.equal(mountOverflowHint(env.choice), null);
});


function fakeOverflowEnv2({ handBottom, choiceBottom, choiceTop, items }) {
  const mk = (rect, overflow, parent) => ({
    _rect: rect, _overflowY: overflow, parentElement: parent ?? null, children: [],
    clientHeight: Math.round(rect.bottom - rect.top),
    getBoundingClientRect() { return this._rect; },
    querySelectorAll(sel) {
      if (sel === '.route-choice') return this.children;
      if (sel === '[data-overflow-hint]') return this.children.filter(c => c._hint);
      return [];
    },
    appendChild(n) { this.children.push(n); n.parentElement = this; return n; },
    remove() {
      if (!this.parentElement) return;
      const a = this.parentElement.children, i = a.indexOf(this);
      if (i >= 0) a.splice(i, 1);
    },
    hasAttribute() { return false; },
    setAttribute() {}, getAttribute() { return null; },
  });
  const hand = mk({ top: handBottom - 300, bottom: handBottom, height: 300 }, 'auto', null);
  const choice = mk({ top: choiceTop, bottom: choiceBottom, height: choiceBottom - choiceTop }, 'auto', hand);
  hand.children.push(choice);
  for (const [top, bottom] of items) {
    choice.children.push({ _rect: { top, bottom, height: bottom - top }, getBoundingClientRect() { return this._rect; } });
  }
  return { hand, choice };
}

// render.js 的这几个 helper 是本单新加的，直接从源码导入即可
import { visibleBounds, hiddenOptionCount, overflowHintText, mountOverflowHint } from '../src/ui/render.js';
function require_render_exports() { return { visibleBounds, hiddenOptionCount, overflowHintText }; }
