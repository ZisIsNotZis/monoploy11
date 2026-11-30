// Node 22+; offline, no dependencies. Pass a frozen/worktree root as argv[2].
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const repo = process.argv[2] ? pathToFileURL(resolve(process.argv[2]) + '/') : new URL('../../.wt-4071/frozen-4120/', import.meta.url);
const load = path => import(new URL(path, repo));
const [{ MAP_LIST }, { startSession, runGame }, { aiAnswer }, { current }, { edgeKey, isEdgeClosed }, { buildAdj, edgeUsable }, { rentFor, shopPrice }, { render }] = await Promise.all([
  'src/data/maps/index.js', 'src/engine/flow.js', 'src/engine/ai.js', 'src/engine/game.js', 'src/engine/map-runtime.js',
  'src/engine/board-v2.js', 'src/engine/economy.js', 'src/ui/render.js',
].map(load));
const html = await readFile(new URL('index.html', repo), 'utf8');
const mapSelect = html.match(/<select id="map"[^>]*>([\s\S]+?)<\/select>/)[1];
const setup = [...mapSelect.matchAll(/<option value="([^\"]+)"[^>]*>([^<]+)<\/option>/g)].map(([, id, name]) => [id, name]);
assert.deepEqual(Object.fromEntries(setup), Object.fromEntries(MAP_LIST.map(m => [m.id, m.name])));
assert.equal(setup.length, MAP_LIST.length);
assert.match(mapSelect, /<option value="grand-hotel" selected>/);
const targets = setup.filter(([id]) => !['grand-hotel', 'night', 'music'].includes(id));
assert.equal(targets.length, 9);

// Same controls/conversions as full-mode startGame; only seed and random characters are pinned.
const input = id => Number(html.match(new RegExp(`<input id="${id}"[^>]* value="([^\"]+)"`))[1]);
const config = Object.fromEntries([
  'startingCash startingDeposit startingCards handLimit dayLimit moneyCap',
  'priceIndexStart:priceStart priceIndexStep:priceStep priceIndexEveryDays:priceEvery monthlyInterest:interestRate interestEveryDays:interestEvery',
  'hospitalTurns:hospitalDays jailTurns:jailDays lotteryTicket lotteryEveryDays:lotteryEvery lotteryJackpotBase:lotteryBase smallPlotPrice:smallPrice bigPlotPrice:bigPrice',
].join(' ').split(' ').map(s => {
  const [key, id = key] = s.split(':');
  return [key, input(id) / (key === 'monthlyInterest' ? 100 : 1)];
}));
assert.match(html, /<select id="count">[^<]*(?:<option>\d+<\/option>)*<option selected>4<\/option>/);
const participants = ['sunxiaomei', 'atubo', 'tangtang', 'wumi'].map((charId, i) => ({ charId, team: `t${i + 1}`, controller: i === 0 ? 'human' : 'ai' }));
const seeds = [1, 17, 930];
const closureMaps = new Set(['snow', 'sky', 'machine', 'water']);
const el = () => ({
  innerHTML: '', style: {}, classList: { toggle() {} }, clientWidth: 1000, clientHeight: 800, scrollHeight: 0, scrollTop: 0,
  querySelector() { return null; }, querySelectorAll() { return []; },
});
const markup = state => {
  const root = Object.fromEntries('system players board log insight dice cards hand choice'.split(' ').map(k => [k, el()]));
  render(root, state, {});
  return root;
};
const cellClasses = root => new Map([...root.board.innerHTML.matchAll(/class="cell ([^\"]*)" data-cell="([^\"]+)"/g)]
  .map(([, cls, id]) => [id, cls.trim().split(/\s+/)]));
const assertBoardLinks = (s, root) => {
  const cells = cellClasses(root);
  assert.equal(cells.size, s.map.nodes.length);
  for (const { a, b, kind } of s.map.edges) {
    const [ax, ay] = a.split(',').map(Number), [bx, by] = b.split(',').map(Number);
    const dx = bx - ax, dy = by - ay;
    if (kind === 'platform' || Math.abs(dx) + Math.abs(dy) !== 1) continue;
    const dir = dx === 1 ? 'e' : dx === -1 ? 'w' : dy === 1 ? 's' : 'n';
    const back = { e: 'w', w: 'e', s: 'n', n: 's' }[dir];
    const open = edgeUsable(s.map, s.day, { a, b, kind });
    assert.equal(cells.get(a).includes(`link-${dir}`), open, `${s.mapId} D${s.day} link ${a}→${b}`);
    assert.equal(cells.get(b).includes(`link-${back}`), open, `${s.mapId} D${s.day} link ${b}→${a}`);
  }
};

async function smoke(mapId, name, seed) {
  const s = startSession({ ...config, mapId, seed, participants });
  assert.equal(s.map.id, mapId, 'no fallback to default map');
  assert.ok(!s.slice);
  const adj = buildAdj(s.map);
  const edges = new Map(s.map.edges.map(e => [edgeKey(e.a, e.b), e]));
  const openDay = markup(s);
  assert.ok(openDay.log.innerHTML.includes(`地图 ${name}`) && openDay.log.innerHTML.includes(s.map.intro));
  assert.match(openDay.dice.innerHTML, /<button data-roll="1"\s*>1 骰/);
  assertBoardLinks(s, openDay);
  const daily = new Map(), active = new Map(), handled = new Map(), types = new Set(), isolatedNodes = new Set(), cutOffActionTurns = new Set();
  let asks = 0, moves = 0, human = 0, sampleClosure = false, sampleReopen = false;
  let unseen = [];
  await runGame(s, {
    render() {
      if (daily.has(s.day)) return;
      assert.equal(s.map.runtime.day, s.day);
      for (const { day, text } of s.log) {
        if (day !== s.day) continue;
        const m = text.match(/^地图：(\d+,\d+)–(\d+,\d+) 封闭 (\d+) 天/);
        if (!m) continue;
        const k = edgeKey(m[1], m[2]);
        assert.ok(edges.has(k), `closure announced for missing edge ${k}`);
        assert.ok(!active.has(k) || active.get(k) <= day, `overlapping closure ${k}`);
        active.set(k, day + Number(m[3]));
        handled.set(k, (handled.get(k) ?? 0) + 1);
      }
      let closed = 0;
      for (const k of new Set([...active.keys(), ...s.map.runtime.closed.keys()])) {
        const e = edges.get(k);
        assert.ok(e, `invalid runtime closed edge ${k}`);
        const expected = active.has(k) && s.day < active.get(k);
        assert.equal(isEdgeClosed(s.map, e.a, e.b), expected, `D${s.day} ${k} contradicts closure log`);
        assert.equal(edgeUsable(s.map, s.day, e), !expected, `D${s.day} ${k} contradicts movement graph`);
        closed += Number(expected);
      }
      if (closed > 0 && !sampleClosure) { assertBoardLinks(s, markup(s)); sampleClosure = true; }
      if (closed === 0 && sampleClosure && !sampleReopen) { assertBoardLinks(s, markup(s)); sampleReopen = true; }
      // Compare walkable component sizes under daily edge rules, not just static validation at createGame.
      const seen = new Set([s.map.startId]);
      const stack = [s.map.startId];
      while (stack.length) {
        for (const e of adj[stack.pop()]) if (!seen.has(e.to) && edgeUsable(s.map, s.day, e)) {
          seen.add(e.to); stack.push(e.to);
        }
      }
      unseen = s.map.nodes.filter(n => !seen.has(n.id)).map(n => n.id);
      unseen.forEach(id => isolatedNodes.add(id));
      daily.set(s.day, closed);
      for (const p of s.players) {
        assert.ok(adj[p.position], `invalid position ${p.position}`);
        assert.ok(Number.isFinite(p.cash) && Number.isFinite(p.deposit));
      }
    },
    async ask(prompt) {
      assert.ok(++asks <= 3500, 'prompt budget exceeded (possible loop)');
      types.add(prompt.type);
      const answer = aiAnswer(prompt, s);
      if (prompt.type === 'action') {
        if (prompt.player.controller === 'human') human++;
        if (unseen.includes(prompt.player.position) && answer?.action === 'roll') {
          cutOffActionTurns.add(`D${s.day}:${prompt.player.id}@${prompt.player.position}`);
        }
      }
      return answer;
    },
    async step(_, p, to) {
      assert.ok(++moves <= 6000, 'step budget exceeded (possible loop)');
      assert.ok(adj[to], `invalid step endpoint ${to}`);
    },
  });
  assert.ok(s.over && s.phase === 'over');
  assert.ok(s.winnerTeam === null || participants.some(p => p.team === s.winnerTeam));
  assert.ok(human > 0 && moves > 0 && types.has('direction'));
  if (closureMaps.has(mapId)) assert.ok(handled.size >= 2 && [...handled.values()].every(n => n >= 2) && sampleClosure && sampleReopen, 'closure/reopen not exercised');
  const result = markup(s);
  assert.match(result.choice.innerHTML, /比赛结束：.*胜/);
  assert.match(result.choice.innerHTML, /资产结算|对手全部破产/);
  return { seed, playedThrough: [...daily.keys()].at(-1), asks, human, moves, promptTypes: [...types].sort(),
    closedEdges: [...handled.keys()].sort(), closedDays: [...daily.values()].filter(Boolean).length, isolatedNodes: [...isolatedNodes].sort(), cutOffActionTurns: [...cutOffActionTurns], winner: s.winnerTeam };
}

async function sitThrough(mapId, dayLimit, inspect, seed = 1) {
  const s = startSession({ ...config, mapId, dayLimit, seed, participants });
  let seen = 0;
  await runGame(s, {
    render() {
      if (s.day === seen) return;
      seen = s.day;
      inspect(s);
    },
    async ask() { return null; }, // deliberately don't move; isolate actual advanceDay/timer ordering
  });
}

// Small targeted observation: does the decision screen expose the rotating price/zone?
const festival = [], season = [], volcano = [];
function fixtureShop(s, shop) {
  s.properties[shop.id] = { ownerId: s.players[0].id, level: 1, street: shop.street, big: false, closed: 0 };
  s.players[0].properties.push(shop.id);
  return shop;
}
let festivalPlots;
await sitThrough('festival', 5, s => {
  if (s.day === 1) festivalPlots = ['nw', 'ne'].map(zoneId => {
    const z = s.map.zones.find(z => z.id === zoneId);
    const shop = s.map.plots.find(p => !p.big && p.cells[0].x >= z.x && p.cells[0].x < z.x + z.w && p.cells[0].y >= z.y && p.cells[0].y < z.y + z.h);
    return fixtureShop(s, shop).id;
  });
  const root = markup(s);
  const active = s.map.runtime.zone;
  const zones = [...root.board.innerHTML.matchAll(/<div class="zone[^\"]*"[^>]*>/g)].map(m => m[0]);
  const activeCue = /(?:data-active-zone|zone-active|今日加成|租金翻倍)/.test(root.board.innerHTML + root.system.innerHTML + root.log.innerHTML.replace(s.map.intro, ''));
  festival.push({ day: s.day, active, activeCue, zones, rents: Object.fromEntries(festivalPlots.map(id => [id, rentFor(s, id)])) });
});
await sitThrough('season', 12, s => {
  if (![1, 10, 11, 12].includes(s.day)) return;
  const root = markup(s);
  const price = shopPrice(s, current(s), { price: 10_000 }, 'shop');
  const cue = /换季|商店折扣|季节/.test(root.system.innerHTML + root.log.innerHTML.replace(s.map.intro, ''));
  const shopScreen = markup({ ...s, pending: { type: 'shop' }, shopOffer: [{ id: 'roadblock', price: 10_000 }], shopBought: 0, shopLimit: 3 });
  season.push({ day: s.day, season: s.map.runtime.season, shopPriceFor10000: price, quoteOnShopScreen: shopScreen.choice.innerHTML.includes(`<span class="shop-price">${price}</span>`), cue });
});
let shop;
await sitThrough('volcano', 17, s => {
  if (s.day === 1) {
    shop = fixtureShop(s, s.map.plots.find(p => !p.big));
  }
  if (s.day < 11) return;
  const root = markup(s);
  volcano.push({ day: s.day, remaining: s.properties[shop.id].closed, rent: rentFor(s, shop.id),
    log: s.log.find(l => l.day === s.day && l.text.includes('火山喷发'))?.text ?? null,
    stopMarker: root.board.innerHTML.match(/<b class="mark stop">停\d+<\/b>/)?.[0].replace(/<[^>]+>/g, '') ?? null });
});

console.log(JSON.stringify({ renderer: 'HTML only', gameRoot: fileURLToPath(repo), dayLimit: config.dayLimit, seeds }));
let failures = 0;
for (const [mapId, name] of targets) {
  for (const seed of seeds) {
    try { console.log(JSON.stringify({ mapId, name, status: 'pass', ...await smoke(mapId, name, seed) })); }
    catch (error) { failures++; console.error(JSON.stringify({ mapId, name, seed, status: 'fail', error: error.stack })); }
  }
}
console.log(JSON.stringify({ observations: {
  festival: festival.map(({ zones, ...r }) => ({ ...r, zonesRendered: zones.length, sameZoneMarkupAsDay1: JSON.stringify(zones) === JSON.stringify(festival[0].zones) })),
  season, volcano,
} }));
console.log(JSON.stringify({ runs: targets.length * seeds.length, failures }));
process.exitCode = failures ? 1 : 0;
