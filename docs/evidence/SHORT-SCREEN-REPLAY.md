# 短屏整局与准确收摊：复跑说明

这一版从公开提交 `49fbd5011b6127eea932ff527ef3e0e87be06f2d` 的归档建立。先逐一用 Git tree 的 SHA-1 校验归档里的全部 645 个 blob，再只提取静态运行文件；公版与候选各有一套独立目录。验收只通过普通静态页面进入，不使用仓库服务、游戏调试接口或辅助 HTTP 路由。

## 玩家现在得到什么

在 360×640 的 Chromium 触屏环境里，同一个 Seed 2 / 穿街高手 / 默认争街 / 营业关闭的路线：

| 走法 | 岔路输入 | 公版对手标题合计 | 候选对手标题合计 | 终局总资产 |
| --- | --- | ---: | ---: | --- |
| D16 向上 | 地图箭头 | 46.136 s | 20.911 s | 91,200 / 91,000 / 58,800 |
| D16 向上 | 文字路线 | 46.136 s | 20.809 s | 91,200 / 91,000 / 58,800 |
| D16 改向右 | 文字路线 | 46.212 s | 20.933 s | 91,000 / 75,200 / 74,800 |

每次都是新浏览器上下文，开局后 58 项选择由真实触摸完成。三组候选的 32/32 段对手标题都更短，15/15 岔口至少两条路可同屏读完，36/36 条路线和地图箭头可命中；文字选路的 15 次触摸无滑动。开局按钮和定步 6 的卡片仍可能要向下滑，这些辅助步骤没有被计入「岔路直接选路」的结论。

等待数字是页面 DOM 里带布局盒的「正在行动」标题首末时间差，每 50 ms 采样；它不是整局用时，也不能单独证明动画更舒服。

## 结算改了什么

旧代码把最晚一次「站上第一」的日期与终点混在一起：主线在第 11 天日终落后 30,600，第 12 天重回第一，D12 至 D16 的日终差额都是 0，但旧屏写成「第 16 天又回到过第一」。现在只按逐日日终资产陈述：

- 主线：第 3 天落到第 2 名（落后 7,000）；第 12 天重回第一（独自领先）；第 16 天日终独自领先。
- 备选：前 57 项对局输入不变，D16 最后一次触摸从「向上」改为「向右」。当场向机会买家实付 16,000，收摊落后 15,800；屏幕说清第 12 天曾独自领先、第 16 天又落到第 2 名。

并列写「追平／同分」，不冒充「独自领先」；破产日不拿出局后的零资产继续排名；缺日或非数字快照会明确降级，不补一个看起来合理的日期。换日期、反复反超、同分、破产等 44 项纯 Node 快照测试在 `support/settlement-replay/rank-trail.test.mjs` 与原版三份名次／差距测试中通过。

破产日期在付款导致真实退场时保存。回归用例中 D2 正好付清、D3 零资产仍在场，D4 付不出才退场；清空旧日志后仍显示 D4。旧快照确认已退场而日期无法核实时，只显示「已出局」。复跑：`node --test support/settlement-replay/bankruptcy-day.test.mjs`。

备选不是另一套随机过程：公版两轮与候选两轮各自只差 D16 最后一次对局触摸，16 天的回合开始账逐字相同。

## 390×700 独立检查

同一候选、同一路线，390×700 用文字选路走完全局：15/15 标题可读、36/36 路线可读且命中、箭头 36/36、15 次选路零滑动、59 项触摸、0 个交还控制时的地图飘字。逐日公开页面文字、终局店主／资金／地产／资产与 360 主线相同，结算同样区分第 12 天反超和 D16 最终领先。

390×700 没有同一视口的公版计时，所以不报告这一档的等待降幅。这是 Chromium 触屏自动化；不是真机、人类试玩或其它起手／种子／营业模式的结论。

## 复跑

需要 Node 与 Playwright。脚本只读公开 DOM、发送真实触摸，不调用游戏答案函数、不写游戏状态。在候选仓库根目录运行以下命令。先在两个独立终端启动普通静态服务器：

```sh
python3 -m http.server 45414 --bind 127.0.0.1 --directory /path/to/public-tree
python3 -m http.server 45415 --bind 127.0.0.1 --directory /path/to/candidate-tree
```

参考环境：Node 24、Playwright 1.62.1、Chrome for Testing 157.0.8103.78，系统安装了中文字体。下面在第三个终端执行；若本机已经安装 Playwright 与对应 Chromium，可省略两个环境变量。先顺序跑，避免并发导致拖动尚未停稳或影响计时。

```sh
export PLAYWRIGHT_MODULE=/path/to/playwright
export CHROME=/path/to/chrome
B=http://127.0.0.1:45414
C=http://127.0.0.1:45415
node support/settlement-replay/replay.cjs "$B" run-base map
node support/settlement-replay/replay.cjs "$C" run-map map
node support/settlement-replay/replay.cjs "$C" run-text text
ROUTE=pay-d16 node support/settlement-replay/replay.cjs "$B" run-base-pay map
ROUTE=pay-d16 node support/settlement-replay/replay.cjs "$C" run-pay text
node support/settlement-replay/compare.cjs run-base/evidence.json run-map/evidence.json run-map.json
node support/settlement-replay/compare.cjs run-base/evidence.json run-text/evidence.json run-text.json
node support/settlement-replay/compare.cjs run-base-pay/evidence.json run-pay/evidence.json run-pay.json
VIEWPORT_W=390 VIEWPORT_H=700 node support/settlement-replay/replay.cjs "$C" run-390 text
node --test support/settlement-replay/rank-trail.test.mjs test/gap-turn.test.js test/gap-day-cause.test.js test/gap-window.test.js
```

`compare.cjs` 会检查相同视口、同一路线、每轮 59 次触摸、16 天页面账、店铺归属、总资产与名次表、逐日日终差额和路线文字；公版对自身会在「D12 才是回第一日、D16 不得冒称」处按预期失败。这里用候选的文字路线重跑 `ROUTE=pay-d16`，公版仍用地图箭头，以避开公版文字路线在短屏的可读性限制。运行目录应新建，不要覆盖原始证据。
