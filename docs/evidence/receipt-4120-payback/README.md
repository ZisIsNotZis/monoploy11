# 升级结算：到访、实收与回本分开看

初版 `02cde03` 把免费翻修的回本门槛设成 1 元：没人来时显示「账面回本没兑现」，只要收到租金又会被计为「回本」。结算现在把免费翻修单独计数，逐笔报到访和实收；只有付费加盖进入回本统计。同一家店仍按升级时间切段，所列实收是这段收到的租金，不是归因给升级的增量。

付费行分别报被踩次数、收到租金的次数和合计。两次到访都遇上停业时，显示「被踩 2 次（其中 2 次撞上停业）；收到租金 0 次，共 0」。部分付款只计实际收到的金额；只要金额大于 0 就算收到一次。停业看日志标记，不把对手没钱付导致的 0 元也说成停业。

## 从普通首页复验

本地 Chromium 360×640 CSS 像素（DPR 2）：打开 `/`，保留默认种子 1 与「争街」，选「街角店主」开局。第 1 天用翻修卡升晨光街小店；第 2 天在岔路选「向下」，其余岔路选第一项，跳过买地和补给；第 12 天花 10,000 加盖月色街茶铺。第 16 天正常收摊后打开「升级后的租金与付费回本」。

40 次触控，无浏览器错误。两家店在各自升级后都没有到访：免费行写「这一步没花钱；被踩 0 次，没收到租金」，付费行写「被踩 0 次；收到租金 0 次，共 0 — 账面回本没兑现」，摘要为「付费 1 步，0 步回本；免费翻修 1 步」。脚本只滚动以让控件可触和截图可读，不注入游戏状态。

[展开后的结算截图](03-payback.png) · [触控、设置和读数记录](payback.json)

在检出根目录运行（Node 22+、Python 3、Chrome/Chromium）：

```sh
mkdir -p .tmp
TMPDIR="$PWD/.tmp" node support/payback-touch.mjs . .tmp/payback-check &&
  node support/payback-compare.mjs docs/evidence/receipt-4120-payback/payback.json .tmp/payback-check/payback.json
```

浏览器未能自动启动时可用 `CHROME=/path/to/chrome` 指定可工作的 Chromium 或 Chrome headless shell。复跑会写出原始 `payback.json`。比较器核对 40 次触控的顺序、所选控件及其文字，以及开局设置、升级选择、结算和展开后的表格。坐标差只报告，不判失败：例如旧版的两次独立复跑，第一下触控的纵坐标相差 2 CSS 像素，所选控件和结算完全相同。浏览器报错、少走步骤或结算变化仍判失败。

## 行为测试

回本测试覆盖免费翻修、付费回本，以及付费后两次停业和「停业 / 部分付款 / 没钱付」混合到访。40 次触控的普通首页路线中两店均无到访；停业场景由合成日志驱动真实结算渲染验证，不计作该路线的实玩场景。
独立复跑记录 [reviewed.json](reviewed.json) 来自历史候选版 `4c7c60a`，与归档校验和一致。它和 [payback.json](payback.json) 的 40 次触控只在第一次点击的纵坐标相差 2 个 CSS 像素。默认测试直接比较这两份记录，未重新录制。

```sh
mkdir -p .tmp
TMPDIR="$PWD/.tmp" node --test --test-concurrency=2 \
  test/{step-payback,slice-zero-rent,slice-actual-payback,build-forward-k,slice-build-payback}.test.js \
  test/payback-compare.test.mjs
```

以上命令的花括号展开需要 Bash/Zsh。之前已验收的三个游玩路线不重跑。
