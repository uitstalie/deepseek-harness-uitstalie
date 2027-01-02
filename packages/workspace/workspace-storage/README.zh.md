---
description: "工作区存储路由和双写镜像。"
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-storage

[English](README.md) | 中文

## 概述

`dsh-base` 加载 `@deepseek-ai/dsh-workspace-storage`，提供工作区存储路由和双写镜像。

## 目录

- [使用本包](#use-this-package)
- [存储路由](#storage-routing)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

基础 bundle 只挂载该组件一次：

```yaml
- id: workspace-storage-route
  name: '@deepseek-ai/dsh-workspace-storage'
```

`DSH_WORKSPACE_STORAGE` 选择 `legacy`、`dual` 或 `unified`；缺省或空串选择 `legacy`，无法识别的取值在加载时以 `WORKSPACE_STORAGE_MODE_INVALID` 失败。该组件在所有模式下注册 `workspace-route` 后端；在 `dual` 与 `unified` 下还会等待 `storageDomain` 并挂载镜像，把每次已提交的注册表状态投影到 `workspace/` 下的两个索引。

<a id="storage-routing"></a>
## 存储路由

路由保持现有路径：`legacy` 与 `dual` 转发到 `storages/workspace.json`；`unified` 服务 `storages-v3/workspace.json`，目标缺失时从旧位置播种一次，且不覆盖已经存在的统一文档。旧位置的单元仍作为可读回滚副本。读取同时接受冻结的 v2 单元与当前 v3 单元，并通过工作区的默认环境解析 v3 工作区目录。镜像投影与当前单元不一致时以 `WORKSPACE_STORAGE_DIVERGED` 拒绝写入。迁移辅助提供 dry-run 计划、逐文件复制记录、摘要校验、回滚演练与状态检查，均沿用同一布局。

<a id="model-experience"></a>
## 模型体验

无。该组件只注册存储基础设施，不贡献工具、提示词段或模型可见文本。

#### KV Cache 影响

无。它不增加提示词或工具 schema。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **只播种整单元文档**：统一路由只播种整单元工作区文档；逐记录单元以 `WORKSPACE_STORAGE_ROUTE_UNSUPPORTED` 被拒绝。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
