import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, copyFileSync, unlinkSync } from 'node:fs';
const root = process.argv[2];
const renderPath = `${root}/src/ui/render.js`;
const run = () => {
  try { return { code: 0, out: execFileSync('node', ['--test', 'test/direction-tie.test.js'],
    { cwd: root, encoding: 'utf8', stdio: 'pipe' }) }; }
  catch (e) { return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; }
};
const bak = `${renderPath}.b-bak`;
copyFileSync(renderPath, bak);
try {
  let s = readFileSync(renderPath, 'utf8');
  const from = `      const summary = lead ? shape(lead) : fold.text;`;
  if ((s.split(from).length - 1) !== 1) throw new Error('anchor not unique');
  // 每一侧抬一条彼此不同、但都不在清单里的条目：静默与「标题必须不同」都还是绿的，
  // 只有新增的 offList 断言能抓住它。
  writeFileSync(renderPath, s.replace(from, '      const summary = `9 步后 不存在的街（红臂用 ${id}）`;'));
  const r = run();
  const lines = r.out.split('\n')
    .filter(l => l.includes('AssertionError') || l.includes('折叠标题指向') || l.includes('✖ #719 D1') || l.includes('不在 ['))
    .map(l => l.trim().slice(0, 320));
  console.log(JSON.stringify({ code: r.code, lines: [...new Set(lines)].slice(0, 6) }, null, 1));
} finally {
  copyFileSync(bak, renderPath); unlinkSync(bak);
}
