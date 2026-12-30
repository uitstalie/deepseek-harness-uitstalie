---
description: "FWK core 自研内置插件 bundle：通用贡献组织者、唯一的 refresh 工具、.dsh 存储、只读宿主 doctor 命令与插件页。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-fwk-core

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-fwk-core` 是合并后的 FWK core 内置插件 bundle。其 patch 把七个内部插件行（`dafeiyu`、`doctor`、`refresh`、`store-atom`、`system-environment`、`ui-dafeiyu`）作为一层可拆装插件插入；`refresh` 包拥有唯一的 FWK 模型工具及其所有者注册表。它没有自研 `dsh.bundle.requires` 边。Web 与 Desktop profile 默认安装并选择它；Headless、ACP 与 SDK 不安装。其插件页是没有子 slot 的空配置外壳。

## 目录

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## 使用本包

bundle 声明 `dsh.bundle.patch`，没有 `dsh.bundle.cleanup` 条目。`.dsh/workspace`、项目记录、工作区记录、会话与用户项目文件是共享用户数据，不是 bundle 拥有的清理路径；移除从不把它们提供给删除，唯一可选的清理项是 profile 拥有的 tarball 副本。

`dafeiyu` 是不带功能门或配置的通用贡献组织者。每个功能的主开关是它在 Plugins 页或自身设置中的插件行；提供方按自身配置与生命周期注册和撤下通用贡献（提示词段、提示词变量、工具、agent 或回合钩子、disposer 与作用域）。组织者拥有宿主级中立 `name` 提示词变量（`an AI agent`）与按 agent 的 `promptVariables` 接口点，因此其他自研 bundle 可以依赖 FWK core 获得提示词提供方接线，而不触碰 core 包。

`refresh` 注册唯一的 FWK 工作区工具 `refresh`：它把 `AGENTS.md` 指南区、`.dsh/workspace/index.md` 和所有者贡献的生成文件与工作区当前情况对齐。指南和索引所有者通过与其他子插件相同的所有者契约注册。工具不接收参数，从调用 Agent 的已登记工作区取得工作区，并逐项报告已创建、已更新、未变化、已移除与受阻的条目及路径和来源摘要。停用或卸载该行会撤下工具及其所有者注册表。

`doctor` 只通过共享诊断核心注册只读宿主命令 `/doctor`；它不是模型工具也不承载规则。`store-atom` 提供带守卫的 `.dsh` 存储读写接口。`ui-dafeiyu` 贡献空的 FWK core 页面外壳与 Plugins 页目录段。

**fwk-core 的存储写入默认带条件，不支持无条件覆盖。** `store-atom` 用 `createIfAbsent` 创建，只在持有读取时观察到的 `expected` 版本时用 `replaceIfVersion` 替换，只按观察到的版本删除文件；项目记录路径在持久化前校验。

profile 中遗留的 `dafeiyu.capabilities` 配置会被忽略而不是应用：组织者在启动时记录一次陈旧键名，并在 doctor 报告中以 `legacy-capability-config` 暴露。请从 profile 移除陈旧键；启用或停用功能使用 Plugins 页或所属插件自己的设置。

源码构建 stage bundle tarball 及其在 `plugin-packages/bundled-plugins.json` 中的条目；源码 checkout 把同一 bundle 解析为 `link:` 工作区目录，打包安装则从 profile 拥有的 tarball 副本安装。已有 Web/Desktop profile 在迁移时若已记录 models bundle，则只获得 core bundle。

<a id="model-experience"></a>
## 模型体验

间接通过内部组织者贡献与 `refresh` 工具：memory、personality、workspace 等提供方贡献各自包拥有的提示词段与工具，`refresh` 贡献唯一的无参数 schema 与由所有者组合的描述。bundle 自身不增加请求内容。

#### KV Cache 影响

bundle 自身无影响：它组合既有内部包，除已注册的工具声明外不改变请求内容。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- **其他自研 bundle 全部依赖本包** — models、token-calculator、home-backup、memory、personality、writing-lint 与 workspace 声明到本 bundle 的 `dsh.bundle.requires` 边，Web/Desktop 默认 bundle 列表以 FWK core 开头。
- **工作区存储拆分不属于本 bundle** — 内置工作区存储路由与镜像仍留在安装中。
- **遗留配置只报告不删除** — doctor 诊断只指出陈旧的 `dafeiyu.capabilities` 键，不改 profile 文件。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文（点击展开）</summary>

无。

</details>
