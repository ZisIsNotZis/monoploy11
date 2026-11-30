import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { treeSource, sourceOf, PRODUCT_FILES } from '../support/receipt-4476/source.mjs';

// #4551：回执要知道自己是哪个版本拍的。
//
// 事故原文（#4536）：`after-360.json` / `after-390.json` 的 `product` 三行里有两行对不上
// `b52573f`，而当时**没有任何字段**能说明那棵树是什么状态。判出「不同源、无法复原是哪一版」
// 花了一整片。缺的不是哈希，是拍摄时没留痕。
//
// 这条测试咬四件事，每条都用一个真目录跑，不 mock git：
//   ① 干净检出根 ⇒ 记录 HEAD，`pinned_by_head: true`
//   ② 同一棵树上改一个字节 ⇒ 必须标 dirty，`pinned_by_head: false`（这是本片的新红臂）
//   ③ 检出**里的一份拷贝**（`.tmp/x`）⇒ 不许拿外层 HEAD 冒充，必须说「拷贝」
//   ④ 不在 git 里 ⇒ 如实说「无法记录」，不是沉默地写个空

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
// 不能用 os.tmpdir()：本机的 TMPDIR 在仓库自己的 `.tmp/` 里（见 praxis2 的运行时布局），
// 用它建「不在 git 里」的夹具，实际会落在检出内部 —— 那条用例就会变成在测另一件事。
// `/tmp` 在真机上在仓库外；不存在时退回 os.tmpdir() 并让用例自报。
const OUTSIDE = existsSync('/tmp') && !existsSync('/tmp/.git') ? '/tmp' : tmpdir();
const GIT = ['-c', 'user.name=guard', '-c', 'user.email=guard@example.invalid',
  '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main'];

const git = (cwd, ...args) => {
  const r = spawnSync('git', [...GIT, ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')} 失败：${r.stderr}`);
  return r.stdout.trim();
};

// 一棵最小仓库：刚好有本量具要看的那三个产品文件，不复制整个仓。
function fixture() {
  const dir = mkdtempSync(path.join(OUTSIDE, 'source-guard-'));
  for (const p of PRODUCT_FILES) {
    mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    writeFileSync(path.join(dir, p), `// fixture ${p}\n`);
  }
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'fixture');
  return dir;
}

test('干净检出根：记录 HEAD 并声明这份字节就是它', () => {
  const dir = fixture();
  try {
    const s = treeSource(dir);
    assert.equal(s.kind, 'worktree-root');
    assert.equal(s.head, git(dir, 'rev-parse', 'HEAD'));
    assert.equal(s.branch, 'main');
    assert.equal(s.detached, false);
    assert.equal(s.dirty, false);
    assert.equal(s.dirty_count, 0);
    assert.equal(s.pinned_by_head, true, '干净检出根必须能钉住自己的字节');
    assert.match(s.summary, /干净/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('红臂：改一个产品字节就必须标脏，且不许再声称钉住了提交', () => {
  const dir = fixture();
  try {
    // 先确认干净状态下是绿的，否则下面的红不说明任何事。
    assert.equal(treeSource(dir).pinned_by_head, true);

    writeFileSync(path.join(dir, 'styles.css'), '// fixture styles.css\n/* one byte more */\n');
    const s = treeSource(dir);
    assert.equal(s.dirty, true, '改过的树没被标脏 —— 这正是 #4536 缺的那一格');
    assert.equal(s.pinned_by_head, false, '脏树仍然声称 product 三行等于 HEAD 的字节');
    assert.ok(s.dirty_count >= 1);
    assert.ok(s.dirty_paths.some(l => l.includes('styles.css')), `dirty_paths 里没有 styles.css：${s.dirty_paths}`);
    assert.match(s.summary, /脏/);
    assert.match(s.summary, /不是该提交的字节/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('红臂：未跟踪的新文件也算脏（少收一次 git add 不该被读成干净）', () => {
  const dir = fixture();
  try {
    writeFileSync(path.join(dir, 'src/ui/extra-snapshot.js'), '// 拍摄时才有的文件\n');
    const s = treeSource(dir);
    assert.equal(s.dirty, true);
    assert.equal(s.pinned_by_head, false);
    assert.ok(s.dirty_paths.some(l => l.includes('extra-snapshot.js')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('检出里的拷贝：外层 HEAD 不得冒充这份字节', () => {
  const dir = fixture();
  try {
    const copy = path.join(dir, '.tmp', 'shot-dir');
    mkdirSync(copy, { recursive: true });
    cpSync(path.join(dir, 'src'), path.join(copy, 'src'), { recursive: true });
    cpSync(path.join(dir, 'styles.css'), path.join(copy, 'styles.css'));

    // 反面对照：从拷贝里直接跑 `git rev-parse HEAD` 会拿到外层提交 —— 那正是要防的假答案。
    assert.equal(git(copy, 'rev-parse', 'HEAD'), git(dir, 'rev-parse', 'HEAD'));

    const s = treeSource(copy);
    assert.equal(s.kind, 'copy-inside-checkout');
    assert.equal(s.pinned_by_head, false, '拷贝目录声称自己的字节等于外层提交');
    assert.match(s.summary, /拷贝/);
    assert.ok(!s.summary.includes('干净'), `拷贝被读成了干净检出：${s.summary}`);
    for (const p of PRODUCT_FILES) assert.equal(s.product_tracked[p], false, `${p} 在拷贝里不该是已跟踪`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('不在 git 里：如实说无法记录，不写半个答案', () => {
  const dir = mkdtempSync(path.join(OUTSIDE, 'source-guard-plain-'));
  try {
    for (const p of PRODUCT_FILES) {
      mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
      writeFileSync(path.join(dir, p), `// ${p}\n`);
    }
    // 前提：这个目录真在仓库外。在本机 TMPDIR 落在 `.tmp/` 里的宿主上，这一条会（正确地）
    // 读成「检出里的拷贝」—— 那时要说清楚跳过的是哪一半，而不是硬把一个真答案掰成期望值。
    // 仓库外时 `git rev-parse` 是**非零退出**（不是打印 false），两种都要认。
    const inside = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(inside.status, 0, `夹具落在 git 检出里（${dir} → ${inside.stdout.trim()}），这条判据测不到「不在 git 里」`);
    const s = treeSource(dir);
    assert.equal(s.kind, 'not-a-checkout');
    assert.equal(s.head, null);
    assert.equal(s.dirty, null, '不知道就是 null，不能写成 false（干净）');
    assert.equal(s.pinned_by_head, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('旧回执没有 source 块 ⇒ absent，不是「干净」', () => {
  // 用字面对象而不是去读文件：这条判据要在干净检出里也成立，而回执本身不在交付集里。
  const legacy = { root: '/x', product: { 'styles.css': 'ac49ff00d97dbd16' } };
  const s = sourceOf(legacy);
  assert.equal(s.state, 'absent');
  assert.equal(s.pinned, false, '缺少来源块被读成了已钉住');
  assert.equal(s.dirty, null, '缺少来源块被读成了干净');
  assert.equal(sourceOf(undefined).state, 'absent');
});

// 已发布的四份回执只加过 product 的说明列、没补拍；它们的来源只能写「没记录」。
// 这条防的是下一次有人「顺手」给它们编一个干净的 source 块。
test('在库的四份 #4476 回执仍然没有 source 块', t => {
  // 这几份回执与它们的 README 都不在交付清单里（本片没有扩大交付面），
  // 所以在干净检出里它们不存在 —— 那时**明说跳过**，而不是安静地绿。
  if (!existsSync(path.join(ROOT, 'docs/evidence/receipt-4476'))) {
    return t.skip('docs/evidence/receipt-4476 不在交付集里：只有工作树能跑这一条');
  }
  for (const name of ['before-360', 'before-390', 'after-360', 'after-390']) {
    const r = JSON.parse(readFileSync(path.join(ROOT, `docs/evidence/receipt-4476/${name}.json`), 'utf8'));
    const s = sourceOf(r);
    if (r.source == null) {
      assert.equal(s.state, 'absent');
    } else {
      // 以后重拍会带上真值；那时它必须自洽，而不能是个手写的「干净」。
      assert.equal(s.state, 'recorded');
      assert.equal(s.pinned, r.source.dirty === false && r.source.head != null);
    }
  }
});
