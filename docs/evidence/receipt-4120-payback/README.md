# 免费翻修：没有成本，不判回本

初版 `02cde03` 把免费翻修的回本门槛设成 1 元：没人来时显示「账面回本没兑现」，只要收到租金又会被计为「回本」。结算现在把免费翻修单独计数，逐笔报到访和实收；只有付费加盖进入回本统计。同一家店仍按升级时间切段，所列实收是这段收到的租金，不是归因给升级的增量。

## 从普通首页复验

本地 Chromium 360×640 CSS 像素（DPR 2）：打开 `/`，保留默认种子 1 与「争街」，选「街角店主」开局。第 1 天用翻修卡升晨光街小店；第 2 天在岔路选「向下」，其余岔路选第一项，跳过买地和补给；第 12 天花 10,000 加盖月色街茶铺。第 16 天正常收摊后打开「升级后的租金与付费回本」。

40 次触控，无浏览器错误。两家店在各自升级后都没有到访：免费行写「这一步没花钱；被踩 0 次，没收到租金」，付费行仍写「账面回本没兑现」，摘要为「付费 1 步，0 步回本；免费翻修 1 步」。脚本只滚动以让控件可触和截图可读，不注入游戏状态。

[展开后的结算截图](03-payback.png) · [触控、设置和读数记录](payback.json)

在检出根目录运行（Node 22+、Python 3、Chrome/Chromium）：

```sh
mkdir -p .tmp
TMPDIR="$PWD/.tmp" node support/payback-touch.mjs . .tmp/payback-check
cmp .tmp/payback-check/payback.json docs/evidence/receipt-4120-payback/payback.json
```

浏览器未能自动启动时可用 `CHROME=/path/to/chrome` 指定可工作的 Chromium 或 Chrome headless shell。脚本只接收检出根与输出目录，`payback.json` 中的 40 次触控、设置、结算文字和最终表格应与此处保存的逐字相同。

## 行为测试

37 项回本相关测试通过，涵盖免费翻修没有到访、撞上停业、收到租金，以及与付费步骤同时存在的情况。额外检查的 `test/slice-card-line.test.js` 有一项既有失败（旺季卡面断言要求金额上限，实际提示点开比租金）；在 `02cde03` 单独重现，未在本次修改。

```sh
node --test --test-concurrency=2 \
  test/{step-payback,slice-zero-rent,slice-actual-payback,build-forward-k,slice-build-payback}.test.js
```

以上命令的花括号展开需要 Bash/Zsh。之前已验收的三个游玩路线不重跑。
