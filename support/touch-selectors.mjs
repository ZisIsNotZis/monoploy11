export const sliceCardNames = { worker: '翻修', inflate: '旺季', close: '停业', remotedice: '定步', buyland: '收购' };

// Map a recorded engine prompt/answer to its normal painted Slice control.
const attr = (name, value) => `[${name}=${JSON.stringify(String(value))}]`;
export function selectorFor(a) {
  const v = a.answer, c = '#choice ';
  switch (a.type) {
    case 'action':
      if (v.action === 'card') return '#cards button' + attr('data-card', v.index);
      if (v.action === 'roll') return '#dice button' + attr('data-roll', v.dice ?? 1);
      break;
    case 'target':
      if (a.kind === 'street') return c + 'button' + attr('data-pick-street', v);
      if (a.kind === 'plot') return c + 'button' + attr('data-pick-plot', v);
      break;
    case 'diceValue': case 'steps': return c + 'button' + attr('data-dice-choice', v);
    case 'direction': return c + 'button' + attr('data-dir', v);
    case 'supply': return c + 'button' + attr('data-supply', v ?? '');
    case 'discard': return c + 'button' + attr('data-discard', v);
    case 'buy': case 'build': return c + 'button' + attr('data-act', v ? a.type : 'skip');
    case 'chooseBig': return c + 'button' + attr('data-big', v);
  }
  throw Error(`Unsupported recorded prompt: ${JSON.stringify(a)}`);
}

export function awaitSlicePrompt(a, selector) {
  const t = e => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const available = e => e.getClientRects().length && !e.disabled;
  const q = sel => document.querySelector(sel);
  const qa = sel => [...document.querySelectorAll(sel)].filter(available);
  const heading = t(q('#insight .turn-heading'));
  const day = Number(/第 (\d+) \/ 16 天/.exec(heading)?.[1]);
  const human = q(`#board [data-player][title="${CSS.escape(a.humanName ?? '街角店主')}"]`);
  const position = human?.closest('[data-cell]')?.dataset.cell;
  if (day > a.day) throw Error(`Skipped expected D${a.day} ${a.type}; saw D${day} ${heading}`);
  const buttons = qa('#choice button');
  const roll = qa('#dice [data-roll]')[0];
  if (day !== a.day || (!buttons.length && !roll)) return false;
  const control = qa(selector)[0];
  if (!control || (a.position != null && a.position !== position)) throw Error(`Prompt mismatch: expected ${JSON.stringify({ a, selector })}; saw ${JSON.stringify({ day, heading, position, roll: t(roll), choice: t(q('#choice h3')), buttons: buttons.map(t) })}`);
  const same = (expected, shown) => {
    if (JSON.stringify(expected) !== JSON.stringify(shown)) throw Error(`Expected ${JSON.stringify(expected)}; saw ${JSON.stringify(shown)} for D${day} ${a.type}`);
  };
  if (a.hand) same(a.hand, [...document.querySelectorAll('#cards [data-card] b')].map(t));
  if (a.type === 'direction' && a.options) same(a.options, qa('#choice [data-dir]').map(e => e.dataset.dir));
  if (a.type === 'supply' && a.options) same([...a.options.map(o => o.id), ''], qa('#choice [data-supply]').map(e => e.dataset.supply));
  if (a.type === 'buy' || a.type === 'build') {
    if (!q(`#choice [data-act="${a.type}"]`)) throw Error(`Wrong property decision, expected ${a.type}: ${t(q('#choice h3'))}`);
  }
  return { day, heading, position, choice: t(q('#choice h3')), control: t(control) };
}
