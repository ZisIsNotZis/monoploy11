import { buildAdj, edgeUsable } from './board-v2.js';
import { rentDue } from './economy.js';
import { activeFestivalZone, mapRentMultiplier } from './map-runtime.js';

// Full mode can choose or randomize again farther along the route. Quote only a
// forced corridor whose landing effects cannot change the rent or destination.
export function festivalRouteQuote(state, player, first, steps) {
  if (!activeFestivalZone(state.map) || steps < 1 || player.god === '糊涂神' ||
      (player.bombSteps > 0 && player.bombSteps <= steps)) return null;
  const adj = buildAdj(state.map);
  let prev = player.position, pos = first;
  for (let moved = 1; moved <= steps; moved++) {
    const node = state.map.nodes.find(n => n.id === pos);
    const occ = state.placements[pos];
    if (!node || node.surface || node.kind === 'teleport') return null;
    if (moved === steps) {
      if (occ || !['empty', 'start', 'card', 'money', 'bank', 'lottery', 'shop', 'research'].includes(node.kind)) return null;
      const charges = (node.adjacentPlots ?? []).flatMap(id => {
        const min = rentDue(state, player, id);
        if (!min) return [];
        const pr = state.properties[id];
        const plot = state.map.plots.find(p => p.id === id);
        return [{ id, name: plot.name ?? `${plot.street} 街地产`, min,
          max: pr.bigType === 'commercial' ? rentDue(state, player, id, 6) : min,
          bonus: mapRentMultiplier(state, { id }) > 1,
          hotel: pr.bigType === 'hotel' }];
      });
      return { landing: pos, charges };
    }
    if (occ && !['god', 'dog', 'beggar', 'merchant', 'banana'].includes(occ.kind)) return null;
    const exits = adj[pos].filter(e => edgeUsable(state.map, state.day, e));
    const onward = exits.filter(e => e.to !== prev);
    if (onward.length > 1) return null;
    const next = onward[0] ?? exits[0];
    if (!next) return null;
    [prev, pos] = [pos, next.to];
  }
  return null;
}
