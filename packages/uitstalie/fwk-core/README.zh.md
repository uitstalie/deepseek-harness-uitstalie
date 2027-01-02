---
description: "FWK core：贡献管理、只读诊断与 refresh 校验、统一宿主环境服务和插件目录。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-fwk-core

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-fwk-core` 是 FWK 自研内置插件 bundle。它的补丁把 `dafeiyu`、`doctor`、`refresh`、`system-environment` 与 `ui-dafeiyu` 五个内部插件行作为一个可移除 bundle 插入。原生 `AGENTS.md` 注入仍由 `dsh-agent-instructions` 负责；FWK 不再增加第二套指令层或规则存储层。记忆和人格通过 `refresh-core` 读写带版本的文件，记忆还用它执行 `refresh_global`。FWK 的 `refresh` 工具独立运行。Web 与 Desktop profile 默认安装并选中该 bundle；Headless、ACP 与 SDK 不默认安装。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

该 bundle 声明 `dsh.bundle.patch`，不声明 `dsh.bundle.cleanup` 项。FWK core 不拥有工作区文档，也不负责删除用户数据。移除 bundle 会保留共享 `.dsh` 内容、工作区记录、会话与用户项目文件；唯一可提供可选清理的是 profile 自有的 tarball 副本。

`dafeiyu` 是无功能门、无配置的通用贡献组织者。每个功能的主开关是 Plugins 页上它自己的插件行或它自己的插件设置；提供方按自己的配置与生命周期注册、撤销通用贡献（提示词段、提示词变量、工具、agent 或回合钩子、disposer 与作用域）。组织者拥有宿主层中立的 `name` 提示词变量（`an AI agent`）与按 agent 的 `promptVariables` 接口点，因此其他所有自研 bundle 都可以依赖 FWK core 获得 prompt 提供方接线，而无需改动 core 包。`doctor` 通过同一只读诊断核心注册 `doctor` 工具与 `/doctor` 命令；两个入口随 bundle 启停而撤下与恢复。`ui-dafeiyu` 提供 FWK 和大肥鱼插件目录。

`refresh` 注册 FWK 拥有的 `refresh` 工具，作为提供 `list`、`help` 与校验项路由的只读校验外壳，并带内置 `project_overview` 校验项：用 P1-P9 lint 与链接目标存在性探测校验 `AGENTS.md` 与 `.dsh/workspace/index.md`，只返回 `status` 与 `message`，绝不生成或修改文档，也不读写 `.dsh/state.json`。工具、校验项注册服务与注册随 bundle 行的加载/卸载生命周期存在或撤下。`doctor` 保持不变且只读，从不调用 refresh。refresh 没有 UI、斜杠命令、RPC 或确认卡片，也没有自动清理钩子。

profile 里遗留的 `dafeiyu.capabilities` 配置会被忽略而不是生效：组织者在启动时告警一次陈旧键名，并把它作为 `legacy-capability-config` 暴露给 doctor 报告。从 profile 删除陈旧键；启用或停用功能使用 Plugins 页或所属插件自己的设置。

源码构建把 bundle tarball 及其条目写入 `plugin-packages/bundled-plugins.json`；源码检出把同一 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。已有 Web/Desktop profile 在已记录 models bundle 的迁移中只新增 core bundle。

<a id="model-experience"></a>
## 模型体验

间接地，通过内部组织者贡献与只读诊断：注册的提供方提供由各自包拥有的提示词段和工具，`doctor` 工具为 agent 与 super 调用方提供健康报告 schema。bundle 自身不增加请求内容。

#### KV Cache 影响

bundle 本身没有影响：它组合内部包，不改变请求内容。

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **其他所有自研 bundle 都依赖本 bundle** — models、token-calculator、home-backup、memory、personality、writing-lint 与 workspace 声明对 bundle 的 `dsh.bundle.requires` 边，Web/Desktop 默认 bundle 列表以 FWK core 开头。
- **旧配置只报告不删除** — doctor 诊断列出陈旧的 `dafeiyu.capabilities` 键，但不修改 profile 文件。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
