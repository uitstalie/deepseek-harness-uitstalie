---
description: "models.dev 设置分区说明，面向挑选目录提供商并把它们落成 llm-pi-ai provider 路由的用户。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-models-dev

[English](README.md) | 中文

## 概述

`dsh-client-ui-models-dev` 通过 `plugins.bundle.config` 提供 `@deepseek-ai/dsh-uitstalie-models` bundle 的配置页面：列出 models.dev 目录里的提供商，让你挑选并编辑它们的 provider 细节，再通过宿主 `modelsDev` 路由服务提交新路由，由宿主以条件操作写入 `llm-pi-ai` 命名空间的 `providers` 字典与一次性凭据。目录、默认值、校验、物化、预览、提交与回滚都由 `dsh-models-dev` 拥有；本包只保留受控输入/展示状态，并通过生成的 Remote 调用 `routeEditorMeta`、`defaultRouteDraft`、`previewRouteBatch` 与 `commitRouteBatch`。llm-plus 扩展把选中的提供商接到目录上。页面不包含 OAuth 面板，也不再注册 `settings.section`；Settings 把自研入口留给插件页面。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

### 出现在哪里

该页面注册到 Plugins 页的 `plugins.bundle.config` 插槽（键为 `@deepseek-ai/dsh-uitstalie-models`），因此只在 bundle 启用时显示在 FWK models bundle 的详情页。它以提供商卡片的形式展示目录：每张卡给出提供商名、npm 方言、端点、凭据变量名与模型数量。搜索框可以缩小列表；目录里没有的提供商也可以手工添加。

### 你能做什么

选中一个提供商后向宿主服务请求其默认草稿并打开表单：选择要暴露的模型、设置 `api` 协议、`baseURL` 与 `apiKeyEnv` 引用，并可选填 `headers` 与 `body` JSON 字段。协议选项来自 `routeEditorMeta`，浏览器内不再保留默认值、校验或物化规则。保存通过 `commitRouteBatch` 发送草稿：宿主在写入前校验每个字段，用实时 `llm-pi-ai` 修订号只创建新路由，把一次性密钥只经原子 set-if-absent 写入凭据，拒绝已有路由或已配置凭据，并在后续凭据步骤失败时回滚设置与本次新建凭据。一次性 `apiKey` 不进入 settings，也不在预览/回执中返回。随后该分区把创建的路由列在"我的路由"下；现有编辑/删除入口仍是独立浏览器路径。请求头与请求体只存在于 `llm-pi-ai` provider 路由字段；已移除的 models-dev `extraParams` 配置会让加载失败并给出指向这些字段的迁移诊断。

### 字段名

物化出的路由使用原生 pi-ai schema：`api`（`openai-completions`、`openai-responses`、`anthropic-messages`、`google-generative-ai`）、`apiKeyEnv`、`catalog` 与 `models[].input`。批量编辑会保留编辑面之外的字段，如 `catalog`、`models`、`modelOverrides`、`compat` 以及图片或重试设置。

-----

<a id="model-experience"></a>
## 模型体验

无：浏览器设置分区只编辑 `llm-pi-ai` provider profile；注册并服务这些路由的 host 服务才拥有全部模型可见效果。

#### KV Cache 影响

无：该分区不贡献任何请求内容。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明该分区当前的范围。

- **只是设置界面**：它只列出与编辑提供商，不测试路由、也不发探测请求。
- **列表由目录驱动**：没有挂载目录服务时列表为空，只剩手工录入。
- **路由形状跟随适配器**：表单编辑的正是 `dsh-llm-pi-ai` 接受的字段，因此适配器新增字段需要这里同步新增表单字段。
- **延期的路由管理工作**：宿主路由服务只创建新路由与缺失凭据；编辑/删除路由与凭据替换仍留在现有"我的路由"入口，目录列表刷新/轮询与空 `modelIds` 子集语义保持当前行为。
- **无 OAuth 登录**：分区不暴露 OAuth 面板；路由用 `apiKeyEnv` 认证。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文，点击展开</summary>

本开发备注是非权威的工作上下文：尚未决定的问题与方向。已发布行为与已确认的理由在上文各节与包内代码里。

- **路由可以编辑但不能探测；"测试连接"需要一个尚不存在的 host 侧调用。**

</details>
