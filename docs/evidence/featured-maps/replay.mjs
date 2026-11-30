// node replay.mjs /path/to/checkout
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const from = name => import(pathToFileURL(resolve(process.argv[2] ?? '.', 'src/engine', name)));
const { startSession, runGame } = await from('flow.js');
const { edgeUsable } = await from('board-v2.js');
const { mapShopMultiplier } = await from('map-runtime.js');
const { rentFor, shopPrice } = await from('economy.js');
const closedPairs = [['2,4','2,5'], ['24,12','24,13']];
const routeKey = (a, b) => [a, b].sort().join('|');
const curfewKeys = new Set(closedPairs.map(pair => routeKey(...pair)));
const night = await play('night', 1);
const music = await play('music', 1);
for (const [day, facts] of Object.entries(night.days)) {
  const odd = Number(day) % 2 === 1;
  assert.deepEqual(facts.open, [odd, odd]);
  assert.equal(facts.shop, odd ? 0.9 : 1.15);
}
assert.ok(night.rents.some(r => r.day % 2 === 1) && night.rents.some(r => r.day % 2 === 0));
assert.deepEqual(night.closedTraversals, [], 'Moved through a closed curfew edge');
assert.ok(night.adjacentDetours.length > 0);
assert.ok(night.shopReceipts.some(r => r.quote !== r.unadjusted));
assert.ok(night.shopReceipts.every(r => r.quote === r.deducted));
const d4 = music.rolls.filter(roll => roll.day === 4);
assert.ok(d4.length >= 2);
assert.ok(d4.every(roll => roll.bonus === 1));
assert.ok(d4.some(roll => roll.steps.length === roll.face + 1));
assert.ok(music.rolls.every(roll => roll.bonus === (roll.day % 4 === 0 ? 1 : 0)));
if (process.env.SHOP_ROUTE) {
  const end = night.plan.findIndex(p => p.type === 'shop' && p.answer?.action === 'buy');
  console.log(JSON.stringify(night.plan.slice(0, end + 1), null, 2));
} else console.log(JSON.stringify({ night: { seed: night.seed, intro: night.intro, end: night.end, days: night.days, rents: [night.rents.find(r => r.day % 2 === 0), night.rents.find(r => r.day % 2 === 1)], curfewLog: night.curfewLog, shopReceipts: night.shopReceipts, closedTraversals: night.closedTraversals, openTraversals: night.openTraversals, adjacentDetours: night.adjacentDetours }, music: { seed: music.seed, intro: music.intro, end: music.end, d4, bonusDays: [...new Set(music.rolls.filter(r => r.bonus).map(r => r.day))] } }, null, 2));

async function play(mapId, seed) {
  const s = startSession({ seed, mapId, dayLimit: 8, smallPlotPrice: 8000, bigPlotPrice: 20000 });
  assert.equal(s.map.id, mapId);
  assert.equal(s.slice, undefined);
  const intro = s.log.find(line => line.text === s.map.intro)?.text;
  assert.ok(intro);
  const days = {}, rents = [], rolls = [], closedTraversals = [], openTraversals = [], adjacentDetours = [];
  let latestRoll = null, rollLogStart, receipt;
  const shopReceipts = [], plan = [];
  const noMod = { ...s.map, mechanic: null };
  const edges = closedPairs.map(([a, b]) => s.map.edges.find(e => routeKey(e.a, e.b) === routeKey(a, b)));
  assert.ok(edges.every(Boolean));
  await runGame(s, {
    render() {
      if (mapId !== 'night') return;
      days[s.day] ??= { open: edges.map(edge => edgeUsable(s.map, s.day, edge)), shop: mapShopMultiplier(s) };
      if (rents.some(r => r.day === s.day)) return;
      const id = Object.keys(s.properties).find(id => rentFor(s, id) > 0);
      if (id) {
        const basis = rentFor({ ...s, map: noMod }, id);
        const adjusted = rentFor(s, id);
        assert.ok(Math.abs(adjusted - basis * (s.day % 2 ? 1.2 : 0.9)) <= 1);
        rents.push({ day: s.day, id, basis, adjusted });
      }
    },
    async ask(prompt) {
      const answer = choose(prompt);
      plan.push({ day: s.day, who: prompt.player.id, type: prompt.type, answer });
      return answer;
    },
    async step(_state, p, next) {
      if (s.lastRoll !== latestRoll) {
        latestRoll = s.lastRoll;
        rolls.push({ day: s.day, player: p.id, face: latestRoll.value, bonus: Number(s.log.slice(rollLogStart).some(line => line.text === '地图节拍：本回合额外 +1 步')), steps: [] });
      }
      rolls.at(-1).steps.push(next);
      if (mapId === 'night') {
        const pair = closedPairs.find(edge => edge.includes(p.lastNode));
        const record = { day: s.day, p: p.id, from: p.lastNode, to: next };
        if (curfewKeys.has(routeKey(p.lastNode, next))) {
          (s.day % 2 ? openTraversals : closedTraversals).push(record);
        } else if (pair && s.day % 2 === 0) {
          adjacentDetours.push({ ...record, closedExit: pair.find(node => node !== p.lastNode) });
        }
      }
    },
  });
  assert.equal(s.over, true);
  assert.equal(s.day, 9);
  assert.equal(Math.max(...rolls.map(roll => roll.day)), 8);
  const curfewLog = s.log.filter(line => line.day === 2 && line.text.includes('宵禁'));
  if (mapId === 'night') assert.equal(curfewLog.length, 2);
  return { seed, intro, end: { lastPlayedDay: 8, winner: s.winnerTeam }, days, rents, rolls, openTraversals, closedTraversals, adjacentDetours, curfewLog, shopReceipts, plan };

  function choose({ type, player, options, bought, offers }) {
      if (type === 'action') {
        rollLogStart = s.log.length;
        return { action: 'roll', dice: 1 };
      }
      if (type === 'direction') return options[0];
      if (type === 'buy' || type === 'build') return true;
      if (type === 'chooseBig') return 'commercial';
      if (type === 'magic') return { id: 'deposit' };
      if (['shop', 'merchant', 'research'].includes(type) && bought === 0) {
        const offer = offers[0];
        const unadjusted = type === 'shop' && player.talents.includes('shop_discount') ? Math.round(offer.price * 0.7) : offer.price;
        const quote = shopPrice?.(s, player, offer, type);
        if (type === 'shop' && player.cash >= (quote ?? unadjusted) && player.cash > 0) {
          receipt = { day: s.day, p: player.id, unadjusted, quote, before: player.cash, card: offer.id };
        }
        return player.cash >= (quote ?? unadjusted) && player.cash > 0 ? { action: 'buy', index: 0 } : { action: 'leave' };
      }
      if (type === 'shop' && bought === 1 && receipt) {
        const { before, ...fields } = receipt;
        shopReceipts.push({ ...fields, deducted: before - player.cash });
        receipt = null;
      }
      if (['bank', 'stock', 'lottery', 'shop', 'merchant', 'research'].includes(type)) return { action: 'leave' };
      return null;
  }
}
