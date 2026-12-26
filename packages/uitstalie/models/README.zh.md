---
description: "FWK models 自研内置插件 bundle：models.dev 目录服务、llm-plus pi-ai 目录扩展与 models.dev 插件页，依赖 FWK core。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-models

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-models` 是 FWK models 自研内置插件 bundle。它的补丁把 `models-dev` 目录与宿主路由服务、`llm-plus` pi-ai 目录扩展与 `ui-models-dev` 浏览器页面作为一个可移除 bundle 插入。`models-dev` 拥有提供商默认值、草稿校验、物化、条件路由/凭据批量提交与回滚、`models_route` agent 工具，以及页面调用的 `modelsDev` Remote 方法；页面不再保留第二套这些规则，也不再为新路由直接写 `settings.mutate`/`credentials.set`。bundle 依赖现有 `llm-pi-ai` 适配器，并在源码构建 tarball 内携带三个包。Web 与 Desktop profile 默认把它安装为 profile 依赖；Headless、ACP 与 SDK profile 不默认安装。配置页面位于 Plugins 页上的该 bundle 详情页，而不是 Settings 分区。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

该 bundle 声明 `dsh.bundle.patch`、`dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]` 与 `dsh.bundle.cleanup`。清理项列出 Harness home 下的 models.dev 目录缓存 `cache/models-dev.json`；卸载默认保留它，只有用户在清理方案中勾选时才删除。页面写入的提供方路由保留在 `llm-pi-ai` 设置命名空间，是共享的适配器配置，不属于 bundle 自有清理数据。

源码构建把其 tarball 与 `plugin-packages/bundled-plugins.json` 描述符放入 `@deepseek-ai/dsh`；插件管理器从 profile 自有 tarball 副本把它安装为 profile 依赖。移除会取消选择并移除该依赖；Plugins 目录可重新安装。

<a id="model-experience"></a>
## 模型体验

间接地，通过 `llm-plus` 扩展为引用 `catalog: models-dev:<provider id>` 的 `llm-pi-ai` 路由提供 models.dev 提供方模型，并通过宿主服务在有工具注册表时注册的 `models_route` agent 工具；请求组装与模型可见线格式由 `llm-pi-ai` 负责。请求头与请求体只有一个位置：`llm-pi-ai` provider 路由字段；旧的 models-dev `extraParams` 配置与 `deepseek-extra-params` 入口已移除，残留的 `extraParams` 段会让加载失败并给出迁移诊断。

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
