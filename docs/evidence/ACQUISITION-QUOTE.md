# 收购报价复验

从普通首页选择「机会买家」开局。第三天用收购卡，在地图点「灯火街茶铺」查看报价，然后取消。再次用卡，从列表选择同一家店并确认。

- 桌面点击（1440×900）和手机触屏（360×640）打开同一份报价。成交价 10,000，预估每局租金 1,278，两项分开显示。取消和确认按钮均可在当前视口内直接操作。
- 报价及取消均保留原现金、店主、手牌和公开日志。确认后买家现金从 37,000 降到 27,000，店主从 38,000 升到 48,000，转移一家店，消耗一张收购卡。两种输入方式的公开日志一致。

在仓库根目录运行 `node --test test/takeover-copy.test.js test/takeover-units.test.js` 可复核报价显示和结算。六项通过。

安装 Playwright 和 Chromium 后，通过本地静态服务打开仓库根目录。用以下命令重放上述操作，输出截图和 JSON 日志。输出目录需要尚未创建。

```sh
node support/acquisition-replay/replay.cjs http://127.0.0.1:8000 /tmp/acquisition-quote
```

脚本默认使用 Playwright 安装的 Chromium，也可用 `CHROME` 指定 Chromium 可执行文件。
