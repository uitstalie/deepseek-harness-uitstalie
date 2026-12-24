---
kind: upgrade-guide
description: "models-dev extraParams 与 deepseek-extra-params 入口已移除；请求头与请求体只在 llm-pi-ai provider 路由配置，新路由经宿主路由服务以条件凭据写入提交。"
---

# models-dev extraParams 移除与宿主路由服务

[English](guide.md) | 中文

## 变更

`models-dev.extraParams`、其 `resolveExtraParams`/`configuredBodyKeys` API，以及未挂载的 `@deepseek-ai/dsh-models-dev/deepseek-extra-params` 入口已移除。仍设置 `extraParams` 的 models-dev 行会在加载时失败，并给出替代路由字段的诊断。请求头与请求体只有一个写入位置：`llm-pi-ai.providers.<routeId>.headers` 与 `llm-pi-ai.providers.<routeId>.body`，由 `llm-pi-ai` 适配器发送到线路。

提供商默认值、草稿校验、模型子集与路由物化、批量提交与回滚已从浏览器 store 下沉到宿主 `modelsDev` 服务。该服务暴露 `routeEditorMeta`、`defaultRouteDraft`、`previewRouteBatch` 与 `commitRouteBatch`，并在挂载工具注册表时注册 `models_route` agent 工具。新路由只在不存在时创建，settings 写入携带实时命名空间修订号，一次性 API key 只经 `ctx.credentials` 的原子 set-if-absent 守卫写入，已配置的凭据绝不覆盖；后续凭据失败会以条件写恢复操作前 settings，并只撤销本次新建且未变化的凭据。底层 `settings.mutate` 与 `credentials.set`/`unset` 原子仍可调用。

## 迁移

1. 从每个 profile、home 或 overlay 补丁的 `models-dev` 行删除 `extraParams`。
2. 把提供商级或模型级 `headers` 条目移到对应的 `llm-pi-ai.providers.<routeId>.headers` 对象；把 `body` 条目移到 `llm-pi-ai.providers.<routeId>.body`。
3. 自定义组合中若含 `@deepseek-ai/dsh-models-dev/deepseek-extra-params` 行，删除该行。
4. 启动 `dsh`；models-dev 行必须不再出现旧配置诊断，且经该路由发出的请求必须携带迁移后的请求头与请求体。
