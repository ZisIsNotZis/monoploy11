# 锦绘时代：在掷骰前显示当前倍率

完整模式的 `锦绘时代` 原来只说「每 10 天换季，名所街区和商店折扣一起变化」，没有告诉玩家当前适用的倍率。同一条实玩路线中，第 11 天的换季把常规租金从 19,200 提到 22,080，差额 2,880 在掷骰前不可见。

选图说明现在列出换季日和结算口径。棋盘状态栏在掷骰前和方向岔路选择时显示当前常规租金、买卡倍率和下次换季日。显示与结算复用同一份倍率表，原始倍率、骰子、路线和实际结算不变；商业中心转盘等特殊租金不包括在这条说明里。本次没有给普通地产增加岔路预报价。

## 实玩证据

两次均走普通首页 `/`，种子 41、孙小美为真人席、其余三席为普通 AI，1120×840 触摸。脚本设置首页选项，未注入位置、骰子、金钱、地产或地图状态；路线包含第 3 天离开银行以及第 4 天两次正常买地。

| 检查 | 改动前 | 改动后 |
|---|---|---|
| 首页选图 | [无倍率说明](baseline/01-menu.png) | [换季日和结算口径](changed/01-menu.png) |
| 第 11 天掷骰前 | [状态栏无倍率](baseline/02-before-roll.png) | [常规租金 ×1.15 · 买卡 ×0.9 · 第 21 天换季](changed/02-before-roll.png) |
| 第 11 天方向岔路 | [状态栏无倍率](baseline/03-fork.png) | [同一档倍率仍可见](changed/03-fork.png) |
| 从岔路 `24,8` 到落点 `23,5` | [实付 22,080](baseline/04-paid.png) | [同一路线实付 22,080](changed/04-paid.png) |

[改动前](baseline/browser.json)和[改动后](changed/browser.json)的原始浏览器记录包含触摸点、可见性检查和游戏日志。引擎复跑确认两版现金均为 **70,000 → 47,920**；在同一局面仅移除 Season 机制，租金为 **19,200**（[结果](exact-charge.json)）。[原始定向测试](tests.txt)为 **13/13**，覆盖地图开局、封路、狂欢节预测和换季边界。

这些证据来自集成前的 Season 单改动复跑。`3904fcd` 是已接受的本地狂欢节基线，是原始归档的对照版本；重跑使用同一游戏逻辑的[公开狂欢节版](https://github.com/ZisIsNotZis/monoploy11/tree/042dc624454972d737dd7eeaa18ed2bd4d906b6f)。

## 复跑

从包含本目录的集成检出根执行。需要近期版本的 Node.js（具有全局 `WebSocket` 及下列测试参数）、Python 3 和 Chromium/Chrome。下面的 `mktemp` 目录只存本次输出和基线 worktree；归档中的证据不会被覆盖。

```sh
repo="$PWD"
evidence="$repo/docs/evidence/season-rates"
mkdir -p .tmp
scratch=$(mktemp -d "$PWD/.tmp/season-review.XXXXXX")
git worktree add --detach "$scratch/baseline" 042dc624454972d737dd7eeaa18ed2bd4d906b6f

node "$evidence/replay.mjs" "$scratch/baseline" "$scratch/before" baseline
node "$evidence/replay.mjs" "$repo" "$scratch/after" season
node "$evidence/charge-compare.mjs" "$scratch/baseline" "$repo"
node --test-isolation=none --test test/maps.test.js test/map-closure-days.test.js test/festival-preview.test.js test/season-rates.test.js

# 检查 "$scratch/before" 和 "$scratch/after" 后清理。
git worktree remove "$scratch/baseline"
rm -r -- "$scratch"
```

`baseline` 模式断言没有 Season 状态条；`season` 模式断言首页说明、掷骰前和岔路中的倍率都存在且可见。两种模式都断言第 11 天落点及实付金额。如默认 Chrome 无法启动，可通过 `CHROME=/path/to/chromium` 选可执行文件。原环境的多进程启动和挂载盘上的 profile 均出现过问题；原始截图使用 Linux 原生 `/tmp` 上的 profile，并在受限宿主上从本地启动脚本给 Chrome 追加了 `--renderer-process-limit=1 --no-zygote --single-process`。复跑断言不依赖启动脚本；不同浏览器、字体和截图时机可能产生像素差异。

这次没验证窄屏可读性、实际购买卡片或真人是否改变路线；触摸证据只说明在这个视口上，规则在作出选择前可见。
