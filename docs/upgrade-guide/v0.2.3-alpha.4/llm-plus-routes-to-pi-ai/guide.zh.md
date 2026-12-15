---
kind: upgrade-guide
description: "llm-plus 的路由迁移到 llm-pi-ai providers，并移除 llm-plus OAuth 登录与模型页 OAuth 面板。"
---

# llm-plus 路由迁移到 llm-pi-ai providers

[English](guide.md) | 中文

## 变更

`@deepseek-ai/dsh-llm-pi-ai` 重新成为默认 pi-ai 适配器。`@deepseek-ai/dsh-llm-plus` 现在只是它的 models.dev 目录扩展：向 `ctx.piAiCatalogs` 注册 `models-dev` 目录源，不再注册提供商路由，也不再拥有 adapter。

仍携带 `routes` 的 `llm-plus` 行现在会挂载失败，诊断指向本指南。提供商路由归 `llm-pi-ai.providers.<route id>` 所有；模型目录设置页与 `ui-models-dev` 改为读写该命名空间（`llm-pi-ai.providers`）。路由级 `body` 是原生 `llm-pi-ai` profile 字段，作用于 pi-ai 序列化出的请求体；`llm-pi-ai` profile 也接受 `catalog: models-dev:<provider id>` 以读取 models.dev 目录元数据。

产品内 OAuth 登录已移除：`llmPlusAuth` Remote、`llm-plus` 授权流与 grant、模型目录页 OAuth 面板均不存在。原生 `llm-pi-ai` 授权流仍可经 authorization 接缝使用；已保存的 `llm-plus/<route id>` 凭据记录不会被读取或迁移。

## 迁移

1. 在 profile patch（`cordis.patch.yml`）或 home patch 中，把每条路由从 `llm-plus.routes.<route id>` 移到 `llm-pi-ai.providers.<route id>`。
2. 改名并转换路由字段：`protocol` → `api`（`gemini` 改为 `google-generative-ai`）；`apiKeyRef` → `apiKeyEnv`（引用名与其已保存凭据继续有效）；`modelsDevProvider: X` → `catalog: models-dev:X`；`models[].inputModalities` → `models[].input`；`models[].reasoningEfforts: ['off', 'high', 'max']` → `{ off: null, high: 'high', max: 'max' }`。`body`、`headers`、`displayName`、`baseURL`、`defaultMaxTokens`、`retryPolicy` 保持原名。
3. 从每条路由删除 `oauth`；认证改用 `apiKeyEnv`。已保存的 `llm-plus/<route>` grant 不迁移，请重新登录或填写 API key。
4. 按需把 `requestImagePolicy` 换算到原生图片字段（`requestImageMaxBytes`、`requestImageMaxDimension`、`requestImagePixelBudget`）。
5. 启动 `dsh` 并打开模型设置页：每条路由以其 provider id 显示，密钥引用可解析，模型目录页也在 `llm-pi-ai.providers` 下显示同一批提供商。
