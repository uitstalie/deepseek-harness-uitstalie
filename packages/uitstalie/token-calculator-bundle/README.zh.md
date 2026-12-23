---
description: "FWK token calculator 自研内置插件 bundle：离线 DeepSeek V4 BPE 分词器、受能力门控制的 count_tokens 工具与 /tokens 命令，依赖 FWK core bundle。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-token-calculator

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-token-calculator` 是 FWK token calculator 自研内置插件 bundle。它的补丁把保留的内部 `token-calculator` 包作为一个可移除 bundle 插入；它的 `dsh.bundle.requires` 声明把 `@deepseek-ai/dsh-uitstalie-fwk-core` 声明为必需的框架 bundle。Web 与 Desktop profile 默认在 FWK core 之后安装并选中它；Headless、ACP 与 SDK profile 不默认安装。内部包提供离线 DeepSeek V4 BPE 分词器、受能力门控制的 `count_tokens` 工具与 `/tokens` 命令。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

该 bundle 声明 `dsh.bundle.patch` 与 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`，不声明 `dsh.bundle.cleanup` 项。安装或启用它会先解析 FWK core bundle：core 缺失时从运行中安装的本地产物安装，core 已安装时直接复用且不重复依赖行或选中行，并在 profile 选择顺序中把 FWK core 放在它前面。需求安装失败时先恢复 profile 的 `package.json` 与 `pnpm-lock.yaml`，再保存任何选择。

`token-calculator` 行注册到 `ctx.dafeiyu`，能力 id 为 `tokens`，设置分区 id 为 `token-calculator`，因此能力列表会经 `pluginNavigation.openBundle` 打开本 bundle 的 Plugins 详情页。该页面是带开关与移除按钮的标准 bundle 页面；内部包拥有工具与命令，没有配置表单，因此没有 `plugins.bundle.config` 页面，也没有 `settings.section` 项。本 bundle 启用时停用或移除 FWK core 会被拒绝并把它列在依赖方中，除非调用方显式请求先级联处理依赖方。停用或移除本 bundle 时，FWK core 仍为其他默认 bundle 保留已安装并选中的状态。

唯一可选清理项是 `plugin-packages/` 下 profile 自有的 tarball 副本；会话、存储、工作区记录、`.dsh` 数据、模型设置与用户文件都是共享数据，从不提供删除。分词器资产随内部包一起位于 bundle tarball 内。

源码构建把该 bundle 的 tarball 与条目写入 `plugin-packages/bundled-plugins.json`；源码检出把同一 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。已有 Web/Desktop profile 在迁移中按 models、FWK core、token-calculator 的顺序获得 token-calculator，不会重复已有的 models 或 core 依赖。

<a id="model-experience"></a>
## 模型体验

间接地，通过内部 `token-calculator` 包暴露 `count_tokens` 工具与 `/tokens` 命令；该包拥有工具 schema、渲染结果与分词器。

#### KV Cache 影响

bundle 本身没有影响：内部工具在 `tokens` 能力启用时贡献其固定 schema，与其包文档一致。

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **没有设置表单或独立配置页** — bundle 的 Plugins 页面是标准详情页；能力开关仍留在 FWK core 的能力页，工具门控是 `capabilities.tokens.enabled`。
- **依赖 FWK core bundle** — 能力组织者来自 `@deepseek-ai/dsh-uitstalie-fwk-core`；缺少该已选 bundle 时 token-calculator 行无法加载。
- **只支持 DeepSeek V4 分词器** — 随附资产是该模型的分词器，计数不是其他模型的估算。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
