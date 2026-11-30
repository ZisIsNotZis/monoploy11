# 扩建玩家 / 种子 16：最后一天仍在医院

在 360×640 CSS 像素（DPR 2）的 Chromium 触屏下，从 `/index.html?slice=1&style=grow&seed=16` 打开普通开局设置，选 **整条街** 后开局。页面默认「争街」，此路线不适用默认布局，也不等于真机验证。

实跑 63 个局内触控。第 14 天定步走 1 步后，第 15、16 天均显示「在医院 · 本局结束前不会再有你的回合」。标题可完整看见，掷骰键留在屏内并禁用，手牌都不可用。第 16 天明确显示「第 16 / 16 天」，未承诺不存在的可行动日期；随后正常收摊，没有运行时错误。

[设置](setup.png) · [第 15 天](custody-day15.png) · [第 16 天](custody-day16.png) · [结算](settlement.png) · [逐触控记录](custody.json)

从仓库根目录复跑（Node 22+、Python 3、Chrome/Chromium）：

```sh
node support/grow16-replay.mjs .tmp/grow16-check
```

如自动发现的浏览器启动失败，可用 `CHROME=/path/to/chrome` 指定可工作的 Chromium 或 Chrome headless shell。脚本在离线引擎中正常游玩生成路线，再按屏上日期、位置、提示、手牌和可选项逐一核对后触控；不会向浏览器注入游戏状态。
