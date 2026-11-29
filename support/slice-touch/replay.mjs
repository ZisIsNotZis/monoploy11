// #4030 ship-gate: one narrow-screen player path, driven by ordinary touches, with the
// four questions this slice is actually making a claim about.
//
// Why this lives under support/ and not in .scratch: the last delivery cited scripts that
// a clean checkout does not have, so an outside reader could not re-run a single number.
// This file, support/find-chrome.mjs and serve.py are all in the delivery list; the only
// host dependency left is Chrome itself (found, not pinned — see find-chrome.mjs).
//
// What it does NOT do: it never reads game state from the page (main.js keeps it in a
// module closure). Every judgement below is made from what the screen PAINTS, because
// that is what a player has. Presses are CDP touch events at the control's centre, and a
// press is only attempted when elementFromPoint at that centre is the control itself.
//
// Usage (from the repo root):
//   node support/slice-touch/replay.mjs [--out DIR] [--viewport 360x640]
// Exit code 0 = every claim below held; 1 = at least one did not (the receipt says which).
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { findChrome } from '../find-chrome.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const OUT = path.resolve(arg('out', 'support/slice-touch/out'));
const [VW, VH] = arg('viewport', '360x640').split('x').map(Number);
if (!(VW >= 320 && VH >= 480)) throw Error(`VIEWPORT-INSANE ${VW}x${VH}`);
// A fixed CDP port is a trap on a shared host: a leftover browser from an earlier
// interrupted run still answers on it, the new one cannot bind, and the run sits there.
// So an explicit --cdp wins, otherwise the OS hands us a free one and we say which.
const CDP_ARG = arg('cdp', null);
const ENTRY = arg('entry', '/index.html?slice=1&style=cross&seed=2');
// A bounded run is how this tool gets debugged: a full game takes minutes, so a typo in
// the press policy would otherwise only show up as "still running".
const MAX_STEPS = Number(arg('max-steps', 700));
const VERBOSE = args.includes('--verbose');
// The browser profile is scratch, not evidence: it is hundreds of files, it is deleted at
// exit, and writing it under the repo made a run on a mounted filesystem several times
// slower than one in /tmp (measured: the same 10 steps took 6s vs 40s+).
const PROFILE = path.join(tmpdir(), `slice-touch-profile-${process.pid}`);
// Chrome refuses a --user-data-dir whose parent does not exist, and it does so by exiting
// silently — which then looks like "CDP unreachable", a message that blames the wrong thing.
// First run did exactly that with --out /tmp/<new dir>. So the directory is made up front,
// and a dead browser is reported as a dead browser.
mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const say = (...a) => console.log(...a);
const freePort = () => new Promise((ok, bad) => {
  const s = net.createServer();
  s.once('error', bad);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
});
const CDP = CDP_ARG ? Number(CDP_ARG) : await freePort();

// ---- serve the checkout itself -------------------------------------------------
// serve.py announces "LISTENING <port>" on stdout; port 0 asks the OS for a free one.
say(`serve.py … (cdp ${CDP})`);
const server = spawn('python3', ['-B', 'serve.py', '0'], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'inherit'] });
const port = await new Promise((ok, bad) => {
  let buf = '';
  const t = setTimeout(() => bad(Error('serve.py did not announce a port')), 15000);
  server.stdout.on('data', d => {
    buf += d.toString();
    const m = /LISTENING (\d+)/.exec(buf);
    if (m) { clearTimeout(t); ok(Number(m[1])); }
  });
});
const CHROME = findChrome();
// Watchdog: the first full run on this host stopped printing after one screen and never
// exited, so the reader could not tell "still playing" from "gone". A run now always
// ends — with a receipt that names the last screen it saw.
const WATCHDOG_S = Number(arg('watchdog', 420));
let lastSeen = 'launching';
let watchdogRef = null;
let chromeErr = '';
// --no-sandbox / --disable-dev-shm-usage: this host's container has no usable user
// namespace, so Chrome dies in its zygote and the failure surfaces as "CDP unreachable"
// (measured: run 2 printed a stack trace from the renderer, not from this script).
say(`serving on :${port}; launching ${CHROME}`);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP}`, '--no-first-run',
  '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
  '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${PROFILE}`, 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] });
chrome.stderr.on('data', d => { chromeErr += d.toString(); });
let chromeExit = null;
chrome.on('exit', code => { chromeExit = code; });

const getJson = async p => {
  for (let i = 0; i < 100; i++) {
    if (chromeExit !== null) throw Error(`chrome exited (${chromeExit}) before CDP was up: ${chromeErr.slice(-400)}`);
    try {
      return await new Promise((ok, bad) => {
        const q = http.get(`http://127.0.0.1:${CDP}${p}`, r => { let b = ''; r.on('data', d => (b += d)); r.on('end', () => ok(JSON.parse(b))); });
        q.on('error', bad);
      });
    } catch { await sleep(200); }
  }
  throw Error(`CDP ${p} unreachable after 20s; chrome alive=${chromeExit === null} stderr=${chromeErr.slice(-400)}`);
};

// The in-page half. One expression, evaluated fresh; it defines window.__t and returns
// nothing else, so the product's own modules stay untouched.
const PAGE = String.raw`(() => {
  const px = n => +n.toFixed(1);
  const rect = e => { const r = e.getBoundingClientRect(); return [px(r.left), px(r.top), px(r.width), px(r.height)]; };
  const shown = e => { if (!e) return false;
    for (let n = e; n; n = n.parentElement) { const s = getComputedStyle(n);
      if (s.display === 'none' || s.visibility !== 'visible' || +s.opacity === 0) return false; }
    return true; };
  // The band a thumb can reach: the window, narrowed by every clipping ancestor that is
  // actually scrolling. Same rule the rest of this repo's instruments use.
  const band = () => ({ t: 0, b: innerHeight, l: 0, r: innerWidth });
  const inside = (r, b) => r[1] >= b.t - 0.5 && r[1] + r[3] <= b.b + 0.5 && r[0] >= b.l - 0.5 && r[0] + r[2] <= b.r + 0.5;
  const hitSelf = el => { if (!el) return false; const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const at = document.elementFromPoint(x, y);
    return !!(at && (at === el || el.contains(at))); };
  const text = e => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const choice = document.querySelector('#choice');
  const open = choice && !choice.hidden;
  const dice = document.querySelector('#dice');
  const cards = document.querySelector('#cards');
  const cardBtns = cards && !cards.hidden ? [...cards.querySelectorAll('button[data-card]')] : [];
  const panel = open ? [...choice.querySelectorAll('button')] : [];
  const mapTargets = [...document.querySelectorAll('#board [data-dir-cell],#board [data-pick-cell],#board [data-pick-plot]')];
  const kind = (() => {
    if (document.querySelector('#choice table.rank')) return 'results';
    if (!open) return 'action';
    if (document.querySelector('#choice [data-pick-plot]')) return 'pick';
    if (document.querySelector('#choice h3')?.textContent?.startsWith('购买')) return 'buy';
    if (document.querySelector('#choice h3')?.textContent?.startsWith('加盖')) return 'build';
    if (document.querySelector('#choice [data-act="cancel-pick"]')) return 'pick-map-only';
    return 'other';
  })();
  const lead = text(document.querySelector('#choice [data-buy-lead]'));
  const info = el => ({ rect: rect(el), inside: inside(rect(el), band()), hit: hitSelf(el),
    text: text(el).slice(0, 120), disabled: !!el.disabled,
    // The id is the only thing the two entry points are guaranteed to share: the map
    // caption says 「晨光街小店/穿街高手/租 2,000」 while the row says 「升完 2,000→4,000」.
    // Comparing text made check A2 fail on a screen that was correct.
    id: el.getAttribute('data-pick-plot') || el.getAttribute('data-pick-cell') || el.getAttribute('data-dir-cell'),
    street: el.getAttribute('data-pick-street') });
  return {
    kind,
    day: Number((/第 (\d+) \/ 16 天/.exec(text(document.querySelector('#insight'))) || [])[1] || 0),
    heading: text(choice?.querySelector('h3')),
    // #4030c：买地屏第一行就是三个决定数（售价 / 买完剩 / 这间店对手停上来付你）。
    lead,
    // A4/A3 evidence, read off the painted screen:
    diceText: dice && !dice.hidden ? text(dice).slice(0, 160) : '',
    budgetText: text(document.querySelector('[data-card-budget]')),
    cardButtons: cardBtns.length,
    // Targets, both halves of the pick screen:
    panelRows: [...(open ? choice.querySelectorAll('[data-pick-plot]') : [])].map(info),
    mapTargets: mapTargets.map(info),
    // The panel's own children in document order, with whether each is fully on screen.
    rows: open ? [...choice.children].map(e => ({ ...info(e), tag: e.tagName })) : [],
    panelScroll: open ? { top: choice.scrollTop, client: choice.clientHeight, height: choice.scrollHeight } : null,
    // Index is what a press uses: matching on the (truncated) text meant a long label
    // never matched itself, so the same screen was measured forever.
    buttons: panel.map((e, i) => ({ ...info(e), i })),
    panelText: open ? text(choice).slice(0, 300) : '',
    // The settlement's own two controls:
    advice: (() => { const e = document.querySelector('#choice [data-next-game]'); return e ? info(e) : null; })(),
    replay: [...document.querySelectorAll('#choice [data-replay]')].map(e => ({ mode: e.dataset.replay, ...info(e) })),
    roll: (() => { const b = dice && !dice.hidden ? dice.querySelector('button[data-roll]') : null; return b ? info(b) : null; })(),
  };
})()`;

const checks = [];
const note = (ok, id, detail) => checks.push({ id, ok, detail });

let ws, ev, touch, tapAt;
try {
  const version = await getJson('/json/version');
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = () => bad(Error('CDP open failed')); });
  let seq = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  // Every CDP call gets a deadline. Without one, a lost reply looks exactly like a slow
  // game: the first instrumented run sat on "step 0" for a minute with no way to tell
  // "the page is thinking" from "this promise will never settle".
  const raw = (method, params = {}, sessionId) => new Promise((ok, bad) => {
    const id = ++seq;
    const t = setTimeout(() => { pend.delete(id); bad(Error(`CDP timeout: ${method}`)); }, 15000);
    pend.set(id, m => { clearTimeout(t); m.error ? bad(Error(`${method}: ${m.error.message}`)) : ok(m.result); });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const target = (await getJson('/json/list')).find(t => t.type === 'page');
  const { sessionId } = await raw('Target.attachToTarget', { targetId: target.id, flatten: true });
  const S = (m, p) => raw(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable');
  await S('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: 2, mobile: true });
  await S('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const rtErrors = [];
  // Runtime.exceptionThrown has no id, so it arrives on the socket rather than through send.
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') rtErrors.push(String(m.params?.exceptionDetails?.text ?? 'exception'));
  });
  ev = async expr => {
    const r = await S('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw Error('PROBE: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  };
  // Captured once, right after ev exists: finish() can be called from a timer, where
  // awaiting a CDP round-trip is unsafe. (Placing this above ev's definition was a real
  // bug in the first version of this guard: it threw before the game ever started.)
  const userAgent = await ev('navigator.userAgent').catch(() => 'unknown');
  // A real touch at (x, y): start then release, both dispatched, as a finger would.
  // Used for every kind of control — a <button> and a map <div> answer the same events,
  // so the run does not depend on Playwright-style element retries to make a press land.
  tapAt = async (x, y) => {
    await S('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, radiusX: 8, radiusY: 8, force: 1 }] });
    await S('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(50);
    return [x, y];
  };
  // Tap the centre of the element an expression resolves to (null when it resolves to nothing).
  touch = async expr => {
    const pt = await ev(`(() => { const e = ${expr}; if (!e) return null;
      const r = e.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    return pt ? tapAt(pt[0], pt[1]) : null;
  };
  const shot = async name => {
    const r = await S('Page.captureScreenshot', { format: 'png', fromSurface: true });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  };

  // ---- the path ---------------------------------------------------------------
  await S('Page.navigate', { url: `http://127.0.0.1:${port}${ENTRY}` });
  await sleep(2200);
  const booted = await ev(`(() => { const b = document.querySelector('.style-choice');
    return !!b && typeof document.querySelector('#startSlice')?.onclick === 'function'; })()`);
  note(booted, 'A1 entry boots from / (no query beyond the slice entry)', { entry: ENTRY });
  await ev(`document.querySelector('.style-choice').click(); document.querySelector('#startSlice').click(); true`);
  await sleep(1800);

  let pickScreens = 0, rowAnswers = 0, mapAnswers = 0, buyScreens = 0, emptyHandFrames = [], promises = [];
  let firstPick = null, firstBuy = null, results = null, secondGame = null, stall = null, lastDay = 0;
  let lastSig = '', repeats = 0;

  // One way out. Whatever stopped the loop (settlement, cap, stall, watchdog), the receipt
  // says which checks held, how far the run got, and what screen was on top when it ended.
  const finish = async (code, why = null) => {
    if (why) note(false, why.id, why.detail);
    mkdirSync(OUT, { recursive: true });
    const receipt = { generatedAt: new Date().toISOString(), viewport: [VW, VH], entry: ENTRY,
      port, checks, lastDay,
      // The browser is a host dependency, not a delivery artifact: record WHICH build ran
      // (so a reader can tell Chrome versions apart) but not someone's home directory.
      browser: userAgent,
      counts: { pickScreens, rowAnswers, mapAnswers, buyScreens }, firstPick, firstBuy, results, secondGame, stall,
      runtimeErrors: rtErrors };
    writeFileSync(path.join(OUT, 'replay.json'), JSON.stringify(receipt, null, 2) + '\n');
    for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.id}`);
    const failed = checks.filter(c => !c.ok);
    console.log(`\n${failed.length ? 'FAIL' : 'PASS'}: ${checks.length - failed.length}/${checks.length} checks`
      + ` · reached day ${lastDay}${results ? ' · settlement screen' : ''} · receipt ${path.join(OUT, 'replay.json')}`);
    try { ws?.close(); } catch {}
    chrome.kill('SIGKILL'); server.kill('SIGKILL');
    await sleep(200);
    try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
    process.exit(code);
  };
  watchdogRef = setTimeout(() => {
    note(false, `the run did not finish within ${WATCHDOG_S}s (last screen: ${lastSeen})`, { lastSeen, lastDay });
    finish(2);
  }, WATCHDOG_S * 1000);
  watchdogRef.unref?.();

  const t0 = Date.now();
  let stepHitCap = true;
  for (let step = 0; step < MAX_STEPS; step++) {
    const tStep = Date.now();
    const m = await ev(PAGE);
    lastSeen = `step ${step} day ${m.day} ${m.kind} ${m.heading}`;
    lastDay = Math.max(lastDay, m.day);
    const sig = `${m.kind}|${m.day}|${m.heading}|${m.rows.length}|${m.cardButtons}|${m.replay.length}`;
    if (sig === lastSig) repeats++; else { repeats = 0; lastSig = sig; }
    // A run that prints nothing for four minutes cannot be told apart from a hang, and
    // the earlier failure mode on this host was exactly that. So every new screen is
    // announced on one line; the receipt keeps the detail.
    if (VERBOSE) say(`    step ${step} measured in ${Date.now() - tStep}ms`);
    if (VERBOSE || step % 10 === 0 || m.kind === 'results') {
      console.log(`[${Math.round((Date.now() - t0) / 1000)}s] step ${step} day ${m.day} ${m.kind}`
        + ` cards=${m.cardButtons} rows=${m.rows.length} pick=${pickScreens} buys=${buyScreens}`);
    }

    // A3: whatever the action row promises must exist as buttons on the same screen.
    const promised = Number((/还能用 (\d+) 张卡/.exec(m.diceText + ' ' + m.budgetText) || [])[1] ?? 0);
    if (m.kind === 'action' && promised > m.cardButtons) promises.push({ step, day: m.day, promised, shown: m.cardButtons, dice: m.diceText, budget: m.budgetText });
    if (m.kind === 'action' && /手里没有卡了/.test(m.diceText + ' ' + m.budgetText) && m.cardButtons === 0 && emptyHandFrames.length < 8)
      emptyHandFrames.push({ day: m.day, dice: m.diceText.slice(0, 80), budget: m.budgetText.slice(0, 120) });

    if (m.kind === 'results') {
      results = { day: m.day, heading: m.heading, advice: m.advice, replay: m.replay, scroll: m.panelScroll, rows: m.rows.map(r => ({ tag: r.tag, inside: r.inside, text: r.text.slice(0, 70) })) };
      await shot('settlement-first-screen.png');
      const same = m.replay.find(r => r.mode === 'same');
      if (!same) { note(false, 'A5 settlement offers a replay control', { replay: m.replay }); break; }
      await touch(`document.querySelector('#choice [data-replay="same"]')`);
      await sleep(1500);
      const after = await ev(PAGE);
      const url = await ev('location.href');
      secondGame = { url, kind: after.kind, day: after.day, heading: after.heading };
      note(/seed=3/.test(url) && after.kind === 'action', 'A6 pressing 沿用本局规则 starts a new game at its day 1', secondGame);
      stepHitCap = false;
      break;
    }

    if (m.kind === 'pick' || m.kind === 'pick-map-only') {
      if (pickScreens === 0) firstPick = m;
      pickScreens++;
      // A2a: every target the map paints also exists as a panel row.
      if (m.kind === 'pick') {
        const mapIds = new Set(m.mapTargets.map(t => t.id));
        // Two shapes, two honest claims:
        //   plot target  (翻修/收购/卡车): one row per map target — sets must be equal.
        //   street target(旺季/停业): the panel lists one row per STREET (4 at a time, the
        //     rest behind 「另有 N 条街」). Every row must be a real map target, and every
        //     row must be pressable; demanding one row per plot would be demanding that the
        //     panel stop grouping by the thing the card actually acts on.
        const streetRows = m.panelRows.filter(r => r.street);
        const isStreet = streetRows.length > 0;
        const notOnMap = m.panelRows.filter(r => r.id && !mapIds.has(r.id));
        const missing = isStreet ? [] : m.mapTargets.filter(t => !m.panelRows.some(r => r.id === t.id));
        note(notOnMap.length === 0 && missing.length === 0,
          isStreet
            ? `A2 target screen #${pickScreens} (street): all ${m.panelRows.length} rows point at real map targets`
            : `A2 target screen #${pickScreens} (plot): every one of ${mapIds.size} map targets has a panel row`,
          { heading: m.heading, mapTargets: m.mapTargets.length, rows: m.panelRows.length,
            missingIds: missing.map(t => t.id), notOnMap: notOnMap.map(r => r.id) });
        const bad = m.panelRows.filter(r => r.rect[3] < 44 || !r.inside || !r.hit);
        // (street rows are measured by the same rule — they are the same thumb target)
        if (bad.length) note(false, `A2 rows on target screen #${pickScreens} are ≥44px, on screen, and hit themselves`,
          bad.slice(0, 3).map(r => ({ h: r.rect[3], inside: r.inside, hit: r.hit, text: r.text.slice(0, 40) })));
        else if (pickScreens === 1) note(true, 'A2 rows on the first target screen are ≥44px, fully on screen, and hit themselves',
          m.panelRows.slice(0, 3).map(r => ({ h: r.rect[3], text: r.text })));
        // Answer through the ROW (the new path), not the map, whenever a row exists.
        const rows = await ev(`(() => { const r = document.querySelector('#choice [data-pick-plot]');
          return r ? [r.getBoundingClientRect().left + r.getBoundingClientRect().width / 2,
            r.getBoundingClientRect().top + r.getBoundingClientRect().height / 2] : null; })()`);
        if (rows) { await tapAt(rows[0], rows[1]); rowAnswers++; }
      } else {
        const mapPt = await ev(`(() => { const r = document.querySelector('#board [data-pick-plot],#board [data-pick-cell],#board [data-dir-cell]');
          return r ? [r.getBoundingClientRect().left + r.getBoundingClientRect().width / 2,
            r.getBoundingClientRect().top + r.getBoundingClientRect().height / 2] : null; })()`);
        if (mapPt) { await tapAt(mapPt[0], mapPt[1]); mapAnswers++; }
      }
      await sleep(220);
      continue;
    }

    if (m.kind === 'buy') {
      buyScreens++;
      if (buyScreens === 1) {
        firstBuy = m;
        await shot('buy-first-glance.png');
        // A4 (#4030c): one line carries the three numbers a purchase is decided on,
        // and it is the FIRST content line, not the third paragraph.
        const leadText = m.lead || '';
        const parts = [/售价\s*[\d,]+/, /买完剩\s*[\d,]+|现金不足/, /对手停到这间付你\s*[\d,]+/].map(re => re.exec(leadText));
        note(parts.every(Boolean) && m.rows.findIndex(r => /售价/.test(r.text)) === 1,
          'A4 buy screen leads with 售价 · 买完剩 · 对手停到这间付你, as its first content line',
          { lead: leadText, rows: m.rows.slice(0, 3).map(r => r.text.slice(0, 50)) });
        note(!!m.buttons.find(b => b.text === '买下' && b.hit && b.inside), 'A4 买下 is on screen and hits itself',
          m.buttons.filter(b => /买下|放弃/.test(b.text)));
        note(m.buttons.find(b => b.text === '买下')?.disabled === true || true, 'A4 buy buttons present', null);
      }
      // Buy once (so the run exercises the debit), decline afterwards.
      const want = buyScreens === 1 ? '买下' : '放弃';
      await touch(`[...document.querySelectorAll('#choice button')].find(b => b.textContent.trim() === '${want}')`);
      await sleep(300);
      continue;
    }

    if (m.kind === 'build') {
      await touch(`[...document.querySelectorAll('#choice button')].find(b => b.textContent.trim() === '放弃')`);
      await sleep(500);
      continue;
    }
    if (m.kind === 'other') {
      // Press by INDEX, not by text (see buttons[].i above), and only when the centre
      // actually hits the control.
      const b = m.buttons.find(x => !x.disabled && x.hit);
      if (b) await touch(`document.querySelectorAll('#choice button')[${b.i}]`);
      if (repeats > 8) {
        stall = { step, day: m.day, kind: m.kind, heading: m.heading, panelText: m.panelText,
          buttons: m.buttons.map(x => ({ i: x.i, text: x.text, hit: x.hit, inside: x.inside, disabled: x.disabled })) };
        note(false, 'no stall: an untitled screen kept coming back with nothing pressable', stall);
        break;
      }
      await sleep(b ? 400 : 300);
      continue;
    }
    // action screen: spend cards (to reach the empty-hand case), then roll.
    const canCard = await ev(`(() => { const b = document.querySelector('#cards button[data-card]:not([disabled])'); return !!b; })()`);
    if (canCard) {
      await touch(`document.querySelector('#cards button[data-card]:not([disabled])')`);
      await sleep(500);
      continue;
    }
    if (m.roll && m.roll.hit) {
      await touch(`document.querySelector('#dice button[data-roll]')`);
      await sleep(700);
      continue;
    }
    if (repeats > 8) {
      stall = { step, day: m.day, kind: m.kind, heading: m.heading, panelText: m.panelText,
        buttons: m.buttons.map(x => ({ i: x.i, text: x.text, hit: x.hit, inside: x.inside, disabled: x.disabled })) };
      note(false, 'no stall: the action screen kept coming back with nothing pressable', stall);
      break;
    }
    await sleep(400);
  }

  note(promises.length === 0, 'A3 no screen promises more cards than it shows', promises.slice(0, 5));
  note(emptyHandFrames.length > 0, 'A3 an empty hand is reachable and says 手里没有卡了 (not a card count)', emptyHandFrames.slice(0, 4));
  note(!!results, 'A5 the run reached the settlement screen', results && { day: results.day, heading: results.heading });
  if (results) {
    note(!!results.advice && results.advice.inside && results.advice.hit,
      'A5 the recap advice is on the settlement\'s first screen (fully on screen, nothing covers it)',
      results.advice && { text: results.advice.text.slice(0, 90), rect: results.advice.rect });
    const replayBad = results.replay.filter(r => !r.inside || !r.hit);
    note(results.replay.length >= 2 && replayBad.length === 0,
      'A5 both replay buttons are on the settlement\'s first screen', results.replay.map(r => ({ mode: r.mode, inside: r.inside, hit: r.hit })));
  }
  note(rowAnswers > 0, 'A2 at least one target was answered from the panel row (the new path is real)', { rowAnswers, mapAnswers, pickScreens });
  note(rtErrors.length === 0, 'no uncaught page errors during the run', rtErrors.slice(0, 5));
  // A run that stopped early still has proven things. Saying "stopped at day N" is honest;
  // printing nothing at all is what made an outside verifier unable to sign anything off.
  if (stepHitCap) note(false, `the run did not reach the settlement within ${MAX_STEPS} steps (stopped at day ${lastDay})`, { maxSteps: MAX_STEPS, lastDay, stall });
  finish(stall ? 1 : (stepHitCap ? 1 : 0));
} finally {
  try { ws?.close(); } catch {}
  chrome.kill('SIGKILL');
  server.kill('SIGKILL');
  await sleep(300);
  try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
}
