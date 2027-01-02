---
description: "读写工作区与全局文档，按版本限制写入，并为 refresh_global 核验证据、归档和审计记录。"
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh-core

[English](README.md) | 中文

## 概述

记忆和人格插件可以读取文档，在文件不存在时创建文件，或替换读取时的版本。写入冲突不会覆盖其他写入者的内容。记忆提供方还用本库预览将从全局记忆移除的条目、核对会话证据并记录结果。FWK 的只读校验工具 `refresh` 独立运行。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

调用插件需注入 `fs` 和 `systemEnvironment`，再从[包入口](src/index.ts)导入 `readDocument` 和 `writeDocument`。工作区路径相对于最近的 Git 项目根目录下的 `.dsh`。不在 Git 项目内时，使用会话记录的工作目录下的 `.dsh`。会话缺少工作目录时会报错。访问全局文档时，会话参数传 `undefined`，选项传 `{ scope: 'global' }`，路径相对于 `$DSH_HOME`。

文件存在时，`readDocument(ctx, session, path)` 返回规范化路径、正文和版本。只有文件不存在时才仅返回路径。调用 `writeDocument(ctx, session, path, content, options)` 时，将读到的版本作为 `expected` 传入即可替换该版本。省略版本时只能新建文件。发生冲突后，重新读取并检查当前内容，再决定是否重试。

记忆提供方向 `createRefreshTool` 传入领域适配器，卸载时清空候选列表。候选 ID 绑定提出候选的用户、会话、工作区和目标，默认有效期为十分钟。

<a id="understand-the-implementation"></a>

## 理解实现

<details>
<summary>文档写入与移除检查</summary>

[文档操作](src/documents.ts)由文件系统提供方检查路径是否位于根目录内，并执行原子写入。只读策略拒绝写入。在 `workspace-write` 模式下，全局写入仅为本次调用增加 Harness 主目录的文件系统写权限。

[引擎](src/engine.ts)通过 `sessionQuery` 核对[会话证据](src/evidence.ts)，并在移除前逐项复核目标。[归档与审计写入](src/file-store.ts)只创建新文件，不覆盖已有文件。引擎在变更活动条目前写入计划，并分别记录检查点和结果。[记忆适配器](../memory/src/refresh-global.ts)负责全局归档。

</details>

<a id="model-experience"></a>

## 模型体验

### The shared refresh protocol tools

#### What the model sees

记忆提供方提供 `refresh_global`。`scan` 列出活动条目及其引用。`propose` 返回一次性候选 ID 和预览，包含活动正文、证据、理由、归档位置和恢复说明。`apply` 返回审计路径以及各项的状态、最后完成的步骤和恢复详情。

#### Token effect

本库不注册工具，也不添加提示词段。记忆提供方提供工具 schema，只返回所请求的扫描结果、预览或执行结果。

#### KV Cache effect

工具结果追加在可复用前缀之后，不改动已有消息或提示词段。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 插件卸载或进程重启后，候选失效。
- 证据检查只核对记录的事件，不判断其含义是否足以支持移除。

<a id="dev-note"></a>

### 开发备注

参见[文档操作测试](tests/documents.spec.ts)和[全局记忆刷新测试](../memory/tests/refresh-global.spec.ts)。
