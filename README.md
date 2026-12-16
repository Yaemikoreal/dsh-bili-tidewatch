# B站分身

<img src="assets/banner.png" alt="B站分身：水面上的指尖相触，倒影替本体值班" width="100%">

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Python 3.10+](https://img.shields.io/badge/python-3.10%2B-blue.svg)](https://www.python.org/)
[![Node 18+](https://img.shields.io/badge/node-18%2B-green.svg)](https://nodejs.org/)
[![CI](https://github.com/Yaemikoreal/dsh-bili-tidewatch/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Yaemikoreal/dsh-bili-tidewatch/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Yaemikoreal/dsh-bili-tidewatch.svg)](https://github.com/Yaemikoreal/dsh-bili-tidewatch/releases)
[![Stars](https://img.shields.io/github/stars/Yaemikoreal/dsh-bili-tidewatch.svg)](https://github.com/Yaemikoreal/dsh-bili-tidewatch/stargazers)

> DeepSeek Harness 插件 · 按章程、配额与人设照看一个B站小号

**dsh-bili-tidewatch** 是一个运行在本机的 DSH 插件。它把本地 MCP 数据层挂载给 Agent，再配上一份值班章程、一套人设卡和一本可回查的账本，让 Agent 按排班与配额完成内容消费与评论区互动。

仓库名 `dsh-bili-tidewatch`。登录凭证、账本、日报、人设与日志都留在本机；除B站 Web API 外，不依赖任何远程服务。

控制台 3 页：今日、记录、配置。它不是另一个信息聚合器，只是把一轮轮值班留下的事实摊开：今天做了什么、每个视频经历了什么、哪些参数正在生效。

## 目录

<details>
<summary>展开</summary>

- [它是什么](#它是什么)
- [它做什么](#它做什么)
- [一轮值班](#一轮值班)
- [控制台](#控制台)
- [快速开始](#快速开始)
- [使用边界](#使用边界)
- [仓库结构](#仓库结构)
- [数据层与工具](#数据层与工具)
- [人设与章程](#人设与章程)
- [安全与免责](#安全与免责)
- [开发与测试](#开发与测试)
- [文档](#文档)
- [许可证](#许可证)

</details>

## 它是什么

- **一个插件，而不是一个云端机器人。** 宿主负责排班、生成 headless 会话、装配章程与人设、落账本；B站读写全部经本地 `mcp_server.py`。
- **有边界的自动化。** 值班轮只拿到最小工具白名单，上传、私信、投稿等高权限工具在那一轮里根本不存在。默认关闭自动值班，先手动跑一轮再决定是否排班。
- **可回查的运行记录。** `ledger.jsonl` 是控制台与配额的事实来源，日报是给人读的摘要。每条评论发出后会进入待核队列，由下一轮旁路核对公开可见性。
- **可编辑的人设。** 人设卡是运行时事实来源，「配置 → 人设」是唯一编辑入口。默认卡为「豆腐」，另附两张可替换的示例卡。

| 项 | 说明 |
|---|---|
| 形态 | DSH 桌面插件 + 本机 MCP Server（stdio） |
| 语言 | Python 3.10+；插件侧为纯 ESM，无第三方运行时依赖 |
| 数据 | 家目录默认 `~/.dsh/bili-fenshen`，可用 `BILI_FENSHEN_HOME` 覆盖 |
| 账号 | 建议只用于小号 |
| 默认状态 | 自动值班关闭；手动「跑一轮」可用 |

## 它做什么

**值班轮。** 按谷时窗口、固定间隔或每天指定时间触发；也可以随时手动跑一轮。每轮是一个独立的 headless 会话，只暴露值班所需的工具。

**内容消费。** 先从常看 UP 主的新投稿里取材，不足时用关键词搜索和热门榜兜底。判断前要求读字幕原文与评论区，跳过清单命中的视频整条丢弃。

**评论区互动。** 支持发表评论、楼中楼接话、跟进别人对自己的回复、点赞与发动态。配额按天和按轮分别计算；同一目标只回复一次，由宿主注入清单与工具层硬拦截共同保证。

**记录与止损。** 值班轮里 MCP 工具自动把点赞 / 评论 / 接话 / 动态写进账本，宿主轮末从账本渲染日报；模型不写任何文件。发出的评论会在下一轮第 0 步被旁路核对；当天两条以上被核为不可见，自动值班暂停，等待账号主人在控制台确认恢复。

**人设。** 人设卡、今日状态、真实语料、见闻与体检结果会按位置编译进提示词：身份与红线放在章程之前，行为约束放在整轮末尾，现场见闻在生成期按需读取。控制台可预览编译结果、修改卡、查看版本与回滚。

## 一轮值班

1. **调度。** 宿主按排班到点，生成一次性 headless overlay，拉起独立会话。
2. **收件。** Agent 第 0 步调用 `bili_received_replies`。入口同时核对上一批发出的评论是否公开可见。
3. **取材。** `bili_feed` 拉取常看 UP 主的最新投稿，已按账本标出看过与没看过；不足时依次走关键词搜索与热门榜。
4. **判断。** 读字幕原文与热评，按章程决定看、赞、评、接话、发动态，或者给出跳过理由。
5. **行动。** 写操作只有一条路径：Agent 调用 `bili_*` 工具。配额、禁令与工具白名单在这一轮同时生效。
6. **记账。** 账本事件与日报由专用工具写入，宿主补 `t` 与 `round` 并做校验、去重。
7. **复核。** 发出的评论进入 `verify-pending.jsonl`，下一轮旁路核对；结果写入账本 `verify` 事件，控制台据此显示状态并在必要时熔断。

宿主自己不直接出网写B站；控制台只读账本与配置，写操作仍由 Agent 经 MCP 工具完成。

## 控制台

控制台按 DSH UI 规范实现，共 3 页：

- **今日**：今天看/赞/评/接话/动态的产出，最近说过的话，下一轮时间，近七天走势，上一轮结果与人设状态。运行中会展开阶段轨、秒表与事件流。
- **记录**：按轮与视频聚合的完整链路，支持动态与报告两个视图。每个视频从「刷到」开始，依次经过看、赞、评、接话、被回复、我回。
- **配置**：值班节奏、配额、内容与禁令、人设、模型与环境。保存写入家目录的覆盖层，不改用户的 patch 文件，保存即生效。

数据来自单一概览信封，通过 SSE 推送；断流时自动降级为轮询。概览刷新与账号拉取按「是否有人查看」门控；回复通知轮询只在近 7 天有发言时出网。

## 快速开始

前置：Python 3.10+、[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 桌面版、能访问B站 API 的网络。

```bash
git clone https://github.com/Yaemikoreal/dsh-bili-tidewatch.git
cd dsh-bili-tidewatch
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt   # Windows
# ./.venv/bin/python -m pip install -r requirements.txt          # macOS / Linux
```

安装 bundle 并重启 DSH（`cordis.patch.yml` 里的路径从插件位置自动推导，无需手工修改）：

```bash
dsh plugin --profile desktop add link:<项目路径>/dsh-plugin
```

重启后打开「B站分身」，右上角「重新扫码」登录 → 「配置 → 模型与环境」跑一次一键诊断 → 点「跑一轮」。默认不自动排班。

> 完整步骤、平台差异、单独接入 MCP 客户端、ffmpeg 与常见故障：**[docs/INSTALL.md](docs/INSTALL.md)**。

## 使用边界

- 值班轮不投币、不关注、不私信、不投稿；这些工具不在该轮白名单里。
- 默认不自动运行。排班与配额都可以在控制台调整；`autoDuty` 需要显式打开。
- 发后复核只能降低「接口回执成功但评论仅自己可见」的盲区，不能保证每一条发言都被平台公开显示。
- 自动化行为有被平台限流、压审或限制功能的风险。请只在小号上使用，并自行承担账号与内容风险。
- 本项目不提供绕过平台风控、刷量、养号或批量骚扰的能力，也不应被用于这些用途。

## 仓库结构

```text
dsh-bili-tidewatch/
├── mcp_server.py            # 本地 MCP 数据层：35 个工具，FastMCP / stdio
├── bili_login.py            # 命令行扫码登录（备用入口）
├── requirements.txt         # Python 依赖
├── dsh-plugin/              # DSH 插件「B站分身」
│   ├── index.js             # Host：排班、值班轮、路由、账本与报告
│   ├── client.js            # Client：3 页控制台
│   ├── lib/                 # 纯逻辑：账本、排班、聚合、人设、复核、诊断
│   ├── prompts/             # 值班章程与人设卡
│   ├── locale/              # 中英文案
│   ├── test/                # node --test 单测与离线脚本
│   └── cordis.patch.yml     # bundle 挂载声明（路径自动推导）
├── docs/
│   ├── INSTALL.md           # 安装与客户端配置
│   ├── ARCHITECTURE.md      # 维护者架构说明
│   └── TOOLS.md             # 35 个工具的参数与上限
├── assets/                  # 品牌资源（横幅等）
├── CONTEXT.md               # 领域术语表
├── SECURITY.md              # 凭证与漏洞处理
├── CONTRIBUTING.md          # 开发、测试与提交规范
├── THIRD-PARTY-NOTICES.md   # 第三方代码许可声明
└── CHANGELOG.md
```

## 数据层与工具

`mcp_server.py` 以 FastMCP 注册 35 个 MCP 工具，覆盖登录、采集、发布、发现、互动，以及插件值班所需的账本、报告、见闻与复核能力。

| 分组 | 数量 | 内容 |
|---|:---:|---|
| 登录与凭证 | 3 | 扫码、轮询、凭证验活 |
| 内容采集 | 6 | 搜索、评论、字幕、弹幕、视频详情、批量采集 |
| 内容发布 | 5 | 动态、图文、单 P / 多 P 投稿、分区查询 |
| 发现与榜单 | 7 | 热门、热搜、每周必看、排行、UP 主、关注列表 |
| 互动与消息 | 8 | 评论与楼中楼、点赞、收藏夹、私信、未读与通知 |
| 值班与人设 | 6 | 内容源、账本、报告、见闻、人设沉淀、发后复核 |

每个工具的完整参数、默认值与上限见 **[docs/TOOLS.md](docs/TOOLS.md)**。

`BILI_MCP_TOOLS` 是注册期白名单：未设置时全量注册；设置后名单外的工具不会注册，模型看不见。DSH 插件在值班轮里默认只开最小集。

## 人设与章程

- 运行时事实来源是人设卡：`dsh-plugin/prompts/persona/*.card.json`。
- 默认卡为 `whale.card.json`（豆腐，v4.0.0），社区二创、非官方、仅限非商业使用。
- 另附 `elaina.card.json` 与 `generic.card.json`，可在控制台切换或作为改写起点。
- `prompts/duty.md` 是值班章程，规定内容判据、评论与接话纪律、提示注入防御。记账 / 报告 / 判重已下沉到 MCP 工具层。
- 控制台「配置 → 人设」是编辑入口，可预览编译结果、查看体检与版本、回滚。

人设编译分三通道：C1 放在章程之前，只放身份与见闻索引；章程位于中段；C2 放在整轮末尾，承载今日状态、语料样本与最后一公里提示。现场见闻通过 `bili_persona_lore` 在生成期按需读取。

## 安全与免责

- **凭证不出本机。** `bili_credential.json` 只含登录态字段，已在 `.gitignore` 中；路径可用 `BILI_CRED_FILE` 覆盖。不要提交、分享或上传。
- **最小授权。** `BILI_MCP_TOOLS` 在注册期裁剪工具；值班轮使用独立 headless profile 与白名单，高权限工具不可见。
- **写操作是真实的。** 评论、点赞、私信、动态与投稿都会真实作用于账号。使用前请确认内容合规。
- **日志与截图可能含 UID。** 对外反馈问题前请先脱敏；凭证泄露的处置流程见 [SECURITY.md](SECURITY.md)。

> **本项目仅供学习与研究。** 所有写操作都会真实作用于你登录的B站账号；请只在小号上使用，遵守B站社区规则与所在地法律法规，自行承担账号与内容风险。本项目与哔哩哔哩官方无关，未获其授权或认可。

## 开发与测试

```bash
# Python 语法检查
python -m py_compile mcp_server.py bili_login.py

# 插件单测
cd dsh-plugin && npm test

# 独立离线脚本（不在 npm test 的 glob 内）
node test/index.integration.mjs
node test/e2e-fixture.mjs
node test/client.smoke.mjs
```

CI 会执行 Python 语法检查、离线互动投稿测试与插件全量测试；涉及 Python 探针的用例在 CI 上必须真实执行，不允许跳过。`test/docs-drift.test.js` 会在工具数量、控制台页数或主文档样式与约定不一致时让测试变红。

提交信息使用 Conventional Commits，描述用中文。完整规范见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 文档

| 文档 | 内容 |
|---|---|
| [CONTEXT.md](CONTEXT.md) | 领域术语：值班轮、章程、账本、压审、活动、剧场等 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 分层、值班管线、人设编译、账本与复核、路由归属 |
| [docs/INSTALL.md](docs/INSTALL.md) | 安装、客户端配置、登录、诊断与故障排查 |
| [docs/TOOLS.md](docs/TOOLS.md) | 35 个工具的参数、默认值与上限 |
| [dsh-plugin/README.md](dsh-plugin/README.md) | 插件手册：控制台、配置、值班机制与诊断 |
| [SECURITY.md](SECURITY.md) | 漏洞上报、凭证泄露处置与运行时边界 |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更记录 |

## 许可证

代码以 [MIT](LICENSE) 发布。随包人设卡适用各自许可：`whale.card.json` 为 CC BY-NC-SA 4.0，`elaina.card.json` 为同人二创、仅限非商业，`generic.card.json` 为 MIT。使用或改写前请先读卡内的 `license` 字段。第三方代码的版权与 MIT 声明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
