// #4551：回执必须自己说清楚「我是从哪棵树拍的」。
//
// 由来：`after-360.json` / `after-390.json` 的 `product` 三行里有两行对不上 `b52573f`，
// 而当时没有任何字段能告诉读者那棵树是什么状态 —— 只有三个哈希，让下一个人自己去猜
// 「是笔误、是旧版、还是一份拷贝」。#4536 花了整整一片才判出「不同源、且无法复原是哪一版」。
// 这次事故的本质不是哈希错了，是**回执不知道自己是哪个版本拍的**。
//
// 所以每次拍摄先把这几件事写进回执，拍的时候就留痕，不靠事后推理：
//   kind            这棵树是检出根 / 检出的某个子目录 / 检出里的一份拷贝 / 根本不在 git 里
//   head            当时的提交；**拷贝与子目录情形下它属于外层检出，不代表这份字节**
//   branch          分支名；detached 时为 null
//   dirty           拍摄时是否有未提交改动（null = 无法判断，不是「干净」）
//   pinned_by_head  唯一能当布尔门用的字段：true 才表示「product 那三行就是该提交的字节」
//
// 「在哪棵树上跑」判断错了会直接骗人：`.tmp/4476-logwindow` 是放在仓库里的一份**拷贝**，
// 从里面跑 `git rev-parse HEAD` 会拿到外层检出的提交 —— 那正是这次要防的假答案。
// 所以下面区分「是不是检出根」，并且用 `git ls-files` 看这三个产品文件在**当前位置**是否被跟踪，
// 跟踪了才敢说 HEAD 能钉住这份字节。
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

export const PRODUCT_FILES = ['src/ui/render.js', 'src/ui/slice.js', 'styles.css'];
const DIRTY_CAP = 20;

const run = (cwd, args) => {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=false', ...args],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (error) {
    if (error?.code === 'ENOENT') throw error;   // 没有 git：与「不是仓库」要分开说
    return null;                                  // 非零退出（不在仓库里 / 没有 HEAD 之类）
  }
};

// `git status --porcelain` 的路径相对 cwd；`../x` 是这棵树外面的改动，不该算进这份回执。
const statusLines = (root) => {
  const out = run(root, ['status', '--porcelain', '--untracked-files=normal']);
  if (out == null) return null;
  return out.split('\n').filter(Boolean).filter(line => !line.slice(3).startsWith('../'));
};

const blank = extra => ({
  head: null, branch: null, detached: null, dirty: null, dirty_count: null,
  dirty_paths: [], product_tracked: null, pinned_by_head: false,
  root_relative_to_toplevel: null, ...extra,
});

export function treeSource(rootArg) {
  const root = resolve(rootArg);

  let inside;
  try {
    inside = run(root, ['rev-parse', '--is-inside-work-tree']);
  } catch {
    return blank({ kind: 'git-unavailable',
      summary: '本机没有 git：无法记录这棵树对应哪个提交（只有 product 三行）。' });
  }
  if (inside?.trim() !== 'true') {
    return blank({ kind: 'not-a-checkout',
      summary: '不在 git 检出里：没有任何提交能钉住这份字节，只有 product 三行可用。' });
  }

  const toplevel = run(root, ['rev-parse', '--show-toplevel'])?.trim() ?? null;
  const prefix = run(root, ['rev-parse', '--show-prefix'])?.trim() ?? '';
  const head = run(root, ['rev-parse', 'HEAD'])?.trim() ?? null;
  const branch = run(root, ['symbolic-ref', '--short', '-q', 'HEAD'])?.trim() || null;
  const lines = statusLines(root);
  const dirty = lines == null ? null : lines.length > 0;
  const sameRoot = (() => {
    if (!toplevel) return false;
    try { return realpathSync(toplevel) === realpathSync(root); } catch { return false; }
  })();

  const tracked = {};
  for (const p of PRODUCT_FILES) {
    tracked[p] = (run(root, ['ls-files', '--error-unmatch', '--', p]) ?? '').trim().length > 0;
  }
  const untracked = PRODUCT_FILES.filter(p => !tracked[p]);
  const short = head ? head.slice(0, 7) : null;
  const where = sameRoot ? '检出根' : `「${prefix || '.'}」子目录`;
  const dirtyText = dirty == null ? '状态未知' : dirty ? `脏：${lines.length} 个未提交改动` : '干净';
  const base = {
    head, branch, detached: branch == null, dirty,
    dirty_count: dirty == null ? null : lines.length,
    dirty_paths: (lines ?? []).slice(0, DIRTY_CAP),
    product_tracked: tracked, root_relative_to_toplevel: prefix || '.',
  };

  // 三个产品文件在当前位置**都没有**被跟踪才可能是检出本身的产品目录；
  // 少一个被跟踪 ⇒ 这是检出里的一份拷贝/快照，外层 HEAD 说明不了它（after-* 两次事故就是这种）。
  if (untracked.length) {
    return {
      ...base,
      kind: 'copy-inside-checkout',
      summary: `不是检出根，而是「${prefix || '.'}」下的一份拷贝（未跟踪：${untracked.join('、')}）；` +
        `外层检出 ${short ?? '(无 HEAD)'} 不能用来钉这份字节。`,
      pinned_by_head: false,
    };
  }

  const pinned = dirty === false && head != null;
  return {
    ...base,
    kind: sameRoot ? 'worktree-root' : 'subdir-of-checkout',
    summary: `${where}${short ? ` ${short}` : ''}${branch ? ` (${branch})` : ''} ${dirtyText}` +
      (pinned ? '' : '；这份字节不是该提交的字节'),
    pinned_by_head: pinned,
  };
}

// 读回执里的来源。**没有 `source` 块 = 没记录**，不等于「干净」——
// 四份 receipt-4476 JSON 都早于这个字段，如实报 absent 才对。
export function sourceOf(receipt) {
  const s = receipt?.source;
  if (!s) return { state: 'absent', kind: null, head: null, dirty: null, pinned: false };
  return { state: 'recorded', kind: s.kind ?? null, head: s.head ?? null,
    dirty: s.dirty ?? null, pinned: s.pinned_by_head === true };
}
