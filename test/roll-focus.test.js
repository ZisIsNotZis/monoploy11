import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const part = (start, end) => main.slice(main.indexOf(start), main.indexOf(end, main.indexOf(start)));
const logic = main.match(/let rollFocus = null;[\s\S]*?\nfunction handoffRollFocus[\s\S]*?\n}/)[0];
const ask = part('  async ask(prompt)', '\n};');
const roll = part('  roll(n, event)', '\n  card(i)');

function harness() {
  const body = {}, origin = {}, other = {};
  const listeners = new Set();
  const document = {
    activeElement: origin, body,
    addEventListener(type, fn, {signal}) {
      listeners.add(fn);
      signal.addEventListener('abort', () => listeners.delete(fn));
    },
    removeEventListener: (_, fn) => listeners.delete(fn),
    hasFocus: () => true,
  };
  const state = {slice: true, day: 2, turn: 0, order: [1]};
  const player = {id: 1, controller: 'human'};
  const focus = [];
  const root = {dice: {contains: el => el === origin}, choice: {querySelectorAll: selector => {
    assert.equal(selector, 'button[data-dir]:not(:disabled)');
    return [{getClientRects: () => [1], focus: () => focus.push('direction')}];
  }}};
  const context = {document, window: document, AbortController,
    getComputedStyle: () => ({visibility: 'visible'}), state, root, active: {prompt: {player, type: 'action'}},
    answer: () => {context.active = null;}, flushSpeech: () => Promise.resolve(),
    applyPromptToState: prompt => {state.pending = {type: prompt.type};}, rerender: () => {},
  };
  const {ui, actions} = runInNewContext(`${logic}\nconst ui = {${ask}};\nconst actions = {${roll}};\n({ui, actions})`, context);
  const key = {isTrusted: true, detail: 0, currentTarget: origin};
  return {state, body, origin, other, document, player, ui, actions, key, focus, listeners};
}

for (const [name, adjust, next, expected] of [
  ['keyboard focus lost to body', h => {h.document.activeElement = h.body;}, 'direction', 1],
  ['still on dice', () => {}, 'direction', 1],
  ['pointer', h => {h.key.detail = 1;}, 'direction', 0],
  ['untrusted', h => {h.key.isTrusted = false;}, 'direction', 0],
  ['later turn', h => {h.state.turn++;}, 'direction', 0],
  ['first prompt is not direction', () => {}, 'build', 0],
  ['user moved focus, even if it subsequently falls to body', h => {
    h.document.activeElement = h.other;
    for (const fn of h.listeners) fn({isTrusted: true});
    h.document.activeElement = h.body;
  }, 'direction', 0],
]) test(name, async () => {
  const h = harness();
  if (name === 'pointer' || name === 'untrusted') adjust(h);
  h.actions.roll(1, h.key);
  if (name !== 'pointer' && name !== 'untrusted') adjust(h);
  void h.ui.ask({type: next, player: h.player});
  await new Promise(setImmediate);
  assert.equal(h.focus.length, expected);
  assert.equal(h.listeners.size, 0);
  void h.ui.ask({type: 'direction', player: h.player});
  await new Promise(setImmediate);
  assert.equal(h.focus.length, expected);
});
