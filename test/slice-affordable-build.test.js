import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceConfig } from '../src/data/slice.js';
import { groundPhase, startSession } from '../src/engine/flow.js';

function landing(id, cash) {
  const state = startSession(createSliceConfig({ seed: 7, style: 'grow' }));
  const player = state.players.find(p => p.controller === 'human');
  const property = state.properties[id];
  const plot = state.map.plots.find(p => p.id === id);
  property.ownerId = player.id;
  if (!player.properties.includes(id)) player.properties.push(id);
  player.position = state.map.nodes.find(n => n.adjacentPlots?.length === 1 && n.adjacentPlots[0] === id).id;
  player.cash = cash;
  return { state, player, property, plot };
}

for (const [name, id, cost] of [['小店', '3,1', 10_000], ['书屋', 'market', 30_000]]) {
  test(`街角生意：${name}付不起时不停下来问，刚好够时仍能加盖`, async () => {
    const { state, player, property, plot } = landing(id, cost - 1);
    const level = property.level;
    const asks = [];
    const ui = { async ask(pending) { asks.push(pending); return false; } };
    await groundPhase(state, player, ui);
    assert.deepEqual(asks, []);
    assert.equal(player.cash, cost - 1);
    assert.equal(property.level, level);
    assert.ok(state.log.some(e => e.text.includes(plot.name) && e.text.includes('现金不足，未加盖')));

    player.cash = cost;
    ui.ask = async pending => { asks.push(pending); return true; };
    await groundPhase(state, player, ui);
    assert.deepEqual(asks.map(p => [p.type, p.cost]), [['build', cost]]);
    assert.equal(player.cash, 0);
    assert.equal(property.level, level + 1);
  });
}
