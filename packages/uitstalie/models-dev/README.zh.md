---
description: "models.dev 目录服务说明，面向选择路由、刷新提供商元数据或排查磁盘缓存的读者。"
kind: "package-reference"
---

# @deepseek-ai/dsh-models-dev

[English](README.md) | 中文

## 概述

`dsh-models-dev` 每个进程拉取一次 models.dev 目录、落盘缓存，并向构建 LLM 路由的包提供提供商与模型元数据。它回答同步查询（`getProvider`、`getModel` 与 `resolveModelDefaults`），并拥有宿主路由服务：提供商默认值、草稿校验、模型子集与路由物化、条件批量写入、凭据创建守卫、回滚、`models_route` agent 工具，以及 `modelsDev` Remote 方法（`listCatalogProviders`、`listCatalogModels`、`routeEditorMeta`、`defaultRouteDraft`、`previewRouteBatch`、`commitRouteBatch`）。它在每次采用新目录时发出 `models-dev/updated`。拉取失败时回退到缓存副本，再退到空目录，因此消费方永远得到回答而不是错误。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

### 服务提供什么

数据集的取值是 advisory 的：一条路由先解析成提供商 id，再解析出模型元数据与 harness 形状的默认值（`contextWindow`、`maxTokens`、模态、推理）。本服务拥有全部新路由默认值与物化规则；调用方只提交草稿字段，本服务从宿主目录读取提供商及其模型，不信任调用方提交的路由或模型表。

### 路由服务与 agent 工具

`routeEditorMeta()` 返回接受的线协议，`defaultRouteDraft(providerId)` 生成宿主拥有的初始草稿（`routeId` 清洗、按 `npm` 映射协议，以及 `displayName`/`baseURL`/`apiKeyEnv` 默认值），`previewRouteBatch(drafts)` 只读校验并物化，`commitRouteBatch(drafts)` 执行受守卫的组合写入。Web 页面、其他 RPC 调用方与 `models_route` 工具（`list_providers`、`list_models`、`default_draft`、`validate`、`preview`、`save`）都调用这一个服务；工具通过 `ctx.inject(['tools'])` 注册，没有工具注册表的组合不会出现该工具。

预检在第一次写入前收集字段级问题：空白或非法 `routeId`、未知目录提供商或模型 id、非法协议、非对象或非合法 JSON 的 `headers`/`body`、非法 HTTP 头名或值、批内重复目标、已有路由 id、非法 `apiKeyEnv` 引用与已存在的凭据引用都会以指出提供商和字段的 `RouteIssue` 失败。预览返回物化路由、凭据计划与它读取到的设置修订号，绝不含 `apiKey` 值。

`commitRouteBatch` 读取实时 `llm-pi-ai` 命名空间修订号，并把它作为宿主 `settings.mutate` 的 `expectedRevision` 传入。它只创建原本不存在的路由：已有路由、相同路由 id 的并发写入或任何并发命名空间变化都会显式失败，不覆盖也不静默重试合并。settings 写入成功后，每个一次性 `apiKey` 只经原子 `setIfAbsent` 交给 `ctx.credentials`；已配置的引用在任何写入前就被拒绝，绝不覆盖。后续凭据步骤失败时，服务以写入后修订号的条件 `settings.replace` 写回操作前完整的用户设置，并只删除本次新建且存储值仍未变化的凭据（`unsetIfValue`）。并发 settings 修改绝不会被覆盖，被他人修改的凭据会保留；未完成回滚以 `modelsDev/rollback-failed` 显式报告实际的 `settingsRestored`/修订号与凭据结果，不报成功。密钥不进入 settings、目录缓存、预览、回执、工具结果或日志；诊断会抹去任何被回显的密钥值。底层 `settings.mutate` 与 `credentials.set`/`unset` 原子仍可独立调用。

### 请求参数位置与旧配置迁移

请求头与请求体只有一个写入位置：`llm-pi-ai` 路由字段 `providers.<routeId>.headers` 与 `providers.<routeId>.body`，真实的 `llm-pi-ai` 适配器把它们发送到线路上。旧的 `models-dev.extraParams` 配置、它的 `resolveExtraParams`/`configuredBodyKeys` API，以及未挂载的 `deepseek-extra-params` 子路径已移除。仍设置 `extraParams` 的 models-dev 行会在加载时失败，诊断会指出替代位置；请把各提供商/模型的请求头与请求体条目迁到对应的 `llm-pi-ai.providers.<routeId>.headers` 或 `.body` 路由字段，并删除 `models-dev.extraParams` 段。

### 配置

只有来源与缓存两类旋钮可配，默认值适配普通开发机。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `sourceUrl` | models.dev API 端点 | 网络拉取的目录来源 |
| `cachePath` | `$DSH_HOME/cache/models-dev.json` | 跨重启保留的磁盘副本 |
| `cacheTtlMs` | `3600000` | 超过该年龄才再次尝试拉取 |
| `timeoutMs` | `10000` | 单次拉取的网络超时 |
| `routeAliases` | `{ 'deepseek-official': 'deepseek' }` | 路由名到数据集提供商 id 的映射 |

### 刷新与缓存

首次请求或设置页触发加载；并发调用方共享同一次在途刷新。拉取成功即写缓存，拉取失败继续服务缓存副本，既失败又没有缓存时服务空目录，查询返回空而不是抛错。

-----

<a id="model-experience"></a>
## 模型体验

间接：经由宿主路由服务为 LLM 消费方解析出的模型路由、默认值与校验进入请求。请求头与请求体只由 `llm-pi-ai` 路由字段贡献。

#### KV Cache 影响

无直接影响：本服务不贡献请求内容，它解析出的取值成为 LLM 消费方所拥有请求的一部分。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定目录可以被信任到什么程度。

- **只是 advisory 元数据，不是策略**：数据集里没有的路由或模型，只要显式配置就照常工作；目录只补调用方没说的部分。
- **只认一种数据形状**：只解析 models.dev 的载荷布局；换一个注册表就要另写解析器。
- **需要路由存储**：预览与提交需要 `llm-pi-ai` 设置命名空间；没有 `@deepseek-ai/dsh-settings` 的组合仍可使用目录查询与默认草稿，但路由写入以 `modelsDev/service-unavailable` 失败。
- **只新增路由**：`commitRouteBatch` 只创建路由与缺失的一次性凭据；已有路由的编辑/删除、凭据替换，以及延期的 Models 页面刷新/空子集行为仍留在各自现有入口。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文，点击展开</summary>

本开发备注是非权威的工作上下文：尚未决定的问题与方向。已发布行为与已确认的理由在上文各节与包内代码里。

- **磁盘缓存只按路径做键；接入第二个目录源需要它自己的缓存标识。**

</details>
