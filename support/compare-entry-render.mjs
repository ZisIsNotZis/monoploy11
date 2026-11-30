// #4579：对照入口（8001）到底「页面能跑」还是「只发出一张静态 HTML」。
//
// 为什么需要这个文件：`test/serve-variant-allowlist.test.js` 的线级判据已经证明
// 「import 图里每个模块都 GET 200 且字节就是盘上那份」—— 那是 8001 死掉的**机制**。
// 但它证明不了最后一公里：这些字节到了浏览器里有没有被执行。本轮那个缺陷的形状是
// 「两个 404 ⇒ 整页 JS 一个字节不跑 ⇒ 所有人都是 0 行、选不了任何东西」，
// 也就是说**同一条判据在 HTTP 层绿、在页面上是全死的**。这条把页面那一端也量出来。
//
// 量的是什么：`class="setup-player"` 的行数。那几行是 `src/main.js` 执行后建的
// （`index.html` 的静态文本里一次都不出现，本文件先自己证明这一点），所以
// `setup-players = 0` 就等于「JS 没跑」。**不要数 `setup-row`** —— 静态 HTML 里本来就有一行，
// 坏页面上那个数也是 1，数它会得到一个看起来正常的数（我在 #4579 里就差点这么写）。
//
// 它**不证明**什么：没有点击、没有选地图、没有开一局。它只回答「这页的 JS 起来了没有」。
// 整局体验仍要真实点击（`support/receipt-4476/logwindow.mjs` 那一路）。
//
// 用法：
//   CHROME=/path/to/chrome node support/compare-entry-render.mjs [tree] [入口...]
//   tree 默认当前目录；入口默认 `/`（还可以给 `/af-variant.html` 之类）。
//   SERVER=support/serve.py 则量**生产入口**（默认量对照入口 serve-variant.py）。
//
// 退出码：0 = 所有入口都至少建出了 setup 行；1 = 有入口是 0 行（JS 没跑）；
// 2 = 环境不成立（找不到 chrome / 服务器没起来）。**不静默降级成 PASS。**
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import net from 'node:net';
import { findChrome } from './find-chrome.mjs';

const args = process.argv.slice(2);
const tree = resolve(args[0] ?? '.');
const entries = args.length > 1 ? args.slice(1) : ['/'];
const SERVER = process.env.SERVER ?? 'support/serve-variant.py';

if (!existsSync(join(tree, SERVER))) {
  console.error(`找不到服务器脚本：${join(tree, SERVER)}`);
  process.exit(2);
}

// 前置：静态 HTML 里没有 setup-player。这条断言不是装饰 —— 整条判据靠它成立，
// 而且它与产品无关（换首页也不会让它失效），所以放在这里而不是测试里。
const staticHtml = readFileSync(join(tree, 'index.html'), 'utf8');
if (staticHtml.includes('setup-player')) {
  console.error('前提不成立：index.html 的静态字节里已经有 setup-player，'
    + '那么「0 行 = JS 没跑」就不再是判据。请改用别的标记（例如 data-built-by-js）。');
  process.exit(2);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function freePort() {
  return new Promise((ok, bad) => {
    let i = 0;
    const tryOne = () => {
      if (i >= 4) return bad(new Error('连 4 个派生端口都不可用'));
      const srv = net.createServer();
      srv.once('error', () => { i++; tryOne(); });
      srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => ok(p)); });
    };
    tryOne();
  });
}

async function withServer(fn) {
  const port = await freePort();
  const proc = spawn(process.env.PYTHON ?? 'python3', ['-B', SERVER, String(port)],
    { cwd: tree, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = [];
  const keep = d => log.push(String(d));
  proc.stdout.on('data', keep);
  proc.stderr.on('data', keep);
  try {
    for (let i = 0; i < 300; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/index.html`);
        if (r.ok) return await fn(port, log);
      } catch { /* 还没起来 */ }
      await sleep(100);
    }
    throw new Error(`服务没起来：${log.join('').slice(-800)}`);
  } finally { proc.kill('SIGKILL'); }
}

function dumpDom(chrome, port, entry) {
  const profile = mkdtempSync(join(tmpdir(), 'cmp-render-'));
  try {
    const r = spawnSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu',
      '--disable-software-rasterizer', '--disable-dev-shm-usage', '--no-first-run',
      '--disable-background-networking', '--hide-scrollbars',
      `--user-data-dir=${profile}`, '--virtual-time-budget=6000',
      '--dump-dom', `http://127.0.0.1:${port}${entry}`],
      { encoding: 'utf8', timeout: 120000 });
    return { dom: r.stdout ?? '', err: r.stderr ?? '', status: r.status };
  } finally { rmSync(profile, { recursive: true, force: true }); }
}

let chrome;
try { chrome = findChrome(); }
catch (error) { console.error(error.message); process.exit(2); }

let failed = false;
await withServer(async (port, serverLog) => {
  const notFound = () => (serverLog.join('').match(/GET [^\n]* (?:404|403) /g) ?? []);
  for (const entry of entries) {
    const before = notFound().length;
    const { dom, status } = dumpDom(chrome, port, entry);
    const players = (dom.match(/class="setup-player"/g) ?? []).length;
    // spawnSync 会挡住事件循环，服务器的 stderr 要等这里让出才读得到。
    await sleep(400);
    const served = notFound().slice(before);
    const line = `${entry}  bytes=${Buffer.byteLength(dom)}  setup-players=${players}`
      + `  server-404=${served.length}`;
    if (players > 0 && status === 0) {
      console.log(`PASS  ${line}`);
      continue;
    }
    failed = true;
    console.log(`FAIL  ${line}   （JS 没有建出 setup 行 = 这页的 JS 没跑）`);
    // 两种完全不同的病因共用一个 404，必须分开说 —— 否则这条工具会把「这棵树里根本没有
    // 那个文件」写成「白名单又漏登记了」，下一个人的修法就会修错地方。
    // `#4579` 实测两棵真树恰好各中一种：
    //   · `04f1c6b` 的检出：文件在，白名单没登记 ⇒ allowlist
    //   · 从 DELIVERY.txt 建出来的树：白名单登记了，但**文件没被清单带过来** ⇒ not-in-tree
    for (const s of served) {
      const m = /GET (\/[^\s]*?) HTTP/.exec(s);
      const url = m ? m[1].split('?')[0] : null;
      const onDisk = url ? existsSync(join(tree, url.replace(/^\//, ''))) : null;
      const cause = onDisk === false
        ? 'not-in-tree（这棵树里没有这个文件：DELIVERY.txt 没带上它，不是白名单）'
        : 'blocked（文件在，但服务端不发：白名单/解析拒了）';
      console.log(`        ${s}   -> ${cause}`);
    }
  }
});

console.log(failed
  ? 'RESULT: FAIL —— 有入口只发出了静态 HTML（这等于对照臂不能跑）'
  : 'RESULT: PASS —— 每个入口的 JS 都建出了 setup 行');
console.log('note: 这条只证「JS 起来了」，不证能开一局；整局要点真实点击。');
process.exit(failed ? 1 : 0);
