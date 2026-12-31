# 知识 refresh 与全局记忆 refresh_global

[English](knowledge-refresh-and-refresh-global.md) | 中文

状态：已实现（用户于 2026-12-24 批准“先按照这个标准实现”）｜2026-12-24；状态同步于 2026-12-26｜来源：用户决定为 V4.5 FWK 新增 refresh 与 refresh_global。实现已进入源码与 `origin/cli-desktop`，并包含在当前安装的 Windows 构建中；没有待决事项。

> 目标设计状态（2026-12-31）：本页记录较早实现的 FWK refresh 设计，在替换代码落地前仍是当前实现的历史记录。FWK 的当前目标设计见 [FWK refresh 工具设计](fwk-refresh-design.zh.md)；该文档取代本页关于 `refresh` 工具面、共享 refresh 内核、候选生命周期、归属和退场契约的描述。新 `refresh` 只校验工作区文档，不执行本页描述的退场，也不再消费 `ctx.workspaceTerms`，此前所说的消费关系已不适用；`refresh_global` 仍按本页保持全局记忆的独立范围。新 `refresh` 校验工具已在源码中实现。

## 用户决定

- V4.5 FWK 在只读 `doctor` 之外新增 `refresh`；`doctor` 继续是只读诊断，不调用 refresh。
- `refresh` 只清洗调用者所在工作区的受管内容，不是全局记忆；`$DSH_HOME/memory` 的全局记忆由单独的 `refresh_global` 工具处理。
- 清理先只读给出候选与证据，只有显式 apply 选中的候选才写入。
- 不设定时、启动钩子或 turn 钩子自动清理，也不新增确认卡片系统。显式 apply 不要求再次经过真人确认界面，但绝不是自动执行。
- 清理让条目退出现行活动集，不销毁原文。

## 状态与非目标

本文在 [通用贡献组织者与只读 doctor 诊断](contribution-organizer-and-doctor.zh.md) 所述的 doctor 之外定义一项新的 V4.5 FWK 能力。状态为已实现：terms 逐词条退场，`refresh_global` 与现有 memory 工具调用者范围相同（根 agent，子 agent 不可用）。两点均已落定，没有待决事项。实际位置见文末“实现记录”。

首版不新增 UI、斜杠命令、RPC 或确认卡片。以后是否增加命令另行决定。

## 受管范围与非目标

### refresh 可退场的条目

首版只覆盖会被持续当作知识使用、由现有领域工具拥有的活动条目。

| 工具 | 受管条目 | 稳定引用 | 观察到的版本与摘要 | 所属操作 |
|---|---|---|---|---|
| `refresh` | `.dsh/rules` 下的规则文件 | scan 返回的 `.dsh` 相对规则路径 | `readFile` 的 store 版本 + 精确文件字节的内容摘要 | 带期望版本的 `deleteRule` |
| `refresh` | `.dsh/skills` 下的技能文件 | scan 返回的 `.dsh` 相对技能路径 | `readFile` 的 store 版本 + 精确文件字节的内容摘要 | 带期望版本的 `deleteSkill` |
| `refresh` | `.dsh/projects/terms.md` 中的活动词条行 | 词条键加文档路径 | 文档 store 版本 + 文档与词条行的内容摘要 | 新的按条退场词条原语 |
| `refresh_global` | `$DSH_HOME/memory/GLOBAL.md` 中的活动条目 | 条目 id 与 topic | 文档 store 版本 + 条目文本的内容摘要 | memory 中新的活动条目退场原语 |

术语逐条退场。`terms.md` 保持为有效的术语真源，文件头与其他词条不变；凡从 terms 派生的投影由同一领域操作更新，否则拒绝退场。当前实现中 `terms.md` 是真源，生成的 `decisions.md`、`state.md`、`outputs.md` 不从 terms 派生，所以退场一个词条只改写 `terms.md`。首版已纳入 terms，见下文已确认的设计点。

### 不归 refresh 清理的内容

以下内容不会被任一工具列出、提出候选或改动：

- `AGENTS.md`、生成的索引、源代码与普通文档。
- 历史的 `decisions.md`、`outputs.md` 回执、进行中的 `state.md` 状态及其背后的机器记录。
- 会话日志与保留的知识来源；会话事件只作为证据被读取。
- 归档，包括 `GLOBAL.archive.md` 以及 refresh 自己的归档与审计。
- 配置、凭据、插件数据与权限；refresh 不重命名、移动、合并或删除关联文件。
- 调用者工作区之外的目标（`refresh`）或活动全局记忆条目之外的目标（`refresh_global`），以及任何原始文件路径、`..` 段、目录通配或外部工作区 id。目标必须是同一协议中 `scan` 返回的稳定引用。

## 职责划分

调用方 agent 负责语义判断：读懂会话，指出哪条知识已被后来者纠正、替代或废止，并提出目标、动作 `retire`、判断理由与证据引用。每个候选的理由在预览、审计与结果中都标为 agent 判断。

代码只做机械工作：枚举与读取受管条目，校验候选引用的会话事件确实存在于宿主记录且属于允许的真实来源，核对精确摘录、角色与时间先后，绑定观察到的版本与摘要，保存待审候选，提供只读 scan 与 propose，以条件写入执行显式 apply，并负责归档、审计与逐条结果。

代码不用关键词、年龄或启发式判断真假，不把 TTL 当作知识过期的证据，也不调用另一个模型。assistant 消息、模型自己的旧回答、模型推断与其他模型的摘要都不构成独立证据。

## 证据与判定强度

证据是宿主记录的会话事件，引用形式为 `sessionId`、`seq` 与精确 `excerpt`。工具解析记录中的事件并报告其时间、角色、来源与精确摘录。摘录必须在记录的事件内容中逐字出现；转述会被拒绝。

### 可接受的证据

| 证据 | 可退场的对象 | 要求 |
|---|---|---|
| 更晚的真实用户直接纠正或明确废止，且指向该条目 | 规则、技能、术语、全局记忆条目、约定与事实 | 宿主记录的事件，`role: 'user'` 且真实人工来源为 `source.kind: 'user'`；新的规则、技能、记忆或用户指示必须存在且可核对 |
| 所属领域工具的成功观测结果 | 声明为可观测事实的术语与全局记忆条目；只限被观测的事实 | 所属领域工具在宿主记录中的成功 `tool/result`（`role: 'tool'`、非错误），显示该观测事实不再成立；绝不能用于规则、技能、约定或用户偏好 |
| assistant 消息、模型推断、旧条目自身的来源、其他模型的摘要或其他 agent 的消息 | 无 | 单独不足以清理 |

由注入产生的 user 角色事件（目标续轮、cron 通知、文件变更通知、技能内容或其他 agent 的转发）不算第一行的真实用户陈述。只由宿主记录的消息来源决定适用哪一行；事件文本不能把自己提升为用户证据。

### 允许退场的条件

- 新知识存在：现行更新的规则、技能、术语或全局记忆条目，或更晚的明确用户指示，纠正、替代或废止了目标；或目标属于可观测事实，更晚的成功观测显示它不再成立。不满足这些条件就拒绝候选。
- 时间先后：证据严格晚于目标最近一次确定的版本。scan 从所属领域记录该生效时间：规则或技能的记录写入时间（绑定到文件版本）、术语的确认时间、全局记忆条目的 `createdAt`。更早的话不能反驳后来的知识；无法取得可核验生效时间的条目不能用观测证据退场。
- 自我保护：规则、技能或长期约定（包括声明为约定或偏好的术语与全局条目）只能依据更晚的真实用户直接决定退场，且该决定明确指向该条目。观察到结果变化、其他 agent 的消息或模型认为它过时，都不能退场约束 agent 的规则。

## 工具协议

### 共用操作

- 两个工具各只暴露一个工具（`refresh` 与 `refresh_global`），`action` 为 `scan`、`propose` 或 `apply`。没有删除动作。
- `scan` 只读：返回受管条目的稳定引用、当前版本与摘要、生效时间与可用性。它不写入、不创建目录；服务未挂载报不可用，已挂载但读取失败报失败；两者都不会变成空列表。
- `propose` 接受 scan 给出的目标引用、`action: 'retire'`、判断理由、证据引用、声明的类别（`fact` 或 `convention`/`preference`），以及可选的 `newKnowledge` 引用（指向更新的现行条目）。它校验输入并返回服务端候选 id 与精确预览；不改任何活动知识，也不写归档或审计。
- `apply` 只接受本进程中发给同一用户、同一会话、同一工作区的候选 id 子集。它先逐项复核再写入，然后逐条退场，不盲目重试。候选 id 只能使用一次；重复提交不产生任何变化。

### 候选记录与生命周期

- 候选 id 是服务端签发的不透明 id。待审候选只存在于进程内存，绑定用户身份、会话 id、工作区 id 与目标引用；宿主无法提供其中任一项时，propose 明确失败，不用通配符代替。
- 候选在可配置的 TTL 到期、进程重启或插件卸载时失效；未知、过期、已使用或不属于本会话的候选 id 一律拒绝。TTL 只限定候选寿命，不用于判断知识。
- 预览包含目标引用、版本与摘要、将退出现行活动集的精确文本、新的知识或用户指示、每条证据解析后的 sessionId、seq、时间、角色、来源与精确摘录、标为 agent 判断的理由、归档位置，以及原文会被保留、不会销毁的说明。

### `refresh`

- `refresh` 归 FWK 所有。只有能解析调用者当前工作区，且目标类别对应的领域服务可用时才工作：规则与技能用 store atom，术语用 workspace-tools 的术语原语。
- scan 分别报告每个领域的可用性，一个领域不可用不会掩盖其他领域。对不可用领域执行 propose 或 apply 会明确失败。
- `refresh` 从不访问 `$DSH_HOME/memory`；全局记忆不在它的领域内。

### `refresh_global`

- `refresh_global` 归全局记忆提供方或由它挂载的共享 refresh 内核所有，在记忆提供方可用时注册。FWK 不导入也不依赖可选的 memory 包；两个工具可以共用中立的协议库，但各自由所属方注册。
- `refresh_global` 只扫描 `GLOBAL.md` 中的活动条目。已归档条目与归档文件永远不是目标。
- 证据规则与候选生命周期与 `refresh` 相同，只有目标表与归档方式不同。它与现有 memory 工具调用者范围相同（根 agent，子 agent 不可用），见下文。

## 归属与可用性

- `refresh` 需要已解析的调用者工作区。没有工作区时明确失败，绝不回退到其他工作区或全局根。
- 记忆提供方未组合时不存在 `refresh_global`，任何发现表面都报告它不可用，而不是注册一个返回空列表的占位工具。注册后，store 缺失或读取失败都是带原始诊断的显式编码失败。
- 证据校验需要工具可用的宿主会话事件读取能力（当前暴露为可选的 `sessionQuery` 服务）。该读取方未挂载时 propose 明确失败；已挂载但事件读取失败时如实返回该失败，不把它单独当作事件缺失或伪造。
- `doctor` 保持不变，继续只读，不调用任一 refresh 工具。refresh 卸载或失败不影响 doctor 结果。

## 清理语义与恢复

### 本工作区条目

对规则、技能或术语，退场先把精确的原文复制到工作区专属归档 `.dsh/refresh/archive/<runId>/<candidateId>/`：整份规则文件、整份技能文件，或整份 `terms.md` 文档加精确词条行。归档写入使用 `createIfAbsent`，refresh 永不覆盖；字节旁的清单记录目标引用、版本、摘要、标为 agent 判断的理由与证据。

写入后 refresh 读回归档并把内容摘要与观察到的摘要比对。只有归档校验一致，才允许调用所属领域的条件退场：带期望版本的 `deleteRule` 或 `deleteSkill`，或带期望文档版本的新词条原语。任一步失败时，原文仍在活动集或已在通过校验的归档中，结果如实报告在哪一处。refresh 不自动回滚或恢复。

### 全局记忆条目

对活动全局条目，退场先把选中的活动条目按既有文档格式追加到既有 `$DSH_HOME/memory/GLOBAL.archive.md`，使用新的归档原因 `refresh`，细节写明 runId 与候选 id。已有归档记录不被编辑或移除，归档也永不注入。

归档持久写入并通过校验后，新的 memory 原语从 `GLOBAL.md` 条件移除该条目：它读取活动文档版本，确认条目 id、topic 与摘要仍一致，再以该期望版本写入。冲突直接返回，不重试。现有的 `forgetGlobalEntries` 会对一次过期写入重试，也能按 id 删除归档记录，所以 `refresh_global` 不调用它；实现使用下文记录的、只针对活动条目的独立不重试退场原语。

若归档追加成功而活动移除冲突或失败，条目仍然活动，归档里留有一条重复记录。结果报告 `failed` 或 `stale` 并给出两处位置，不盲目重试归档。

### 逐条结果

| 状态 | 含义 | 活动知识是否改变 |
|---|---|---|
| `retired` | 归档已写入并通过校验，所属领域的条件退场成功 | 是；条目已退出现行活动集 |
| `stale` | 目标版本或摘要改变、条目已退场、证据缺失或不再合规、更新的知识已改变、时间先后不再成立 | 否 |
| `failed` | 读取、归档、校验或领域写入失败；结果说明归档是否存在及其位置 | 可能部分完成；报告已完成的步骤 |
| `not_attempted` | 候选已被选中，但本次 apply 因运行级拒绝或中断没有开始处理它 | 否 |

每个选中候选都有自己的结果。一项失败不会改写另一项的结论，汇总只报告计数，不作全有或全无的声明。进程在某一项中途失败时，审计中的计划记录与归档显示实际完成的最后一步。

### 审计与人工恢复

每次 apply 在工作区 `.dsh/refresh/audit/<runId>/` 写审计；`refresh_global` 在 `$DSH_HOME/memory/refresh/audit/<runId>/` 写审计。第一次改动活动条目前先创建计划清单，包含 runId 与每个选中候选的目标引用、版本、摘要、理由、证据引用与归档位置，随后每项完成时记录结果。每条记录包含 runId、候选 id、目标版本与摘要、理由、证据引用、结果状态与恢复位置。

refresh 不把自己的审计或归档当作目标。唯一恢复方式是人工恢复：规则或技能用 `manage_rules` 或 `manage_skills` 写回归档字节；术语用 `workspace_records` 重新加入归档行；全局条目用 `memory_write` 重新写入归档文本，会得到新的条目 id 与创建时间。审计为每一项列明归档路径、摘要与恢复工具。

## 安全与并发

- 每次写入都经所属领域的条件原语（`createIfAbsent`、`replaceIfVersion`、`deleteIfExpected` 或等价操作），apply 先重读目标与证据。版本或摘要改变、已有更高版本、证据事件不可读或缺失、更新的知识条目已改变、时间先后无效，都使该项以 `stale` 被拒绝且不做任何改动。
- refresh 不能编辑或润色文本，不能改权限，也不能重命名、移动、合并或删除关联文件。它没有任意路径、目录通配或其他工作区的参数。
- 只读调用会话在 apply 时会被领域策略拒绝；scan 与 propose 仍可只读使用。
- 规则、技能与约定保持上面的自我保护规则；代码拒绝任何证据不是更晚真实用户直接且指向该条目的决定所构成的规则或技能候选。
- 实现测试覆盖 propose 与 apply 之间的并发修改、归档后的部分失败、伪造或过期证据、跨工作区与任意路径尝试、自我规则保护。

## 与现有原语的最小接入

### 复用的现有原语

- store-atom 暴露 `ctx.dshStore`，带版本的 `readFile`、受守卫的 `createFile`/`writeFile`/`writeObserved`、带期望版本的领域 `deleteRule`/`deleteSkill` 与 `scanRules`；规则与技能领域工具已经校验命名空间内容并按根串行。
- workspace-tools 的 `workspace_records` 解析并校验 `terms.md`，已经按条件写入；它的 `sync` 显式重建三个投影。实现通过 `ctx.workspaceTerms` 提供下文记录的按词条条件退场原语。
- memory 的 `global-memory.ts` 拥有 `GLOBAL.md` 与 `GLOBAL.archive.md` 的格式、预算检查、版本守卫文档写入、`appendGlobalArchive` 与 `forgetGlobalEntries`。
- session-query 暴露 `readEvent` 读取一条记录的会话事件，是证据的读取路径。refresh 代码不调用模型。
- refresh 工具像 `doctor` 挂在 FWK core 行、记忆工具挂在 memory 行一样，作为普通工具挂在所属插件行上。

### 实现补齐的原语缺口

这些原语在实现前缺失，现在均已提供，实际接入位置如下：

1. 受管条目的只读列表，带稳定引用、版本、摘要、生效时间与可用性：实现前 store-atom 已有规则列表，技能与术语仍需暴露带版本与生效时间的列表，全局活动条目需要对 `GLOBAL.md` 的扫描。
2. workspace-tools 中的词条退场原语：在期望文档版本与词条摘要下删除一个词条行，校验结果，保持真源与派生投影一致，并作为领域 service 供 FWK 调用。
3. `.dsh/refresh` 下的不可变归档写入与读取（createIfAbsent 写字节与清单、读回校验摘要）以及 `.dsh/refresh/audit` 下的审计写入；实现前没有这个命名空间或辅助函数。
4. memory 中用于活动条目的不重试退场原语、带 run 与候选细节的归档原因值 `refresh`，以及 `$DSH_HOME/memory/refresh/audit` 下的审计位置。
5. 共享的内存候选存储与证据解析器，绑定用户、会话、工作区、目标、版本、摘要与过期；实现前现有原语都不提供。

实现已提供上述全部五个原语；实际接入位置与验证见下文。

## 已确认的设计点

- 首版纳入 terms：当前 `terms.md` 词条按条退场，已落定。
- `refresh_global` 的调用者范围：与现有记忆工具相同（根 agent，子 agent 不可用），候选仍绑定提出它的用户、会话与工作区，已落定。

## 实现验证

实现验证覆盖以下检查，每项均有测试或门结果支撑：

- 协议：`scan` 与 `propose` 前后工作区与 home 逐字节不变；`propose` 返回候选 id 与精确预览且不碰活动条目；`apply` 拒绝其他会话、用户、工作区或进程的候选 id，以及过期或重放的 id；每个 id 只生效一次。
- 证据：伪造的 sessionId、seq、摘录、时间、角色或来源被拒绝；注入的 user 角色消息不是真实用户陈述；assistant 自述、模型摘要、旧来源与其他 agent 的消息不足以清理；工具观测只退场声明的可观测事实或词条，不退场规则、技能、约定或偏好；早于目标的证据与缺少新知识都被拒绝。
- 并发与部分失败：propose 后目标改变返回 `stale` 且不写入；归档失败时目标仍活动；归档成功但退场冲突时报告部分状态并保留归档；步骤之间崩溃后清单与归档可读；同一 id 再次 apply 不写入；只读会话在 apply 时被拒绝。
- 范围与保护：跨工作区引用、原始路径、`..` 与通配被拒绝；非受管内容不被列出或改动；refresh 不能触碰自己的归档或审计；refresh_global 从不以 `GLOBAL.archive.md` 为目标；规则或技能绝不只凭工具观测、其他 agent 消息或模型断言退场，而更晚的真实用户退场决定能够成功。
- 可用性：领域未挂载与已挂载但读取失败给出不同的显式结果；没有记忆提供方的 FWK 不注册 `refresh_global`，也不导入 memory；证据读取方缺失使 `propose` 明确失败。

## 实现记录

- 共享内核：`packages/uitstalie/refresh-core`（`@deepseek-ai/dsh-refresh-core`）持有扫描投影、内存候选与生命周期、证据校验、不可变归档/审计工具；不导入 memory。
- 工作区工具：`packages/uitstalie/refresh`（`@deepseek-ai/dsh-refresh`）由 FWK core bundle 的 `refresh` 行挂载；`store-atom` 新增 `listRules`/`listSkills` 与可选 `FileSystem.modifiedAt`；`workspace-tools` 提供 `ctx.workspaceTerms` 按词条条件退场。workspace/agent 投递在 dsh-llm 与 dsh-session-controller 标记为 `source.kind: 'workspace-message'`，不再伪装真实用户来源。
- 全局工具：memory 提供方注册 `refresh_global`，新增 `listActiveGlobalEntries`、`appendGlobalArchiveForRefresh`（原因 `refresh` + runId/候选细节 + 读回校验）、`retireGlobalEntryConditional`（不重试活动条目条件移除）与 `$DSH_HOME/memory/refresh/audit/<runId>/` 审计；既有 `forgetGlobalEntries` 保持原行为且不被 refresh 调用。
- 归档与审计：工作区 `.dsh/refresh/archive/<runId>/<candidateId>/`、`.dsh/refresh/audit/<runId>/`；所有写入经 `createIfAbsent` 条件创建，归档读回校验 内容摘要 后才退场；逐项结果与步骤检查点分开写，如实报告最后完成步骤与恢复位置。
- 验证：新增 `packages/uitstalie/refresh/tests/refresh.spec.ts`（10 tests）与 `packages/uitstalie/memory/tests/refresh-global.spec.ts`（5 tests），全部通过；相关既有 store-atom、memory provider、workspace-tools 消息/投递/governance 回归测试通过；`tsc -b tsconfig.host.json` 通过；详细命令与结果见提交回执。
