# 本周 GitHub 热榜 Top 5：大模型跑进自己电脑

> 来源：抖音「小Y聊AI」《第3集 | 本周 GitHub 热榜 Top5：大模型跑进自己电脑》（2026-12-13 发布，数据取自 GitHub Trending 周榜，按本周新增 star 排序，数据日期 2026-12-13）
> 视频链接：https://www.douyin.com/video/7718661499392134427
> 整理日期：2026-12-18。star 数为视频声称值（2026-12-13）与整理时 GitHub 实查值（2026-12-18）两列对照，五个仓库均已实查存在。

| 名次 | 项目 | 视频声称总 star / 本周新增 | 2026-12-18 实查 star | 一句话 |
| --- | --- | --- | --- | --- |
| 1 | [stablyai/orca](https://github.com/stablyai/orca) | 177,260 / +19,578 | 191,541 | 开源 Agent IDE，派一群 bot 干活 |
| 2 | [Niko1221/Strata](https://github.com/Niko1221/Strata) | 61,240 / +9,831 | 65,329 | 本地跑大模型的桌面应用 |
| 3 | [magnitudedev/magnitude](https://github.com/magnitudedev/magnitude) | 18,145 / +7,587 | 21,654 | Rust 推理引擎，模型摊到 GPU/内存/SSD |
| 4 | [VoltAgent/awesome-design-md](https://github.com/VoltAgent/awesome-design-md) | 139,506 / +6,685 | 141,922 | 130+ 网站设计规范 Markdown 库 |
| 5 | [thesysdev/openui](https://github.com/thesysdev/openui) | 23,011 / +5,928 | 24,300 | 让 Agent 回答变成可点界面 |

## 1. stablyai/orca — Agent IDE

- 仓库：https://github.com/stablyai/orca（TypeScript，2026-03-17 建仓）
- 官方简介：用自己的订阅（Claude Code、Grok、Agy、Codex 等）跑一支 bot 舰队，桌面、移动、远程运行时都能用。
- 视频要点：连续两周周榜第一；在 Slack 里说一声派活，回来领一个测过的 PR；机器人的性格和记忆可修改。
- 备注：topics 里带 muse、openclaw、hermes-agent 等，生态定位是多 Agent 编排。

## 2. Niko1221/Strata — 本地大模型桌面应用

- 仓库：https://github.com/Niko1221/Strata（C++，2026-09-24 建仓，不到三个月冲到 6 万+ star）
- 官方简介：在任何消费级硬件上跑大模型，Windows / Linux / Mac 一键安装，推理引擎支持 Intel、AMD、Nvidia 和 Apple 硬件。
- 视频要点：三大系统各一个安装包；可接进 Claude Code、Codex；Qwen4-35B 以 6 GB 显存起步。

## 3. magnitudedev/magnitude — Rust 推理引擎

- 仓库：https://github.com/magnitudedev/magnitude（Rust，2026-06-12 建仓）
- 官方简介：开源推理引擎，把模型摊在 GPU、内存和 SSD 上，让它在日常 Mac 和 PC 上跑起来；支持 Apple Silicon、NVIDIA、AMD、Intel，甚至纯 CPU。
- 视频要点：一周涨了总星的四成；显卡放最常用的、内存放次常用的，显存装不下的由内存和固态硬盘接着放。

## 4. VoltAgent/awesome-design-md — 设计规范库

- 仓库：https://github.com/VoltAgent/awesome-design-md（2026-03-31 建仓）
- 官方简介：热门品牌设计系统的 DESIGN.md 文件合集，丢进项目里让 coding agent 生成风格匹配的 UI。
- 视频要点：130 多份网站设计规范，一个网站一份 Markdown（如 Stripe、Vercel、Apple）；拷进项目后跟 Agent 说一句「照这个风格做页面」即可，不用 Figma、不用任何配置。

## 5. thesysdev/openui — 生成式 UI 标准

- 仓库：https://github.com/thesysdev/openui（TypeScript，2024-12-02 建仓）
- 官方简介：The Open Standard for Generative UI（生成式 UI 的开放标准）。
- 视频要点：让 Agent 的回答变成能点的界面，模型输出可变成可交互卡片；称可省 67% 的 TOKEN。

## 观察

- 本周主题很明显：本地推理（Strata、magnitude）占了两席，「大模型跑进自己电脑」不是标题党。
- 五个项目 12-13 到 12-18 五天里 star 还在涨，Orca 五天又涨了约 1.4 万，热度没退。
- 视频中的功能描述为作者转述，未逐项实测；仓库存在性、star、语言、建仓日期已于 2026-12-18 实查核对。

https://github.com/topics/skydive
