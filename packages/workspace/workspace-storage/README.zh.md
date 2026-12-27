---
description: "内置工作区存储组件：随 dsh-base 携带的 workspace-route 后端、双写镜像、迁移辅助与活动工作移除保护。"
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-storage

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-workspace-storage` 是拥有工作区存储路由、双写镜像与活动工作移除保护的内置组件。`dsh-base` 以 `workspace-storage` 行挂载它；它只注入 `storage`，不导入可移除的 workspace bundle。外部 `workspace-tools` 包从 `@deepseek-ai/dsh-workspace-storage/api` 子路径消费其存储辅助与迁移函数；Loader 入口只导出插件，既有工作区数据路径、会话归属与存储访问语义保持不变。

## 目录

- [使用本包](#use-this-package)
- [存储与移除保护](#storage-and-removal-guard)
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

`DSH_WORKSPACE_STORAGE` 选择 `legacy`、`dual` 或 `unified`；缺省或空串选择 `legacy`，无法识别的取值在加载时以 `WORKSPACE_STORAGE_MODE_INVALID` 失败。该组件在所有模式下注册 `workspace-route` 后端；在 `dual` 与 `unified` 下还会等待 `storageDomain` 并挂载镜像，把每次已提交的注册表状态投影到 `workspace/` 下的两个索引。旧的 `@deepseek-ai/dsh-workspace-tools/startup` 入口重新导出该组件，使旧 profile 行仍可工作。

<a id="storage-and-removal-guard"></a>
## 存储与移除保护

路由保持现有路径：`legacy` 与 `dual` 转发到 `storages/workspace.json`；`unified` 服务 `storages-v3/workspace.json`，目标缺失时从旧位置播种一次，且不覆盖已经存在的统一文档。旧位置的单元仍作为可读回滚副本。读取同时接受冻结的 v2 单元与当前 v3 单元，并通过工作区的默认环境解析 v3 工作区目录。镜像投影与当前单元不一致时以 `WORKSPACE_STORAGE_DIVERGED` 拒绝写入。迁移辅助提供 dry-run 计划、逐文件复制记录、摘要校验、回滚演练与状态检查，均沿用同一布局。

存在插件管理器时，该组件为 `@deepseek-ai/dsh-uitstalie-workspace` 注册移除保护。已注册工作区中有会话处于运行状态，或当前记录根下存在状态为 `pending`、`in_progress`、`waiting_review`、`blocked` 的派发任务时，保护会阻止移除。终态任务（`done`、`cancelled`）不阻止。不可读或无法识别状态的任务记录会报告为阻止项，而不是当作非活动；保护从不删除数据。因为存储组件属于已安装的 DSH 代码，即使可移除的 workspace bundle 被关闭或移除，该保护仍然有效。

<a id="model-experience"></a>
## 模型体验

无。该组件只注册存储基础设施与移除检查，不贡献工具、提示词段或模型可见文本。

#### KV Cache 影响

无。它不增加提示词或工具 schema。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **只播种整单元文档**：统一路由只播种整单元工作区文档；逐记录单元以 `WORKSPACE_STORAGE_ROUTE_UNSUPPORTED` 被拒绝。
- **活动任务扫描为本地同步检查**：移除保护从当前记录根读取持久任务记录，并从同一进程的活动注册表读取运行中会话；它不探测其他机器或进程。
- **共享数据从不作为清理项**：移除外部 workspace 插件会保留这些记录、会话、存储、项目文档与工作区 `.dsh` 文件；只有 profile 自有 tarball 副本和指向该 bundle 自有行的 profile 覆盖属于可选清理项。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
