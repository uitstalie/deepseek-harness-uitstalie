---
description: "工作区信息工具集：按已注册工作区限定作用域的 workspace_sessions、workspace_tasks、workspace_message、workspace_artifacts、workspace_records 与 read_inputs，以及它们聚合或投影的持久任务、消息、产物与项目记录状态。"
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-tools

[English](README.md) | 中文

## 概述

`dsh-workspace-tools` 提供工作区信息工具集。插件行启用期间，它向 `dafeiyu` 组织者注册一条通用贡献，因此普通工作区会话与 super agent 共用同一套契约；停用或卸载该行时，贡献、工具与提示词段一起撤下。会话来自 `ctx.sessionQuery`，工作区及其会话账目来自 `ctx.workspaceRegistry`，产物内容来自工作区目录。派发任务、回执、消息与产物引用保存在 `$DSH_HOME/workspaces/<workspace-id>/` 下；项目记录保存在 `<workspace>/.dsh/projects/` 下。存储路由、镜像、迁移与活动工作移除保护归内置 `@deepseek-ai/dsh-workspace-storage` 所有。

## 目录

- [使用本包](#use-this-package)
- [工具](#tools)
- [作用域](#scope)
- [存储](#storage)
- [注册表双写](#workspace-registry-dual-write)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

该内部包由 `@deepseek-ai/dsh-uitstalie-workspace` bundle 插入，Web 与 Desktop profile 默认安装并选中它。直接组合在组织者、存储、会话查询、文件系统、工作区注册表与内置 workspace-storage 各行之后挂载本行：

```yaml
- id: workspace-tools
  name: '@deepseek-ai/dsh-workspace-tools'
```

提供者注入 `dafeiyu`、`dshStore`、`sessionQuery`、`workspaceRegistry` 与 `fs`；没有工作区注册表的 profile 会拒绝加载。

<a id="tools"></a>

## 工具

工作区复合工具及其投影、`workspace_records` 与治理类工具以 `minRole: 'subagent'` 注册；`read_inputs` 以 `minRole: 'super'` 注册；调用者的工作区是默认作用域。读取对能看到该工具的每个 agent 开放；变更在工具内部检查调用者角色。

每个复合工具还为每个动作投影一个细粒度工具，名为 `<composite>_<action>`（例如 `workspace_sessions_run` 或 `workspace_tasks_receipt`）。投影固定动作、只保留该动作的参数，并声明自己的 `minRole`（读取为 `subagent`，变更为 `agent`），因此 preset 可以只放行一个动作而不必承担复合 schema。工具面保留全部动作集时仍注册并使用复合工具；两种形式调用同一实现。

投影以 `deferLoading: true` 声明：注册表默认保持延后，preset 的 `tool-face` 会激活其 `allow` 名单点名的投影，使它们在该工具面的首次请求即加载；未放行该投影的工具面永远不会加载它，因此拆分不会放大该工具面。

| 工具 | 动作 | 结果 |
|---|---|---|
| `workspace_sessions` | `list`、`list_workspaces`、`get`、`run`、`start`、`append`、`prompt`、`stop`、`abort`、`fork`、`archive`、`compact`、`delete`、`job_kill`、`job_adopt` | 会话摘要：状态、当前 turn、当前活动、最新进度与任务 id；`get` 另返回近期进度、排队收件箱数量、产物数量、名册的创建者与归档者戳，以及 live 会话的 `contextUsage`：下一条请求的预计占用除以目标路由的窗口。`run` 默认新开会话；显式传 `sessionId` 时才复用该会话并投递一段文本。`new_session: true` 与 `start` 也会新开会话。`run` 与 `start` 接受结构化 `handover` 对象（`oldSessionId`、`whatToCheck`、`completed`、`state`、`keyPaths`、`nextStep`），由它生成新会话的首条任务；两者都回 `scope: { requested, resolved, defaulted }`，让默认使用调用方工作区的行为可见。带 `taskId` 的派发必须覆盖任务的验收点。`stop` 接受 `scope`：`turn`（默认）只取消正在跑的 turn，把仍在运行的 job/subagent 以 `owned-by-stopped-turn` 状态列入 `boundWork`，在配置的绑定窗口内可用 `job_kill` 杀掉或 `job_adopt` 保留并解除窗口；`work` 取消 turn 及其名下的 subagent/job（`reaped`），把脱离进程组仍存活的进程列在 `escaped`；`all` 还会终止 token 扫描到的脱离进程，并在 `escaped` 报告结果；每个 scope 都列出未杀掉的工作，不允许静默幸存。`abort`、`fork`、`archive`、`compact` 控制会话；宿主没有会话删除 API 时 `delete` 直接拒绝。会让工作区同时运行会话数超过 `maxRunningSessions`（默认 5）的 `run`/`append` 以 `WORKSPACE_PILEUP` 拒绝，列出运行中的会话与处置选项，不静默堆积。复用已有会话受两条规则约束：turn 数超过 30 的目标在接收前以 `WORKSPACE_SESSION_TURN_LIMIT` 拒绝，remedy 用 `new_session: true` 新开会话并在交接单里写明旧 `sessionId` 与要查什么；占用达到或超过 30% 上下文门的目标在空闲时先自动 compact 再复用，运行中的目标则在接收前以 `WORKSPACE_SESSION_CONTEXT_GATE` 拒绝，remedy 让调用方先 stop 再重试。compact 被拒时保留引擎的 `code`：`code=summary`（工具错误码 `WORKSPACE_SESSION_COMPACT_NO_REDUCTION`，或 `compacted: false`）压不出更小的历史，remedy 改为用 `new_session: true` 新开会话、交接单写明旧 `sessionId` 与要查什么；`code=busy` 表示 turn 仍在运行或有另一个压缩持有锁。宿主测不到占用的目标照常投递，并在结果里标 `unmeasured`；`start`、不传 `sessionId` 的 `run`、`fork` 不复用目标 |
| `workspace_tasks` | `list`、`get`、`create`、`update`、`receipt` | 按状态与 assignee 过滤的任务摘要；`get` 返回任务、其回执、目标会话与产物引用；`create` 只要求 `workspace` 与 `goal`，`acceptance`、`boundaries`、`outputForm` 与 `taskType` 直接记录任务 brief；`update` 推进状态机并接受 `requestId`；`receipt` 追加执行方报告，是进入 `done` 的唯一路径 |
| `workspace_message` | `send`、`read`、`status`、`retry`、`edit`、`retract` | `send` 投递一条消息或追问（可带产物引用），返回消息 id、状态、投递回执、按目标递增的 `deliverySeq` 与实际 `used` 模式；重复 `requestId` 返回第一次的结果。`mode: "queue"`（默认）在下一个回合边界准入，目标运行中时把消息暂存在工作区队列，超过 `queueLimit`（默认 4）时合并成一条 `[workspace_message digest]` 并把原文写入 spill；目标空闲且消息超过 `queueMessageTtlMs`（默认 10 分钟）或 `queueTurnTtl`（默认 2 个 turn）时降级为不唤醒的收件箱记录。`mode: "steer"` 在目标运行中时取消当前步并报告 `used: "interrupt"`，目标空闲时回退为排队并标 `fallback: true`。同一 `replyTo` 链的第 3 条纯确认消息只记录、不唤醒（`suppressed`），正文写 `reply-required: yes` 可覆盖。`read` 按 id 读一条消息，或按目标会话分页读消息；`status` 报告投递状态、失败原因与尝试次数；`retry` 用同一身份重发一条 `failed` 消息；`edit` 只改写你自己仍待生效的下一 turn 排队消息正文，保留 messageId、队列位置与来源头；`retract` 移除该待生效项并把账本记录标为 `retracted`（保留审计）；两者对已 steer、steer 回退、已合并 digest、已过期、已消费、已撤回或非原发送者的请求都明确拒绝且不改状态 |
| `workspace_artifacts` | `publish`、`reference`、`request`、`requests`、`grant`、`list`、`resolve` | `publish` 对工作区根内的一个文件计算哈希并记录不可变引用；内容未变时重复发布返回已记录版本。`reference` 把已发布引用挂到消息或任务。`request` 在调用者自己的工作区里立即解析，跨工作区时在持有方决定前回答 `pending`；`requests` 列出本工作区持有的待处理跨工作区请求，`grant` 记录持有方按版本限定的授权或拒绝及其有效期。`list` 返回每个产物的最新引用；`resolve` 用记录版本比对文件，回答 `ok`、`changed`、`missing` 或 `denied` |
| `workspace_records` | `read`、`append`、`upsert`、`sync` | `read` 返回 `.dsh/projects/{terms,decisions,state,outputs}.md` 之一，或把它报告为不存在的 `Not recorded`；`append` 向 `terms.md` 追加一条术语行并拒绝已存在的术语，`upsert` 原地替换该行；`sync` 从机器记录显式重建三份生成投影，覆盖手改并报告逐文件的 `created`/`written`/`unchanged`/`failed` 与 `drift`，以及 `.dsh/.gitignore` 的结果与 warnings |
| `read_inputs` | 无（固定调用） | 面向 super agent 的只读意图参考：返回落地与否的 referents 及候选项、触发的 scenarios、指标集合、`decision`（`ask`/`propose_plan_and_verify`/`act`/`stop`）、可选的 `ask_if` 问题、要求的 `confirmation`，以及 `missing`/`problems`；不写状态、不改文件、不阻断任何其它工具 |
| `workspace_overview` | 无（固定调用；可选 `workspace`、`cursor`、`limit`、`since`） | 只读按需运行态总览：已注册工作区及计数与可选只读交付事实（缺失或未知读作 `unknown`，绝不显示 `clean`）、活动会话、带最近回执摘要的未结任务、当前写预留，以及确定性需处理事项（`blocked`/`waiting_review` 任务、失败或排队消息、孤立预留、被拒的写获取）。super agent 默认看到全部注册工作区，其他 agent 只看本工作区。结果稳定排序并按段有界分页返回游标；`since` 只返回变化项，无法可靠比较时返回完整快照并带 `reset: true`。它不写任何存储、不调用模型、不写记忆，也不读取或重绘 `.dsh` 索引与记录。 |

`list` 动作用不透明 cursor 分页，默认 20 条、上限 100 条。摘要会限制文本长度；原始 turn 仍由 `session_event_read` 读取，文件正文仍由 `read` 读取。

**工作区项目记录。** `workspace_records` 读取或维护 `<workspace>/.dsh/projects/` 下的四份项目文档：`terms.md` 是工作区术语的唯一真源，`decisions.md`、`state.md` 与 `outputs.md` 是工具集机器记录的生成投影。`read` 返回一份文档，或把它报告为不存在的 `Not recorded`；`append` 与 `upsert` 向 `terms.md` 写入一条术语行，并强制其固定头、条目行格式与 200 条上限；`sync` 从决策账、案件状态卡、任务回执与产物显式重建三份投影，并报告逐文件结果、`drift`、`.dsh/.gitignore` 结果与 warnings。真源写入从不自动刷新投影。三份投影带固定生成头与一行 `body-sha256` 摘要；`decisions.md` 保留常驻集合加至多 50 条最近闭环行，`state.md` 列出至多 20 个开放案件加当前案件，`outputs.md` 保留至多 50 行，行数超出时各带一行指向真源的溢出说明。`sync` 与术语写入会确保 `<workspace>/.dsh/.gitignore` 含 `projects/`。读取应用与写入相同的命名空间校验，缺失文档如实报告而不以空文档代替；工具要求调用方工作区会话，`workspace` 默认取调用者的工作区。

**只读意图参考。** `read_inputs` 是仅 super 可见的只读工具。它接收 `user_text` 与 `planned_action`（均必填）以及可选的 `workspace` 与 `history_hint`，读取已解析工作区的四类项目记录、工作区规则与根 `AGENTS.md`、`README.md`、`CLAUDE.md`，并返回 `referents`、`scenarios`、`indicators`、`decision`、`ask_if`、`confirmation`、`missing` 与 `problems`。缺失文档进入 `missing`，读不出或校验不过的进入 `problems`，`prior_correction_rate` 取工作区决策账中被否决决策的占比。它不写状态、不改文件、不阻断任何工具。

**决策账与状态卡。** 每次派发向 `<home>/workspaces/<id>/decisions/log.jsonl` 追加一行：`{ id, at, request, judgment, target, result, pointer: { sessionId, seqFrom, seqTo, taskId }, dispatcherSessionId, dispatcherTurn }`。行里记明是谁做的判断：`dispatcherSessionId` 是发出调用的会话，`dispatcherTurn` 是它日志里的轮次，因此 `workspace_tasks` 的 `action: "decisions"` 带 `dispatcherSessionId`（再带 `turn` 就只看某一轮）即可回答该会话在该轮决定了什么，不必重放它的日志。另有三种不是 `workspace_sessions` 的派发也写行：`workspace_message.send` 在把文本交给 host controller 之前写、`workspace_tasks.create` 在指名了将执行该任务的 `targetSessionId` 时写（新任务的 `decisions` 记下该 id）、委派由 subagent 运行时在子代理建立后经 `workspaceDecisions` 服务上报；没有目标会话的 `create` 只是规划没人接手的工作，不写行。消息行或任务行写不进去时该调用被拒（`WORKSPACE_DECISION_UNRECORDED`），不会在没有记录的情况下派发。行也记一种没有派发的判断：`workspace_judgment` 接问题、结论与理由，写下一行 `kind: "judgment"`，并带上派发方与轮次。它由 agent 显式写入：没有任何机制自动记判断，因为把每个闪念都写进账本只会把要紧的那些埋掉：这两类行存在的理由是：自行开工与决定不派发，读者否则只能猜。判断行没有指针，因为它没有把工作交给任何目标；写下的那一刻即闭环，因此和其他已完成的决策一样会老化进归档。`workspace_tasks` 的 `action: "decisions"` 可按 `kind`、`dispatcherSessionId`、`turn` 过滤，而字段出现之前写下的行读作 `dispatch`。`workspace_sessions` 的行由派发方（`run` 与 `start`）在投递文本之前写入，不依赖 executor：写账失败就不投递，报 `WORKSPACE_SESSION_DECISION_UNRECORDED`；投递被 host 拒绝时再追加一条 `result: "failed"` 的行，原 pending 行原样保留。task 只存决策 id（`decisions`）与最新状态卡版本（`stateVersion`），因此任务到决策的索引可由账本与 task 记录重建。状态卡是两个文件：`state/workspace.md`（开放案件索引，每案一行）与 `state/cases/<task-id>.md`（诉求、判断、目标、状态、下一步、decision ids）。每次写入生成 `{ version, hash }`：整数版本加正文 `文档摘要` 的前 12 位；读取时 hash 由正文重算，所以只改正文不改头也能被发现。`workspace_tasks.receipt` 可带上开工时读到的 `stateVersion`；版本或正文 hash 任一不同即把该回执标记为 `stale`（回执照常落盘），task 记 `stateStale`；`run`/`start` 发现 task 记录的 `stateVersion` 已不再描述当前案件卡时也在结果里回 `stale`。`workspace_tasks.get` 返回这两个字段，不新增只读工具。收尾由 `receipt` 自带 `status: done` 完成。`update` 可置 `in_progress`、`waiting_review`、`blocked` 或 `cancelled`，但拒绝 `done`：关闭任务只有 `done` 回执这一条路径。`create` 会写出该任务的状态卡第 1 版，因此本版本建立的任务从存在起就有卡可引；`done` 回执必须带上当前 `stateVersion`（由 `workspace_context` 读取）。状态卡上线前写入的任务记录没有卡：它的 `done` 回执须改为引用该记录的 `updatedAt`（参数名 `taskUpdatedAt`），由该回执生成第 1 版并在结果里返回；引用与记录已不符时把回执标记为 `stale`，但不阻断。

**决策行的常驻面。** 账本 append-only、永不裁剪，看到什么由读决定：`workspace_tasks` 的 `action: "decisions"` 返回常驻集合：全部未闭环行加上最近的闭环行（`decisionResidentClosedRows`，默认 7）：其余行的 id 放在 `archived` 里；同一动作带 `query` 时按决策 id 或检索词读档案。闭环超过 `decisionPointerTtlDays`（默认 7）天的行保留五要素、丢掉 `pointer` 并标 `pointerExpired`，旧决策不会把当年的推理拖回对话。闭环在读取时算出：行所指任务进入 `done` 或 `cancelled` 即闭环（`closedAt` 取该任务的 `updatedAt`）；行没有任务时，投递失败即闭环。没有计时器，年龄在有人读的时候才算。账本本身按月在物理上分段：行一旦离开常驻集合，`scripts/workspace-decisions-segment.ts` 就把这些闭环行搬进 `decisions/<YYYY-MM>.jsonl`，把每个文件的月份、行数与时间范围记进 `decisions/index.json`，并把活动的 `decisions/log.jsonl` 重写为不含这些行的版本。读取时按追加顺序合并索引记录的片段与活动文件，所以一行始终由它所属的月份回答；中途中断也无害：行先进片段、再写索引、最后才重写活动文件，崩溃留下的是一行同时出现在两处，读取按 id 合并。索引记了却读不出的片段以 `WORKSPACE_RECORD_CORRUPT` 失败，而不是当作更短的历史。

**Review。** review 以 `subagent` 任务执行，prompt 限定只读并只给结论：`reviewer` 档位保留但不再用于 spawn：结论由 reviewer 用 `workspace_message.send` 回复。

`start`，以及 `run` 新开会话时，会把派发者的权限策略以 `source: 'delegation'` 事件写进新会话的日志：`auto` 或 `danger-full-access` 预设、派发者的有效 sandbox 模式，以及固定的 `never` 审批策略（被派发的会话不直接询问用户，而由派发者转达问题）。组合里没有预设、sandbox 策略或审批服务时，对应事件省略，派发照常进行。

任务绑定的完成通知是一条独立、只负责通知的路径。`completionNotice: task-bound`（原始 `Config` 默认 `off`；随附 workspace bundle 设为 `task-bound`，显式 `off` 恢复旧行为）打开后，一个在被任务记为 `targetSessionId` 的会话里结束的 turn，会向该任务的 `dispatcherSessionId` 发一条排队的用户消息，首行以 `[workspace-task-settled]` 开头；空闲的派发方会被唤醒开新 turn，运行中的派发方则在当前 turn 结束后处理。该 turn 已经发过带任务的消息时不再通知，由通知开启的 turn 也不产生通知，因此不会成链。只有 `pending` 与 `in_progress` 任务会通知；`waiting_review`、`blocked`、`done` 与 `cancelled` 任务停止通知。一个任务在 `noticeTtlMs`（默认一天）内最多收到 `noticeMaxPerTask` 条（默认 32）。投递失败、没有控制器或派发方已归档时只记日志，绝不让执行方的 turn 失败。在 `workspace-tools` 行上配置 `completionNotice: task-bound` 即可启用。

投递是一次显式工具调用。`workspace_message.send` 校验目标会话、引用的产物版本与调用者作用域，再把受限正文（600 字符）交给宿主会话控制器。一个 turn 不调用 send 就不投递消息；唯一的回合结束投递就是上面的任务绑定完成通知。同工作区发送始终允许。跨工作区发送有三种授权：调用者工作区里的任务绑定（`targetSessionId` 是调用者、`dispatcherSessionId` 是目标）；super agent 主动发起投递；或回复一个已经向调用者工作区投递过的会话。每次跨工作区投递都会在接收方工作区记录一条派发关系，因此接收方只凭 `targetSessionId` 就能回复，不需要任务，也不怕重载。 这条关系同时以 `workspaceDispatchRelations` 服务发布：会话检索工具在放行跨工作区读取前只问它一个问题：这个调用方是否派发进了那个目标。答案只认这一对、认方向，所以「收到过投递」不等于「可以读发送方」。`priority: "urgent"` 必须给出三种已校验 `urgentReason` 之一（目标正在执行错误结论、危险操作停止令、用户指令变更），并 steer 目标当前步骤；目标空闲时回退为排队。显式 `mode` 参数区分两种意图：`steer` 取消运行中目标的当前步并把文本送入下一步（`used: "interrupt"`），目标空闲时回退为 `queue`（`fallback: true`）；`queue` 不打断，并应用工具表所述的每目标队列上限、digest spill、TTL 降级与确认线程闸门。目标忙时三条路径是 `workspace_sessions_abort`（取消正在跑的 turn 后再投递新文本）、`mode: "steer"`（取消当前步并把输入注入下一步，不提供撤回/覆盖）与 `mode: "queue"`（下一 turn 输入）。只有原发送会话能对自己仍待生效的下一 turn 排队消息执行 `workspace_message.edit` 或 `workspace_message.retract`：edit 保留 messageId、队列位置与来源头只换正文；retract 移除待生效项并把状态记为 `retracted`，同时保留审计记录。已 steer、steer 回退、已合并 digest、已过期、已开始、已消费或已撤回的消息都明确拒绝且不改状态；回合结束 flusher 与 edit/retract 共用按目标的串行器，对收件箱项的检查与修改同步完成，因此不会与目标声称消费产生竞态。每个投递头都带投递序号（`seq`）与消息 id，回复带 `re: <原消息 id>`，发送方按 id 配对回执而不是按到达顺序。没有回合结束的 reply gate：由投递开启的 turn 未回复时正常结束，不再注入提醒；面向人的提醒走桌面通知通道，不进入模型 turn 输入。

产物引用在发布时不可变：`{ artifactId, workspaceId, path, sha256, size, version, kind, sessionId, taskId?, createdAt }`。产物 id 按 `workspace|path|kind` 稳定；文件变化后再发布追加一个版本。消息或任务保存被引用的 `artifactId`、`version` 与 `sha256`；之后文件变化不会改写引用，`resolve` 报 `changed` 或 `missing`，不会静默跟随新内容。

`workspace_tasks.create` 只要求 `workspace` 与 `goal`；`acceptance`、`boundaries`、`outputForm` 与六类 `taskType` 分别缺省为空列表、空列表、空列表与 `other`。任务 brief 直接记录；工作区意图卡已退役，因此 `create` 与 `receipt` 把旧字段（`intentId`、`intentVersion`、`coverage`、`nonCoverage`、`alignment`）作为退役参数拒绝。`receipt` 追加执行方报告；`done` 回执必须引用它读过的状态卡 `stateVersion`，没有状态卡的任务改用 `taskUpdatedAt`，引用过期只标记 `stale` 而不阻断 `done`。

<a id="write-lease"></a>

## 写租约

一个 checkout 同一时刻只有一个写者；写者在忙时，后来的写入按到达顺序排队等待。插件包住 `tools/execute`：每次写类调用在工具主体运行前获取工作区写租约，主体结束就立即归还，因此两个会话是按调用轮流使用 checkout，而不是由一个会话占满整个 turn。读类与豁免类调用永不获取；每个工具在注册时通过 `ToolDefinition.lease` 声明自己的类别，运行时构造且缺少声明的定义按写处理，守卫会按工具名报告一次。租约记录在 `$DSH_HOME/workspaces/<key>/lease.json`，键是已注册工作区 id 或规范 checkout 的哈希；等待中的调用排在旁边的 `lease-queue.json`；每次获取、入队、拒绝、回收、释放与丢失都向 `$DSH_HOME/logs/workspace-lease.jsonl` 追加一行 JSON。

- 发现租约被占用的写入进入先进先出队列：每个调用追加一条带单调序号的条目，只有排在队首的调用才能拿到租约，因此到达顺序就是获准顺序，后到的调用绝不会插到先到的调用前面。一个短命的 `lease.lock` 文件让每次“读—判定—写”在共享同一个 home 的所有进程之间保持原子；等待中的调用只是轮询记录与队列，并不占住 checkout。已经持有租约的会话再发起写类调用会立即重入，因此它自己的并行调用不会互相锁死。
- 等待超过 `queueTimeoutMs`（默认两分钟）的调用会离开队列，并以 `WORKSPACE_LEASE_QUEUE_TIMEOUT` 失败；消息给出持有者、队列位置，以及卡住的记录何时可被回收。`WORKSPACE_LEASE_HELD` 表示没有排队的拒绝，只在关闭排队（`queueTimeoutMs: 0`）时出现。调用被取消、会话结束 turn、或会话销毁时，等待者会离开队列，后面的调用照常推进。租约被别的会话回收后，旧写者以 `WORKSPACE_LEASE_LOST` 拒绝，消息给出当前持有者与记录可被回收的时刻。
- 租约在工具主体结束、持有者的 turn 结束、会话销毁、以及别的会话归档该持有者时释放；归档释放记为 `operation: "session archived"`，不碰其他租约，该会话不持有租约时也不做事。主体运行很久的持有者每隔几秒续期记录，队列因此不会回收仍在活动的写者；进程已消失、或一个空闲窗口（十分钟）内没有续期的记录会被队首回收，八小时硬上限始终生效。下一个写者回收过期记录，并把该记录的 fencing 代数加一。
- 类别来自每个工具自己的注册，守卫不再持有会与声明漂移的第二张名称表。`read` 覆盖不改动 checkout 内容的工具（`read`、`glob`、`grep`、会话／记忆／网页／IM 读取、`todo_write`、`present`、`skill`、子代理查询与 `read_inputs`）；`exempt` 覆盖 checkout 之外的控制面写入（`workspace_*` 记录及其投影（含 `workspace_records`）、记忆写入、子代理与 workflow 控制、定时任务、IM 发布、Office 转换）；`write` 覆盖一切改动 checkout 的工具（shell、文件编辑器，以及会把下载媒体写入工作区的 `im_read_file`）。`workspace_sessions`、`persona_state`、`plugin_manager`、`manage_rules`、`manage_skills` 与 `workspace_index` 按调用的 action 解析类别；复合工具的细粒度投影为豁免，`manage_rules`/`manage_skills` 的 `list`/`read` 取读类、`write`/`delete` 取写类，`workspace_index` 的 `status`/`check` 取读类、`refresh` 取写类。
- 配置：`mode`（默认 `enforce`；`observe` 只审计冲突、既不拒绝也不排队）、`idleMs`、`maxMs` 与 `queueTimeoutMs`。

<a id="scope"></a>

## 派发写预留

`run`、`start`、`append` 与 `prompt` 必须显式给出 `access: "read" | "write"`；没有默认值，缺失就是调用错误。写派发在投递前获取唯一的按工作区根写预留。记录位于 `$DSH_HOME/workspaces/<key>/write-reservation.json`，与写租约同键，不向 checkout 写入文件。冲突的获取在投递前以 `WORKSPACE_WRITE_RESERVED` 失败，报告持有工作区、会话、任务、标题与获取时间，追加一条有界冲突审计记录，不发送消息也不改变状态。只读派发不占预留，并把投递的工作绑定为只读，其写类工具以 `WORKSPACE_DISPATCH_READ_ONLY` 失败。每个写类工具先检查访问绑定与预留，再走逐调用写租约；控制面豁免工具不受影响。

任务绑定预留在任务处于 `pending`、`in_progress`、`waiting_review`、`blocked` 期间保持，在 `done` 或 `cancelled` 时释放；`stop`、`abort`、`archive` 与 `delete` 释放目标会话的预留。未带 `taskId` 的写派发只保持到消费回合结束，空闲回合不会释放任务预留。交接给新会话需要旧持有者先释放或被停止。持有进程死亡、目标会话已归档或缺失、任务已终止或缺失的记录视为陈旧，在启动时与获取检查记录时回收；释放、回收或转让后的绑定按代次隔离，旧工作的写类工具被拒绝，直到新的写派发取得新代次。没有绑定的会话在其工作区根存在当前预留时被拒绝并得到持有者事实，且不能驱逐持有者。

## 作用域

调用会话的工作区，是注册表中列出该会话的那条账目，或规范路径等于该会话规范 cwd 的已注册工作区。调用只有在给出已注册 id 时才能访问其他工作区，且该读取会写入宿主日志。目录路径、未注册 id 与已注册工作区的子目录都得到同一个拒绝：先把该目录注册为工作区。id 不在已解析工作区账目上的会话在工作区里不可见，因此跨工作区问题不会被隐式回答。`workspace_message.send` 可以用已注册 id 访问别的工作区，也可以直接按目标会话自身的注册解析：super agent 可以主动发起跨工作区投递，任务绑定可以授权一次回传，任何会话都可以回复一个已经向调用者工作区投递过的会话。每次跨工作区投递都会记录在接收方工作区。

任务创建与每次任务状态变更对工作区内 agent 开放；被指定为任务目标会话的会话可以更新该任务并追加自己的回执。`requestId` 全部可选：省略时工具自动生成，给出时重试幂等。

<a id="storage"></a>

## 存储

记录位于 `$DSH_HOME/workspaces/<workspace-id>/` 下：`tasks/<taskId>.json`、`messages/<messageId>.json`、被合并或溢出的原始消息正文 `messages/spill/<messageId>.txt`、回复关系用的 `dispatches/<sourceSessionId>~<targetSessionId>.json`、`artifacts/<artifactId>.json`、`grants/<artifactId>-v<version>.json`、`requests/<requestId>.json`、名册用的 `sessions/<sessionId>.json`，以及各根旁的 `lease.json`/`lease-queue.json` 与 `write-reservation.json`。读取时逐文件校验，因为持久记录是不可信边界；与 schema 不符的记录以 `WORKSPACE_RECORD_CORRUPT` 失败，而不是被跳过。版本偏斜只有一条规则：读取方不认识的**顶层字段**保留而不拒读：字段留在解析后的记录上，下次重写会写回去，读取时把字段名记进日志。记录损坏仍然失败，因为 schema 认识的每个字段都照旧全量校验：类型不对、缺必需字段、枚举越界、文件不可解析都报 `WORKSPACE_RECORD_CORRUPT`。因此字段比写入方少的旧构建读到新记录时不会整个工作区读取失败：这正是过去新记录撞旧安装时的表现。产物记录保存每个已发布版本，`resolve` 用所选版本的 `文档摘要` 与工作区根内的文件比对。旧任务 JSON 上的退役意图卡字段继续作为惰性历史存储被接受：它们永不被解释、校验、由工具视图暴露，也不会由新任务写入。既有 `intents/` 目录不会被读取、列举、迁移、改写或删除。

**文档层。** 工作区的 `.dsh/projects/` 目录保存模型读取的四份 Markdown 项目记录文档：`terms.md` 是术语的唯一真源，`decisions.md`、`state.md` 与 `outputs.md` 是生成投影。机器真源仍留在 `unified` 模式的 `$DSH_HOME/workspace/<workspace-id>/` 下与其它模式的 `$DSH_HOME/workspaces/<workspace-id>/` 下：包括决策账、状态卡、任务与回执、产物记录、消息、授权、请求、投递关系与名册。投影只由显式的 `workspace_records sync` 从该真源重建，`<workspace>/.dsh/.gitignore` 含 `projects/`，使这些文档不进入版本控制。

插件提供 `ctx.workspaceTerms`（`src/terms-service.ts`）用于工作区术语列举与按词条条件退场；当前没有模型工具消费它：`list`/`read` 报告当前 `terms.md` 快照的文档版本、文档 文档摘要、精确词条行、行摘要、由确认日期得到的生效时间与概要；`retire` 在期望文档版本、文档摘要与行摘要下只删除一个词条行，校验剩余文档，保持文件头与其他行不变，并执行一次无重试的条件替换。当前投影集不从术语派生，因此无需写投影。由 `workspace_message` 或完成通知投递的消息带受信任的进程内来源标记，记录为 `user/message` 且 `source.kind: 'workspace-message'` 并附带消息/发送方细节，绝不作为真实人工 `source.kind: 'user'` 输入；普通用户提示保持原有来源。

<a id="workspace-registry-dual-write"></a>

### 注册表双写

`$DSH_HOME/storages/workspace.json` 是由工作区注册表自己写入的带版本单元（`workspace` v2），消费方无从包裹这次写入。注册表用哪块介质由 `storage-domain` 的路由决定：`dsh-base` 引用的内置 `@deepseek-ai/dsh-workspace-storage` 组件注册 `workspace-route` 后端，`legacy` 与 `dual` 原样转发到该单元，`unified` 服务 `$DSH_HOME/storages-v3/workspace.json`。该组件还在领域设施上注册镜像（`ctx.storageDomain.registerMirror`），把每次已提交的注册表状态投影成 `$DSH_HOME/workspace/` 下的两个索引文档：`registry.json`（v1，条目加顺序、默认工作区、会话与投影缓存指针）与 `archived.json`（v1，两个注册表级会话集合：归档与置顶顺序，因此置顶与归档一样存在索引里，而不只在 v2 单元里）。整个窗口内 v2 单元仍是权威：镜像只读它，与它不一致的投影被拒绝写入，而不是被写下去。

`DSH_WORKSPACE_STORAGE` 选择模式；缺省或空串即 `legacy`。

| 模式 | 写入 | 读取 |
|---|---|---|
| `legacy`（默认） | 只写 v2 单元，不注册镜像 | 只读 v2 单元，不读索引 |
| `dual` | 先写 v2 单元，每次提交后再写两个索引 | 索引优先；没有索引时读 v2（计入计数）；两者都在且不一致时 `WORKSPACE_STORAGE_DIVERGED` |
| `unified` | 写路由后的单元（`storages-v3/workspace.json`）与两个索引 | 只读索引；只有单元而没有索引时为 `WORKSPACE_STORAGE_INDEX_MISSING` |

无法识别的取值在加载时以 `WORKSPACE_STORAGE_MODE_INVALID` 失败，而不是回落到某个布局。首次以 `unified` 打开时把 v2 单元的文档复制到路由后的位置，此后不再写 v2 单元；目标已存在则不覆盖，逐记录单元拒绝复制并报 `WORKSPACE_STORAGE_ROUTE_UNSUPPORTED`，不会开一个空单元。v2 单元继续可读，作为回滚副本与播种源。

模式同时决定工具集自己的记录落在哪里：任务、消息、决策、状态卡、成员关系、授权、请求、制品与投递关系，在 `unified` 下读写 `<home>/workspace/<workspace-id>/`，其余模式下读写 `<home>/workspaces/<workspace-id>/`。迁移按文件复制新根缺的文件，所以中途中断可续、统一布局运行期写下的文件不会被覆盖、回滚窗口内经旧根写入的记录会被下一次运行补上；状态文件记下复制内容树的摘要，因此只有内容确实没变时才报 `already-migrated`。记录从未复制过的库在 `unified` 下以 `WORKSPACE_STORAGE_RECORDS_UNMIGRATED` 拒绝，而不是服务一个空工作区。

`workspace/.dual-write.json` 保存窗口证据：`mode` 与写者在该模式下首次镜像写入的 `modeSince`；`legacyReadHits`（因为没有索引而由 v2 单元提供的读取数）与最近一次命中的 `lastLegacyReadAt`；`verifyDays`（verify 无差异的 UTC 日期，遇到失败即清空）；`lastVerify`（`at`、`ok`、`differences`、`mode`）；`lastMirror`（`at`、`ok`、可选 `error`）；`lastRollbackDrill`（`at`、`ok`、可选 `error`）。镜像在每次提交后记录自己的模式、模式起点与两项检查，`verify` 记录自己的结果与日期，回退读自己带上日期。文件存在却读不出时以 `WORKSPACE_STORAGE_COUNTER_CORRUPT` 失败，而不是当作「尚无命中」。

文档里的 `mode` 属于写者：只有镜像写入会设置它，它指的是实际投影索引的那个进程。`verify` 从不碰它：它把自己的环境记在 `lastVerify.mode`：因为诊断 shell 的 `DSH_WORKSPACE_STORAGE` 说明不了运行中的应用。还没发生过镜像写入时 `mode` 缺省，`status` 报「没有写者模式」而不是猜一个。

窗口需同时满足四条才关闭：`dual` 已满七天、每天 verify 均无差异、这七天内没有回退读、副本上的回滚演练成功一次。`status` 逐条报出四条判定与它读到的计数（`windowMaturity`），判定是证据而不是对原始计数的解释；开关本身仍是人的决定，因为计数说明不了人愿意承担多少风险。`scripts/workspace-storage-migrate.ts` 提供 `migrate`、`dry-run`、`rollback`、`verify`、`status`、`drill`（`--home` 缺省 `$DSH_HOME`）；`dry-run` 只读：报出复制会写多少文件与字节、目标根、会被保留而不覆盖的文件、搬不了的条目、按实测读取耗时折算的预计时长，以及这些结构字段的摘要，因此可以安全地对着线上库跑；`drill` 在临时副本上做一次回滚并记录结果，`rollback` 删除两个索引、迁移状态与计数，并按 `archived.json` 恢复 v2 单元的归档集合与置顶顺序。

因为存储组件随 DSH 安装而不再位于这个可移除包内，移除 workspace bundle 会保留现有工作区记录与存储访问。内置组件为 `@deepseek-ai/dsh-uitstalie-workspace` 注册移除保护：工作区会话仍在运行，或当前记录根下存在状态为 `pending`、`in_progress`、`waiting_review`、`blocked` 的派发任务时阻止移除。终态任务不阻止；不可读的任务记录会阻止移除，而不是当作非活动。没有活动工作时 Host 展示清理方案；工作区记录、会话、存储、项目文档、工作区 `.dsh` rules 与 skills、用户文件及其他 bundle 数据始终保留，从不提供删除。只有 profile 自有 tarball 副本与指向本 bundle 自有 `workspace-tools` 行的 profile patch 覆盖是可选项，默认保留。移除 bundle 从不删除数据，之后重装会复用它。

<a id="model-experience"></a>

## 模型体验

### 工作区工具集

#### 模型看到什么

工作区里的每个 agent 都看到这三个复合工具及其细粒度投影，加上 `workspace_context`、`workspace_overview`、`workspace_records`、`workspace_judgment`、`workspace_artifacts` 与 `ask_user_question_plus` 的固定 schema；super agent 还看到 `read_inputs`。所有 agent 都看到同一个名为 `workspace-directory` 的静态系统提示词段（order 700），写明已注册工作区数量，并指向 `workspace_sessions` 的 `action: 'list_workspaces'` 以取 id、标题、角色与会话数索引。该指针对每个会话相同，不含状态、任务或记忆数据，因此提示词前缀保持稳定；只有即将派发时才读取索引。静态的 `workspace-routing` 段还要求模型在用户未点名工作区时自动推荐合适的现有工作区或新建工作区选项；信息不足或不确定时向用户展示候选并确认后再派发或创建，绝不静默默认；它同时承载静态的派发与监督纪律（派发前与回答状态前查 `workspace_overview`、显式声明 `access`、收到 `WORKSPACE_WRITE_RESERVED` 不另起写者、收到报告或通知后刷新总览、回执只是证据、宣布完成前核对交付事实，以及不 sleep 不轮询）。结果是受限摘要：一页最多 100 条，活动与进度都是一行字符串，且不返回文件正文或对话记录。`workspace_sessions` 的 `action: 'get'` 回答“上一回合做了什么”：它从会话自己的日志返回近期进度与当前活动，因此模型查询会话存储，而不依赖 memory 通知。`workspace_message.send` 与 `workspace_artifacts.publish` 是仅有的投递路径：消息携带引用，已发布引用挂到消息或任务时不复制文件。`workspace_tasks.get` 返回任务 brief 与每条回执的状态引用，因此工作通过 brief 与回执协调。`workspace_records` 返回一份项目文档、一次术语更新或逐文件同步结果，并把缺失文档报告为 `Not recorded`；`read_inputs` 只返回参考意见、不写任何东西。

#### Token 影响

agent 可见这些工具时，每次请求的固定 schema 成本，加上每次调用的受限结果与静态 `workspace-directory` 指针（一行，与工作区数量无关；索引是单独的按需调用）。三个复合 schema 携带 action 枚举与过滤器，是这项贡献中最大的固定部分；`workspace_records` 与 `workspace_overview` 为每个 agent 增加各自的 schema，super agent 再多付一份 `read_inputs` schema。只放行投影的 preset 仅看到该动作的参数，并通过其工具面立即加载被放行的投影；commander 档使用经审计挑出的投影，完整 creator 面仍保留复合工具。

#### KV 缓存影响

在工具定义与可见性不变时前缀稳定。每个结果都是追加在可复用前缀之后的普通工具结果，调用不会让更早的条目失效。

<a id="known-limitations-and-deferred-work"></a>

## 已知限制与后续工作

- **`delete` 需要宿主 API** ： 宿主 `SessionController` 没有删除方法时 `workspace_sessions.delete` 直接拒绝；目前 `archive` 是唯一隐藏方式，会话日志仍留在磁盘上。
- **产物待处理请求只能拉取** ： 跨工作区 `request` 在 `<workspace>/requests` 下按请求会话与版本各排一条待处理请求；没有推送通知，持有方必须自己读 `workspace_artifacts.requests` 才知道谁在等。
- **写租约没有徽标** ： 会话列表不显示谁持有写租约；等待中的调用只在超时拒绝里报告自己的队列位置。
- **子代理写入在祖先的租约内执行** ： 若调用所属会话的某个祖先在同一进程内持有租约，该调用不再获取租约，因为它运行在那次祖先的工具调用内部；无关会话、或另一个进程中的子代理会话仍会排队。
- **每次 shell 调用都是写** ： 设计里的 shell 只读白名单未实现；`pwsh` 与任何终端工具都会获取租约。
- **状态是推导的，不是存储的** ： `running` 来自 live agent，`done` 来自注册表归档集合，`blocked` 来自最近一次 `turn/end` 原因，其余会话报 `idle`。
- **工作区会话扫描会读每个账目日志** ： `workspace_sessions` 在分页前为账目中每个会话折叠状态，因此会话较多的工作区每次 list 都要为每个日志付费。
- **token 扫描回收只在 Linux 生效** ： `stop --scope all` 读取 `/proc/<pid>/environ` 中 `DSH_SESSION_TOKEN=<sessionId>/…`；其它平台会报告不支持并记录，只停 job/活动注册表里的工作。`work`/`all` 不能暂停工作（`SIGSTOP` 不可移植）；用 `/proc` 还是 cgroup v2 仍未定。
- **`maxRunningSessions` 默认 5** ： 可在 `workspace-tools` 配置行覆盖该阈值。
- **确认启发式未实测** ： 线程闸门匹配短、无数字、无问号的确认正文；发送方可用一行 `reply-required: yes` 覆盖误判。
- **双写计数是参考值** ： `legacyReadHits` 由单个文件的读改写递增，两个进程同时计数可能丢一次。计数只会偏小；带时间的 `lastVerify` 记录才是窗口的权威依据。
- **投影只在显式 `sync` 时刷新** ： 真源写入不会改写 `decisions.md`、`state.md` 或 `outputs.md`；在 `workspace_records sync` 运行之前，投影可能落后于机器记录，且 `sync` 会覆盖手改。
- **`workspace_records` 需要调用方工作区会话** ： 它解析调用会话的工作区、用该会话的沙箱策略写入，并在写入前校验 `terms.md`、投影与 `.dsh/.gitignore`。
- **`read_inputs` 是仅 super 可见的启发式工具** ： 它只读四类项目记录、工作区规则与根 `AGENTS.md`/`README.md`/`CLAUDE.md`；其决策、指标值与确认要求都来自这份受限材料，缺失或读不出的文档报在 `missing` 与 `problems` 里，而不当作空文档。

<a id="dev-note"></a>

### 开发备注

- `src/api.ts` 在插件行生命周期上注册通用贡献；`src/tools.ts` 固定注册顺序；存储路由、镜像、迁移辅助与移除保护位于 `@deepseek-ai/dsh-workspace-storage`。
- `src/scope.ts` 负责工作区解析与跨工作区记录；`src/delivery.ts` 负责 `workspace_message.send` 的会话控制器接缝；`src/prompt.ts` 渲染工作区目录指针；`src/stop-scope.ts` 负责停止作用域与绑定工作登记表；`src/process-scan.ts` 负责 Linux `/proc` token 扫描；`src/message-governance.ts` 负责纯确认、线程、TTL 与 digest 规则；`src/store.ts` 负责任务、消息与产物目录及其读取校验；`src/paging.ts` 负责 cursor；`src/projects.ts` 负责项目记录文档、术语校验、ignore 行与投影构建器；`src/read-inputs.ts` 负责只读意图顾问。
- `tests/workspace-tools.spec.ts`、`tests/task-retirement.spec.ts`、`tests/projection-parity.spec.ts` 与 `tests/delivery.spec.ts` 通过真实 agent loop、组织者、存储、会话查询与文件系统运行，工作区注册表为内存实现。投递 spec 只替换宿主会话控制器，并记录被接收的 prompt。
