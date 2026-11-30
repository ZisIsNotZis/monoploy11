// Offline full-game evidence; no state injection. Usage: node replay.mjs BASELINE_ROOT CANDIDATE_ROOT [OUTPUT_JSON]
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [baseline, candidate, output] = process.argv.slice(2);
if (!baseline || !candidate) throw new Error('Usage: node replay.mjs BASELINE_ROOT CANDIDATE_ROOT [OUTPUT_JSON]');
const characters = ['sunxiaomei', 'atubo', 'tangtang', 'wumi'];
const defaults = {
  startingCash: 100000, startingDeposit: 100000, startingCards: 4, handLimit: 8,
  dayLimit: 50, moneyCap: 30000, priceIndexStart: 1, priceIndexStep: 0.1,
  priceIndexEveryDays: 15, monthlyInterest: 0.1, interestEveryDays: 30,
  hospitalTurns: 2, jailTurns: 2, lotteryTicket: 2000, lotteryEveryDays: 10,
  lotteryJackpotBase: 200000, smallPlotPrice: 8000, bigPlotPrice: 20000,
};
const stop = Symbol('stop');

async function kit(root, candidateVersion) {
  const load = name => import(pathToFileURL(resolve(root, `src/engine/${name}.js`)));
  const [{ startSession, runGame }, { aiAnswer }, { rentFor }] = await Promise.all(['flow', 'ai', 'economy'].map(load));

  const quote = candidateVersion ? (await load('festival-preview')).festivalRouteQuote : null;

  async function play(mapId, seed, count, limit, fork, plotId) {
    const participants = characters.slice(0, count).map((charId, i) => ({
      charId, controller: i ? 'ai' : 'human', team: `t${i + 1}`,
    }));
    const state = startSession({ ...defaults, mapId, seed, participants });
    const activeZones = {}, daily = {}, inputs = [];
    const human = state.players[0];
    let atFork, eruptionLanding;
    const owned = () => {
      const pr = state.properties[plotId];
      return pr?.ownerId ? { owner: state.players.find(p => p.id === pr.ownerId).name,
        type: pr.bigType ?? 'small', level: pr.level, closed: pr.closed, baseQuote: rentFor(state, plotId) } : null;
    };
    try {
      await runGame(state, {
        render() {
          if (state.day > limit) throw stop;
          activeZones[state.day] ??= state.map.runtime.zone ?? null;
          if (!fork && state.day >= 11 && !daily[state.day]) {
            daily[state.day] = owned();
            if (state.day === 13) {
              const bot = state.players[1];
              const location = state.map.nodes.find(n => n.id === bot.position);
              eruptionLanding = { player: bot.name, position: bot.position, adjacentPlots: location.adjacentPlots };
            }
          }
        },
        async ask(p) {
          if (p.player.controller === 'ai') {
            if (atFork) throw stop;
            return aiAnswer(p, state);
          }
          if (fork && p.type === 'direction' && state.day === fork.day &&
              p.player.position === fork.pos && p.remainingSteps === fork.steps) {
            assert.ok(p.options.includes(fork.to));
            atFork = { position: fork.pos, steps: fork.steps, options: p.options,
              zone: state.map.runtime.zone ?? null, property: owned(), cash: human.cash, deposit: human.deposit,
              ...(quote && mapId === 'festival' ? { selectedRouteQuote: quote(state, human, fork.to, fork.steps) } : {}) };
            inputs.push([state.day, p.type, fork.to]);
            return fork.to;
          }
          const answers = { action: { action: 'roll', dice: 1 }, direction: p.options?.[0], buy: true,
            build: false, chooseBig: 'bookstore', bank: { action: 'leave' }, lottery: { action: 'leave' },
            shop: { action: 'leave' }, merchant: { action: 'leave' }, research: { action: 'leave' },
            stock: { action: 'leave' }, response: false, teleport: false };
          assert.ok(Object.hasOwn(answers, p.type), `unexpected prompt ${p.type} day ${state.day}`);
          const a = answers[p.type];
          inputs.push([state.day, p.type, a]);
          return a;
        },
      });
    } catch (e) { if (e !== stop) throw e; }
    const log = state.log.filter(entry => entry.day <= limit);
    if (fork) {
      assert.ok(atFork, `missing fork in ${mapId}/${seed}`);
      assert.equal(inputs.length, fork.day + 1, 'unexpected human decision on a clean fork run');
      const rentLines = log.filter(({ day, text }) => day === fork.day && text.startsWith(`${human.name} 向 `) && text.includes('支付租金'));
      return { mapId, seed, activeZones, inputs, rolls: log.filter(({ text }) => text.startsWith(`${human.name} 掷出`)),
        atFork, plotId, landing: human.position, cash: human.cash, deposit: human.deposit,
        paid: rentLines.reduce((sum, { text }) => sum + Number(text.match(/支付租金 (\d+)/)[1]), 0), rentLines };
    }
    const notice = log.find(({ text }) => text.startsWith('地图：火山喷发'));
    assert.ok(notice?.text.includes(plotId));
    return { mapId, seed, plotId, notice, eruptionLanding,
      daily: Object.entries(daily).map(([day, plot]) => ({ day: Number(day), ...plot })),
      eruptionDayRentLines: log.filter(({ day, text }) => day === 12 && text.includes('租金')) };
  }
  return play;
}

async function evidence(root, candidateVersion = false) {
  const play = await kit(root, candidateVersion);
  const hotel = { day: 2, pos: '20,5', steps: 2 };
  const commercial = { day: 3, pos: '2,13', steps: 2 };
  return {
    festivalHotel: await play('festival', 590, 4, 2, { ...hotel, to: '21,5' }, 'plot_b2'),
    festivalAvoidHotel: await play('festival', 590, 4, 2, { ...hotel, to: '20,6' }, 'plot_b2'),
    standardHotel: await play('grand-hotel', 590, 4, 2, { ...hotel, to: '21,5' }, 'plot_b2'),
    festivalCommercial: await play('festival', 5001, 4, 3, { ...commercial, to: '3,13' }, 'plot_b3'),
    festivalAvoidCommercial: await play('festival', 5001, 4, 3, { ...commercial, to: '2,12' }, 'plot_b3'),
    standardCommercial: await play('grand-hotel', 5001, 4, 3, { ...commercial, to: '3,13' }, 'plot_b3'),
    volcano: await play('volcano', 2, 2, 16, null, 'plot_s14'),
  };
}

const before = await evidence(baseline);
const after = await evidence(candidate, true);
for (const version of [before, after]) {
  for (const [key, landing, paid] of [
    ['festivalHotel', '22,5', 16000], ['festivalAvoidHotel', '20,7', 0], ['standardHotel', '22,5', 8000],
    ['festivalCommercial', '4,13', version === before ? 18000 : 36000],
    ['festivalAvoidCommercial', '2,11', 0], ['standardCommercial', '4,13', 18000],
  ]) {
    assert.equal(version[key].landing, landing);
    assert.equal(version[key].paid, paid);
    assert.equal(version[key].atFork.cash + version[key].atFork.deposit - version[key].cash - version[key].deposit, paid);
  }
  assert.equal(version.festivalHotel.activeZones[1], version === before ? null : 'nw');
  assert.deepEqual(version.volcano.daily.map(d => d.closed), [0, 4, 3, 2, 1, 0]);
  assert.deepEqual(version.volcano.daily.map(d => d.baseQuote), [2200, 0, 0, 0, 0, 2400]);
  assert.ok(version.volcano.eruptionLanding.adjacentPlots.includes(version.volcano.plotId));
  assert.ok(version.volcano.eruptionDayRentLines.some(({ text }) => text === '阿土伯 向 孙小美 支付租金 0'));
}
for (const key of ['festivalHotel', 'festivalAvoidHotel', 'festivalCommercial', 'festivalAvoidCommercial']) {
  const { atFork, landing, paid } = after[key];
  const { landing: landingQuote, charges } = atFork.selectedRouteQuote;
  assert.equal(landingQuote, landing);
  assert.ok(paid >= charges.reduce((sum, row) => sum + row.min, 0));
  assert.ok(paid <= charges.reduce((sum, row) => sum + row.max, 0));
}
const artifact = {
  method: 'Native startSession/runGame, full-mode defaults; one human (孙小美), distinct teams, AI replies via aiAnswer; human prompt replies only, no fixture or state writes.',
  volcanoNote: 'The D12 notice says 5 days, but tickTimers consumes one immediately: observed closed D12–D15; base quote returns D16. The D12 zero is actual settlement; D16 is a restored quote, not a claimed payment.',
};
const rows = Object.keys(before).map(key => `  ${JSON.stringify(key)}: ${JSON.stringify({ before: before[key], after: after[key] })}`);
const json = '{\n' + Object.entries(artifact).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).concat(rows).join(',\n') + '\n}\n';
if (output) {
  writeFileSync(output, json);
  console.log(`All assertions passed; comparison written to ${output}`);
} else process.stdout.write(json);
