---
description: "pi-ai 适配器的 models.dev 目录扩展：通过 piAiCatalogs 接缝提供 models.dev 提供商模型。"
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-plus

[English](README.md) | 中文

## 概述

`dsh-llm-plus` 是 `@deepseek-ai/dsh-llm-pi-ai` 的 models.dev 目录扩展。它向 `ctx.piAiCatalogs` 注册一个目录源，把 models.dev 提供商条目映射为 pi-ai 目录模型条目，并让该源与 models.dev 服务保持同步。pi-ai 的 provider 通过 `catalog: models-dev:<provider id>` 引用该源。本包不拥有 adapter、协议、OAuth 流程或 Remote 服务。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在同时挂载 `@deepseek-ai/dsh-llm-pi-ai` 与 `@deepseek-ai/dsh-models-dev` 的组合中挂载本插件。pi-ai 适配器提供 `ctx.piAiCatalogs`，models.dev 服务提供 `ctx.modelsDev`。缺少 models.dev 服务时插件仍注册一个空源，因此引用它的路由会带着可修复诊断保留下来，而不是消失。

### 引用目录

给 pi-ai 的 provider 路由一个 `<source>:<provider>` 形式的目录引用，其中 source id 是 `models-dev`，provider 是 models.dev 的 provider id。外部目录的模型列表成为该路由的目录，并覆盖已安装 pi-ai 目录的字段；显式 `models` 列表、`modelOverrides` 以及路由字段仍然取胜。

```yaml
- id: llm-pi-ai
  config:
    providers:
      deepseek-alt:
        api: openai-completions
        baseURL: https://api.deepseek.com
        apiKeyEnv: DEEPSEEK_API_KEY
        catalog: models-dev:deepseek
```

### 目录热更新

插件立即以空快照注册源，然后在 `ctx.modelsDev.whenReady()` 之后以及每次 `models-dev/updated` 事件时发布快照。替换快照会让 pi-ai 适配器重新解析所有引用该源的路由。注册随插件 fiber 释放。

### 已移除的 routes 配置

仍携带 `routes` 的旧行配置会在挂载时被拒绝，诊断指向升级指南。把这些条目迁移到 `llm-pi-ai.providers`；字段映射见 `docs/upgrade-guide/v0.2.3-alpha.4/llm-plus-routes-to-pi-ai/guide.md`。

-----

<a id="model-experience"></a>
## 模型体验

间接影响：`dsh-llm-pi-ai` 为 profile 中写了 `catalog: models-dev:<provider id>` 的路由解析模型元数据条目，请求组装与模型可见的 wire 格式由 pi-ai 适配器负责。

#### KV 缓存影响

无直接影响：扩展只贡献模型元数据，从不改动请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

这些限制界定了扩展当前的能力边界。

- **仅模型元数据** — 扩展映射 id、名称、上下文窗口、输出上限、输入模态和 reasoning 档位；models.dev 的额外参数（`extraParams`、实验模式）不会注入 pi-ai 请求，请求改用路由自己的 `headers` 与 `body` 字段。
- **无产品内 OAuth 面** — 扩展不注册 OAuth 流程、Remote 服务或设置面板；原生 `llm-pi-ai` 授权流程仍可经 authorization 接缝使用，既有 `llm-plus/<route>` grant 不迁移。
- **目录可用性是建议性的** — models.dev 目录不可用或缺少某 provider 时，路由保留诊断，并在存在静态或显式配置模型时继续服务。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

本开发说明不是权威工作上下文：包含未决定的问题与方向。已交付行为与已接受理由见上文各节与包代码。

- models.dev reasoning 选项到 pi-ai `reasoningEfforts` 的映射位于 `src/api.ts`；只有能映射到 pi-ai thinking 等级的 models.dev 取值才应扩展它。

</details>
