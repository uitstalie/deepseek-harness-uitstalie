# workspace-file 与 workspace-taskmanager：任务、消息与写租约设计

[English](coordination-runtime-decoupling.md) | 中文

状态：仅设计，未实现代码｜2026-12-31｜来源：用户关于「消息要么一口气一堆废话、要么完全没有消息；写锁频繁发生 stale」的指示，以及 2026-12-31 用户决定把 `workspace` 拆为两个具名插件 `workspace-file` 与 `workspace-taskmanager`｜本次修订以用户已定的两插件方案替换此前的泛化运行时名；当前实现仍如第 1 节所记；第 9 节区分已定决策、设计提案与待用户决定项。

> 目标设计说明：本文扩展并取代[派发控制与全局总览](dispatch-control-and-overview.zh.md) 第 3 节与第 6 节中写预留的所有权、生命周期与执行关系，并替换「任务终态释放预留」规则。目标形态是用户命名的两个插件 `workspace-file` 与 `workspace-taskmanager`；在迁移代码落地前，旧文档仍是当前已实现行为的记录；本文不改变任何现行代码、数据或安装版。

## 1. 当前实现与故障链

### 1.1 能力位于何处，停用 workspace 插件会带走什么

workspace 插件 bundle `@deepseek-ai/dsh-uitstalie-workspace` 通过 `packages/uitstalie/workspace-bundle/cordis.patch.yml:1-6` 插入唯一的插件行 `@deepseek-ai/dsh-workspace-tools`。该插件行是本文所涉能力的唯一挂载点。其 `apply` 位于 `packages/uitstalie/workspace-tools/src/api.ts:139-200`：提供 `workspaceTasks`，挂载 `workspaceWriteReservations`（`api.ts:147`），挂载逐调用写租约（`api.ts:151-158`），挂载任务绑定完成通知（`api.ts:159-163`），挂载消息队列刷新器（`api.ts:172-173`），并通过 `dafeiyu` 组织者注册 `workspace_sessions`、`workspace_tasks`、`workspace_message`、`workspace_artifacts`、`workspace_overview`、`workspace_context`、`workspace_records`、`read_inputs` 与 `workspace_judgment`（`api.ts:178-199`）。插件注入 `tools`、`dafeiyu`、`dshStore`、`sessionQuery`、`workspaceRegistry` 与 `fs`（`api.ts:72`）。

停用、卸载或移除该 workspace bundle 会同时撤回贡献、全部工具、两个提示词段、持久记录读写、租约守卫、预留守卫、完成通知监听器与回合结束消息刷新器；行级说明见 `packages/uitstalie/workspace-tools/README.md`，注册关系见 `api.ts:178-200`。`$DSH_HOME/workspaces/<workspace-id>/tasks/` 下的任务文件、`.../messages/` 下的消息文件、`lease.json`、`lease-queue.json` 与 `write-reservation.json` 仍留在磁盘上，但没有任何运行时为其服务：任务状态迁移与回执无法写入，消息无法发送或投递，租约无法获取或释放，不产生完成通知，启动时的陈旧回收也不执行。`@deepseek-ai/dsh-workspace` 的原生工作区注册表是独立的内置服务（`packages/workspace/workspace/src/index.ts:406` 提供 `workspaceRegistry`），所以工作区身份在 bundle 停用后仍存在；任务、消息与锁功能则不存在。

该 bundle 边界就是结构性耦合。任务、消息与写锁协调和 workspace 注册、路由、会话控制、产物与总览共用一个可选插件，所以停用或重载 workspace 插件会同时带走三者；不挂载该插件的组合也无法使用这三类能力。

### 1.2 任务记录与状态机

任务记录按每任务一个 JSON 文件持久化在 `$DSH_HOME/workspaces/<workspace-id>/tasks/<taskId>.json`，路径与校验 schema 见 `packages/uitstalie/workspace-tools/src/store.ts:255-292` 与 `store.ts:88-130`。schema 携带 `workspaceId`、`targetSessionId`、`dispatcherSessionId`、`title`、`goal`、`acceptance`、`boundaries`、`status`、`receipts`、`artifactIds`、`decisions`、`stateVersion` 与 `stateStale`。状态为 `pending`、`in_progress`、`waiting_review`、`done`、`blocked` 与 `cancelled`（`packages/uitstalie/workspace-tools/src/records.ts:13-18`）。`packages/uitstalie/workspace-tools/src/tasks.ts:964-980` 的 `assertTransition` 允许 `pending` 只转 `cancelled`，`in_progress` 转 `waiting_review`、`done`、`blocked` 或 `cancelled`，`waiting_review` 转 `done`、`blocked` 或 `cancelled`，任意状态可回到 `in_progress`；`done`、`blocked` 与 `cancelled` 除此之外不允许迁移。`update` 拒绝置 `done`，只有回执能关闭任务（`tasks.ts:814-836`）。`done` 回执必须引用状态卡 `stateVersion`，无卡任务引用 `taskUpdatedAt`；过期引用记在回执上并置 `stateStale`，但不阻断（`tasks.ts:890-945`）。

幂等性目前只是部分实现：`create` 由请求 id 派生 `taskId`，重放时返回已有任务（`tasks.ts:628-638`）；`receipt` 以相同 `requestId` 重放已有回执（`tasks.ts:876-886`）；`update` 仅在 `requestId` 等于 `lastRequestId` 时重放（`tasks.ts:805-812`）。写入使用带版本守卫的存储（`tasks.ts:678-696`、`tasks.ts:772-783`）。

关键耦合在终态迁移：`updateTask` 在新状态为 `done` 或 `cancelled` 时调用 `releaseTaskReservation`（`tasks.ts:834-836`），`appendReceipt` 在生效终态时同样处理（`tasks.ts:942-944`），`cancelDispatchTask` 取消时也处理（`tasks.ts:732`）。`releaseTaskReservation`（`tasks.ts:743-760`）调用 `workspaceWriteReservations.releaseForTask`（`reservation.ts:740-747`），只要 `holder.taskId` 匹配就清除持有者，不检查持有会话或进程。

### 1.3 写协调：逐调用租约与派发写预留

当前有两把不同的锁位于同一包中。`packages/uitstalie/workspace-tools/src/lease.ts:1-38` 的逐调用写租约包装 `tools/execute`，按规范工作区根一次串行一个写类工具调用。其记录 `lease.json` 保存 `sessionId`、`generation`、`acquiredAt`、`renewedAt`、`idleExpiresAt`、`maxExpiresAt`、`hostId` 与 `pid`（`lease.ts:173-185`）；等待队列为 `lease-queue.json`。`lease.ts:56-88` 的常量设空闲窗口十分钟、硬上限八小时、排队等待两分钟、轮询五十毫秒、心跳五秒、锁文件陈旧十秒、锁等待十五秒、队列条目陈旧一分钟。守卫挂在 `tools/execute`，并在 `session/event` 回合结束与 `agent/disposed` 释放（`lease.ts:1147-1206`）。发现租约被占用的写调用按先进先出排队；同一持有者可重入；取消信号触发的等待离开队列；被另一代次抢占时以 `WORKSPACE_LEASE_LOST` 拒绝；排队超时为 `WORKSPACE_LEASE_QUEUE_TIMEOUT`（`lease.ts:80-88`、`lease.ts:987-1053`）。

`packages/uitstalie/workspace-tools/src/reservation.ts:1-16` 的派发写预留是第二把更长的锁，按工作区根做键。其持久状态为 `$DSH_HOME/workspaces/<key>/write-reservation.json`，包含 `version: 1`、`nextGeneration`、可选 `holder`、按会话的 `bindings` 与有界 `conflicts`（`reservation.ts:136-150`）。持有者携带 `workspaceId`、`root`、`sessionId`、可选 `sessionTitle`、可选 `taskId`、`title`、`acquiredAt`、`generation`、`hostId` 与 `pid`（`reservation.ts:64-85`）。`acquire` 递增代次，同会话重入，否则带现有持有者信息拒绝（`reservation.ts:618-668`）；冲突追加一条有界审计行。`checkWrite`（`reservation.ts:838-921`）作为任务级前置检查先于逐调用租约执行（`lease.ts:997-1003`）：只读绑定以 `WORKSPACE_DISPATCH_READ_ONLY` 拒绝写类工具；写绑定仅当当前持有者的 `generation` 与 `sessionId` 都和绑定一致时有效，否则以 `WORKSPACE_WRITE_RESERVATION_STALE` 拒绝（`reservation.ts:867-890`）；无绑定会话在存在持有者时以 `WORKSPACE_WRITE_RESERVED` 拒绝（`reservation.ts:892-918`）。

陈旧性由 `staleReasonOf`（`reservation.ts:1023-1047`）按外部生命周期计算：进程已死为 `owner_gone`；会话归档或缺失为 `session_archived` 或 `session_missing`；任务缺失为 `task_missing`；任务为 `done` 或 `cancelled` 为 `task_terminal`。`acquire` 与 `reclaimAllStale` 会清除这些持有者（`reservation.ts:633-636`、`reservation.ts:927-961`）。因此任务状态变化既会主动释放预留，也会被动使其成为陈旧记录。

每个派发工具动作 `run`、`start`、`append`、`prompt` 都要求显式 `access: read | write`（`sessions.ts:1685-1692`）。写派发在创建或投递前调用 `acquireDispatchReservation`（`sessions.ts:1124-1132`、`1152-1161`、`1169-1170`、`1229-1230`、`1252-1253`；定义见 `sessions.ts:1715-1752`），创建后将新会话绑定到该代次（`sessions.ts:2134-2143`），投递后记录访问绑定（`sessions.ts:2155-2167`、`1787-1813`）。持有者上面向人的标题落在 `oneLine(titleSeed, 120)`，其中 `titleSeed` 是派发文本或首个任务（`sessions.ts:1124-1126`、`1152-1154`、`1169-1170`、`1229-1230`、`1252-1253`），总览把该标题投影为 `holderTitle`（`overview.ts:266-298`、`overview.ts:508`、`overview.ts:722`）。因此 prompt 变更或任务换绑会改变总览所显示的锁持有者。

租约类别在注册时由各工具声明，六个工具名按动作解析（`lease.ts:149-170`）。`workspace_tasks` 声明 `lease: 'exempt'`（`tasks.ts:175`），`workspace_message` 声明 `lease: 'exempt'`（`messages.ts:289`），三个复合工具的全部细粒度投影都声明 `lease: 'exempt'`（`split.ts:36-54`）。`workspace_sessions` 声明 `lease: 'write'`（`sessions.ts:698`）。当类别不是 `write` 时，`beforeTool` 在预留检查之前就已经返回（`lease.ts:994-1003`）。所以陈旧预留拒绝直接阻断的是 shell 脚本、文件编辑等写类工具；当前源码中的 `workspace_tasks` 与 `workspace_message` 调用本身绕过该守卫。此前草稿称「若某次回执被归因于此代码路径阻断，需要单独复现」；会话日志已给出解释。直接、不经写类外层工具的调用在源码中会绕过该守卫，但 PTC 入口属于写类：`run_code` 声明 `lease: 'write'`（`packages/core/tool-registry-ptc/src/ptc.ts:377-379`），程序内每次嵌套工具调用（如 `tools.workspace_message_send`）都在该外层调用内经由 `tools/execute` 派发（`ptc.ts:576-686`）。因此陈旧预留检查在程序执行前先落在 `run_code` 上；外层被拒时，内层声明的 exempt 定义不会被查询。在设计会话 `session-6c18901c-7cc1-4caa-8d7d-9eda90b6f008` 中，任务 `task-da998c6794e565b0` 到达 done 并释放预留后，接下来的两次 `run_code` 调用均被 `WORKSPACE_WRITE_RESERVATION_STALE` 拒绝，错误字段为 `tool: run_code`、`binding generation: 48`、`current holder: none`（会话日志 seq 1059/1060 与 1065/1066）。预期的 `workspace_message_send` 位于第二个程序内部，从未被派发。此前「`workspace_message_send` 自身收到该错误」的判断撤回：源码的 exempt 规则与运行日志一致，失败来自写类外层工具。用户可见的失败仍然真实：任务终态使调用方绑定陈旧，并通过当时唯一可用的 PTC 入口阻断了最终回报与回执投递。

### 1.4 消息投递与队列行为

`workspace_message` 是工作区范围工具：`sendMessage` 要求目标会话出现在已解析工作区的 `sessionIds` 中（`packages/uitstalie/workspace-tools/src/messages.ts:1247-1252`），通过注册表解析调用者工作区，目标已归档或归档状态未知时拒绝（`messages.ts:1375-1381`）。注册表缺失时 `delivery.ts:103-120` 的 `sessionArchiveState` 返回 `unknown`，所以没有工作区注册表时发送直接失败，不进行投递。

发送不是先落盘：`sendMessage` 先计算结果字段，把文本交给宿主 `sessionController.prompt`（`messages.ts:1351-1374`、`delivery.ts:64-101`），最后才写消息记录（`messages.ts:1498-1515`）。持久状态为 `queued`、`delivered`、`interrupted`、`target_archived`、`failed` 与 `retracted`（`records.ts:181-186`）。`delivered` 只表示宿主控制器接受了 prompt 并放入目标收件箱（`messages.ts:1365-1368`、`1400-1402`、`1485-1488`）；没有任何状态记录目标回合实际消费了输入。`retry` 只对 `failed` 记录用原消息 id 与请求 id 重投（`messages.ts:1535-1611`）；`edit` 与 `retract` 只改仍待处理的排队消息（`messages.ts:914-1071`）。

目标正在运行时，排队模式的消息留在工作区队列中，`queuePending: true`（`messages.ts:1408-1446`）；默认 `queueLimit` 为四（`defaults.ts:12`），达到上限后把待处理消息与新消息合并为一条 `[workspace_message digest]`，原文另存（`messages.ts:1420-1441`、`message-governance.ts:113-126`）。`turn/end` 监听器在一个循环里刷新该目标全部待处理消息（`messages.ts:1989-2006`、`2017-2090`）：过期消息注入为不唤醒的收件箱记录并标记 `downgraded`（`messages.ts:2053-2082`），未过期消息逐条交给控制器。因此长时间运行的目标在回合进行中听不到消息，回合边界一到收到一批。进度更新与最终回报走同一套队列、摘要与过期规则，没有任何机制给最终回报单独通道。

`packages/uitstalie/workspace-tools/src/completion.ts:74-102` 的任务绑定完成通知只在执行方回合结束且任务状态为 `pending` 或 `in_progress` 时唤醒派发方（`completion.ts:31`、`136-141`），跳过本回合已发送任务绑定消息的情况（`completion.ts:148-155`），按任务限制通知数量（`completion.ts:156-162`，默认一天 32 条，见 `completion.ts:47-50`），而拒绝、控制器缺失或派发方已归档只记日志（`completion.ts:163-192`）。执行方在非 `pending`/`in_progress` 状态静默结束，或完成通知被拒时，派发方可能既收不到唤醒，也没有可重试的持久记录。

### 1.5 真实故障链（排除脚本缺陷）

与本次工作一并出现的手工 watcher 脚本失败（参数绑定、Replace 匹配与超时错误）是该脚本自身的缺陷，不作为锁设计的证据，已从以下故障链中排除。

故障链 A，任务状态成为锁生命周期输入：一次写派发为目标会话 S 与任务 T 获取代次 G；之后 T 到达 `done` 或 `cancelled`（或缺失），或 T 被换绑到新派发；`releaseTaskReservation` 清除持有者，或 `staleReasonOf` 返回 `task_terminal` 或 `task_missing`；新的写派发为新会话生成代次 G+1。S 的绑定仍携带 G。下一次写类工具调用时，`checkWrite` 发现 `holder.generation !== binding.generation` 或没有持有者，返回 `WORKSPACE_WRITE_RESERVATION_STALE`（`reservation.ts:867-890`）。旧会话的写脚本被阻断；触发条件来自任务状态或会话关系迁移，并非另一个仍然存活且正在写的持有者。同一旧持有条件也解释了为何复用会话的新任务会继承上一任务的绑定代次。

故障链 B，prompt 文本成为持有者身份：`acquireDispatchReservation` 传入 `args.title ?? oneLine(titleSeed, 120)`，其中 `titleSeed` 是派发 prompt（`sessions.ts:1124-1126` 及其余调用点）。预留把它存为 `holder.title`（`reservation.ts:653-664`）。任务换绑或同一会话收到新 prompt 后，总览的 `holderTitle` 显示一段被截断的 prompt 作为锁持有者标题。展示标签变成了持久身份字段，复用会话或改变 prompt 就会改写锁看起来由谁持有。

故障链 C，沉默之后突发涌入：reviewer 在超级代理运行期间发送进度与最终回报。宿主把每条消息作为下一回合排队输入接收；正在运行的回合直到回合边界才看到它（`messages.ts:1408-1446`），超过 `queueLimit` 的消息等待或合并；`turn/end` 时所有待处理消息在一个循环里刷新（`messages.ts:2017-2090`），长时间沉默后一次涌入多段报告。最终回报可能被合进摘要、过期成为不唤醒收件箱记录，或在状态为 `delivered` 时没有任何消费状态可供发送方检查（`records.ts:181-186`、`messages.ts:1408-1446`、`2053-2082`）。派发方上下文在回合边界前一直滞后；除显式消息外唯一的唤醒路径是完成通知，它受状态、已回复跳过、数量上限与仅记日志的失败规则限制。停用或重载 workspace bundle 会连同消息工具、队列刷新器与通知监听器一起移除。

故障链 D，最终回报被写类工具入口上的任务终态释放阻断：在设计会话 `session-6c18901c-7cc1-4caa-8d7d-9eda90b6f008` 中，任务 `task-da998c6794e565b0` 的 done 回执释放其 task-bound 预留，而该会话的写绑定仍为代次 48。接下来的两次 `run_code` 调用被 `WORKSPACE_WRITE_RESERVATION_STALE` 拒绝，错误字段为 `tool: run_code`（会话日志 seq 1059/1060 与 1065/1066）；第一次尝试写 scratch 回执并发送最终回报，第二次只尝试发送最终回报。`workspace_message_send` 从未执行，因此尽管它自身的工具类别为 exempt，发给派发方的报告仍在投递路径上丢失。只要唯一可调用的入口是写类工具（如本例的 PTC 会话），任务终态就会间接阻断完成回报与回执；报告所依赖的锁被它所报告的任务释放了。

## 2. 目标、非目标与所有权

### 2.1 目标

- 把当前 workspace bundle 与 `workspace-tools` 包拆成两个可独立启停的插件：`workspace-file` 拥有 `.dsh/project(s)` 文件域，`workspace-taskmanager` 负责任务管理、会话间消息与通用资源写租约。
- `workspace-file` 管理项目与工作区注册、成员总览适配、`.dsh/projects/index.md`、项目结构文件、AGENTS 指针、terms/decisions/state/outputs 记录或投影文件、索引刷新与文档布局；`workspace_records` 与 `workspace_index` 归它所有。它不拥有任务状态机、消息投递或资源租约。
- `workspace-taskmanager` 拥有任务生命周期、回执、幂等、任务与会话关系、状态卡与产物引用；带发送先落盘、投递确认、重试、去重、进度合并与限速的持久收件箱；独立最终通道与完成通知；带归一化资源键、leaseId 加代次围栏、心跳与 TTL、回合/会话/卸载释放、崩溃回收的通用资源租约；以及 `workspace_tasks*`、`workspace_message*`、`workspace_overview` 的派发、租约、任务投影与兼容工具。
- 两个插件互不依赖，可以独立启停或重载。`workspace-taskmanager` 不依赖 `workspace-file`，也不依赖旧的 `uitstalie-workspace`；`workspaceId` 与工作区根是可选关联与资源元数据，通过可选定位器解析，缺失不得使任务、消息或租约失效。`workspace-file` 不依赖 `workspace-taskmanager`；两者同时存在时，总览与记录把 taskmanager 的任务、租约、投递与产物事实作为只读投影拼入。
- 让租约生命周期独立于任务状态、prompt 文本与 `workspace-file` 插件。任务终态、取消、重开或会话换绑不得释放或阻断资源租约，停用 `workspace-file` 不得影响租约。
- 让消息在任何投递尝试前持久化，按状态可观测、可重试、可去重；给最终回报不过期、不合并的独立通道；进度更新合并并限速；不依赖模型 sleep 或轮询。
- 为完成回报、任务回执与控制确认提供可调用的投递路径，不依赖调用方的写绑定，也不依赖 `run_code` 这类写类外层工具；任务终态、换绑、绑定陈旧或 `workspace-file` 状态不得阻断投递。
- 通过单写源分阶段迁移保留现有工具名、动作、错误码与记录，每阶段可独立回滚；旧的 `@deepseek-ai/dsh-uitstalie-workspace` bundle 与 `workspace-tools` 包在目标形态退役，或只保留为过渡兼容元 bundle 或门面。

### 2.2 非目标

- 不做通用工作流引擎、任务依赖图、调度器、审批平台或跨主机分布式锁。
- 不自动合并、提交、推送、拉取、停会话或杀进程；不替用户决策。
- 不做超出第 3 节有序资源集合获取的层次化或事务性多资源锁语义。
- 不保证 DSH 进程之外忽略租约键的写者。
- 除 `workspace-file` 与 `workspace-taskmanager` 外不新增第三个插件；本轮派发与会话控制仍作为 `workspace-taskmanager` 内的模块或适配器，未来是否拆出独立会话控制插件只是待决提案。
- 不每轮注入状态，不让模型轮询，本轮不要求新 UI；总览与客户端以后可投影投递与租约状态。
- 本轮不实现代码、不删除数据、不改 profile、不打包或改动安装版。

### 2.3 目标所有权

| 能力 | 目标所有者 | 边界与说明 |
|---|---|---|
| `.dsh/project(s)` 文件域：`.dsh/projects/index.md`、项目结构文件、AGENTS 指针、terms/decisions/state/outputs 记录或投影文件、索引刷新、文档布局 | `workspace-file` | `.dsh` 文档的唯一写者；不拥有任务、消息或租约状态 |
| 工作区与项目注册、成员总览适配（`workspaceRegistry` 仍为底层） | `workspace-file` | 对 `workspace-taskmanager` 可选；缺失永不阻断任务、消息或租约操作 |
| 任务状态机、回执、幂等、任务与会话关系、状态卡与版本、产物引用目录 | `workspace-taskmanager` | 任务与状态卡的真源；从不写 `.dsh/projects/*` 文件 |
| 会话间消息、持久收件箱、回合边界投递、重试、去重、进度/最终/控制通道、完成通知 | `workspace-taskmanager` | 无 `workspace-file` 或无工作区元数据时仍工作 |
| 通用资源写租约、代次、围栏、心跳、TTL、陈旧回收 | `workspace-taskmanager` | 可被其他插件复用的内部通用服务；独立于任务状态、prompt 与 `workspace-file`；不是独立插件 |
| 派发编排与会话控制（`workspace_sessions run/start/append/prompt/stop/abort/fork/archive/compact/delete` 与派发访问策略） | `workspace-taskmanager` 会话控制/派发适配器（提案） | 不属于 `.dsh` 文件管理；消费任务、消息与租约服务；从不依赖 `workspace-file` |
| 任务/消息/租约/产物投影与 `workspace_overview` | `workspace-taskmanager` | 由 taskmanager 拥有的只读总览投影；`workspace-file` 存在时可贡献工作区注册与成员段 |
| 工作区记录、索引、文档布局（`workspace_records`、`workspace_index`、`read_inputs`） | `workspace-file` | 只把 taskmanager 事实作为可选只读输入投影；从不拥有其真源 |

设计立场（用户已确认）：`workspace-file` 与 `workspace-taskmanager` 是两个具名目标插件，不再是泛化运行时的工作名。包 ID、模块布局与默认 profile 启用仍属第 9 节待用户决定项。两个插件挂载时不得互相依赖；`workspace-taskmanager` 不得依赖旧的 `uitstalie-workspace` bundle。

### 2.4 兼容原则

现有 `workspace_tasks_*`、`workspace_message_*`、`workspace_records`、`workspace_index`、`workspace_overview` 与 `workspace_sessions` 名称、复合与拆分动作、参数含义与结果字段在全部迁移阶段通过兼容适配器保持可用。`workspace` 参数成为可选关联元数据：核心调用方直接以 `taskId`、`messageId`、`targetSessionId`、会话、`.dsh` 文档或资源键寻址，只有可选元数据与注册表都在时才应用工作区范围过滤。现有错误码（`WORKSPACE_WRITE_RESERVED`、`WORKSPACE_DISPATCH_READ_ONLY`、`WORKSPACE_WRITE_RESERVATION_STALE`、`WORKSPACE_RECORD_NOT_FOUND`、`WORKSPACE_TASK_TRANSITION`、`WORKSPACE_MESSAGE_*`）在一个弃用窗口内保持映射；新的通用错误码可与之并存。`workspace_sessions` 保留为一个兼容复合名：派发与输入控制动作由 `workspace-taskmanager` 的会话控制适配器提供，工作区与会话读投影在存在时可来自工作区注册表或 `workspace-file`；该复合工具路由动作而不产生包依赖。只有用户在第 9 节决定重命名或移除，且弃用说明与消费者更新落地后才执行。过渡期内 `ctx.workspaceTasks` 保留为 `workspace-taskmanager` 的门面。

## 3. workspace-taskmanager 中的通用资源租约

### 3.1 资源键、归一化与范围

租约身份是归一化后的资源键，不是工作区 id、任务 id、会话标题或 prompt。键的形式为 `<namespace>:<canonical location>`；文件系统资源的位置是经 realpath 解析的规范绝对路径，并按平台折叠大小写与分隔符，使同一 checkout 的符号链接与大小写变体映射到同一个键。工作区根键由经可选定位器解析的规范工作区根计算，不需要 `workspace-file` 或工作区注册表。定位器或工作区元数据缺失时，调用方可使用显式资源键或非工作区资源，任务、消息与租约操作仍然有效。其他资源使用自己的命名空间复用同一机制，例如具名 profile、安装目标、包缓存或非文件服务资源。调用方选择文件粒度时，同机制允许具体文件键（`fs-file:<canonical path>`）。

一个租约请求携带有序资源键集合，按确定的规范顺序原子获取全部键，使同时写根与单个文件的调用方不会与他人死锁，也不会持有部分集合。v1 不隐含层次关系：持有 `workspace-root` 不会自动与 `fs-file` 冲突，除非适配器把根键放进文件写者的集合。`workspace-taskmanager` 内的 workspace 写适配器为所有 checkout 写入请求根键；文件粒度适配器同时加入两个键。读操作从不获取租约、从不等待；并发读者不受写租约影响。

### 3.2 租约身份、代次与围栏

每次获取返回 `leaseId`、按资源单调递增且永不复用的 `generation`，以及授予的键集合。持久租约记录保存 `leaseId`、`resourceKey`、`generation`、持有者事实（`sessionId`、可选 `agentId`、`hostId`、`pid`、仅作元数据的可选 `taskId`）、`acquiredAt`、`renewedAt`、`expiresAt`、`maxExpiresAt` 与 `state`。取消与释放使用的持有者身份是 `leaseId + generation`；`taskId` 从不参与所有权比较。写守卫在工具体运行前以及每次产生副作用的写步骤前再次校验当前记录是否匹配 `leaseId`、`generation` 与 `sessionId`；不匹配时以类型化错误 `RESOURCE_LEASE_FENCED` 拒绝，并保留 `WORKSPACE_WRITE_RESERVATION_STALE` 与 `WORKSPACE_LEASE_LOST` 作为兼容别名。旧代次的延迟写入或延迟释放无法影响新持有者，因为每次迁移都比较完整令牌；旧租约的延迟释放是空操作。围栏能阻止陈旧的 DSH 工具调用；设计也直说它不阻止忽略该键的外部进程。

### 3.3 获取、续期、释放与幂等

`workspace-taskmanager` 内的服务契约包含 `acquire({ resources, holder, mode, waitMs, idempotencyKey })`、`renew({ leaseId, generation })`、`release({ leaseId, generation, reason })`、`inspect(resourceKey)`、`list(filter)` 与 `reclaimExpired()`。`idempotencyKey` 对同一持有者与请求返回已有租约，不再生成第二个；同一会话重入已持有租约，不会排在自己后面。过期或已释放的键以下一代次授予。释放是幂等的：释放不存在、已过期或已释放的租约返回类型化空操作结果，不用错误掩盖状态。每次获取、续期失败、拒绝、回收、释放与丢失都追加一条有界 JSON 审计行；损坏记录以类型化 `RESOURCE_LEASE_CORRUPT` 错误显式失败，不被视为空闲。

持有者在工具体或回合活动期间自动续期，间隔小于空闲 TTL（当前值为心跳五秒、空闲窗口十分钟、硬上限八小时；通用默认值仍属第 9 节待用户决定项）。所属宿主或 PID 已消失，或 `renewedAt` 早于空闲 TTL 的记录可回收；下一次获取者或周期清扫器回收并递增代次。正常释放删除租约记录；崩溃把记录留给过期或 owner-gone 检测处理。

### 3.4 自动释放、崩溃恢复与安全抢占

租约在工具体结束、消费回合结束、会话被停止、中止、归档、删除或销毁，以及所属 `workspace-taskmanager` 插件通过 effect 释放器卸载时自动释放。回合结束与销毁是调用未走到自身释放时的兜底。释放从不查询任务状态、任务存在性、prompt 文本、工作区元数据或 `workspace-file` 状态。停用、卸载或重载 `workspace-file` 不释放、不失效、不阻断任何租约。任务取消、完成或重开不释放任何租约；若派发方希望取消后停止执行会话，那是在派发适配器中发出的显式 `stop` 或 `abort` 命令，随后由会话生命周期释放其租约，并与任务状态迁移分开记录。

崩溃恢复使用 `owner_gone`（宿主或进程身份不同且进程已消失）、空闲 TTL 过期与 `maxExpiresAt` 硬上限。回收递增代次，使旧持有者的下一次受守卫写被围栏拒绝。安全抢占仅限已过期、已释放或 owner-gone 的租约。存活的持有者不会被其他写者静默驱逐；诊断证明存活持有者卡死时，显式的人工或用户操作可停止持有会话，或带原因与审计行释放租约。等待方可以看到持有者事实、队列位置与最早可回收时间；逐调用写默认采用带取消的有界先进先出等待，长派发租约默认快速失败并回报持有者，两者都按调用方配置。

### 3.5 与现有逐调用租约及派发预留的关系

`workspace-taskmanager` 拥有这一套租约服务及此处所述的适配器。`lease.ts` 的逐调用租约成为 `workspace-taskmanager` 内的适配器：保留工具分类、`tools/execute` 包装、心跳、先进先出排队以及回合结束与销毁释放钩子，记录、代次、过期、审计与恢复语义归租约服务。`reservation.ts` 的派发写预留成为按工作区根资源键获取的长租约；持有者只把 `taskId` 与有界人类可读标题存为元数据，不作为身份或生命周期输入。只读派发绑定与租约分离：它是 `workspace-taskmanager` 派发与会话层的访问策略，在写类工具前执行，兼容期保留现有拒绝码，且不拥有锁。旧的 `releaseForTask` 路径以及 `task_terminal`、`task_missing` 陈旧原因从租约逻辑移除；任务状态只是对消费者可见的关系。旧 `lease.json`、`lease-queue.json` 与 `write-reservation.json` 记录一次性导入新单一存储，此后服务是唯一写者，旧文件只读留作历史，不做长期双写。租约服务不依赖 `workspace-file`；它只消费可选定位器来解析工作区根键。

## 4. workspace-taskmanager 中的任务管理

### 4.1 持久化与记录模型

`workspace-taskmanager` 内的任务存储在自有持久存储中拥有任务、回执、状态卡与任务决策链接，例如 `$DSH_HOME/taskmanager/tasks/<taskId>.json` 并带 schema 版本；确切的存储根与包 ID 待决定。状态卡是 taskmanager 拥有的真源；`.dsh/projects/state.md` 是只由 `workspace-file` 拥有并写入的生成投影，数据来自 taskmanager 发布的只读事实（第 6 节）。`taskId` 保持不变，使回执、消息 `taskId` 链接、产物引用与决策指针在迁移后继续有效。`workspaceId` 成为经可选定位器解析的可选关联元数据；`targetSessionId`、`dispatcherSessionId`、回执、`artifactIds`、`decisions`、`stateVersion` 与 `stateStale` 含义不变。任务无需已注册工作区或已挂载 `workspace-file` 即可创建、读取、更新与回执；只有元数据与注册表都存在时才应用工作区过滤。读取与重写保留未知的未来字段，与当前存储一致；格式错误的必填字段以类型化记录损坏错误失败。

### 4.2 状态机、角色与迁移规则

状态集合与迁移表与 `assertTransition` 一致（`pending`、`in_progress`、`waiting_review`、`done`、`blocked`、`cancelled`；任意状态可转 `in_progress` 重开；`done` 只能经回执；`pending` 可取消为 `cancelled`）。重开把 `done`、`cancelled` 或 `blocked` 转回 `in_progress` 并记录新的迁移事件；它不恢复租约、任务绑定，也不让旧回执重新成为当前。写入权限来自任务记录的角色关系与宿主角色：创建或派发会话、任务的 `targetSessionId` 会话，以及操作者或 super 角色可写；不要求工作区成员身份，跨工作区调用方遵守现有 super 角色规则。每次迁移都是对记录版本的守卫比较写入；冲突返回当前版本与类型化冲突错误，绝不发生丢失更新。

### 4.3 回执、产物、幂等与冲突

回执只追加。`requestId` 是幂等键：相同键重复调用返回已存回执，不追加第二条；不同键即使结果重复也追加新回执。`done` 保留当前引用规则（状态卡 `stateVersion`，或无卡任务的 `taskUpdatedAt`）；过期引用记录在回执上并置 `stateStale`，不阻断迁移。产物引用是由 `artifactId`、`version` 与内容哈希引用的不可变发布记录；产物记录目录归 `workspace-taskmanager` 所有，内容留在文件系统，`workspace-file` 可渲染产物投影但绝不写产物记录。任务状态变化、追加回执或引用产物绝不获取、释放或阻断资源租约，也从不依赖 `workspace-file`。

### 4.4 任务与会话关系、取消、完成与换绑

`targetSessionId` 与 `dispatcherSessionId` 是关系，不拥有锁。改变 `targetSessionId`、把任务换绑到新会话，或让新任务复用会话，只改变任务关系与适配器路由；它不转移租约、不改变代次，也不因任务状态变化而拒绝旧会话的写入。任务可以在执行方租约按正常工具、回合或会话生命周期释放后完成；任务可以在无关的资源租约仍被持有时被取消，直到该租约自己释放、过期或持有者被显式停止。若取消需要停止执行会话并释放资源，派发适配器发出并记录显式 stop 或 abort 命令；该级联是带自身审计的独立操作，不是任务状态的副作用。

### 4.5 兼容与迁移

`workspace_tasks` 与 `workspace_tasks_*` 保持为 `workspace-taskmanager` 兼容适配器支持的有效名称，接受相同动作名、schema 与结果字段；`workspace` 参数作为可选元数据接受。`workspace_context` 的状态卡读写迁入 `workspace-taskmanager`；`workspace-file` 投影绝不分享状态卡的写入权威。迁移时按 `taskId` 与版本对现有 `$DSH_HOME/workspaces/<id>/tasks/` 记录做一次性幂等导入；迁移后的存储成为唯一写者，旧文件在用户批准清理前只读留作回滚。现有状态卡与决策链接按引用携带，不重建任务，不改变幂等键。兼容窗口结束并经用户决定后，旧工具名或参数可弃用或重命名；退场条件是重命名获批、消费者更新完成且迁移通知已记录。

## 5. workspace-taskmanager 中的消息与投递

### 5.1 持久收件箱与发送流程

消息按 `targetSessionId` 寻址（会话寻址），携带发送会话、角色、可选工作区路由元数据、作为关系的可选 `taskId`、产物引用、回复引用与投递类别。`workspace-taskmanager` 只校验最小发送权限与目标身份，然后在任何投递尝试前把完整消息记录持久写入收件箱。若目标会话已知被删除或不可达，记录仍以可观测终态（如 `undeliverable`）与原因持久保存，绝不被丢弃。同一发送方、目标与 `requestId` 的重复调用返回第一条记录。核心发送不要求 `workspace-file` 或工作区注册表；可选定位器只提供工作区路由与显示标签，缺少工作区元数据绝不阻断发送。兼容的 `workspace_message` 适配器把工作区范围参数映射到同一收件箱。

### 5.2 投递状态、回执、确认与消费边界

投递状态机记录 `queued`（已持久，等待准入）、`admitted`（宿主控制器接受进入目标收件箱）、`consumed`（目标会话日志含有以该消息为 `workspace-message` 用户输入并进入其回合）、终态 `failed`（带原因的可重试或终止失败）、`expired`、`retracted`、`undeliverable`，并保留兼容别名：`delivered` 映射 admitted、`interrupted` 映射 steer 准入、`target_archived`。`consumedAt` 从目标会话日志中带消息 id 的用户消息观测；`admitted` 不等于 `consumed`。每次状态变化追加一条回执 `{ at, status, detail? }`，重试递增尝试次数。显式确认可以是回复消息或调用方提供的 ack 引用；最终回报进入目标下一回合不要求先有确认。发送方、`workspace_overview` 与客户端可查询 queued、admitted、consumed、failed 与 retracted 数量及最老年龄；`workspace-taskmanager` 观察会话事件与自身持久状态，不需要消费者轮询。

### 5.3 重试、去重、过期与撤回

传输采用至少一次语义配合幂等消费。每条消息有稳定 `messageId`；以同一 `messageId` 与宿主 `requestId` 重试时，控制器与收件箱认领记录都会去重，目标对该 id 至多追加一条用户输入。消费在准入会话输入前于持久收件箱中原子认领，因此重启或重复工作进程不会追加同一报告两次；认领与会话追加之间崩溃时，恢复过程按会话日志核对。可重试失败消息由 `workspace-taskmanager` 定时器或会话事件驱动，以有界退避重试，不靠模型 sleep 或轮询；重试不会让最终回报过期。只有排队或未准入消息可编辑或撤回；撤回保留审计记录。进度更新可过期合并为摘要或被新进度取代；最终回报与显式控制消息从不过期、从不合进摘要，也不降级为不唤醒记录，其投递从不依赖任务状态或 `workspace-file`。

### 5.4 最终回报与进度更新

每条消息声明投递类别。`final` 是完成回报：在任何尝试前持久化，拥有独立序列通道，从不合并、限速、过期或降级，持续重试直到准入或目标已确认终止；终止时失败对发送方与用户可见，带原因与尝试次数。它从不查询任务状态、租约状态、只读派发绑定或 `workspace-file` 可用性；其投递不经过写租约守卫。`progress` 是增量更新：`workspace-taskmanager` 按目标与任务维护一条待处理摘要，含最新文本、合并条数与覆盖序列范围；每个目标回合边界至多准入一批合并进度，且不超过配置的限速窗口；超过突发上限的待处理进度落到持久记录，而不是撑大模型上下文。`control` 是显式紧急 steer 或停止指令，受现有紧急原因校验规则约束，与两条通道都分开。最终回报不会排到之后进度更新后面；序列号保持各通道内部顺序。最终通道还必须无需先经过 `run_code` 这类写类外层工具即可调用；运行时提供控制面发送入口，其授权依据是参与者关系，不是写租约，因此陈旧的写绑定无法在消息尝试前拒绝外层调用。

### 5.5 回合边界、队列与可见等待状态

排队模式在目标下一个回合边界投递；steer 模式只在目标运行且调用方发出显式控制请求时取消当前步骤，空闲时回退到排队。`workspace-taskmanager` 工作进程响应会话 `turn/end`、`agent/disposed`、新收件箱记录与重试定时器；模型从不 sleep 或轮询消息。模型可见输入只有已准入批次：合并进度摘要、最终回报与显式控制消息。用户可见状态走独立频道：`workspace_overview` 与客户端显示按目标的 queued、admitted、consumed 数量、最老年龄、失败原因与重试状态，不把它们注入模型回合。`workspace-file` 存在时可向总览贡献工作区注册与成员段；它缺失只移除该投影，不移除收件箱工作进程或投递路径。完成通知成为 `workspace-taskmanager` 产生的持久收件箱消息，拥有与任何最终或控制消息相同的重试与可观测性，取代 workspace 插件仅记日志的调用。

### 5.6 失败可观测性与恢复

每次失败都有状态、可读原因、尝试次数与下次重试时间；失败投递保持可查询可重试。忙碌目标持久排队；已归档、删除或从未存在的目标以 `undeliverable` 记录目标事实；控制器缺失记录为可重试失败并重试，绝不静默变成 `queued` 或 `delivered`。工作区元数据缺失或 `workspace-file` 未挂载不构成投递失败。重启时收件箱扫描 queued 与在途记录，回收过期认领，按会话日志核对已消费 id，并恢复准入。投递观测是有界审计回执；收件箱行与溢出文件的保留上限不会在目标或发送方终态可观测前删除最终回报。

## 6. 生命周期、数据、权限、并发与故障矩阵

目标设计中的权限：租约操作要求经过验证的调用会话，以及宿主策略允许该会话寻址的资源键；任务与收件箱访问遵循角色关系与宿主角色，不要求工作区成员身份；可选 `workspace-file` 插件挂载时再增加工作区路由与显示权限。每个持久事实只有一个所有者与写者：`workspace-file` 拥有 `.dsh` 文档、工作区注册与成员投影、`terms.md`、生成的记录与索引文件；`workspace-taskmanager` 拥有任务、回执、状态卡、产物记录、收件箱行、投递回执、租约、队列与审计；原生工作区注册表拥有注册表单元；总览只做投影。单写边界明确：`workspace-file` 在两者都存在时通过读取 `workspace-taskmanager` 的只读投影生成 `.dsh/projects/{decisions,state,outputs}.md`，绝不写任务、租约或收件箱状态；`workspace-taskmanager` 从不写 `.dsh/projects/*`。`workspace-taskmanager` 缺失时，`workspace-file` 保持现有投影文件不变并报告投影源不可用，不编造也不删除；`workspace-file` 缺失时，`workspace-taskmanager` 继续提供任务、消息与租约且不写 `.dsh` 文件。并发迁移使用按记录的守卫比较写入或短跨进程锁；损坏记录显式失败，不被视为空闲。

| 情形 | 期望结果 | 恢复与幂等 | 可观测信号 |
|---|---|---|---|
| 持有进程在写入期间崩溃 | 租约保留到 owner-gone 或 TTL；下一个写者以新代次回收 | 回收幂等；旧代次被围栏拒绝 | 审计回收行；持有 pid/host 消失；检查显示可回收 |
| 租约心跳停止或空闲 TTL 到期 | 与崩溃相同；存活持有者持续续期则保留租约 | 在锁内校验截止时间与代次 | `expiresAt`、最后续期、回收原因 |
| 同一持有者/请求重复获取 | 返回同一 leaseId 与代次 | 幂等键与持有者重入 | 一条租约记录；重放结果标记 replayed |
| 同一资源键的并发写者 | 一个持有者；其余先进先出等待或带持有者事实快速失败 | 等待取消离开队列；释放推进下一个 | 队列位置、持有者事实、等待结果 |
| 不相交资源键的并发写者 | 键集合不重叠时都能进行 | 有序多键获取避免部分集合 | 按键的代次与审计行 |
| 旧代次的延迟写入或释放 | 写入被拒；释放为空操作；新持有者不受影响 | 每次迁移校验完整令牌 | `RESOURCE_LEASE_FENCED`；丢失或无操作审计行 |
| 同一消息 id 的重复发送/重试 | 一条持久记录；目标至多消费一次 | requestId 去重；原子收件箱认领；会话日志核对 | 尝试次数、回执、已消费计数 |
| 消息或回复乱序到达 | 各通道序列与回复引用保持顺序 | 持久序列号；不靠到达顺序推断 | deliverySeq、replyTo、回执 |
| `workspace-file` 停用、卸载或重载 | `workspace-taskmanager` 任务、消息、租约、收件箱工作进程、完成通知与任务/租约总览继续工作；`.dsh` 文件保持原样 | 无依赖边；可选定位器仍解析键；文件适配器重载只重新注册工具 | 任务、消息与租约工具及审计继续；workspace-file 工具缺席 |
| `workspace-taskmanager` 停用、卸载或重载 | `workspace-file` 文件管理、索引与记录继续；任务、消息与租约工具在停用期间不可用 | 无依赖边；任务、租约与收件箱数据保持持久；`.dsh` 投影不删除也不编造 | 文件工具工作；taskmanager 工具缺席；投影报告源不可用 |
| 切换后停用或移除旧 `uitstalie-workspace` 元 bundle 或门面 | 两个新插件独立继续工作 | 仅在独立与组合验证后退役门面 | 两个插件仍挂载且功能正常 |
| 任务变化触发 `.dsh` 投影刷新 | taskmanager 只改变自身真源；`workspace-file` 只读读取并写 `.dsh` 文件 | 每个事实单一写者；投影失败不影响真源 | 任务迁移行；投影版本/内容；源不可用标记 |
| 任务完成、取消、重开或换绑 | 不因任务状态释放租约、改变代次或拒绝写入 | 任务与租约分离；停止是显式派发命令 | 任务迁移行；租约不变 |
| 任务 done、cancel 或换绑使调用方写绑定陈旧，而此时有报告或回执待投递 | 写类工具可以拒绝，但最终回报、任务回执与控制确认仍通过控制面路径投递 | 投递入口可在写租约与写类 `run_code` 之外调用；重试保持报告持久 | 投递与回执行；陈旧拒绝仅限写类工具 |
| 调用方唯一入口是写类 `run_code` 程序 | 程序被拒绝时，最终回报与回执仍有独立可调用路径 | 运行时为报告与回执提供非写类投递入口；平台测试覆盖 PTC 入口 | `tool: run_code` 拒绝；报告与回执存在 |
| 排队发送时目标忙碌 | 消息持久排队；进度合并；最终回报保留 | 回合边界刷新；重试定时器；无轮询 | 排队数、年龄、下次重试、回执 |
| 目标死亡、归档或删除 | 记录进入可观测的 undeliverable 或终态并带事实 | 为发送方或用户保留；发送方可重试或改投 | `undeliverable`、错误、目标事实 |
| 长任务在中途没有消息 | 不静默丢失：最终回报持久并重试；进度可选 | 工作进程重试；任务、会话或文件插件状态不阻断投递 | 队列年龄、重试次数、失败原因 |
| 重启时存在待处理收件箱或过期租约 | 待处理消息恢复；过期认领核对；陈旧租约回收 | 幂等扫描；日志核对；代次递增 | 启动审计；恢复或 undeliverable 行 |
| 租约或记录文件损坏 | 以类型化错误显式失败；不被视为空闲 | 检查与人工修复；不静默删除 | `RESOURCE_LEASE_CORRUPT` 或记录损坏错误 |

## 7. 兼容迁移与分阶段计划

每个阶段都是独立交付物，拥有自己的测试、验收证据与回滚点；任何阶段都不引入长期第二真源。阶段可为回滚保留旧文件只读，但切换后新所有者是唯一写者。

### 7.1 阶段 0：冻结行为并补特征测试

补充测试锁定当前工具名、复合与拆分动作、任务状态与迁移、回执幂等与引用规则、消息状态、队列/摘要/TTL 规则、租约常量、预留拒绝码、存储路径与总览字段。为崩溃、时钟推进、重复请求与并发进程场景加入故障注入测试架。此阶段不改变行为，作为后续改动可审查的基线。回滚点：无需回滚。验证：现有测试套件加新增特征测试。

### 7.2 阶段 1：创建 workspace-taskmanager 并把资源租约迁入其中

创建可独立挂载的 `workspace-taskmanager` 插件，并在其中实现通用资源租约服务。旧 `workspace-tools` 行在过渡期保留为兼容门面；`lease.ts` 与 `reservation.ts` 成为新租约服务的适配器，或由门面委托给 `workspace-taskmanager`。逐调用租约保留先进先出等待与回合/会话释放钩子；派发预留成为以 `taskId` 为元数据的长租约；只读派发绑定成为独立访问策略；移除 `releaseForTask` 与任务终态、任务缺失陈旧路径。一次性把 `lease.json`、`lease-queue.json` 与 `write-reservation.json` 导入新存储；新存储为唯一写者，旧文件成为只读回滚副本。旧错误码保留映射。回滚点：一个发布窗口内用特性开关选择适配器或旧实现；切换后按文档恢复只读旧文件。验证：租约单测、并发写者下的代次围栏、崩溃与 TTL 回收、回合与销毁释放、任务 done/cancel/rebind 不触碰租约，以及无 `workspace-file` 时现有租约、预留与会话测试套件通过。

### 7.3 阶段 2：把任务与消息迁入 workspace-taskmanager

在 `workspace-taskmanager` 中实现任务存储与状态机、回执、状态卡与产物引用，以及带发送先落盘、投递状态、确认、重试、去重、最终与进度通道、合并、完成通知的持久收件箱。在其中注册 `workspace_tasks*`、`workspace_message*`、`workspace_overview`、`workspace_artifacts`、`workspace_context` 与 `workspace_judgment`，并放入消费任务、消息与租约服务的派发与会话控制适配器。`workspace-tools` 把任务、消息与派发调用委托给 `workspace-taskmanager`；存储按稳定 id 一次性幂等导入，旧文件只读留作回滚。此阶段旧 bundle 仍承载 `.dsh` 文件、记录与索引行为。回滚点：适配器开关与只读旧存储恢复。验证：任务状态从不触碰租约、最终回报在任务终态与换绑后仍送达、进度突发有上限、发送先落盘、重启恢复收件箱、无 `workspace-file` 时派发仍可用，且停用或重载 `workspace-file` 后任务、消息与租约操作仍工作。

### 7.4 阶段 3：把 .dsh 文件域拆入 workspace-file

创建可独立挂载的 `workspace-file` 插件，拥有 `.dsh/project(s)` 文档、索引、项目结构文件、AGENTS 指针、terms/decisions/state/outputs 记录或投影文件、`workspace_records`、`workspace_index`、`read_inputs`，以及工作区注册与成员总览适配器。把文档布局与索引刷新迁入其中。`workspace-file` 在两者都存在时只通过可选只读投影读取 `workspace-taskmanager` 事实，且不得导入或依赖 `workspace-taskmanager`。`workspace-taskmanager` 不得导入或依赖 `workspace-file`。`workspace_sessions` 兼容复合工具把派发与输入控制动作路由到 `workspace-taskmanager`，把工作区或会话读投影在存在时路由到工作区注册表或 `workspace-file`，不产生包依赖。回滚点：一个发布窗口内把旧 `workspace-tools` 的文件域路径保留在开关后，并保持旧 `.dsh` 字节。验证：两个插件分别独立启停及组合工作；`.dsh` 投影只有一个写者；停用 `workspace-taskmanager` 保持 `.dsh` 文件不变；停用 `workspace-file` 后任务、消息与租约仍工作。

### 7.5 阶段 4：退役旧 uitstalie-workspace 与 workspace-tools 门面

在两个插件通过独立与组合验证后，把 `@deepseek-ai/dsh-uitstalie-workspace` 变为依赖两个新插件的过渡元 bundle，或转发给它们的薄门面；然后从 `workspace-tools` 移除旧的租约、预留、任务、消息、完成通知与文件域实现；只迁移或重导出兼容工具 schema 与 workspace 投影。更新包清单，使两个新插件都不依赖旧 bundle 或 `dafeiyu` workspace 工具；挂载属于 profile 组合。回滚点：每个阶段保留上一包版本与只读旧数据，直到用户批准清理。验证：第 8 节完整矩阵，包括两个插件独立停用、卸载与重载、组合运行及旧门面移除；只有在迁移验证报告与用户决定后才退场旧记录。

### 7.6 工具名、数据目录、schema、依赖与打包

在用户决定重命名前，保留 `workspace_tasks`、`workspace_tasks_*`、`workspace_message`、`workspace_message_*`、`workspace_records`、`workspace_index`、`workspace_overview` 与 `workspace_sessions` 为兼容名称；动作名与结果字段保持稳定。新插件存储使用自己的根目录与显式 schema 版本；旧 `$DSH_HOME/workspaces/<id>/` 文件一次性导入后只读。兼容层映射旧错误码与状态；不向两个存储做长期双写。`workspace-file` 与 `workspace-taskmanager` 不得声明对彼此或对 `@deepseek-ai/dsh-uitstalie-workspace` 的依赖；其包 ID、挂载组合与默认 profile 启用待用户决定。本轮设计不做任何打包、安装、profile 或构建改动。

## 8. 测试与验收矩阵

### 8.1 单元与集成覆盖

- 租约：获取/释放/续期/幂等，资源键归一化（符号链接、大小写、分隔符），有序多键原子获取，先进先出等待与取消，快速失败拒绝事实。
- 围栏：旧代次写入在副作用前被拒，旧代次释放为空操作，代次永不复用，并发写者只产生一个持有者且无丢失更新。
- 生命周期：工具体结束、回合结束、stop/abort、archive/delete、会话销毁、`workspace-taskmanager` 卸载、崩溃与 TTL 回收；任务 done/cancel/reopen/rebind 与 `workspace-file` 停用或重载不改变租约。
- 任务：迁移表、只能经回执 done、过期引用标记、回执 request-id 重放、乐观版本冲突、按稳定 id 迁移、未知字段保留、损坏记录失败；`.dsh/projects` 投影只有一个写者。
- 收件箱：尝试前落盘、重复发送/重试去重、admitted 与 consumed 区分、会话日志核对、重启恢复、edit/retract 边界、终止目标回报。
- 最终与进度通道：最终回报从不合并/过期/限速；进度合并与突发上限；各通道顺序；完成通知重试与可观测失败。
- 投递独立性：任务 done、cancel、重开或换绑使调用方写绑定陈旧后，以及 `workspace-file` 停用、卸载或重载期间，最终回报、任务回执与控制确认仍可投递；断言写类调用收到 `WORKSPACE_WRITE_RESERVATION_STALE` 的同时报告与回执投递成功，分别覆盖直接细粒度投影调用与 PTC `run_code` 路径，并断言写类外层 `run_code` 被拒不会消费或丢失已排队的最终回报。
- 插件独立性：停用、卸载或重载 `workspace-file` 后，任务创建/回执、消息发送/消费、租约获取/释放与任务/租约总览继续工作；停用、卸载或重载 `workspace-taskmanager` 后，`workspace-file` 的索引、记录与文件管理继续工作；两者同时存在时只读拼合任务/租约/投递/产物投影且无双重写入。
- 兼容：现有 `workspace_tasks_*`、`workspace_message_*`、`workspace_records`、`workspace_index`、`workspace_overview` 与 `workspace_sessions` 的每个动作与结果字段通过各自适配器继续工作；旧错误码保持映射；切换后移除旧元 bundle 仍使两个新插件工作。

### 8.2 故障注入与恢复

在工具体期间杀死持有进程；把时钟推进到空闲 TTL 与硬上限之后；用旧代次释放；两个进程并发访问同一资源键；发送时丢弃控制器；在收件箱认领与会话追加之间重启；排队期间归档或删除目标；在最终回报前制造进度突发；先让任务完成以使报告会话的写绑定陈旧，再分别通过直接细粒度投影调用与写类 `run_code` 外层投递最终回报；在排队投递与持有租约期间停用或重载 `workspace-file`；在 `workspace-file` 提供记录与索引期间停用或重载 `workspace-taskmanager`；切换后移除旧门面。期望结果遵循第 6 节矩阵，每个用例断言幂等重放、代次围栏、有界队列以及可观测的失败或恢复行。任何用例都不得把失败静默伪装为成功或删除最终回报。

### 8.3 真实场景回归与性能

重放用户报告过的体验：任务到达 done 后，陈旧的写绑定必须拒绝写类工作，不得阻断最终回报或回执；已完成或换绑的任务后，旧会话写入不得收到陈旧锁拒绝；改变 prompt 不得改变租约持有者身份；reviewer 的最终回报在派发方上下文中只出现一次，不出现长时间沉默后多段回报突发；有频繁进度更新的长任务产生有界数量的进度摘要与一条最终回报；停用 `workspace-file` 后任务、消息与租约仍可用；停用 `workspace-taskmanager` 后 `.dsh` 文件管理、索引与记录仍可用。测量每次操作的租约文件读写与审计增长、收件箱行与溢出文件大小、每回合唤醒次数（预期零轮询）以及合并内存；在实现前定义阈值并记录未验证估计。多主机共享 home 与网络文件系统行为、操作系统掉电 fsync 保证以及非 DSH 写者未验证，且超出范围，除非用户追加要求。

### 8.4 当前验证状态

本轮仅设计。为本次文档修订执行的验证：writing lint（errors 为 0）、翻译配对与 `git diff --check`；未运行产品代码测试、故障注入、真实场景重放、打包或安装。这些项目在各阶段实现前保持未验证。

## 9. 已定决策、设计提案与待用户决定项

### 9.1 用户已定决策

- 用户决定把 `workspace` 拆为两个具名插件。`workspace-file` 拥有 `.dsh/project(s)` 文件域：项目与工作区注册、成员总览适配、`.dsh/projects/index.md`、项目结构文件、AGENTS 指针、terms/decisions/state/outputs 记录或投影文件、索引刷新与文档布局；`workspace_records` 与 `workspace_index` 归它所有。它不拥有任务状态机、消息投递或资源租约。
- `workspace-taskmanager` 拥有任务管理、会话间传输与通用资源写租约：任务生命周期、回执、幂等、产物引用；带发送先落盘、投递确认、重试、去重、进度合并与限速的持久收件箱；独立最终通道与完成通知；资源键、leaseId 加代次围栏、心跳与 TTL、回合与会话释放、卸载释放、崩溃回收；以及 `workspace_tasks*`、`workspace_message*`、`workspace_overview` 的派发、租约、任务投影与兼容工具。
- 两个插件互相独立，可分别启停，且互不依赖。`workspace-taskmanager` 不依赖 `workspace-file` 或旧的 `uitstalie-workspace`；`workspaceId` 与工作区根是通过可选定位器解析的可选关联与资源元数据，缺失不得使任务、消息或租约失效。`workspace-file` 不依赖 `workspace-taskmanager`；两者同时存在时，总览与记录把 taskmanager 的任务、租约、投递与产物事实作为只读投影拼入。
- 旧的 `@deepseek-ai/dsh-uitstalie-workspace` 与 `workspace-tools` 在目标形态退役，或只保留为过渡兼容元 bundle 或门面；迁移期旧 bundle 可依赖两个新插件，验证后移除。`workspace_sessions` 派发编排与会话控制不属于 `.dsh` 文件管理，不得重新耦合到 `workspace-file`；在本设计中归 `workspace-taskmanager` 的会话控制或派发适配器，且不新增第三个插件。
- 此前已确认的约束继续有效：租约生命周期独立于任务状态、prompt 与 `workspace-file`；收件箱在任何尝试前持久化；最终回报独立通道且进度合并限速；最终回报、任务回执与控制确认不得因任务终态、换绑、会话绑定陈旧或 `workspace-file` 状态而被阻断，其投递路径必须可在 `run_code` 这类写类外层工具之外调用；迁移保持兼容；本轮只写设计文档，不改代码、包、profile、安装版或打包。

### 9.2 设计提案（尚未经用户确认）

- 状态卡、任务、回执与产物记录的真源位于 `workspace-taskmanager`；`workspace-file` 在两者都存在时通过 taskmanager 只读投影生成 `.dsh/projects/{decisions,state,outputs}.md`，拥有 `terms.md`、文档布局与索引刷新，绝不写任务/租约/收件箱状态；taskmanager 缺失时保持现有投影文件不变并报告源不可用。
- 资源租约使用归一化资源键、有序多键获取、leaseId 加单调代次围栏、回合/会话/卸载自动释放、心跳与 TTL 回收以及安全抢占；逐调用写租约与派发写预留都成为 `workspace-taskmanager` 内同一租约服务的适配器；只读派发绑定保持为独立访问策略。
- 派发编排与会话控制位于 `workspace-taskmanager` 内的模块或适配器；`workspace_sessions` 兼容复合工具把动作路由给各所有者而不产生包依赖，不引入第三个插件。
- 消息在任何尝试前持久化；传输为至少一次加幂等消费，使最终回报至多呈现一次；最终、进度与控制拥有独立通道；进度合并并限速；完成通知是持久收件箱消息。
- 工具名与动作 schema 在迁移期间保持兼容；旧记录一次性迁移，旧文件只读留作回滚，不引入长期双写。
- 产物记录所有权位于 `workspace-taskmanager`；其存储目录、保留与清理策略仍是第 9.3 节提案。

### 9.3 待用户决定项

- `workspace-file` 与 `workspace-taskmanager` 的包 ID、仓库位置、各 profile 默认启用情况，以及过渡元 bundle 是否默认包含。
- 是否保留 `workspace_tasks*`、`workspace_message*`、`workspace_records`、`workspace_index`、`workspace_overview` 与 `workspace_sessions` 的工具名、动作及可选 `workspace` 参数，或在弃用窗口后重命名。
- 投递语义：至少一次传输加幂等最终呈现，还是更强的传输级恰好一次要求。
- 默认租约 TTL、心跳、硬上限、等待超时，以及派发默认快速失败还是等待；收件箱保留期、重试退避、进度限速与突发上限取值。
- 只读派发绑定是否继续作为独立派发策略，迁移后是否保留 `WORKSPACE_DISPATCH_READ_ONLY`，以及完全没有工作区元数据时可选定位器的确切默认行为。
- 产物记录存储目录、保留与清理；旧 `uitstalie-workspace` 与 `workspace-tools` 记录、旧租约文件与已迁移任务和消息文件的保留与清理策略；谁可以强制释放仍存活的持有者租约，以及如何向用户呈现。
- 未来是否希望拆出独立会话控制插件；它不属于本轮设计。
