---
description: "FWK core 自研内置插件 bundle：通用贡献组织者、doctor 只读诊断、.dsh 存储、rules 工具、rules 侧栏入口与存储配置。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-fwk-core

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-fwk-core` 是合并后的 FWK core 自研内置插件 bundle。它的补丁把 `dafeiyu`、`doctor`、`refresh`、`ui-dafeiyu`、`system-environment`、`store-atom`、`tool-dsh-store`、`ui-tool-dsh-store` 与 `agent-instructions-plus` 九个内部插件行作为一个可移除 bundle 插入；随包携带的 `refresh-core` 包保留给 memory bundle 的 `refresh_global`，FWK `refresh` 工具不依赖它。该 bundle 没有自研 `dsh.bundle.requires` 依赖边，并在源码 tarball 内携带这些包。Web 与 Desktop profile 默认安装并选中它；Headless、ACP 与 SDK 不默认安装。它的插件页只是 `.dsh` 存储设置与规则浏览器的外壳，没有能力列表或组织者开关。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

该 bundle 声明 `dsh.bundle.patch`，不声明 `dsh.bundle.cleanup` 项。`.dsh` 规则、skills、projects、工作区记录、会话与用户项目文件都是共享用户数据，不是 bundle 自有清理路径；移除从不提供删除它们，唯一可选清理项是 profile 自有的 tarball 副本。

`dafeiyu` 是无功能门、无配置的通用贡献组织者。每个功能的主开关是 Plugins 页上它自己的插件行或它自己的插件设置；提供方按自己的配置与生命周期注册、撤销通用贡献（提示词段、提示词变量、工具、agent 或回合钩子、disposer 与作用域）。组织者拥有宿主层中立的 `name` 提示词变量（`an AI agent`）与按 agent 的 `promptVariables` 接口点，因此其他所有自研 bundle 都可以依赖 FWK core 获得 prompt 提供方接线，而无需改动 core 包。`doctor` 通过同一只读诊断核心注册 `doctor` 工具与 `/doctor` 命令；两个入口随 bundle 启停而撤下与恢复。原能力页以 `@deepseek-ai/dsh-uitstalie-fwk-core` 为键注册 `plugins.bundle.config`，现在只渲染 `fwkCore.dsh` 子 slot；`ui-tool-dsh-store` 通过该 slot 贡献 `.dsh` 存储设置（`store-atom.ensureRoot`、`tool-dsh-store.indexRoot`）与只读工作区规则浏览器，功能插件之间不需要运行时导入。不再保留独立的 `uitstalie-dsh` bundle、页面或依赖边。

`refresh` 注册 FWK 拥有的 `refresh` 工具，作为提供 `list`、`help` 与校验项路由的只读校验外壳，并带内置 `project_overview` 校验项：用 P1-P9 lint 与链接目标存在性探测校验 `AGENTS.md` 与 `.dsh/workspace/index.md`，只返回 `status` 与 `message`，绝不生成或修改文档，也不读写 `.dsh/state.json`。工具、校验项注册服务与注册随 bundle 行的加载/卸载生命周期存在或撤下。`doctor` 保持不变且只读，从不调用 refresh。refresh 没有 UI、斜杠命令、RPC 或确认卡片，也没有自动清理钩子。

**fwk-core 存储写默认条件写，无条件覆盖不是受支持路径。** `store-atom` 用 `createIfAbsent` 创建，只按观察到的 `expected` 版本走 `replaceIfVersion` 替换，文件删除也只按观察到的版本执行；规则与技能的撰写经过带校验与查重的领域原子，通用文件工具或原始 `ctx.fs` 变更不能绕过该边界。`workspace_index` 在写入任何生成文件或标记之前校验模型完整性：挂载的 `workspaceRegistry` 抛错或必需扫描失败时显式失败。

profile 里遗留的 `dafeiyu.capabilities` 配置会被忽略而不是生效：组织者在启动时告警一次陈旧键名，并把它作为 `legacy-capability-config` 暴露给 doctor 报告。从 profile 删除陈旧键；启用或停用功能使用 Plugins 页或所属插件自己的设置。

源码构建把 bundle tarball 及其条目写入 `plugin-packages/bundled-plugins.json`；源码检出把同一 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。已有 Web/Desktop profile 在已记录 models bundle 的迁移中只新增 core bundle。

<a id="model-experience"></a>
## 模型体验

间接地，通过内部组织者贡献与 `.dsh` 存储工具：注册的提供方提供由各自包拥有的提示词段和工具，`doctor` 工具为 agent 与 super 调用方提供只读健康报告的 schema。bundle 自身不增加请求内容。

#### KV Cache 影响

bundle 本身没有影响：它组合既有内部包，不改变请求内容。

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **其他所有自研 bundle 都依赖本 bundle** — models、token-calculator、home-backup、memory、personality、writing-lint 与 workspace 声明对 bundle 的 `dsh.bundle.requires` 边，Web/Desktop 默认 bundle 列表以 FWK core 开头。
- **工作区存储拆分不属于本 bundle** — 内置工作区存储路由与镜像仍留在安装中。
- **旧配置只报告不删除** — doctor 诊断列出陈旧的 `dafeiyu.capabilities` 键，但不修改 profile 文件。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
