// 地图机制运行时：只处理地图数据声明的机制，不在 flow 里写地图 id 分支。
export const edgeKey = (a, b) => [a, b].sort().join('|');
const log = (state, text) => { state.log.push({ day: state.day, text }); if (state.log.length > 400) state.log.splice(0, state.log.length - 400); };

export function createMapRuntime(map) {
  return {
    mapId: map.id,
    closed: new Map(),       // edgeKey -> untilDay
    season: 0,
    beat: 0,
    phase: 0,
    zone: map.mechanic?.id === 'festival' ? map.zones?.[0]?.id ?? null : null,
    stormed: false,
    day: 1,                  // #4071：最近一次 tickMap 的日期，isEdgeClosed 用它判排他结束日
    lastEvent: null,
  };
}

export function isEdgeClosed(map, a, b) {
  const rt = map?.runtime;
  if (!rt) return false;
  const until = rt.closed.get(edgeKey(a, b));
  // #4071 第三轮：`until` 是**排他**的结束日（closeEdge 写 day+days），所以这里必须用 >。
  // 用 >= 有两个真后果，都是玩家能看到的：
  //   ① 每条封闭都比日志写的多关一天（暴雪「封闭 2 天」实测 6–8 三天，机械迷宫「1 天」实测两天）；
  //   ② 不夜天的宵禁每两个偶数天关一次 1 天：第 2 天写 until=3，第 4 天再写 4，第 6 天再写 5…
  //      期限永远追不上当天 ⇒ 那条路 39 天里一次没开过。
  // 复跑：support/probe-map-days.mjs（逐日问引擎自己 isEdgeClosed）。
  // 用 rt.day（tickMap 每天写入）而不是调用方传进来的 day：edgeUsable/mapPhase 都只拿得到 map。
  return until != null && until > (rt.day ?? 0);
}

export function closeEdge(state, a, b, days = 1, reason = '') {
  const rt = state.map.runtime;
  if (!rt) return;
  rt.closed.set(edgeKey(a, b), state.day + days);
  rt.lastEvent = `${a}–${b} 封闭 ${days} 天${reason ? `（${reason}）` : ''}`;
  log(state, `地图：${rt.lastEvent}`);
}

export function openEdge(state, a, b) {
  state.map.runtime?.closed.delete(edgeKey(a, b));
}

function expireEdges(state) {
  const rt = state.map.runtime;
  if (!rt) return;
  // #4071 第三轮：结束日是排他的，所以「今天 >= 结束日」就该开。原来写 `until < day`，
  // 于是每条封闭都多关一天；不夜天的宵禁每两天重关一次，期限永远追不上当天。
  for (const [k, until] of rt.closed) if (until <= state.day) rt.closed.delete(k);
}

export function volcanoClosure(state, plotId) {
  const eruption = state.map.runtime?.eruption;
  return eruption && eruption.plotId === plotId && state.day < eruption.reopensOn ? eruption : null;
}

export function activeFestivalZone(map) {
  return map.mechanic?.id === 'festival' ? map.zones?.find(z => z.id === map.runtime?.zone) : undefined;
}

const SEASON_RATES = [
  { rent: 1, shop: 1 },
  { rent: 1.15, shop: 0.9 },
  { rent: 0.95, shop: 1.1 },
  { rent: 1.25, shop: 0.85 },
];

export function activeSeasonRates(map) {
  if (map.mechanic?.id !== 'season') return null;
  return SEASON_RATES[map.runtime?.season ?? 0];
}

export function mapRentMultiplier(state, pr) {
  const m = state.map.mechanic;
  if (!m || !pr) return 1;
  if (m.id === 'night') return state.day % 2 ? m.rentDay : m.rentNight;
  if (m.id === 'festival') {
    const plot = state.map.plots.find(x => x.id === pr.id);
    const zone = activeFestivalZone(state.map);
    if (!plot || !zone) return 1;
    const x = plot.cells[0].x, y = plot.cells[0].y;
    return x >= zone.x && x < zone.x + zone.w && y >= zone.y && y < zone.y + zone.h ? m.rentBonus : 1;
  }
  if (m.id === 'season') return activeSeasonRates(state.map).rent;
  return 1;
}

export function mapShopMultiplier(state) {
  const m = state.map.mechanic;
  if (!m) return 1;
  if (m.id === 'night') return state.day % 2 ? 0.9 : 1.15;
  if (m.id === 'season') return activeSeasonRates(state.map).shop;
  return 1;
}

export function mapExtraSteps(state) {
  const m = state.map.mechanic;
  if (m?.id === 'music' && state.map.runtime?.beat) return m.extraSteps;
  return 0;
}

// 每天推进一次地图机关；所有行为只使用数据里的参数。
export function tickMap(state) {
  const rt = state.map.runtime;
  if (!rt) return;
  rt.day = state.day;
  expireEdges(state);
  const m = state.map.mechanic;
  if (!m) return;
  rt.lastEvent = null;
  if (m.id === 'snow' && state.day % m.blizzardEvery === 0) {
    closeEdge(state, '6,5', '6,6', 2, '暴雪');
    closeEdge(state, '20,13', '20,14', 2, '暴雪');
  }
  if (m.id === 'night' && state.day % 2 === 0) {
    closeEdge(state, '2,4', '2,5', 1, '宵禁');
    closeEdge(state, '24,12', '24,13', 1, '宵禁');
  }
  if (m.id === 'sky' && state.day % m.bridgeEvery === 0) {
    closeEdge(state, '11,7', '11,8', 2, '云桥关闭');
    closeEdge(state, '15,10', '15,11', 2, '云桥关闭');
  }
  if (m.id === 'water' && state.day % m.tideEvery === 0) {
    closeEdge(state, '6,9', '6,10', 2, '涨潮');
    closeEdge(state, '20,9', '20,10', 2, '涨潮');
  }
  if (m.id === 'machine' && state.day % m.rotateEvery === 0) {
    closeEdge(state, '13,5', '13,6', 1, '齿轮换路');
    closeEdge(state, '7,9', '8,9', 1, '齿轮换路');
  }
  if (m.id === 'machine' && state.day % m.lavaEvery === 0) {
    const pr = Object.values(state.properties).find(x => x.ownerId && !x.big);
    if (pr) { pr.closed = Math.max(pr.closed ?? 0, m.lavaDays); log(state, '地图：岩浆喷发，一处地产停业'); }
  }
  if (m.id === 'angel' && state.day % m.stormEvery === 0) {
    for (const p of state.players.filter(x => x.alive && !x.hospital && !x.jail)) {
      p.position = state.map.facility?.hospital ?? p.position;
      log(state, `地图：风暴把 ${p.name} 送到港湾`);
    }
    rt.stormed = true;
  }
  if (m.id === 'mountain') {
    const spots = state.map.nodes.filter(n => !state.placements[n.id] && !state.players.some(p => p.position === n.id));
    if (spots.length) state.placements[state.rng.pick(spots).id] = { kind: 'dog' };
  }
  if (m.id === 'festival') {
    const zones = state.map.zones ?? [];
    if (zones.length) rt.zone = zones[(state.day - 1) % zones.length].id;
  }
  if (m.id === 'music') rt.beat = state.day % m.beatEvery === 0 ? 1 : 0;
  if (m.id === 'season') rt.season = Math.floor((state.day - 1) / m.seasonEvery) % 4;
  if (m.id === 'volcano') {
    if (rt.eruption?.reopensOn === state.day) {
      log(state, `地图：${rt.eruption.name} 火山停业解除（第 ${state.day} 天）`);
    }
    if (state.day % m.eruptEvery !== 0) return;
    const owned = Object.entries(state.properties).filter(([id, pr]) =>
      pr.ownerId && pr.level > 0 && state.map.plots.some(plot => plot.id === id));
    if (!owned.length) return;
    const [plotId] = state.rng.pick(owned);
    const plot = state.map.plots.find(p => p.id === plotId);
    const { x, y } = plot.cells[0];
    const name = plot.name ?? `${plot.street} 街地产（${x},${y}）`;
    // Exclusive reopen date: eruption day itself counts; daily card timers are independent.
    const reopensOn = state.day + m.closureDays;
    rt.eruption = { plotId, name, reopensOn };
    log(state, `地图：火山喷发，${name} 第 ${state.day}–${reopensOn - 1} 天停业，不收租；第 ${reopensOn} 天恢复`);
  }
}

export function mapSurface(state, node) {
  return state.map.mechanic?.surface === node.surface ? node.surface : node.surface;
}
