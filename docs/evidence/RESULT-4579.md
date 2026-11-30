# RESULT-4579：对照入口（8001）整页 JS 不执行 —— 一个被归档成「与本片无关」的产品缺陷

基线：`origin/master` = `04f1c6be81b86f7d549b22492f89da8221695304`（本机 `ls-remote` 原文，见第六节）。
所有读数都在**这棵树**上、用仓库自己的入口与量具取的；没有联网 clone，没有改产品字节
（本次只改 `support/serve-variant.py` 的白名单两行与四个测试文件，见第五节）。

---

## 一、被推翻的那条归档，以及错在哪

`docs/evidence/receipt-4476/README.md` 当时写：

> 14 个失败名在两侧逐字相同（`diff` 为空）…… 那 14 条是本片之前就存在的
> （包括 `8001` 端口、文档链接闭包、字节封印等**与本片无关**的项）。

**「不是本片引入」成立；「不重要」不成立。** 这两件事之间没有推理关系 —— 这就是错因，
已在该文件里**就地改正**（原文划掉、写错因、写新读数，不静默替换）。

那 14 条里的 `not ok 526`（白名单与真实 import 图）是产品缺陷：

| 事实 | 读数 |
| --- | --- |
| `src/main.js` 静态 import | `./engine/operate.js` |
| `src/ui/render.js` 静态 import | `../engine/festival-preview.js`（以及 `operate.js`） |
| `SERVABLE_MODULES` 里这两个名字 | **两条都没有**（白名单最后一次改是 `12e9016`，11-27） |
| 8001 根路径实测 | 这两个模块 **404**，服务端日志两行，浏览器确实请求过 |
| 后果 | **整页 JS 不执行**：6736 B 静态 HTML、JS 建的 `.setup-player` 行 **0**；8000 是 19841 B / **4** 行 |
| 越过白名单的提交 | `042dc62`（11-30，festival-preview）与 #3468 的 operate 线 |

也就是说：这份回执记的「没新增红」是真的，「那 14 条都不重要」是假的，
而其中一条让**对照臂的入口根本跑不起来** —— 那不是「一个测试红了」，
是「候选 vs 原版」的浏览器对照不成立。

**8001 是对照臂的入口**（`docs/6_SLICE.md:353` 起那一节）。它死了，主证据就少一条腿。

---

## 二、修法（两行）

```diff
     '/src/engine/insight.js',
+    '/src/engine/festival-preview.js',
+    '/src/engine/operate.js',
     '/src/engine/map-runtime.js',
```

三路读数由**入库的量具** `support/compare-entry-render.mjs` 取（`--dump-dom`，判据是
`class="setup-player"` 行数 —— 那几行是 `src/main.js` 执行后建的，静态 HTML 里一次都不出现，
量具开跑前先验这一条）：

```bash
CHROME=<headless-shell> node support/compare-entry-render.mjs <tree> /
SERVER=serve.py CHROME=<headless-shell> node support/compare-entry-render.mjs <tree> /   # 量 8000
```

| 入口 | 树 | DOM | `.setup-player` | 服务端 404 |
| --- | --- | --- | --- | --- |
| 8000 `serve.py`（生产入口） | `04f1c6b` | 19841 B | **4** | 0 |
| 8001 `serve-variant.py`（对照入口） | `04f1c6b`（未修） | 6736 B | **0** | **2**（`operate.js`、`festival-preview.js`） |
| 8001 `serve-variant.py`（修后） | 本片 | 19841 B | **4** | 0 |

修后 8001 与 8000 **逐字节同形**（19,841 B / 4 setup 行 / 3 个起手选项）。
这条量具在 `04f1c6b` 上 **退出码 1**（`setup-players=0` + 两条 404 原文），
在本片与 8000 上 **退出码 0**；它只证「JS 起来了」，不证能开一局（页尾自己写着这句）。

仓库自带的入口冒烟 `python3 -B support/compare-entry-smoke.py`（它的判据是「顺着页面
真实引用递归、少一个文件就红」）：

| 树 | 结果 |
| --- | --- |
| `04f1c6b` | `SMOKE: FAIL` —— `/src/engine/operate.js = 404`（被 `/src/main.js` 引用）、`/src/engine/festival-preview.js = 404`（被 `/src/ui/render.js` 引用） |
| 本片 | `SMOKE: PASS`，取到 35 个资源 |

---

## 三、加的那条牙：线级判据（并且它自己也能红）

守卫现在有三层，各咬不同的坏事：

| 判据 | 咬的是 | 单独能否变红 |
| --- | --- | --- |
| ① `SERVABLE_MODULES` == 真实 import 图（逐条） | 名单少一条（页面缺文件）/ 多一条（多的下载面） | 能（移除两行白名单即红并点名） |
| ② **线级**：import 图里每个 `/src/` 模块 GET 200 且**字节就是盘上那份** | 名单与响应分叉（白名单对了、发给页面的还是别人的字节） | **能，且只有它能**（见下方变异 3） |
| ③ 入口从 `index.html` 的 `<script type=module src>` 读出来，不手抄 | 入口被换掉而旧入口还在爬（图 == 名单照样绿） | 能（变异 4 对照：旧写法全绿、新写法红） |

为什么①不够：①只保证**两份文字**相等；页面缺文件是 HTTP 层的事。②把「页面能不能跑起来」
变成判据：少一个文件、发错一份字节，都红并指名。

### 变异实测（每一条都是真跑，不是推断）

| 变异 | ①名单 | ②线级 | 说明 |
| --- | --- | --- | --- |
| 白名单砍回原样（无两行） | **红**（点名两个模块） | **红**（`… -> 404`） | 本片修的那条 |
| 名单不动，resolver 单独拒 `operate.js` | 绿 | **红**（`/src/engine/operate.js -> 404`） | **只有②能抓**：文字相等而线上是 404 |
| `index.html` 的入口换成 `rent-gap.js`，入口写死成 `/src/main.js`（旧写法） | 绿 | 绿 | 旧写法**瞎**：图还从旧入口爬 |
| 同上，入口从 `index.html` 读（新写法） | **红**（点名"登记了但没有 import 会取"） | — | 新写法抓住入口替换 |

### 这条牙**守不住**什么（必须写下来）

- 它证明「取得到的字节 == 盘上那份」，**不证明浏览器真的执行成功**。运行时错误（顶层抛异常）
  仍要靠浏览器探针或 `logwindow` 一类的真实入口检查。本次的浏览器读数在第二节，不在测试里。
- 它只覆盖 `index.html` 的 module 入口与对照页注入脚本这两张图。若将来出现第二个入口
  （例如某个实验页自带 `<script type=module>` 指向别的根模块），**不会自动纳入**。
- 把服务面真改回「`src/` 下全发」（`is_servable` 加前缀 **且** `allowed_paths` 真的把
  `src/` 下所有文件都放进去 —— 只改前者是空操作，实测全套 14/14 绿，那是**量具差点假绿**的
  一次现场）⇒ 同一文件里 `将来才出现的文件也发放`、`调试会话与模拟器也取不到`、
  `落盘目标：不在白名单 / 目录 / 仓外一律 None` **三条红**。前缀回归由 #3320 那几条守，
  不是②。

---

## 四、`5165` 那三个数：已失去分辨力，已按「常数过期」处理

`not ok 86 / 136 / 757` 三处原先都断言 `index.html` 长度 **5165**（#3344 时的值），
指纹 `b09ba9e3…`。实测现在是 **6721 B / `a4852928b5942d9a`**，三处都红在 `6721 !== 5165`。

它们红在**常数**，不是红在「路由退了」。旧注释写着「产品改了就更新它们」——那是靠人记得去改；
没更新的时候，这三个数只能说「有人动过首页」，说不出是**哪一边**动了。**这就是判据过期，
不能再用它来判「改了原版还是路由退了」。**

处理方式（不是把 5165 改成 6721 —— 那只是把下一次过期推迟）：

- 断言改成**与盘上那份 `index.html` 比字节**（长度、sha16、`Buffer.equals`）；
  产品怎么改都不会再红，而「8001 根路径发错东西」照样红。
- **能红的证明**（两条都真跑）：
  - 产品在 `index.html` 末尾加一行注释 ⇒ 三个文件 **51/51 绿**（不再被产品改动误伤）；
  - `ALIASES['/'] = '/.scratch/af-variant.html'`（把根路径接到对照页 = 这三个数本来要防的事）
    ⇒ `8001 根路径仍发原版首页`、`8001 根路径发原版，不是对照页`、`三个别名入口……` **三条红**。
- 同一轮把 `test/blocked-matrix-both.test.js` 里那个**从未被使用**的 `INDEX_FP` 常量留着不动
  （它没有任何断言引用它，改它只是无意义的字节变动）—— 但它是同一类残留，记在这里。

**没有做的**：没有把 `index.html` 的字节锁（`docs/evidence/slice-entry-3412.sha256`）
或 `check-delivery.py` 的 25 个既有问题一起收 —— 后者量的是另一件事（交付清单漂移），
本轮 `FAIL` 集合与基线 `diff` 为空（见第五节）。

---

## 五、本轮的树级读数

`node --test --test-concurrency=1 --test-reporter=tap 'test/*.test.js'`：

| 树 | tests | pass | fail |
| --- | --- | --- | --- |
| `04f1c6b`（未改） | 778 | 764 | **14** |
| 本片 | 779 | 769 | **10** |

- 新增 1 条（线级判据）；消失的 4 条：`not ok 526`（被本片修掉）、
  `not ok 86 / 136 / 757`（三个过期常数，改成了字节比较后变绿）。
- 其余 10 条失败名与基线**逐条相同**（`diff` 只剩上面这 4 行），没有新增红。
  这 10 条是：文档链接闭包（README 指向 14 个清单外文档）、字节封印、#759 文案一组、
  旺季/停业卡点名街道、陪看节奏、#741 字数、#3319 标题四种局面。**均未动。**
- `python3 -B support/full-game/check-delivery.py`：改前改后都是 **25 problems**，
  `FAIL` 集合 `diff` 为空。
- 复跑命令：

```bash
node --test --test-concurrency=1 'test/*.test.js'
node --test --test-concurrency=1 test/serve-variant-allowlist.test.js
python3 -B support/compare-entry-smoke.py
CHROME=... node support/compare-entry-render.mjs <tree> /    # 页面 JS 到底跑没跑（退出码 0/1/2）
```

---

## 六、推前推后 `ls-remote` 原文

```
# 推前
04f1c6be81b86f7d549b22492f89da8221695304	refs/heads/master
# push 输出
   04f1c6b..affb45d  affb45ded4dd2cee1705c3e11e31e489f19ef922 -> master
# 推后
affb45ded4dd2cee1705c3e11e31e489f19ef922	refs/heads/master
```

推的是显式 sha（`affb45d…:refs/heads/master`），不是本地 `master` 分支名 ——
本地 `master` 落后 86 个提交且带着未跟踪的草稿，按名字推会把别的东西一起带上。

---

## 七、同症状、另一个病因：从 DELIVERY.txt 建出来的树，两个入口都是白屏

把这次入库的量具 `support/compare-entry-render.mjs` 拿去跑**从 `DELIVERY.txt` 建出的树**
（`CLEAN_KEEP=1 python3 -B support/full-game/clean-checkout.py`）时，它出红 ——
与第二节同一形状（6,736 B / `setup-players=0` / 两个 404），**但病因不同**：

```
GET /src/engine/operate.js          404  -> not-in-tree（这棵树里没有这个文件）
GET /src/engine/festival-preview.js 404  -> not-in-tree
```

- 白名单已经登记了这两个名字（本次修的就是这一行），服务端也没拦 ——
  **是清单没把它们带过来**。`clean-checkout.py` 只拷 `DELIVERY.txt` 点名的文件，
  而 `src/engine/operate.js`、`src/engine/festival-preview.js`、`src/engine/rent-gap.js`
  三个**产品文件**在清单里一条都没有（`check-delivery.py` 的 25 个问题里这三条正是
  `shipped but not in DELIVERY.txt`）。
- 后果是**两个入口都白屏**：8000（生产）与 8001（对照）在同一棵树上都是 6,736 B / 0 行。
  也就是说从清单重建出的交付物**开不了局**，不只是对照臂 —— `node --test` 也是
  `ERR_MODULE_NOT_FOUND: flow.js imported from … /src/engine/operate.js`。
- 它与本片的修法**不是同一件事**：本片修的是「文件在、服务端不发」；这一条是「服务端肯发、
  但这棵树里没有」。量具现在把两种病因分开打印（`blocked` vs `not-in-tree`），
  因为我第一版对两者都写「白名单与 import 图不一致」——**那正是这个仓反复在说的病：
  一个红项指错方向，下一个人的修法就会修错地方。**
- **为什么本轮不修**：修它要把三行 `lock` 写进 `DELIVERY.txt`，而 `lock` 行的语义是
  「sha256 在当前锁（`slice-entry-3412.sha256`）里钉死」，那个锁只有 36 个文件、不含这三个。
  于是「登记」与「封印」被同一条规则绑在一起，绕开只有两条路（改锁的语义，或改锁文件），
  都是**动已发布字节封印**的决定，不该由我在一个补白名单的提交里顺手做。
  这里只把它量出来、写下来，留在开放项；判据（量具）已经入库，下一个人一跑就能看见。

## 八、没做完 / 不能粉饰

1. **19,200→14,200 那一帧仍未复现。** 机制已定位（`economy.js` 的
   `fromCash = Math.min(from.cash, amount)`：付租方现金不足时实付被截断；`payback.js:14`
   写着「付租方现金不够时两者不等」），但那一局的种子/起手**在 `docs/evidence/play-4355/`
   里没有记录**（原文写「没有固定种子」）⇒ 输入无法定位。仍然只用 `take` seed 8 的
   同机制样本（19,200→12,800）并注明**不是同一笔**。**没有为了收口去伪造一个种子。**
2. **并行撞车未复现，也未证伪。** `freePort()` 是「绑定探测后立刻 close」，
   竞态窗口仍在。**不能写「已证实无撞车」。**
3. **整局体验与真机部署未收口**：本轮所有读数都是本机 HTTP + `chrome-headless-shell`。
4. **两条平局的 360 实拍**未补。

## 九、边界（本轮没碰）

日志 120/400 行上限、`test/log-window-neighbour.test.js`、宽屏与真人读屏 —— 均未改动。
`serve.py`（8000）与 `index.html` 的产品字节未动。
