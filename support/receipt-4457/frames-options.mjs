const root = process.argv[2];
const { createSliceConfig } = await import(`${root}/src/data/slice.js`);
const { startSession, runGame } = await import(`${root}/src/engine/flow.js`);
const { aiAnswer } = await import(`${root}/src/engine/ai.js`);
const out = {};
for (const style of ['grow','take','cross','build']) {
  out[style] = { frames: 0, one: 0, two: 0, sameSaid: 0, tie: 0, bySeed: {} };
  for (const seed of [5,7,11]) {
    const cfg = createSliceConfig({ seed, style });
    const s = startSession(cfg);
    out[style].bySeed[seed] = { frames: 0, sameSaid: 0 };
    await runGame(s, { render(){}, async step(){}, async say(){},
      async ask(p){
        if (p.type === 'direction') {
          out[style].frames++; out[style].bySeed[seed].frames++;
          if (p.options.length === 1) out[style].one++; else if (p.options.length === 2) out[style].two++;
        }
        return aiAnswer(p, s);
      }});
  }
}
console.log(JSON.stringify(out));
