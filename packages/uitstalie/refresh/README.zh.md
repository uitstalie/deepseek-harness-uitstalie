---
description: "FWK refresh agent 工具：让 AGENTS.md 指南区、工作区索引与所有者子插件生成的 workspace 文件与工作区当前情况保持一致。"
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh

[English](README.md) | 中文

## 概述

`dsh-refresh` 提供唯一一个无参数的 FWK 模型工具 `refresh`，以及它用来组合提示词的所有者注册表。它解析调用 Agent 的已登记工作区，向每个已挂载所有者询问其所拥有文件的期望内容，校验所有权与工作区收敛，与磁盘内容做确定性比较，并只通过按工作区串行的原子写入提交有变化的生成文件。内置指南和索引所有者更新 `AGENTS.md` 指南区，并从 `.dsh/workspace/docs/` 下的 Markdown 文档渲染 `.dsh/workspace/index.md`。移除生成内容前会归档到 `.dsh/workspace/archive/`；作者文档和 `.dsh/memory` 绝不是目标。

## 目录

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## 使用本包

FWK core 插入 `refresh` 行；停用或卸载该行会撤下工具、所有者注册表服务和内置所有者。插件注入 `ctx.tools` 与 `ctx.fs`，按调用读取工作区注册表，并在调用会话不属于任何已登记工作区时报告明确错误。

工具不需要配置。指南和索引所有者在 `apply()` 中通过与外部子插件相同的 `registerOwner()` 路径注册。所有者注册它拥有的工作区内的路径或模式、简短的模型可见写作提示词和一个 `reconcile` 回调。注册拒绝空 id、空拥有文件列表、重复 id 和重叠路径声明。disposer 只移除贡献，不触碰它创建的文件；没有已挂载所有者的现有文件保持原样。

每次 refresh 调用逐项报告所有者、工作区内的路径、结果（`created`、`updated`、`unchanged`、`removed` 或 `blocked`）、来源摘要、受阻原因（如有）以及生成内容被移除时的归档路径。回调失败只阻塞该所有者的条目，保留其现有文件；其他所有者仍独立报告。

<a id="understand-the-implementation"></a>

## 理解实现

- `src/api.ts` 注册工具、`ctx.fwkRefresh` 所有者注册表与内置所有者。模型可见描述由固定核心指示加每个已挂载所有者的 id、拥有文件与提示词组成，因此接入另一个所有者会改变提示词而不增加第二个工具。
- `src/workspace.ts` 从调用会话解析已登记工作区并构建只读视图。它拒绝绝对路径、父段、符号链接路径组件和解析后离开工作区根的目标。
- `src/guide.ts` 在 `<!-- fwk:guide:begin -->` / `<!-- fwk:guide:end -->` 标记下渲染简短指南，保留区外每一个字节，并在旧受管标记或不完整标记对时返回路径与原因受阻。
- `src/index-owner.ts` 扫描 `.dsh/workspace/docs/` 下的 Markdown 文件，提取标题与首段说明，按标题分组并链接每份文档而不复制其规则正文。空文档区会明确说明。
- `src/engine.ts` 串行化同一工作区上的调用，校验所有权与路径收敛，创建缺失目录，比较期望与当前字节，通过文件系统服务以 `createIfAbsent` 或 `replaceIfVersion` 写入，并在删除前归档被移除的生成文件。普通 Markdown 不带版本字段、摘要头或伴随状态文件。
- `src/paths.ts` 规范化工作区路径，并匹配与求交所有者路径模式，包括 `*`、`?` 与 `**` 段。

<a id="model-experience"></a>

## 模型体验

### `refresh` 工具

#### 模型看到什么

模型看到唯一一个无参数 `refresh` 工具。其描述以固定核心指示开头，并为每个已挂载所有者追加一行，包含所有者 id、拥有路径及其写作规则与来源。调用结果先返回结果计数摘要，再逐项返回所有者、路径、结果、来源摘要、受阻原因与归档路径。工具从不接收原始路径、其他工作区或替换正文。

#### Token 影响

声明为 role 不低于 `agent` 的每个 agent 增加一个小型固定 schema。描述只随已挂载所有者数量增长；每个内置所有者贡献一行简短提示词。结果每个受管文件一行，不转储文档内容。

#### KV Cache 影响

工具 schema 在所有者注册变化之间保持稳定，构成工具前缀。所有者挂载或卸载会改变组合描述，因此变化后的模型回合会看到新前缀。refresh 结果作为普通工具结果追加在可复用提示词前缀之后。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 指南所有者根据工作区根顶层目录与固定指引生成简短指南；工作区特定措辞须由作者在受管指南区之外编写。
- 索引所有者只索引 `.dsh/workspace/docs/` 下的 Markdown 文档，不重写其他文件类型或作者链接。
- 生成内容归档保存在 `.dsh/workspace/archive/`，不是通用归档服务，也未提供清理策略。
- 同工作区串行是进程内的。两个进程同时刷新同一工作区时依赖文件系统版本守卫报告陈旧冲突，而不是静默交错。
- 设计中的真实工作区单独试用仍留待后续批准步骤。

<a id="dev-note"></a>

### 开发备注

测试在隔离临时工作区上挂载真实插件、本地文件系统、工作区注册表与 agent loop。运行 `pnpm exec vitest run packages/uitstalie/refresh/tests`。
