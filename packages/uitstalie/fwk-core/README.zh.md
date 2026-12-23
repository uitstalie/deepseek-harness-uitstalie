---
description: "FWK core 自研内置插件 bundle：能力组织者与能力页，合并 .dsh 存储、rules 工具、rules 侧栏入口与存储配置。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-fwk-core

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-fwk-core` 是合并后的 FWK core 自研内置插件 bundle。它的补丁把 `dafeiyu`、`ui-dafeiyu`、`system-environment`、`store-atom`、`tool-dsh-store`、`ui-tool-dsh-store` 与 `agent-instructions-plus` 七个内部包作为一个可移除 bundle 插入；七个包仍各自保留名称与身份。该 bundle 没有自研 `dsh.bundle.requires` 依赖边，并在源码构建 tarball 内携带这七个包。Web 与 Desktop profile 默认安装并选中它；Headless、ACP 与 SDK profile 不默认安装。同一个 FWK core 插件页承载能力列表、`.dsh` 存储设置与规则浏览器，Session 菜单的 Rules 入口仍留在侧栏。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

该 bundle 声明 `dsh.bundle.patch`，不声明 `dsh.bundle.cleanup` 项。`.dsh` 规则、skills、projects、工作区记录、会话与用户项目文件都是共享用户数据，不是 bundle 自有清理路径；移除从不提供删除它们，唯一可选清理项是 profile 自有的 tarball 副本。原能力页以 `@deepseek-ai/dsh-uitstalie-fwk-core` 为键注册 `plugins.bundle.config`，并渲染 `fwkCore.dsh` 子 slot；`ui-tool-dsh-store` 通过该 slot 贡献 `.dsh` 存储设置（`store-atom.ensureRoot`、`tool-dsh-store.indexRoot`）与只读工作区规则浏览器，功能插件之间不需要运行时导入。能力列表上的提供方链接通过 `pluginNavigation.openBundle` 打开提供方的自研插件页，把 `memory` 等旧分区 id 映射到它们将来的 bundle 名。不再保留独立的 `uitstalie-dsh` bundle、页面或依赖边。

源码构建把 bundle tarball 及其条目写入 `plugin-packages/bundled-plugins.json`；源码检出把同一 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。已有 Web/Desktop profile 在已记录 models bundle 的迁移中只新增 core bundle。

<a id="model-experience"></a>
## 模型体验

间接地，通过内部能力组织者与 `.dsh` 存储工具贡献工作区规则、技能与索引工具及提示段，这些内容由各自的包拥有。

#### KV Cache 影响

bundle 本身没有影响：它组合既有内部包，不改变请求内容。

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **依赖方 bundle 是后续阶段** — token-calculator 已声明对 bundle 的 `dsh.bundle.requires` 边；memory、workspace 与 personality 仍在 Web 组合中，拆出时再声明它们的边。
- **工作区存储拆分不属于本 bundle** — 内置工作区存储路由与镜像仍留在安装中。
- **后续 bundle 的提供方页面** — 目标 bundle 尚未落地时，能力提供方会在该 bundle 存在后打开对应插件页。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
