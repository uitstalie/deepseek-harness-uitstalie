---
description: "FWK refresh agent 工具：对当前工作区规则、技能与术语执行只读扫描、带证据校验的 propose 与先归档后条件退场。"
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh

[English](README.md) | 中文

## 概述

`dsh-refresh` 是 FWK 拥有的 `refresh` agent 工具。它通过通用 `dafeiyu` 贡献注册唯一一个 `refresh` 工具，动作为 `scan`、`propose` 与 `apply`；没有删除动作、UI、斜杠命令、RPC 或确认卡片。它只管理调用者当前已注册工作区：通过 store-atom 管理 `.dsh/rules` 与 `.dsh/skills`，通过可选 workspace-tools `workspaceTerms` 服务管理当前 `.dsh/projects/terms.md` 词条。它从不读写 `$DSH_HOME/memory`，不以归档或审计文件为目标，不改写文本，也不接受原始路径、通配、`..` 或跨工作区目标。`doctor` 保持不变且只读，不调用 refresh。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

FWK core 在 `doctor` 与 `store-atom` 旁插入 `refresh` 行；停用或卸载该插件行会一起撤下工具与内存候选。插件需要 `ctx.dafeiyu` 与 `ctx.tools`；`ctx.dshStore` 与 `ctx.workspaceTerms` 按调用读取，因此 scan 可把未挂载领域报为 `unavailable`，已挂载领域的读取失败报为带诊断的 `failed`。调用者会话必须能解析到已注册工作区；不会回退到其他工作区或全局根。

`candidateTtlMs` 以毫秒配置候选寿命（默认十分钟）。重启或卸载使全部候选失效。只读会话的 apply 会被拒绝。

<a id="understand-the-implementation"></a>

## 理解实现

- `src/index.ts` 构造一个共享 `RefreshEngine` 并注册工具贡献；`src/adapter.ts` 实现工作区领域适配器。
- Scan 列出每个受管规则与技能文件，带观察到的 store 版本、精确文本 内容摘要、生效写入时间与首行摘要；术语来自当前 `terms.md` 快照，带文档版本、文档摘要、行摘要与由确认日期得到的生效时间。Scan 从不创建 `.dsh`、`refresh/`、归档或审计路径。
- Propose 通过 `@deepseek-ai/dsh-refresh-core` 解析证据：只有 `sessionQuery.readEvent` 读取的宿主记录事件有效。真实人工决定要求 `user/message` 且宿主记录 `source.kind === 'user'`；workspace/agent 投递使用在 dsh-llm 与 dsh-session-controller 中新增的独立 `workspace-message` 来源种类，其他注入 user 角色消息保留各自来源种类。工具观测要求所属 workspace-tools 工具的成功非错误 `tool/result`，且只能退场声明为 `fact` 的术语；规则、技能、约定与偏好拒绝工具观测。证据必须严格晚于目标生效时间，摘录必须逐字出现。
- Apply 校验整个选中 id 子集（未知、过期、已用、重复、绑定其他用户/会话/工作区或只读均拒绝），同步消费子集，写入不可变 `.dsh/refresh/audit/<runId>/plan.json`，随后逐项重读并复核版本、摘要、证据与更新的现行知识。规则与技能把整份原文存为 `content.md` 并在 `.dsh/refresh/archive/<runId>/<candidateId>/` 下写 `manifest.json`；术语归档整份 `terms.md` 与 `entry.txt`。归档写后读回并校验 内容摘要，之后才以期望版本调用 `deleteRule`、`deleteSkill` 或 `workspaceTerms.retire`。每个归档检查点与结果各是条件创建审计文件。归档失败时活动目标不变；归档成功但退场冲突/失败时报告 `stale`/`failed` 并同时给出归档与活动位置，不盲目重试。
- 恢复仅由人工执行：规则用 `manage_rules`，技能用 `manage_skills`，术语用 `workspace_records append`；清单与审计记录给出路径、摘要与工具。

<a id="model-experience"></a>

## 模型体验

### The `refresh` tool

#### What the model sees

模型看到一个 `refresh` 工具，`action: scan | propose | apply`。Scan 返回各领域可用性与稳定引用。Propose 返回一次性不透明候选 id 与精确预览，理由标注 `reasonAuthor: agent judgment`。Apply 返回逐项 `retired`、`stale`、`failed` 或 `not_attempted`，带归档/活动路径、最后完成步骤、恢复细节与计数，不作全有或全无声明。

#### Token effect

工具声明为启用 FWK core bundle 的宿主工具面中每个 root agent 增加固定 schema。Scan 输出受受管条目数量约束；propose 与 apply 渲染简洁预览与逐项行，不倾倒无关内容。

#### KV Cache effect

工具 schema 稳定，属于工具前缀；结果作为普通工具结果追加在可复用前缀之后，scan、propose 或 apply 不改动任何提示词段。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 候选仅存在于进程内存并在 `candidateTtlMs` 后过期；重放、未知、过期及跨会话/本地用户/工作区的 id 一律拒绝。
- 进程启动前已存在的规则与技能在本地后端可报告修改时间时以其为生效时间；时间未知则无法以证据退场。
- 术语确认时间为日期粒度（UTC 日初）。
- Refresh 不改写或重排文本，不触碰 AGENTS.md、生成索引、源码、普通文档、历史 decisions/outputs、进行中的 state、会话日志、配置、凭据、归档或审计。
- 自动清理、UI、斜杠命令、RPC 与删除动作不在首版内。

<a id="dev-note"></a>

### 开发备注

真实组合测试使用隔离临时工作区与隔离 `$DSH_HOME`，挂载本地文件系统、store-atom、真实 session query 引擎、workspace-tools、dafeiyu 与 refresh 插件。运行 `pnpm exec vitest run packages/uitstalie/refresh/tests`。
