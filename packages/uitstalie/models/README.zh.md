---
description: "FWK models 自研内置插件 bundle：models.dev 目录服务、llm-plus pi-ai 目录扩展与 models.dev 插件页。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-models

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-models` 是 FWK models 自研内置插件 bundle。它的补丁把 `models-dev` 目录服务、`llm-plus` pi-ai 目录扩展与 `ui-models-dev` 浏览器页面作为一个可移除 bundle 插入。它只依赖现有 `llm-pi-ai` 适配器，并在源码构建 tarball 内携带三个包。Web 与 Desktop profile 默认把它安装为 profile 依赖；Headless、ACP 与 SDK profile 不默认安装。配置页面位于 Plugins 页上的该 bundle 详情页，而不是 Settings 分区。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

该 bundle 声明 `dsh.bundle.patch` 与 `dsh.bundle.cleanup`。清理项列出 Harness home 下的 models.dev 目录缓存 `cache/models-dev.json`；卸载默认保留它，只有用户在清理方案中勾选时才删除。页面写入的提供方路由保留在 `llm-pi-ai` 设置命名空间，是共享的适配器配置，不属于 bundle 自有清理数据。

源码构建把其 tarball 与 `plugin-packages/bundled-plugins.json` 描述符放入 `@deepseek-ai/dsh`；插件管理器从 profile 自有 tarball 副本把它安装为 profile 依赖。移除会取消选择并移除该依赖；Plugins 目录可重新安装。

<a id="model-experience"></a>
## 模型体验

间接地，通过 `llm-plus` 扩展为引用 `catalog: models-dev:<provider id>` 的 `llm-pi-ai` 路由提供 models.dev 提供方模型；请求组装与模型可见线格式由 `llm-pi-ai` 负责。

#### KV Cache 影响

没有直接影响：bundle 只提供模型元数据与浏览器配置，不修改请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅 Web/Desktop 默认** — Headless、ACP 与 SDK profile 不默认安装；用户仍可从本地 tarball 或源码链接手动安装。
- **不单独发布版本** — bundle 版本跟随 DSH 源码发布，没有自己的更新控件。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
