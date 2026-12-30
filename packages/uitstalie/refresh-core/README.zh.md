---
description: "FWK refresh 与 memory refresh_global 共享的中立刷新内核：扫描投影、内存绑定候选、会话证据校验、不可变归档与审计。"
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh-core

[English](README.md) | 中文

## 概述

`dsh-refresh-core` 持有工作区 `refresh` 工具与全局记忆 `refresh_global` 工具共用的机械逻辑。它是普通库，不注册能力：FWK 与记忆提供方各自在其上注册自己的工具。内核负责只读扫描投影、通过可选 `sessionQuery` 服务解析宿主记录的会话证据、在进程内存中保存绑定本地用户/会话/工作区/目标的一次性候选、条件创建归档与审计、在 apply 前逐项重读复核，并逐项报告 `retired`、`stale`、`failed` 与 `not_attempted`。它不依赖 memory 包。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

所属插件按插件实例构造一个 `RefreshEngine`，传入适配器工厂 `(session, workspace) => RefreshDomainAdapter`；或调用 `createRefreshTool` 得到工具定义与候选存储清理器。适配器负责四个领域动作：`scan`、`read`、`archive`、`retire`，以及 `isWritable`。规则、技能与术语来自 FWK refresh 适配器；活动全局条目来自记忆提供方适配器。内核从不导入任一领域实现。

`RefreshEngine` 暴露 `scan(session, workspace, signal)`、`propose(session, workspace, input, signal)` 与 `apply(session, workspace, candidateIds, signal)`。候选 id 是只存在于本实例内存中的不透明 `rc-` 前缀随机值；TTL 由所属插件配置（`candidateTtlMs`，默认十分钟）。插件卸载或进程重启会丢弃所有存活候选。

<a id="understand-the-implementation"></a>

## 理解实现

- `src/engine.ts` 负责扫描投影、候选绑定与一次性消费、计划/步骤/结果写入顺序、stale 复核与逐项结果合并。
- `src/evidence.ts` 通过 `sessionQuery.readEvent` 读取宿主事件，核对 session id、seq、时间、角色、来源种类、逐字摘录、成功状态与 `tool/result` 所属工具，并强制证据严格晚于目标，且规则、技能、约定与偏好只能由真实用户退场。真实用户证据要求宿主记录 `source.kind === 'user'`；workspace 消息注入使用独立的 `workspace-message` 来源种类。
- `src/archive.ts` 以条件创建在 `.dsh/refresh/archive/<runId>/<candidateId>/` 下写入精确原文与清单，写后读回并比较 内容摘要，之后领域才可退场目标。
- `src/file-store.ts` 通过 `ctx.dshStore` 以条件创建执行全部归档与审计写入并读回校验，绝不覆盖既有路径。
- `src/context.ts` 计算 内容摘要 摘要、本地用户身份与调用者工作区解析；`src/tool.ts` 构造共享工具 schema、参数校验、渲染与 `scan`/`propose`/`apply` 分发。
- 审计计划在首次归档或活动改动前写入：工作区为 `.dsh/refresh/audit/<runId>/plan.json`，全局为 `$DSH_HOME/memory/refresh/audit/<runId>/plan.json`。归档检查点与逐项结果各自是不可变文件，因此步骤间中断后仍可读取计划、归档与最后完成步骤。

<a id="model-experience"></a>

## 模型体验

### The shared refresh protocol tools

#### What the model sees

模型对每个所属领域看到各一个工具。两个工具都只暴露 `action: scan | propose | apply`，目标必须是 scan 返回的稳定引用。scan 输出列出各领域可用性与目标引用、版本、摘要、生效时间与概要。propose 返回不透明候选 id 与精确预览，理由标为 `reasonAuthor: agent judgment`，包含将退出的精确活动文本、解析后的证据、归档位置、保留说明与恢复指令。apply 返回 run id、审计路径、逐项状态、归档/活动位置、最后完成步骤与恢复细节。

#### Token effect

内核自身不增加工具或提示词段；每个所属插件在挂载处为 root agent 贡献一个固定工具 schema。结果受限于各领域可用性、扫描目标、预览与逐项结果。

#### KV Cache effect

两个所属工具都不改提示词段或更早消息；工具 schema 保持稳定，调用结果作为普通工具结果追加在可复用前缀之后。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 候选仅存在于进程内存；重启或卸载即失效。
- 规则与技能的生效时间来自绑定观察到的 store 版本的写入时间或后端修改时间；二者都不可用时不能以观测证据退场。
- 证据校验是机械检查；语义充分性仍由调用方 agent 判断。
- 内核不包含 UI、斜杠命令、RPC、定时器或自动钩子。

<a id="dev-note"></a>

### 开发备注

测试覆盖只读 scan/propose、证据拒绝、候选绑定、重放/过期、stale 变更、归档失败与部分失败审计可读。运行 `pnpm exec vitest run packages/uitstalie/refresh/tests packages/uitstalie/memory/tests/refresh-global.spec.ts`。
