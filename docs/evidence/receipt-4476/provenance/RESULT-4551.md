# #4551 · 回执现在会说出自己是哪棵树拍的

**已实施、已推。** 从 `0417eca` 起全部是 fast-forward，未 force。代码在两次提交里，
其余都是本文件自己的文档修订（历次 `ls-remote` 读值见第九节）：
`c4d6cbf`（工具 + 守卫）、`23e4c3a`（交付清单 + 守卫不依赖回执）、`9f032a9`（README 与存档）。
（`b52573f`→`ce62302`→`0417eca` 是上一片 #4536 的三步。）

**这份文件不声称自己是远端 HEAD**：每改一次这段话就会多一个提交，
「HEAD = 某个写死在本文件里的哈希」永远会过期。要当前 HEAD 就读
`git ls-remote origin refs/heads/master`，见第九节的原文。

注：下面第五节那次「干净导出」跑在 `9f032a9` 上，那个提交**不含本文件**；本文件只是把它写下来，
没有改任何量具或读数。

## 一、改了什么

`support/receipt-4476/logwindow.mjs` 在**起浏览器之前**调一次新的
`support/receipt-4476/source.mjs:treeSource(root)`，把 `receipt.source` 写进回执。
放的位置有讲究：读的是**拍下这批字节之前**的那一刻，不是拍完再去看。

| 字段 | 意思 |
| --- | --- |
| `kind` | `worktree-root` / `subdir-of-checkout` / `copy-inside-checkout` / `not-a-checkout` / `git-unavailable` |
| `head` / `branch` / `detached` | 拍摄时的提交与分支 |
| `dirty` / `dirty_count` / `dirty_paths` | 未提交改动，最多列 20 条；`null` = 无法判断（**不是**干净） |
| `product_tracked` | 三个产品文件在**当前位置**是否被 git 跟踪 |
| `pinned_by_head` | 唯一能当布尔门用的字段：`true` 才表示 `product` 三行就是该提交的字节 |
| `summary` | 一句话 |

**为什么 `dirty` 一个字段不够**：`after-*` 事故的拍摄目录 `.tmp/4476-logwindow` 是放在仓库里的一份
**拷贝**。从那里跑 `git rev-parse HEAD` 会拿到外层检出的提交 —— 那就是一个**新的假答案**：
`head` 写着 `b52573f`，字节却不是。所以 `treeSource` 用 `git ls-files` 看这三个产品文件在当前位置
是否被跟踪，没被跟踪 ⇒ `kind: copy-inside-checkout`、`pinned_by_head: false`。
测试把「从拷贝里跑 `git rev-parse HEAD` 确实等于外层 HEAD」这一句钉成了断言 —— 否则
「拷贝要特殊处理」看起来像多此一举。

## 二、红臂是真跑出来的，不是手写的

同一棵树、同一条路线（`receipt-4423/route-take-8.json`，`take` / seed 8，68 次点击），
在 `23e4c3a` 上先后跑两次，唯一差别是在 `styles.css` 末尾加了一行注释：

| | `product['styles.css']` | `dirty` | `pinned_by_head` | `summary` |
| --- | --- | --- | --- | --- |
| 干净 | `ac49ff00d97dbd16` | `false` | **`true`** | 检出根 `23e4c3a` 干净 |
| 脏 | `0ef10c9f14530c4c` | `true` | **`false`** | 检出根 `23e4c3a` 脏：1 个未提交改动；这份字节不是该提交的字节 |

两跑的 `frames` / `route` / `taps` / `errors` **逐字段相同**（68 按 / 32 帧 / 0 报错）——
新字段没有动任何读数。存档：[`../source-red-arm.json`](../source-red-arm.json)
（只留 `source` 与 `product`；那两次跑的 64 KB 完整帧读数**不入库**，本片收尾时已随临时目录删除 ——
要帧级数字就按第六节重跑一次，别去找一个不存在的存档）。

**这两跑没有帧级证据归档，所以它们只能证明 `source` 字段的行为，不能当作产品读数的复核。**
拿这两份 64 KB 的 JSON 自己重跑一次就能得到同样的结论（第六节有命令）；不靠我的存档。

更早一次更脏的臂（`styles.css` + 三个未跟踪文件）也写了 `dirty_count: 4` 与四条路径，
说明未跟踪文件同样算脏 —— 少一次 `git add` 不该被读成干净。

## 三、守卫

`test/receipt-source.test.js`，7 条，全部用**真的** git 夹具（不 mock）：

1. 干净检出根 ⇒ 记录 HEAD、`pinned_by_head: true`
2. 改一个产品字节 ⇒ 标脏、`pinned_by_head: false`、`dirty_paths` 里有它
3. 未跟踪新文件也算脏
4. 检出里的拷贝 ⇒ `copy-inside-checkout`、`false`，并先断言「从拷贝里 `rev-parse` 拿到外层 HEAD」
5. 不在 git 里 ⇒ `not-a-checkout`，`dirty: null`
6. 缺 `source` 块 ⇒ `absent`，**不是**「干净」
7. 在库的四份 #4476 回执仍然没有 `source` 块（有的话必须自洽，不能是手写的「干净」）

**变异验证**：把 `source.mjs` 里 `const dirty = lines == null ? null : lines.length > 0` 换成恒 `false`，
第 2、3 条立刻真红（`4 pass / 2 fail`），其余仍绿。改回来即复原。

**夹具的一个坑**：本机 `TMPDIR` 在仓库自己的 `.tmp/praxis2/…` 里，用 `os.tmpdir()` 建
「不在 git 里」的夹具，实际落在检出内部 —— 那条用例会变成在测别的东西。改用 `/tmp`，
并且先断言「这个目录真在仓库外」，否则那条测不到它要测的东西。

## 四、交付面（只加一行，没扩大）

`test/*.test.js` 随清单走，而新测试要 import `source.mjs` ⇒ 不在清单里的话，
干净检出上会 MODULE_NOT_FOUND。所以 `DELIVERY.txt` 里加了一条
`tool support/receipt-4476/source.mjs`。它只依赖 node 自带的三个模块。

**回执本身与 `receipt-4476/README.md` 仍然不在交付清单里** —— 本片没有借此扩大交付面，
只让量具的自检在新检出里可跑。四份 JSON 一个字节没动。

`python3 -B support/full-game/check-delivery.py`：改前改后都是 **25 problems**，`diff` 为空
（既有问题：`market-ledger.js` 与锁不符、三个 src 文件未登记等，与本片无关）。

## 五、从干净导出跑一遍（收件人路径）

```bash
git archive 9f032a9 | tar -x -C /tmp/clean4551final
cd /tmp/clean4551final && node --test --test-concurrency=1 test/receipt-source.test.js
```

`no .git` 的导出里 7 条全绿，第 7 条**明说 skip**（回执不在交付集里，只有工作树能跑那一条）。

再直接用**推上去的那棵树**的字节验一次（不是本机工作树）：

```bash
git archive origin/master | tar -x -C /tmp/remote4551
cd /tmp/remote4551 && node --test --test-concurrency=1 test/receipt-source.test.js
```

7 条全绿；在同一份字节上调 `treeSource('.')` 得 `not-a-checkout` / `pinned_by_head: false` ——
没有 `.git` 时它**不编造**一个提交，这正是这个字段该有的行为。
（一次 `git clone --depth 1` 在本机 300 秒内没拉完（early EOF），所以用的是 `git archive` 的同样字节；
这不是「克隆通过」的证明。）

## 六、套件读数

串行全套 `node --test --test-concurrency=1 'test/*.test.js'`：

| 树 | tests | pass | fail |
| --- | --- | --- | --- |
| `0417eca`（基线） | 771 | 757 | **14** |
| 本片末态 | 778 | 764 | **14** |

14 个失败名 `diff` 为空（含 `delivery-links` 的「README 链接闭包」、8001 端口两条、字节封印一条等），
都是既有失败。多出的 7 条全绿。

相关守卫单跑（`receipt-provenance` / `receipt-slim` / `log-window-neighbour` / `delivery-readme` /
`delivery-links` / `receipt-source` / `receipt-no-host-paths` / `receipt-product-binding`）：
32 条 31 绿 1 红，红的仍是 `delivery-links` 既有那条。

## 七、边界（照旧没碰）

日志 120 行窗口与 400 行上限、`test/log-window-neighbour.test.js`、用户那一帧（19,200→14,200）、
宽屏与真人读屏 —— 一个字节没动。四份回执没重拍。

## 八、索引 pin（parent 要我核的）

- 父仓 `HEAD` 的 gitlink 与 index gitlink 都已是 `0417eca8c6…` —— 这一半做了。
- **但 `PROJECTS.md` 第 44 行的可见标签仍是 `[b52573f]`，链接目标却是 `tree/0417eca…`**：
  同一格两个提交缩写。读者从表里读到 `b52573f`，点进去是 `0417eca`。
- 且该行是未提交修改（父仓 `M monoploy11`）。建议把标签改成 `0417eca` 并提交。

## 九、推前推后 `ls-remote` 原文

- 推前：`0417eca8c6121822bfc952a80b2aa583b9ff7559	refs/heads/master`
- 第一次推后：`9f032a9c423c821cdc40770bf82b581f1e5f50fc	refs/heads/master`
- 第二次推后：`4b4cc8738c7054e238ec8c137b571d26309cd536	refs/heads/master`
- 第三次推前 `4b4cc87…`，推后：`9ddb67c17c1b0f548beb961ac45fa39c9e92b3e5	refs/heads/master`
- 第四次推后：`077e296b88d05e4e151bb92f378264515d0e11f3	refs/heads/master`
- 第五次推后：`950a15ae7a45e6348d26a207c118289a5af2f2c8	refs/heads/master`

以上是**当时读到的值**，每改一次这份文件就会再多一个文档提交；当前值自己跑
`git ls-remote origin refs/heads/master` 读，别信这里写的任何一个。

## 十、留下的

- **建议但未实施**：`logwindow.mjs` 只在 `logwindow` 这个入口写 `source`。兄弟探针
  （`gapframe-shots.mjs` / `badgefit.mjs` / `marker.mjs`）只往 stdout 打 FP，不写回执文件 —— 它们没有
  「回执」这个对象，所以本片没动。要统一的话得先决定它们要不要产出回执文件。
- 宽屏 / 真人读屏、以及「差额行常驻」仍需单独立项。
