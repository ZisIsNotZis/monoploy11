# 结算后选下一局

结算后可沿用本局规则，或启用／关闭开门营业实验。先返回普通设置页，保留角色和地权布局，种子加一。标准规则仍是默认；实验局可在自家店旁放弃本回合的移动，按原实验规则收营业现金。

## 复验

- 360×640 触屏打完标准首局后选择实验。新局第 1 天，按营业键前能看见 46,000 余额、实收 +900 的机会和不移动的代价。按下后回执显示 46,000 → 46,900，流水没有当天的玩家掷骰。
- 1440×900 鼠标从同一标准首局选择沿用，下一局没有营业动作。390×800 鼠标从整条街实验局切回标准，整条街地权保留，开局前没有自动掷骰。
- 68 项聚焦规则与表述的测试通过。原整局回放在未指定续局分支时仍可运行。这些是针对玩法的复验，玩家是否更想继续玩仍待首次试玩。

在仓库根目录起本地静态服务，安装 Playwright 与 Chromium 后执行。请用新的输出目录保存截图和账本。

```sh
python3 -m http.server 8000 --bind 127.0.0.1
# 在另一个终端
REPLAY_TO=operate node support/settlement-replay/replay.cjs http://127.0.0.1:8000 /tmp/next-game-touch map
REPLAY_TO=same VIEWPORT_W=1440 VIEWPORT_H=900 node support/settlement-replay/replay.cjs http://127.0.0.1:8000 /tmp/next-game-desktop map
```

可以用 `PLAYWRIGHT_MODULE` 和 `CHROME` 指定本机的 Playwright 模块和 Chromium 路径。

余额回执与续局选择的聚焦测试：

```sh
node --test test/cash-after-operate.test.js test/next-game-line.test.js
```
