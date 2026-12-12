# 砺算 · 开源量化研究台

吴宏远 · 开源量化实践

**结项材料** · [结项报告](砺算-结项报告.md) · [3 分钟答辩稿](砺算-答辩稿.md)

[三分钟复跑](https://hongyuan321.github.io/lens-desk/showcase/quant-lab/#quick-review) · [项目设计总览](项目设计总览.md) · [两种时钟回放](发布时间与采集时间.md) · [三段非农复验](非农三年复验.md) · [研究路线](研究路线.md) · [评审复跑](评审复跑.md) · [答辩速查](答辩速查.md)

上一版「时序验算」检查某条规则有没有用到未来价格。砺算把审计推进到规则选择这一层：如果每隔一段时间重新排名候选，这些候选在开仓前真的选得出来吗？每折保留完整排名、选中编号、训练最后结算日和样本外净值，方便读者用同一份实验重算。

## 运行

网页可直接改变种子、费率、训练期数、测试期数和候选族。净值图上的阴影对应选中的测试折。手动选择复核可以检查时间边界、候选选择和冻结费用压力。实验判断由使用者填写，保存时关联当前实验摘要。

命令行与网页共用引擎。需要 Node.js 22 或更高版本，无需安装 npm 依赖。从仓库根目录运行，输出路径使用新文件。

```sh
node showcase/quant-lab/cli.cjs run --seed=42 --bps=25 --out=experiment.json
node showcase/quant-lab/cli.cjs verify experiment.json
node showcase/quant-lab/cli.cjs matrix --from=1 --count=16 --out=matrix.json
node --test showcase/quant-clock/engine.test.cjs showcase/quant-lab/study.test.cjs
```

`run` 还支持 `--train=42`、`--test=18`、`--family=all`。候选族可设为 `momentum` 或 `reversion`。`matrix` 按预先指定的连续种子逐个运行，最多 32 份。单实验 JSON 的 SHA-256 覆盖计算结果和输入参数，`verify` 同时逐项重算。人工笔记与复核记录附在实验结果旁，可以独立补充。

## 走步验证如何定义

行情为 [时序验算](../quant-clock/) 的确定性合成开盘价。候选由动量与反转两族组成，每族回看 1、3、5、8、12 期。每次选择用训练净收益降序、回撤升序、编号升序打破平局。

设首个样本外成交日为 (t)。训练最后一笔区间的退出价在 (t-2) 开盘产生，第一笔测试仓位使用 (t-1) 已知价格，在 (t) 开盘成交。排名函数只接收截至训练结算日的价格前缀。每折窗口向前滚动，完整测试折拼接到同一个现金账本，折间延续上一笔仓位，最后一个开盘按相同规则平仓。费用按成交金额计入。

| 对照 | 选择时点 | 成交区间 |
| --- | --- | --- |
| 走步测试 | 每折按已结算训练数据选择 | 所有完整测试折，连续成交 |
| 买入持有 | 固定基准 | 与走步相同的起止日 |
| 事后优选 | 看完整个测试区间后选一个固定候选 | 与走步相同的起止日，用来展示参数选择所用的信息差 |

隔离训练和测试的时间思路可参考 [scikit-learn TimeSeriesSplit 的时间序列切分和 gap 说明](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.TimeSeriesSplit.html)。砺算使用自己的开盘成交、结算和间隔约定。

## 真实数据回放

「实证」用同一个 UTC 截止时点回放美国非农就业、CPI 和美联储利率决议。2022 年加息阶段和 2026 年近期公告分别展示各自覆盖的时段。非农比较同月修订，CPI 与利率对照各自最近已公开的公告。每个读数保留原始来源，待核实的 CPI 发布日程单独标注。用 `macro-source.cjs` 可导出同一回放，也可从官方归档追加后续非农公告。[来源、导入命令与讨论题](宏观数据实证.md)

非农回填对照在两个同月窗口沿用同一规则。每段 12 个月，前段无判断改写，后段两种规则各改写 2 个月，去重后是 3 个月。网页可一键复算两段，CLI 用 `--compare` 离线再生对照结果。[实验、来源与答辩案例](非农跨期对照.md)

## 数据时钟实验

在研究台点「时钟」，可以让每五条合成开盘价中的一条晚发布 0–4 天，也可以打开本机价格 JSON。文件只在浏览器内处理。三种对照用同一固定候选、费率和模拟成交区间。

| 处理方式 | 读取规则 |
| --- | --- |
| 仅按行情时钟 | 假设最终报价按发生时间可见，用于展示信息假设的影响 |
| 严格可见 | 在决策时检查原定价格对的两个端点，任一不可见便持有现金 |
| 最近可见 | 选择截至决策时最近的一对可见价格，保持原回看长度。没有完整价格对时持现金 |

浏览器和 CLI 可以用报告内的原始输入及所选参数重跑，重新生成统计和逐期证据。价格文件使用 `format: "quant-lab-open-tape"`、`version`、`label` 和 `bars`，支持 16 至 512 条按实际行情时刻升序且无重复的记录，大小上限 2 MB。

| 价格文件版本 | 每条记录 |
| --- | --- |
| 1 | `marketAt` 为行情时间，`availableAt` 为首次可见时间，`open` 用于信号和模拟成交 |
| 2 | `marketAt` 为行情时间，`open` 是模拟成交价，`settledAt` 是该价格可用于训练结算的时点，`versions` 按发布时间保存 1 至 8 条 `{availableAt, value}` 信号报价 |

价格必须为正数。时间须带 `Z` 或明确的数字偏移，如 `2020-01-01T09:00:00.000Z` 与 `2020-01-01T17:00:00+08:00` 表示同一时刻。内部比较及导出统一使用 UTC。同一开盘的报价发布时间严格递增，可以与行情时刻相同。决策使用每个端点在当时已发布的最新版本。先按选参时点核对训练结算，再按每个历史决策时点取训练信号。

```sh
node showcase/quant-lab/cli.cjs clock --delay=1 --candidate=M8 --bps=25 --out=clock.json
node showcase/quant-lab/cli.cjs clock --input=clock.json --candidate=M8 --bps=25 --out=replayed-clock.json
node showcase/quant-lab/cli.cjs clock --version=2 --delay=1 --candidate=M8 --bps=25 --out=revisions.json
node showcase/quant-lab/cli.cjs clock --input=revisions.json --out=replayed-revisions.json
node showcase/quant-lab/cli.cjs clock-matrix --from=1 --count=16 --delays=0,1,4 --out=delay-matrix.json
node --test showcase/quant-lab/data-clock.test.cjs
```

时钟实验先做固定候选对照，再按默认 42 期训练、18 期测试运行四条走步路径。对照依次加入样本外信号、训练窗口、训练期历史信号的可见性检查。四条路径都使用原始开盘价模拟成交和结算。查看样本外滑块可以逐期核对候选和仓位。`clock-matrix` 会在同一批合成种子上配对比较即时可见与逐时点核对，记录逐笔批量结果和收益差中位数。[时钟实验记录](数据时钟复盘.md) · [配对实验数据](data-clock-matrix-evidence.json)

在 [A/B 研究复盘](https://hongyuan321.github.io/lens-desk/showcase/quant-lab/#clock-research) 写下事前判断并锁定 A，改一个条件重跑后锁定 B。保存的文字记录会关联两份报告的 SHA-256。文字留在此浏览器，完整 A/B JSON 可下载。讨论 Markdown 带复跑命令，便于将判断、证据和问题一起交给读者。[从一笔报价开始复跑](研究交流.md)

## 本地模型复核

GitHub Pages 使用规则路由。在两个终端分别运行 llama.cpp 和研究台后，页面也可调用本地模型。模型可以提议一个或多个工具、请求澄清或标记范围外。网页与服务端共用范围判断，按当前实验摘要复核输出，并显示模型原始选择与实际执行。明确的混合问题可以生成多项证据，CPI 与非农回填问题会给出对应实验入口。[本轮 12 题实测](AI复核复测.md)

```sh
llama-server -m ./qwen2.5-0.5b-instruct-q4_k_m.gguf --alias qwen2.5:0.5b --host 127.0.0.1 --port 8080 --ctx-size 2048
node showcase/quant-lab/server.cjs
```

打开 <http://127.0.0.1:4185/>。已有 llama-completion 和 Qwen GGUF 文件时，也能在无 HTTP 服务的情况下复现三条真实模型试验。

```sh
node showcase/quant-lab/model-smoke.cjs <llama-completion路径> <模型GGUF路径>
```

[Qwen 官方权重](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) · [llama.cpp 服务端](https://github.com/ggml-org/llama.cpp/tree/master/tools/server) · [llama-completion](https://github.com/ggml-org/llama.cpp/tree/master/tools/completion)

## 浏览器验收

在仓库根目录运行。验收在 375 像素宽的 Chromium 中用键盘走一遍复跑，并核对下载、快照恢复与差异提示、有效和篡改回执。脚本会启动临时的本地研究台，运行时请留出 4185 端口。

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node showcase/quant-lab/browser-check.cjs
node showcase/quant-lab/browser-check.cjs --static
```

默认验收运行本地研究台。加 `--static` 从 GitHub Pages 的相同目录层级加载静态文件，核对相对资源路径和规则复核。也可在有网环境用 `--pages` 对当前线上部署执行同样验收。已有 Chromium 时可设置 `QUANT_CHROMIUM_PATH` 指向浏览器可执行文件。 [Playwright 浏览器安装](https://playwright.dev/docs/browsers)

## 模块与贡献

| 模块 | 职责 |
| --- | --- |
| [study.js](study.js) | 候选目录、滚动窗口、排名、仓位计划和多种子统计 |
| [共享账本](../quant-clock/engine.js) | 成交、收费、连续净值和前视边界校验 |
| [audit.js](audit.js) / [gateway.cjs](gateway.cjs) | 有限的检查工具、模型选择校验和重算 |
| [receipt.js](receipt.js) / [cli.cjs](cli.cjs) | 实验摘要、独立验算和批量种子运行 |
| [macro-ui.js](macro-ui.js) / [macro-collection-ui.js](macro-collection-ui.js) | 宏观截止时间与官方回放、采集面板与渠道对照的浏览器交互 |
| [macro-arrival.js](macro-arrival.js) / [macro-arrival.cjs](macro-arrival.cjs) | 双时钟和渠道的共享计算、采集命令与独立复跑 |
| [study.test.cjs](study.test.cjs) | 时间隔离、未来价格扰动、跨折连续性、费用、模型、复算与 HTTP 契约 |

新增候选时先给出编号、使用的最晚价格和比较基准。附一个未来价格扰动样例，以及一份能通过 `verify` 的最小复现。测试结果变化时记录版本和原因，避免只更新收益截图。项目使用仓库根目录的 [MIT 许可证](../../LICENSE)。
