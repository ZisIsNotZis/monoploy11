import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, copyFileSync, unlinkSync } from 'node:fs';

const root = process.argv[2];
const testPath = `${root}/test/direction-tie.test.js`;
const renderPath = `${root}/src/ui/render.js`;
const run = () => {
  try { return { code: 0, out: execFileSync('node', ['--test', 'test/direction-tie.test.js'],
    { cwd: root, encoding: 'utf8', stdio: 'pipe' }) }; }
  catch (e) { return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; }
};
const withBackup = (path, fn) => { const bak = `${path}.q-bak`; copyFileSync(path, bak);
  try { return fn(); } finally { copyFileSync(bak, path); unlinkSync(bak); } };
const quote = (out) => {
  const lines = out.split('\n');
  const out2 = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(AssertionError|ComparisonError)/.test(lines[i])) { out2.push(lines[i].trim()); continue; }
    if (/^\s*\+\s*(actual|expected)/.test(lines[i])) { out2.push(lines[i].trim().slice(0, 400)); continue; }
    if (/矩阵没有真的覆盖所有起手|折叠标题指向了那条路里不存在的条目|又出现了|被回退成了|命令后不唯一/.test(lines[i])) {
      out2.push(lines[i].trim().replace(/^[>+\s]*/, '').slice(0, 400));
    }
  }
  return [...new Set(out2)].slice(0, 8);
};
const report = {};

report.A = withBackup(testPath, () => {
  let s = readFileSync(testPath, 'utf8');
  writeFileSync(testPath, s.replace(`for (const style of SLICE_STYLES.map(s => s.id)) {`,
    `for (const style of ['grow', 'take', 'build']) {`));
  const r = run();
  return { code: r.code, fails: (r.out.match(/✖ #4457[^\n]*/) ?? []).map(x => x.trim()), quotes: quote(r.out) };
});

report.B = withBackup(renderPath, () => {
  let s = readFileSync(renderPath, 'utf8');
  writeFileSync(renderPath, s.replace(`      const summary = lead ? shape(lead) : fold.text;`,
    `      const summary = '9 步后 不存在的街（红臂用）';`));
  const r = run();
  return { code: r.code, quotes: quote(r.out) };
});

report.C = withBackup(renderPath, () => {
  let s = readFileSync(renderPath, 'utf8');
  writeFileSync(renderPath, s.replace(`<b>\${direction(id)}\${more}</b>\${label}`,
    `<b>\${direction(id)}\${more}</b>\${label} 两条落点与后续一样`));
  const r = run();
  return { code: r.code, quotes: quote(r.out) };
});

report.restored = (() => { const r = run(); return { code: r.code, fail: (r.out.match(/ℹ fail \d+/) ?? [''])[0] }; })();
console.log(JSON.stringify(report, null, 1));
