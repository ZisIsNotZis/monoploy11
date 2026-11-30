// CDP transport for real mobile touch. DOM evaluations observe or scroll controls;
// they never click or read/write internal game state.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findChrome } from './find-chrome.mjs';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function openTouchBrowser({ root = process.cwd(), width = 360, height = 640 } = {}) {
  const executable = findChrome();
  const profile = mkdtempSync(join(tmpdir(), 'touch-chrome-'));
  const owned = [];
  let ws;
  const close = async () => {
    ws?.close();
    await Promise.all(owned.map(async child => {
      if (child.exitCode != null || child.signalCode != null || !child.pid) return;
      const done = once(child, 'exit').catch(() => {});
      child.kill('SIGTERM');
      await Promise.race([done, sleep(1500)]);
      if (child.exitCode == null && child.signalCode == null) { child.kill('SIGKILL'); await done; }
    }));
    rmSync(profile, { recursive: true, force: true });
  };
  const launch = (cmd, args, output, re) => {
    const child = spawn(cmd, args, { cwd: root, stdio: ['ignore', output === 'stdout' ? 'pipe' : 'ignore', output === 'stderr' ? 'pipe' : 'ignore'] });
    owned.push(child);
    return new Promise((resolve, reject) => {
      let text = '';
      const timer = setTimeout(() => reject(Error(`${cmd} did not announce readiness`)), 30000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', (code, signal) => { clearTimeout(timer); reject(Error(`${cmd} exited (${code ?? signal}) before readiness: ${text.slice(-1000)}`)); });
      child[output].on('data', data => {
        text = (text + data).slice(-16384);
        const m = re.exec(text);
        if (m) { clearTimeout(timer); resolve(m[1]); }
      });
    });
  };
  try {
    const port = await launch('python3', ['-B', 'serve.py', '0'], 'stdout', /LISTENING (\d+)/);
    const debuggerURL = await launch(executable, ['--headless=new', '--remote-debugging-port=0', '--no-first-run',
      '--disable-background-networking', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--hide-scrollbars',
      `--user-data-dir=${profile}`, 'about:blank'], 'stderr', /DevTools listening on (ws:\/\/\S+)/);
    ws = new WebSocket(debuggerURL);
    await new Promise((ok, bad) => {
      const timer = setTimeout(() => bad(Error('CDP open timed out')), 10000);
      ws.onopen = () => { clearTimeout(timer); ok(); };
      ws.onerror = () => { clearTimeout(timer); bad(Error('CDP open failed')); };
    });
    let seq = 0;
    const pending = new Map(), errors = [];
    ws.onmessage = event => {
      const m = JSON.parse(event.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(arg => arg.description ?? arg.value).join(' '));
      pending.get(m.id)?.(m);
    };
    const raw = (method, params = {}, sessionId) => new Promise((ok, bad) => {
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); bad(Error(`CDP timeout: ${method}`)); }, 20000);
      pending.set(id, m => { pending.delete(id); clearTimeout(timer); m.error ? bad(Error(`${method}: ${JSON.stringify(m.error)}`)) : ok(m.result); });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
    const { targetInfos } = await raw('Target.getTargets');
    const { sessionId } = await raw('Target.attachToTarget', { targetId: targetInfos.find(t => t.type === 'page').targetId, flatten: true });
    const send = (method, params) => raw(method, params, sessionId);
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    const read = async (fn, ...args) => {
      const r = await send('Runtime.evaluate', { expression: `(${fn.toString()})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const waitFor = async (fn, args = [], timeout = 15000) => {
      const deadline = Date.now() + timeout;
      for (;;) {
        const value = await read(fn, ...args);
        if (value) return value;
        if (Date.now() >= deadline) throw Error(`DOM condition not met (${timeout}ms): ${fn.name || fn.toString().slice(0, 140)}`);
        await sleep(65);
      }
    };
    const tap = async selector => {
      const point = await read(selector => {
        const matches = [...document.querySelectorAll(selector)].filter(e => e.getClientRects().length && !e.disabled && getComputedStyle(e).visibility === 'visible');
        if (matches.length !== 1) throw Error(`Expected 1 available control for ${selector}; got ${matches.length}`);
        const [e] = matches;
        e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        const r = e.getBoundingClientRect();
        const x = (Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2;
        const y = (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2;
        const hit = document.elementFromPoint(x, y);
        if (!e.contains(hit)) throw Error(`Touch blocked for ${selector} by ${hit?.outerHTML.slice(0, 150)}`);
        return { x, y, text: e.textContent.trim().replace(/\s+/g, ' ') };
      }, selector);
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] });
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return { selector, ...point };
    };
    const screenshot = async file => {
      const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      writeFileSync(file, Buffer.from(result.data, 'base64'));
    };
    return { close, errors, read, waitFor, tap, screenshot, navigate: entry => send('Page.navigate', { url: `http://127.0.0.1:${port}${entry}` }) };
  } catch (error) {
    await close();
    throw error;
  }
}
