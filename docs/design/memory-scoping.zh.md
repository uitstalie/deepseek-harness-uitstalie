# 面向所有会话的记忆与工作区信息：静态提示词、一套工具集、只留全局记忆

[English](memory-scoping.md) | 中文

状态：评审稿；第 0–4 步已实现。第 0 步（超上限归档修复）、第 1 步（读侧工作区工具集）、第 2 步（意图卡与任务创建）、第 3 步（投递改成工具调用、删除每轮记忆注入）与第 4 步（只留 global 记忆并迁移）已在 `cli-desktop` 上。JIRA 已整体退场：只保留 GitHub 上的 cloudstore 仓库及其内容与历史，按数据原样保留，不接入任何工具或流程；JIRA 的工具、CLI、技能、面板、本地账本、派发历史与 superagent 工具全部移除，因此不存在回合结束投递。任务绑定的跨工作区回传与 `task.dispatcherSessionId` 已实现（6.5 节）。工作区请求是通用能力；本工作区的建任务、意图卡写入与会话生命周期写动作对任何 agent 开放，跨工作区写仍要求 super agent；意图卡是可选的——任务可以引用一张卡做对齐，没有卡的任务直接记录 brief。旧的按工作区记忆读取器、它的清理与窗口模块，以及 `memory` 设置行作为迁移兼容面保留；它们不是活的写入或注入路径，12.1 节记录这一点。篇幅：不受 12 页上限约束，以内容完整为准。

## 1. 背景与问题

除特别说明外，下面的计数来自 2026-11-17 17:14 的冻结快照与该会话的事件日志。

一个 super agent 会话累积了 406 条记忆（40 条活动、366 条归档），并在自己的会话表面写入了 1,312 条记忆消息（737 KiB）：812 条快照、149 条 checkpoint（承载 704 条条目文本）、350 条写入通知。同一会话调用 `memory_write` 352 次，运行记忆摘要作业 818 次。由此可以直接观察到五种失效模式，外加一个正在丢数据的缺陷。

这些机制在所有工作区会话里都会运行，不只是 super agent；这个会话只是目前观察到的最大样本。因此本次改造对所有会话统一生效，没有开关，也没有按会话类型的特例。

### 1.1 同一结论被写多次

352 次显式写入中，有 39 次在同一 turn 被自动摘要作业逐字重写。另有一类重复被语言拆开：turn 824 的结论中文、英文各存一条；归档里 turn 666 的 `is_default` 结论也是中文、英文各一条。

清理流程接不住这些重复。去重只在同一 turn、同一会话、同一种类内运行，且只认 commit 哈希或单个文件路径（`cleanup.ts:196-227`、`cleanup.ts:301-310`）；完全相同的文本反而被明确排除（`cleanup.ts:302`）。366 条归档中只有 9 条按重复删除，全部是 `open` 或 `files`，没有一条 `decision`。

### 1.2 已被推翻的结论与新结论并存

`supersedes` 只对 `open` 与 `files` 生效（`cleanup.ts:169`），且只在同一会话内匹配（`cleanup.ts:175`）。352 次调用里它被用过 1 次，没有归档任何条目。最需要被取代的 `decision` 从不参与。

结果就是可见的矛盾：一条旧的“自动化不能读图”与“本地 `read_image` 实测能读 PNG”的纠正同时活动；一条旧的“生产链路窄结论”与“该结论被错误外推”的纠正同时活动。容量压力也修不了它：366 条归档里 356 条是字节预算删除，按时间删，不按矛盾删。

### 1.3 别的工作区事实混入

工作区为 `D:\dqc\superAgent` 的会话，记录了本属于 `D:\dqc\analyze` 与 `D:\dqc\system_img` 的结论；这两个工作区的记忆里能找出 6 对重复。条目只有 `kind`、`text`、`turn`、`tags`（`memory-file.ts:236-249`），写入会话的工作目录按会话记录（`memory-file.ts:2552`），而事实主语属于哪个工作区完全没有记录。

### 1.4 派发与会话状态被当成记忆

约有 50 到 60 条是派发或会话状态：“已派发给会话 X”“等待回执”“会话已中止”“第三个任务暂缓”。派发账本当时已经持有这些状态，记忆里的副本只是第二个、而且是会过期的来源。

### 1.5 每轮追加的注入是最大成本

每次摘要都会追加一条快照，每次显式写入都会追加一条更新通知。结果是 812 条快照（216 KiB）、350 条 “Memory updated” 通知、149 条 checkpoint（含 704 条条目文本，240 KiB）。这些都不是有界、可查询的视图，而是随会话生命周期不断增长的追加流，模型把它当上下文读。它是会话表面无限增长的主要原因，必须删除，而不是调参。

### 1.6 丢数据缺陷：超上限的条目曾被直接丢弃，不写归档

`pruneSessionEntries`（`memory-file.ts:2857-2928`）用“丢弃最旧的整段 section + 丢弃完全重复文本”来执行每会话 40 条上限。事故发生时，它返回的是计数，不是归档记录；`retainDocument`（`memory-file.ts:2591`）把这个计数丢掉；写入路径只归档字节预算与清理产生的删除（`memory-file.ts:1358-1374`）。因此被丢的条目没有留下任何痕迹。Step 0（超上限归档修复）已修复：每次超上限删除与完全重复删除都会产生归档记录，附 `over-cap` 或 `duplicate` 原因，并在所有写入路径上先于活动文件写入。

一个直接观察到的实例：

- 16:04，活动块里还有 turn 816–817，包括“记忆条目必须带工作区、来源会话、来源 turn”和“无法判定归属的条目标 unassigned、不注入”这两条决定。
- 17:13，这些条目已从 `MEMORY.md` 消失。`MEMORY.archive.md` 里没有副本：在活动文件与归档文件里搜 `workspace_id` 都是 0 命中，归档文件的修改时间仍是 15:37。frontmatter 里 turn 810–817 的记录也一并消失。

这不是有记录的正常淘汰，而是最近的设计决定被静默丢弃。正因如此，止血修复不能等这份设计走完。

## 2. 目标与非目标

### 2.1 目标

1. 面向所有会话，把提示词缩成一份静态的工作区名称、id 与目录清单。不注入记忆快照、会话索引或派发状态，也不追加任何每轮记忆消息。
2. 把工作区信息与投递收进一套工具集：会话与进展、派发任务与回执、消息与确认、产物引用；每个工具都用调用会话可验证的范围来限定查询。投递是一次显式工具调用，不是回合结束后的隐式副作用。
3. 把记忆缩到只剩 `global`：跨工作区的事实与约定。派发状态与业务事实永不进记忆；先修掉现有的静默丢弃缺陷。

### 2.2 非目标

- 本次不做看板或卡片界面；看板与意图卡界面暂不排期。
- 不做记忆卡片流，也不做记忆的事件日志存储。
- 不做工作区业务记忆模型，不加工作区记忆字段，不建工作区主题库。
- 不把业务或派发事实迁进记忆；这些事实留在各自的工具与存储里。
- 除新增工作区工具集与迁移投递外，不重做会话与 memory 的工具契约。
- 不改全局配置。
- 除删除每轮注入外，不做快照或前缀缓存优化。
- 不提供按会话类型恢复快照、更新通知或 checkpoint 的开关或特例。
- 不保留 JIRA 兼容层：JIRA 已整体退场，没有替代的 JIRA 工具面；`jiraKey` 与账本兼容都不保留。
- 不重排 personality 与 `.dsh` 存储这两类工具；那是一个独立设计项（见 2.3）。

### 2.3 关联设计（不在本文件范围）

- `personality` 与 `dsh` 工具的重新排布是独立设计项；本文件只声明依赖与冲突点。
- JIRA 一步退场：模型工具、技能、面板、CLI、本地账本、派发历史与 superagent 工具全部移除，不保留兼容层。只保留 GitHub 上的 cloudstore 仓库及其内容与历史，按数据原样保留，不接入任何工具或流程，不作为设计能力，也不需要凭据或 remote 接入说明。
- 跨文档结论（细节归工具面设计）：
  - personality 存储：不合并；画像与写作规则仍分开，合并后的 `personality_apply` 是它们唯一的模型面写入者；
- `.dsh` 工具：`manage_rules`、`manage_skills` 与 `workspace_index`（默认启用）是经校验的入口；产物引用存储层，而不是取代它；
  - JIRA：只保留云端数据仓（数据原样，不接入），其余全部移除；本地账本与派发历史被删除，没有工具读取它们。
  - 意图卡：工作区记录，归工作区工具集；一张卡属于一个工作区，跨工作区请求拆成每个工作区一张卡。它既不是记忆，也不是宿主全局存储。
- 本文件不修改这两类工具的契约。

## 3. 关键决策

### 3.3 记忆只留 `global`

记忆只保留跨工作区的事实与约定：共享服务器地址、harness 默认模型、统一规矩、跨工作区用户偏好。派发状态与业务事实在写入时就被拒绝。

为什么：在 3.1 与 3.2 之后，记忆唯一还剩的独特价值，就是“处处适用、又没有更合适主人”的事实。

代价：不再自动回忆业务结论；模型必须查询，而查询可能比读一条注入条目慢。

### 3.4 删除每轮记忆注入

记忆快照、`memory-state` 提示词段、以及 “Memory updated” 通知全部删除，而且对所有会话生效，不只 super agent。上下文压缩保留；它只在 compaction 边界发生，并且不是记忆消息。默认在上下文预算用到 40% 时触发 compaction；阈值可配置，super agent 可以对不同 agent 用不同预置（默认 40%，可调）。

为什么：812 条快照与 350 条更新就是洪水；调小体积或降低频率只是让它慢一点。

## 4. 数据模型

### 4.1 记忆：只有 global 条目

一条记忆有四个逻辑字段——`topic`、`sourceSessionId`、`createdAt`、`text`——文件另外保存一个派生 `id`（`gm-` 加 `topic`、`createdAt`、`text` 的 SHA-256 前 12 个十六进制字符）与文档 revision。`topic` 来自封闭白名单：`global-model`、`global-server`、`global-convention`、`global-account`、`global-tooling`。没有 `workspace_id`，没有 `dispatch`，没有过期时间，没有 `tags`，也没有作为作用域键的 `kind`。

- 同主题的新条目把旧条目归档：旧条目移入 `GLOBAL.archive.md`，带 `archivedAt`、`reason`（`superseded`、`manual-forget`、`migration`）与可读 `detail`。
- 存在 `$DSH_HOME/memory/GLOBAL.md`，经 `.dsh` store 的 `global` 作用域（`ctx.dshStore`）读写；文件是 YAML frontmatter（`version`、`updatedAt`、`entries`），整文件上限 8 KiB。
- 条目在 `GLOBAL.md` 里就是 active，移入 `GLOBAL.archive.md` 后就是 archived；没有单独的状态字段，也没有按工作区区分的状态。

### 6.7 拆分后的 memory 工具

- `memory_write` 只接受 global 事实或约定；业务事实、派发状态与人格/风格说明一律拒绝，并点名拥有该文本的工具。
- `memory_search` 只搜 global 条目（`GLOBAL.md`，设了 `includeArchived` 时加 `GLOBAL.archive.md`）；会话语料那一半删除。
- `memory_forget` 按 `topic` 或 `entryId` 遗忘 global 条目；随 dispatch 命名空间一起删除会话、turn、kind 过滤器。
- `memory_resolve` 删除；不再有 open 或 dispatch 条目可结。
- `/memory` 命令只保留 `list`、`stats` 与 `forget --topic`/`--id`；summary、pause、prune 与会话编辑子命令随每工作区摘要作业一起删除。

## 7. 提示词、写入与注入规则

### 7.1 记忆写入规则

- 唯一接受的条目是 `global` 事实或约定。`memory_write` 接收 `topic` 与 `text`；`topic` 必须在白名单里。调用者的会话 id 记录为 `sourceSessionId`，模型不传这个字段。
- 正文含绝对工作区路径、JIRA 单号、版本或 commit、设备或镜像、派发状态、分析结论或人格/风格说明时拒写。拒绝码为 `NOT_GLOBAL_MEMORY`，错误信息点名拥有该文本的工具：工作区工具、`session_event_read`/`read`，或 `personality_apply`（`candidates` / `writingRules`）。
- 没有 `dispatch` 命名空间，也没有每轮自动记忆条目。每轮摘要作业已移除。
- 业务、派发或人格写入被拒；调用方被告知该文本归哪个工具。

### 7.2 提示词与注入规则

- 提示词只有一段静态 `workspace-directory`。它不按轮次重写，不含状态、不含记忆、不含任务。
- 记忆快照模块、`memory-state` 提示词段、`appendMemoryUpdate` 通知与跨会话索引都不再存在；第 3 步删除了它们。
- 会话发生 compaction 时，仍可用摘要替换旧 turn。那是 compaction 行为：它不追加每轮记忆消息，也不在会话启动时注入。
- 询问用户的规则由全局人设提示词承载（`PERSONALITY.md`），对所有 agent 生效；工作区工具集不按角色限制提问。
- 静态段的标题写明只有已注册工作区，子目录不是工作区。
- 默认在上下文预算用到 40% 时触发 compaction；阈值可配置，super agent 可以对不同 agent 用不同预置（默认 40%，可调）。
- 写入后不再追加任何记忆消息。

### 7.3 检索与读取规则

- `memory_search` 搜 `GLOBAL.md`，设了 `includeArchived: true` 时也搜 `GLOBAL.archive.md`；会话检索交给 `session_search`。
- 归档的全局条目只在设置 `includeArchived` 时返回，且永不注入。

### 7.4 所有会话，没有例外

提示词改动、删除每轮记忆消息、以及记忆规则统一生效：普通工作区会话与 super agent 得到同一份静态工作区清单、同一套工具集、同一套只留全局的记忆规则。不提供按会话类型恢复快照的开关，因为洪水是机制本身的性质，不是 agent 角色的性质。

普通会话的验收测量：

- 改造前：每次摘要追加 1 条快照，每次显式写入追加 1 条 “Memory updated”，每个 tier 边界最多 1 条 checkpoint。上面这个 super agent 会话因此产生 812 条快照、350 条更新通知、149 条 checkpoint（704 条条目文本），合计 737 KiB。
- 改造后：稳态下每轮记忆消息数为 0，每轮记忆字节数为 0。上下文只来自提示词里的静态工作区清单与工具调用结果。compaction 摘要不属于记忆消息，单独计量。

## 8. 迁移与止血修复

### 8.1 止血修复：先合，独立于本设计

Step 0 已独立于本设计的其余部分合并。`pruneSessionEntries` 现在为每一次超上限删除与完全重复删除返回归档记录，新增 `over-cap` 与 `duplicate` 两种移除原因；`retainDocument` 收集这些记录；所有写入路径在写活动文件之前先归档；归档失败时保留条目，而不是丢弃。

验收：把上限降到 3 条、再写第 4 轮，每一条被丢条目都必须有归档记录；归档失败时条目仍在；版本冲突重试不会产生重复归档。

### 8.2 迁移规则

| 类别 | 判定 | 处理 |
|---|---|---|
| `global` | 跨工作区的事实或约定：共享服务器地址、harness 默认模型、统一规矩、跨工作区偏好 | 需人工确认后转为 global 条目 |
| `business` | 分析结论、设备或镜像、生产版本或 HEAD、代码路径或 commit、测试结果、报告内容、工作区配置 | 归档，永不注入；如需指针，指针放在任务或工作区记录里，不放在记忆里 |
| `persona` | 人格或写作风格说明 | 归档，永不注入；归 personality 与写作规则所有 |
| `unclassified` | 无来源会话、无 turn、归属无法判定 | 归档，进报告清单，永不注入，不猜 |

dry-run 报告逐文件逐条列出：类别、建议的 global 主题、原因、字节数，以及目标路径。global 候选单独列出，供人确认。报告自身的 SHA-256 哈希就是确认令牌：`--apply <哈希>` 会重新扫描，哈希不再匹配就拒绝，因此不能在报告读完之后文件又变了的情况下应用。应用会在第一次写入之前给每个被改文件写备份，在重写活动文件之前追加迁移归档记录，把每条已处理条目记入日志，使重复 dry-run 收敛，并可用 `--rollback <run-id>` 回滚。重写后的活动文件保持版本 1 格式，旧解析器仍能读，代码回滚后也仍可读。人类使用的命令是 `packages/uitstalie/memory/scripts/migrate-global-memory.ts`，背后的模块是 `packages/uitstalie/memory/src/migration.ts`。

每个工作区的记忆文件都按同一套规则迁移；普通会话不是特例。它的文件同样得到报告、备份、先归档再写、以及回滚。

对当前 406 条按规则粗分，约 15 条 global 候选（评审时多数应被否掉）、约 50 条派发、约 340 条业务事实、人格说明或无法判定。这些数字只用于排期估算，最终以报告为准。

## 9. 里程碑

| 步骤 | 做什么 | 验收什么 |
|---|---|---|
| 0 | 超上限路径的止血修复 | 上限与归档测试通过；无静默丢失；可独立发布，回滚只需还原该提交 |
| 4 | 记忆变为只留 global，并迁移旧条目 | 业务或派发写入被拒并给出工具提示；产出 dry-run 报告；只有确认过的 global 条目仍被注入；备份与回滚已验证 |

每一步都可独立上线、可回滚。第 0 步先合。第 1 到 4 步不依赖看板方向。

顺序：读侧先落，模型在任何东西被删除之前就能查询。任务创建与意图卡紧接着落，需要正式任务记录时才有工作区记录可校验。删洪水与投递工具放在同一版本，避免出现“旧注入已删、新投递路径还没上”的空窗。记忆迁移最后做，因为它改写用户数据，并且需要稳定的工具集。

## 10. 风险与未决问题

### 10.1 未决项

无。上面的决定都是结论，实现数值已定：40% compaction、六类任务类型、600 字符回复上限。

### 10.2 留到后续

- 看板界面及其渲染。
- 任务与消息的事件日志存储；工具集可以先跑在现有存储上。
- 归档保留策略与体积预算。
- 模型依赖工具集拿进展之后的延迟预算。

### 10.3 风险

- 工具调用延迟与成本：结果保持有界，并在提示词里放一张简短的“去哪里查”地图。
- 引用失效：`publish`/`reference`/`send` 已交付，changed、missing、denied 可达且分开；引用在发送时固定，新版本需要新的引用。`request`/`grant` 已交付，所以 `pending` 与 `expired` 可达；授权按版本绑定、到期失效，且不会泄漏持有方没有做过的决定。跨工作区拒绝不泄漏产物是否存在。
- 跨工作区授权：显式工作区 id、注册表成员校验、调用留痕。跨工作区发送由任务绑定、super agent 主动发起，或回复一个已向调用者工作区投递过的会话来放行；每次跨工作区投递都会留痕，因此回信权是持久的。拉先查接收方，推先查发送方；不做隐式聚合。
- 丢失上下文压缩：compaction 预置太激进会丢上下文；把它做成可配置，用长会话测试，并保留上一版值以便回滚。
- 确认通道：不确定的范围先向人确认（全局人设提示词规则）；确认请求有截止时间与可见状态，链路断开标为 `failed`，不静默挂起。
- 迁移误分类：dry-run 逐条列出候选的类别、原因、主题、字节数与目标；apply 拒绝过期的报告哈希；备份让错误迁移可逆，日志让重复 dry-run 收敛。被误归档的 global 事实可以重新加回，代码回滚后仍能解析重写过的版本 1 文件。
- 旧记忆外壳：按工作区的 `MEMORY.md` 读取器（`memory-file.ts`）、它的清理、窗口与 checkpoint 模块，以及 `memory` 设置行作为旧文件与迁移的兼容代码保留。它们没有活的写入或注入路径；等迁移在部署数据上跑过再删除。
- 所有会话的爆炸半径：提示词或工具集的缺陷现在会波及普通会话。第 3 步按“先工具集、再切静态提示词与删注入”的顺序上线，并保留上一版提示词作为一版构建期回滚。零注入回归测试就是门禁：只要有一轮记忆消息被追加，构建自己的测试就会红。
- 回传已实现两种形式：调用者工作区里的任务（`targetSessionId` 是调用者、`dispatcherSessionId` 是目标，`create` 据此写入 `task.dispatcherSessionId`），以及每次跨工作区投递都会写入的派发关系。两者都没有的普通 agent 仍被拒绝。

### 10.4 本轮确认

- 任务状态：只用新词表；旧任务数据不迁移；以后需要时用一次性脚本。
- 发消息：同工作区可互发（任何 agent）；跨工作区发送由任务绑定、super 角色或来自目标的已记录投递放行（已实现）；发送方（任何 agent）标紧急，工具按三种情况校验；提示词教短回复。
- 回复格式：结论、依据、下一步；最多 6 行或 600 字符；文件用引用。
- 任务类型：分析定位、修复、测试验证、迁移部署、设计文档、其他；封闭清单，只由评审改动。
- 产物访问：拉用 `request`/`grant`，推用消息引用；由工具先执行哪个决定；同工作区策略可自动授权；跨工作区读取需要显式授权；denied、pending、expired、missing、changed 分开。
- ask user 与用户批准：不确定的范围先向人确认（全局人设提示词规则），对所有 agent 生效；请求状态可见，不静默挂起。
- 工作区清单：只列已注册工作区；子目录被拒绝，并提示注册。
- compaction：保留；默认在上下文预算用到 40% 时触发；可配置；super agent 可用不同 agent 预置（默认 40%，可调）。
- 回合结束投递：删除；不留兜底；回复是结论、依据、下一步，不写报告。
- JIRA：已整体退场，只保留 GitHub 上的 cloudstore 数据仓，按数据原样保留，不接入任何工具或流程，不作为设计能力，也不需要凭据或 remote 接入说明。
- JIRA 本地数据：本地账本与派发历史已删除，不可恢复；没有工具读取它们。
- JIRA 技能与 super agent 会话别名：移除；不保留别名。
- 意图卡：只在需要正式任务记录、规范 session 信息沟通与管理时使用；简单或明确的动作不需要单独发卡。工作区记录，一张卡一个工作区；跨工作区请求由发起方拆成每个工作区一张卡，原话逐字保留（每个工作区各调一次 `create`，因为工具没有多工作区参数）；每一项都标来源；全可追溯版本直接 active；含推断项的版本为 proposed，建任务前确认一次；active 版本复用，不再确认；纠正追加版本并 supersede 上一版。

## 12. 能力盘点：memory 与 super agent

本节列出两个界面今天提供的能力、新设计是否保留、以及不保留时的替代。

### 12.1 memory 能力

| 能力 | 今天解决的问题 | 还需要吗？ | 新归属 / 替代 | 动作 |
|---|---|---|---|---|
| 写入 | 记录任何持久结论，包括业务事实 | 只留全局事实与约定 | `memory_write` 只写 global | 已实现：只收五个 global 主题；业务、派发与 persona 文本以 `NOT_GLOBAL_MEMORY` 加工具提示拒绝 |
| 检索 | 搜记忆条目与会话历史 | 只搜记忆 | `memory_search`；会话检索是 `session_search` | 已实现：只搜 `GLOBAL.md` 与 `GLOBAL.archive.md` |
| 忘记 | 按会话、turn、kind、tag 遗忘 | 只处理 global | `memory_forget` 去掉会话过滤 | 已实现：只按 `topic` 或 `entryId` |
| 归档 | 让被移除的条目仍可搜 | 只留 global | 全局归档；业务历史留在工作区 | 已实现：`GLOBAL.archive.md`；工作区归档只是旧数据 |
| TTL 与过期 | `open`/`files` 3/14 天过期 | 不要 | 随 dispatch 命名空间删除 | 删除：没有活的路径；旧读取器只为解析旧文件保留该规则 |
| 快照注入 | 每轮记忆快照 | 不要 | 静态提示词 + 工具查询 | 已实现：已删除；注入面为空 |
| 摘要生成 | 写每轮业务条目 | 不写记忆条目 | 只做 compaction 摘要，不做记忆 | 已实现：每轮摘要作业已移除 |
| 全局与个人偏好共享 | 把跨工作区事实与画像/风格混在一起 | 拆开 | 全局记忆放事实；personality 放画像与风格 | 已实现：画像与风格归 `personality_apply`（`candidates` / `writingRules`） |

意图卡不是记忆能力；它是工作区记录，永不进入全局记忆存储。

第 4 步之后的实现状态：每一行都按 Action 列所述实现。注入面为空，所以没有任何记忆条目——global 或旧工作区——被注入；已确认的 global 条目只能通过 `memory_search` 读取。10.3 节点名的旧模块为迁移与旧文件解析而保留，`memory` 设置行保留但暂不生效，直到旧外壳删除。

## 14. 第 3 步与第 4 步的部署验收

本节没有任何一项已经在部署后的 Windows 主机上验过。它给的是明天同步这个分支、部署、继续工作的人用的清单。**CI** 表示本分支的自动化套件已经覆盖该项；**Deploy** 表示必须由真实进程、真实会话或运行中的 GUI 确认，或必须在真实 `$DSH_HOME` 与真实工作区上执行，测试套件证明不了。不要只凭测试套件勾选 **Deploy** 项，也不要在勾选之前汇报“第 3–4 步已部署验收”。

### 14.1 普通会话：没有每轮记忆注入

- [ ] 一个全新的普通工作区会话，在至少三个 turn、其中至少一次 `memory_write` 之后，持久日志里 `source.kind` 为 `memory` 的 `user/message` 事件数为 0，记忆字节数为 0。CI：注入测试（`neither a legacy workspace file nor the global file is injected per turn`，`packages/uitstalie/memory/tests/provider.spec.ts`）断言写入一次并完成一个 turn 后没有记忆消息；多轮计数是 Deploy 项。Deploy：读真实会话的日志或表面并计数。
- [ ] 组装后的系统提示词里没有名为 `memory-state` 的段。CI：同一 spec 断言组装结果。Deploy：在运行中的宿主里检查提示词。
- [ ] 在已有 `MEMORY.md` 的工作区里恢复会话，不会收到快照。CI：没有专门的恢复测试；快照代码与启动钩子已删除，注入测试断言新会话没有记忆消息。Deploy：在 `MEMORY.md` 已有条目的工作区打开一个会话。
- [ ] 写入后不出现“Memory updated”消息，完成的 turn 后不出现“Memory snapshot”消息。CI：注入测试断言一次写入与一个完成 turn 后记忆消息数为 0，两个字面字符串随快照模块一起删除。Deploy：在 GUI 里做一次写入、完成一个 turn。

每轮摘要作业已移除，所以不再追加摘要失败通知。如果仍看到 `form: 'notice'` 的记忆消息，那是残留代码路径，应当按注入回归处理。

### 14.4 第 4 步：只留 global 记忆并迁移

- [ ] dry-run 报告逐文件逐条列出类别、建议主题、原因、字节数与目标路径，并且不写任何记忆数据。CI：`the dry run reports files, entries, classes, bytes, and the target without writing data`（`packages/uitstalie/memory/tests/migration.spec.ts`）。Deploy：对每个已注册工作区运行 `migrate-global-memory.ts --workspace <dir> ...`，确认 `$DSH_HOME/memory` 未被改动。
- [ ] apply 拒绝与最新扫描不符的报告哈希，拒绝时不写任何东西。CI：`apply refuses a report hash from another scan`。Deploy：用过期哈希重试 apply。
- [ ] 每个被改文件在第一次写入之前都有备份，回滚能还原完全相同的字节；旧 `MEMORY.md` 在 apply 前、apply 后与回滚后都能解析。CI：`apply migrates only confirmed global entries, backs up every changed file, and keeps old files parseable`、`rollback restores the exact original bytes and makes the first report reproducible`。Deploy：检查 `$DSH_HOME/memory/migration/runs/<run-id>/`，在一个真实工作区的副本上 apply 再回滚。
- [ ] `$DSH_HOME/memory/GLOBAL.md` 只含已确认的 global 条目；业务、派发、persona 与无法判定的文本不在其中，并在报告里列为已丢弃。CI：同一 apply spec。Deploy：真实 apply 后读全局文件。
- [ ] 注入面不含任何记忆条目：在旧 `MEMORY.md` 与已写入的 `GLOBAL.md` 同时存在时，会话收不到任何记忆来源的消息，也没有 `memory-state` 段。CI：`neither a legacy workspace file nor the global file is injected per turn`（`packages/uitstalie/memory/tests/provider.spec.ts`）。Deploy：打开一个会话检查提示词与日志。
- [ ] 业务写入以 `NOT_GLOBAL_MEMORY` 加工具提示拒绝，完成的 turn 不写任何记忆条目。CI：`a business write is refused with the workspace tool hints`、`a completed turn writes no memory job, no MEMORY.md, and no memory message`。Deploy：用业务事实调用 `memory_write`，再完成一个 turn。

dry-run 已在七个真实工作区上跑过；[dry-run 复核](memory-migration-dryrun-review-20261118.zh.md)记录 27 条 global 候选里有 23 条不属于 global 类，以及业务历史的检索缺口，因此上面的 apply 项仍未勾选。

### 14.5 CI 证明不了的部分

- 真实 Windows 部署、GUI、进程重启与恢复、真实的多工作区注册表，以及真实记忆文件都在套件之外。上面标 **Deploy** 的项就是人工门禁；在部署主机上勾选之前，它们保持未勾选。
- 迁移故意不在 CI 里对真实数据运行。它的报告、备份与回滚只在临时 `$DSH_HOME` 与临时工作区上验证；真实 apply 仍是需要人确认的一步，不是自动部署动作。
