---
description: "personality 能力提供者：全局 PERSONALITY.md 档案、OUTPUT_STYLE.yaml 与 WRITING_RULES.yaml、五个稳定系统提示词段，以及只读的 personality_analyze 和仅 root 可用、同时拥有两个全局文件的 personality_apply 工具。"
kind: "package-reference"
---

# @deepseek-ai/dsh-personality

[English](README.md) | 中文

## 概述

`dsh-personality` 让每个 agent 在 harness home 下拥有一份稳定、由用户拥有的档案。它读取四个全局文件（`PERSONALITY.md`、`OUTPUT_STYLE.yaml`、`SUPERAGENT_OUTPUT_STYLE.yaml`、`WRITING_RULES.yaml`），并注册五个稳定提示词段；与座位相关的文本在每次组装时从实时 Session preset 投影求值：对话座位收到档案与按 link 选择的输出风格，任务座位收到席位简报，两者都收到工作纪律与已启用写作规则。`personality_analyze` 以服务端持有的不透明令牌签发带证据的候选且不写文件；`personality_apply(candidates)` 只准备或读取待确认提案，必须由真实用户通过 `/personality approve <proposalId>` 确认。`personality_apply(writingRules)` 保持其规则动作与字面量 `confirm: true`。personality bundle 把本提供者与 `ui-personality`、`persona-card` 一起挂载；其页面承载输出风格、写作规则、角色卡配置与角色卡导入/删除。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

通过 `@deepseek-ai/dsh-uitstalie-personality` bundle 挂载提供者；它的补丁在必需的 `@deepseek-ai/dsh-uitstalie-fwk-core` bundle 提供 `dafeiyu` 和 `systemEnvironment` 后插入 `persona-card`、`personality` 与 `ui-personality`。文件读写使用宿主原生的 `fs` 服务。bundle manifest 声明 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`；提供者行本身为：

```yaml
- id: personality
  name: '@deepseek-ai/dsh-personality'
```

提供者的配置项是 `name`（身份模板里 `{{name}}` 的主体，缺省 `大肥鱼`）与 `outputStyleLinks`（显式的角色 → 槽位表）；省略的角色保持默认映射（super → super 槽，agent 与 subagent → ordinary 槽），未知角色或槽位在加载时失败。其余上限与路径都由设计固定。座位（seat）在每次组装时通过 `currentPresetId(ctx, session)` 读取：挂载 agent-preset registry 时以其实时投影为准，只有在未挂载 registry 时才使用创建时的 Session header。各档案为：`commander`、`cordis`、`allround` 与 `chat` 是对话座位（完整档案、完整输出风格）；`actor`、`reviewer`、`subagent-slim`、`minimal`、`standard`、`ptc` 是任务座位（两行身份，不渲染档案与输出风格）；未登记或缺失的 preset 回落到对话座位 `general-purpose`，没有记录 preset 的 subagent 按任务座位处理。它是硬组合依赖，需要 `ctx.dafeiyu`（组织者）、`ctx.fs`（全局文档读写与旧档案备份移动）、`ctx.systemEnvironment`（Harness home 与路径规则）、`ctx.sessionQuery`（分析）与 `ctx.systemPrompt`（段序）；`name` 变量通过组织者的 `promptVariables` 接口点贡献在各 agent 作用域中，组织者的中性 `name` 兜底覆盖本能力停用、卸载或重载期间。组织后的贡献是 `scope: 'all'`；subagent 得到任务座位身份、工作纪律、写作规则和 `personality_analyze`，但收不到输出风格，也没有 `personality_apply`。对话 root 从角色 link 指向的槽位取 690：缺省普通 root 读 `OUTPUT_STYLE.yaml`，super root 读 `SUPERAGENT_OUTPUT_STYLE.yaml`。两个槽位相互独立；缺失槽位按该槽自己的默认值处理，不回退另一个文件。

所有数据都在 `<DSH_HOME>/personality/` 下，`$DSH_HOME` 默认是 `~/.dsh`：

| 路径 | 用途 | 谁写 |
|---|---|---|
| `PERSONALITY.md` | understanding / preference / style / identity / character / value / opinion 七种条目（identity 仅人工编辑） | 用户通过 `/personality approve <id>` 确认的提案，或人 |
| `OUTPUT_STYLE.yaml` | 普通 root 风格：tone、length、结论、列表、dispatch voice | 人，或输出风格设置页（带版本守卫） |
| `SUPERAGENT_OUTPUT_STYLE.yaml` | super root 的独立风格槽 | 人，或输出风格设置页（带版本守卫） |
| `WRITING_RULES.yaml` | 已启用的写作约束 | 确认后的 `personality_apply`（`writingRules`）、人，或写作规则设置页 |
| `legacy/PERSONALITY.<YYYYMMDDTHHMMSSZ>.md` | 重写前档案的只读备份 | 首次激活写一次 |

首次激活时，提供者把重写前的 `PERSONALITY.md` 移到 `legacy/`，然后创建带中性默认值的 `OUTPUT_STYLE.yaml`、`SUPERAGENT_OUTPUT_STYLE.yaml` 和空的 `WRITING_RULES.yaml`。它不会 seed 或创建 `PERSONALITY.md`：档案缺失按空档案读取，第一次确认写入时才创建。工作区 `.dsh/memory/PERSONALITY.md` 从不读取或写入；发现时每个工作区只警告一次。

<a id="understand-the-implementation"></a>

## 理解实现

`src/index.ts` 是函数插件：导出 `name`、`inject`、`Config` 与 `apply`。插件行启用期间，它注册唯一一个 `id: 'personality'` 的通用贡献；该贡献通过组织者的 `promptVariables` 接口点在各 agent 作用域贡献 `name` 提示词变量，通过组织者的 `tools` 过滤接线按座位选择的提示词段和两个工具，插件行同时挂载设置页 Remote 命名空间。注册不带能力列表元数据、显示字段或启用门；卸载该行会撤下贡献、工具、提示词段与作用域内的 `name` 变量，组织者的中性 `name` 兜底让 preset 模板继续可组装，重新加载时在存活 agent 与新建 agent 上恢复配置名或缺省名。缺省身份主体来自原生 `@deepseek-ai/dsh-system-prompt` 包的 `DEFAULT_AGENT_NAME`；SDK preset bundle 从该常量注册自己的提供方。

- `src/global-store.ts` 负责 `PERSONALITY.md`：YAML frontmatter 带 `version`、`updatedAt` 和 `entries` 序列，正文为空。条目 id 是 `<kind>.<lower-kebab-name>`，接受 `understanding`、`preference`、`style`、`identity`、`character`、`value`、`opinion`。单条最多 400 字符，序列化文档最多 32 KiB。读取与带版本守卫的写入使用 `dsh-refresh-core` 共享文档函数并指定 `scope: 'global'`；写入使用 `expected: version`，遇到 `FS_STALE_VERSION` 重试一次，第二次冲突就拒绝覆盖。identity 条目只允许人手写，工具路径拒绝它。
- 同一个模块负责旧档案备份：优先用 `ctx.fs.moveFile` 移动；后端不能移动时退化为读取 → create-if-absent → 比对哈希 → 删除。命名冲突或残留文件内容不同时，下次启动只报告，不覆盖任一文件。迁移失败时能力保持不可用并阻止写入。
- `src/links.ts` 保存缺省的角色 → 输出风格槽位表，解析部分 `outputStyleLinks` 覆盖并为一个 agent 角色选择槽位。未知角色或槽位在插件加载时抛 `PersonalityLinkError`；角色仍只用于代码层面权限与工具区分，不再与文件名比较。
- `src/output-style.ts` 读取一个槽位（`OUTPUT_STYLE.yaml` 或 `SUPERAGENT_OUTPUT_STYLE.yaml`），把风格段渲染为两半：用户字段（`tone`、`length`、`leadWithConclusion`、`lists`，以及 super 槽的 `dispatchVoice`）决定怎么说，固定的 `Write for the reader` 段决定人能不能读懂，之后才是具体 style 条目。`dispatchVoice` 行与 super 槽归属由选中的槽位决定，不按角色名分支。未知枚举会被拒绝；固定段不是配置字段，任何 YAML 值都关不掉它。安全边界与状态纪律已独立成段。`src/seat.ts` 保存 `SEAT_PROFILES` 与两行 brief；`src/profile-prompt.ts` 渲染四组档案；`src/working-discipline.ts` 保存所有座位都会注册的固定状态、对象、意图与落盘纪律。`src/writing-rules.ts` 通过共享文档函数读取和写入 `WRITING_RULES.yaml`，强制 100 条规则 / 32 KiB 已启用规则正文上限，只有前 20 条启用规则常驻提示词，启用规则存在时在规则行前渲染优先级句 `More specific rules take priority.`，超过时给遗漏提示，为 CRUD 调用方修改文档，并按 `order` 再按 id 渲染已启用规则。各读取器都把缺失文件视为空；存在但无法解析的文件记录 error 级日志，并在对应段渲染显式 unavailable 文案，不回退默认值。
- `src/remote.ts` 是设置页使用的受控 `remote.personality` 命名空间：读取两个输出风格槽位与 `WRITING_RULES.yaml`，通过共享文档版本守卫保存单个槽位或应用一次写作规则操作，显式拒绝未知槽位、非法字段、损坏文件与过期版本，并在每个规则视图中返回常驻/按需拆分、服务端上限与提示词预览。它只接受槽位名与操作负载，不接受路径。
- `src/analyze.ts` 通过 `ctx.sessionQuery` 读取会话记录：当前会话、指定会话，或最近 1–20 个会话。它把重复证据聚成候选，每条至少有精确摘录和 seq、出现次数，以及 `high` 或 `medium` 置信度。它不写任何文件。
- `src/proposals.ts` 为每次分析保存一份绑定本地 `owner`、调用会话、分析范围、调用方 cwd 与完整候选内容的服务端快照，并返回不透明 `pc_*` 令牌而不是内容哈希。`personality_apply` 只接受这些令牌：`prepare` 冻结一条待确认 `pp_*` 提案并消费令牌，`status` 只返回同一用户与会话拥有的提案。候选令牌与提案分别在 30 分钟和 15 分钟后过期；存储只存在于进程内，重启即失效全部令牌与提案。
- `src/apply.ts` 与 `src/commands.ts` 负责用户确认。只有所属会话里的 `/personality approve <id>` 会记录批准 `{ channel: 'slash-command', userId, sessionId, proposalId, digest, version: 1, approvedAt }`；`/personality reject` 与 `/personality cancel` 只记录拒绝且不写文件。唯一一次带守卫写入前，宿主逐条对照当前会话日志重验证据：会话范围、用户撰写的 `user/message`、精确 seq、turn 与精确摘录。identity、伪造或已用令牌、跨会话使用、过期、摘要不符与证据漂移都在写入前失败。整批通过 `applyPersonalityEntryBatch` 以一次 `replaceIfVersion`/`createIfAbsent` 全有或全无写入，不做 stale 重试，所以并发修改只有一个成功，其余得到显式冲突；失败批次记录实际回执且零写入。`upsertGlobalPersonalityEntry` 与 `applyPersonalityEntryBatch` 仍是独立可调用的文档操作。
- `src/agent-tools.ts` 定义两个模型面工具。`personality_apply` 只接受 `candidates`（对象，`action: 'prepare' | 'status'`；模型传入的布尔值或重新填写的 `kind`/`name`/`text`/`evidence` 永不作为权威）或 `writingRules` 其中之一，且仅限 root。candidates 路径从不批准或安装提案。
- `src/writing-tool.ts` 支撑 `writingRules` 分支：校验 action，经 `writing-rules.ts` 修改文档，通过共享文档版本守卫写入并在 stale 时重试一次；失败返回可读的 `ok: false` 结果而不是抛栈。stale 冲突后会基于新读取的文档重新应用修改。
- `src/defaults.ts` 保存首次激活的 seed 文本。`src/profile-prompt.ts` 渲染档案段。
- 五个段始终按稳定名称注册。与座位相关的段在每次组装时读取实时 preset 投影，当前座位不使用该段时返回空文本；因此对空白 Session 切换 preset 会让下一次组装得到新的变量、非空段集合与工具面，无需重新注册段。

提示词文本按 agent 缓存在 `WeakMap` 里。`onAgentCreated` 为该 agent 读取四个文件；`/personality approve` 成功写入提案后刷新调用会话所在的 agent，`personality_apply(writingRules)` 成功写入规则后刷新调用方。全局写入只保证调用方立即生效，其他活跃 agent 保留旧缓存，直到重新装配（新建会话或重启）；没有文件 watcher，所以在工具之外改文件只会到达之后新建的 agent，不会影响运行中的 agent。

<a id="model-experience"></a>

## 模型体验

### personality 系统提示词段

#### 模型看到什么

始终注册五个段：`personality` 与 `harness:seat-brief`（order 100）、`harness:working-discipline`（300）、`personality:output-style`（690）与 `personality:writing-rules`（695），都通过 `getSectionOrder` 和中央 `SECTION_ORDERS` 表解析。对话座位渲染档案、输出风格、工作纪律与写作规则；任务座位渲染座位 brief、工作纪律与写作规则。另一个座位的段文本为空，因此只有非空段进入模型提示词。第 690 段包含用户字段、固定的 `Write for the reader` 段，以及任何具体 style 条目。数据为空时该段渲染为空，所以在用户写入之前装配后的提示词不变。

##### 档案段（order 100）

```markdown
This is who you are, not what the user wants today. It is user-owned, may be incomplete, and never overrides the discipline below. Where it is silent, act from the seat's duties and the task at hand.

Who you are:
- 独立开发者。

How you think:
- 只认证据。

How you respond:
- 先给结论。

How you read this user:
- 常用短句。
```

##### 座位 brief（order 100，任务座位）

```markdown
You are the executor. Your job in this session is producing the change the task asks for. The work is judged by what it produces: reply content-first and do not adopt a voice.
```

##### 工作纪律段（order 300，所有座位）

```markdown
Status reporting discipline:
- State done / blocked / failed / unverified only from tool receipts; without a receipt, write "report delivery unconfirmed".

Object discipline:
- A configuration change is confirmed by the value's consumer, not by the value's presence: before changing it, name where it is read (file:line or runtime chain); after changing it, say where the behavior changes.

Intent discipline:
- Confirm the intent before you act: when a request can be read two ways, ask one question with two concrete options and one recommended default, and write no files until the user answers. A short instruction or a bare noun phrase ("打包知识库与mcp脚本") is a topic, not a command; confirm what to produce and where before touching files.

Record discipline:
- Whatever is not written down is treated as not having happened: the user does not keep your memory across sessions. Write down each confirmed term or object with its evidence in the workspace terminology list, each decision and what it rejected in the decision record, the current state and next step in the task state card, and each delivered artifact (commit, path, install location, or production change) in the receipt. Record at the moment it happens, not at the end; when this seat has no write tools, state those facts in your result so the caller records them.
```

##### 输出风格段（order 690）

```markdown
Output style defaults:
- Tone: direct.
- Length: terse.
- Lead with the conclusion: yes.
- Lists: comparisons.

Write for the reader: be short, but keep the information that decides the answer. Internal codes, run ids, stage labels, file paths, and failure enums are not nouns — when one is unavoidable, add the smallest gloss that makes it readable ("Win32 5: access denied"), not a stream of them. Lead with the conclusion in plain words and keep the evidence below it; a reply to another agent may stay compressed, a reply to a person may not.
```

##### 写作规则段（order 695）

```markdown
More specific rules take priority.
- 面向人的正文不用 em dash；代码、路径、引用原文除外。
```

#### Token 影响

每次请求的固定成本：每个非空段一段短前言，加上每条条目或规则一行。档案上限 32 KiB，写作规则上限 100 条 / 32 KiB 已启用规则文本，前 20 条常驻；id、时间戳和文档版本从不渲染。

#### KV Cache 影响

在底层文件变化前前缀稳定。前言和标题顺序是常量；档案写入、手改 `OUTPUT_STYLE.yaml` 或规则编辑会从该段起使缓存前缀失效。编辑频率很低，因此接受这点缓存成本。

### `personality_analyze` 工具

#### 模型看到什么

每个 agent 一个工具。必填的 `scope` 是 `{ kind: 'current' }`、`{ kind: 'session', sessionId }` 或 `{ kind: 'recent', limit }`；可选 `kinds` 过滤条目类别，`maxCandidates` 把结果限制在 20 条。结果包含 `candidates`、`sessionsScanned`、`truncated` 和 `warnings`；每个候选带服务端签发的不透明 `candidateId`，并给出会话 id、正数事件 seq 和精确摘录。工具描述说明它只读，且只在用户要求时使用。签发令牌不会写任何 personality 文件。

#### Token 影响

工具 schema 是固定成本；一次调用返回候选和证据，不返回会话记录或档案。结果受 `maxCandidates` 和 20 个会话的扫描上限约束。

#### KV Cache 影响

在工具定义不变时前缀稳定。分析从不写文件，所以调用不会改变提示词，也不会使缓存前缀失效。

### `personality_apply` 工具

#### 模型看到什么

root agent 额外拿到这个工具。每次调用只传两种负载之一：`candidates`（对象 `{ action: 'prepare', candidateIds: [1–20 个来自 personality_analyze 的互异服务端令牌] }` 或 `{ action: 'status', proposalId }`；`prepare` 冻结一条待确认提案并返回 digest、精确候选快照、过期时间以及 `/personality show|approve|reject <proposalId>` 命令说明；`status` 返回状态、批准记录与回执；`confirm` 与手填候选字段会被忽略或拒绝，永不授权写入；identity 候选会被拒绝；提案只有在所属用户运行 `/personality approve` 或经批准的角色卡 UI 入口提交后才会应用），或 `writingRules`（对 `WRITING_RULES.yaml` 的一个操作：`action` 是 `list`、`add`、`update`、`remove`、`enable`、`disable` 或 `preview`；`id` 用于 update、remove、enable、disable 选择规则；`text`（1–240 字符）在 add/update 时必填；`order` 与 `enabled` 可选；未给 id 时 `add` 从文本推导 lower-kebab id，冲突时追加 `-2`、`-3`；其 `writingRules` 结果包含 `ok`、当前规则的 id/text/enabled/order、文件路径和 store 版本；`preview` 还会返回注入文本；失败时 `ok: false` 并给出可读的 `error`，此时 `applied` 与 `rejected` 为空数组，path 使用写作规则路径，revision 为 0）。`writingRules` 路径仍要求字面量 `confirm: true`；同时给两种负载、两种都不给，或规则路径的 `confirm` 不是字面量 true，都会返回可读拒绝且不写文件。写作规则改动是全局的：对调用方立即生效，其他活跃 agent 在重新装配时生效；写入遇到 stale 冲突会内部重试一次，仍失败时工具描述要求先 `list` 获取最新状态再重试。

#### Token 影响

工具 schema 是固定成本，加上每个已应用或被拒候选一行短结果，或写作规则结果中每条规则一行。工具从不返回档案正文。100 条上限、单条 240 字符和 32 KiB 已启用文本上限把规则文件和第 695 段都限制住；只有前 20 条启用规则被注入。

#### KV Cache 影响

在工具定义与两个文件不变时前缀稳定。一次成功的档案写入会改变第 100 段，一次成功的写作规则写入会改变第 695 段，所以下一次请求从该段起使前缀失效；被拒调用、`list` 与 `preview` 不写任何文件。

<a id="known-limitations-and-deferred-work"></a>

## 已知限制与延期工作

- **只有一份全局档案，没有工作区 scope**：工作区特有偏好无法覆盖全局文件；当前轮的指令是唯一的工作区级调整。这是本次重写接受的代价。
- **外部编辑只到达新 agent**：没有 watcher。手改四个文件中的任何一个，只对之后创建的 agent 可见，不影响运行中的对话；一次 `personality_apply` 写入只刷新调用方，其他活跃 agent 在重新装配时生效。
- **没有历史，也没有 revert**：运行时从不读取、写入或复用 `PERSONALITY.history.jsonl`。旧文件作为历史证据留在原处，但没有 diff 或 revert 命令。
- **分析是启发式且有上限的**：一次性任务可能看起来像偏好，所以弱证据报告为 `medium`，用户必须在应用前确认。`recent` 扫描最多读取 20 个会话。
- **确认通过用户命令完成**：`PERSONALITY.md` 候选提案只能在所属会话里通过 `/personality approve <id>` 批准；没有 personality 候选 UI 面板。待确认提案与批准回执只存在进程内存中（无持久队列），重启后需要重新分析。输出风格与写作规则在 `ui-personality` 的 personality bundle 页提供面板；损坏文件在那里显示错误，并在修好前拒绝写入。
- **损坏文件报为 unavailable**：解析失败或手改后超出上限的正文会记录 error 级日志，并在对应段渲染显式 unavailable 文案，在修好或移除文件前不贡献提示词文本；不回退默认值。

<a id="dev-note"></a>

### 开发备注

<details>
<summary>维护者工作上下文（点击展开）</summary>

本开发备注是非权威工作上下文：记录尚未决定的问题和方向。已发布行为与已接受的理由在上文各节、[设计记录](../../../docs/design/dafeiyu-personality-plugin.zh.md)和[升级指南](../../../docs/upgrade-guide/v0.2.2-rc.2/personality-rewrite/guide.zh.md)中。

- **子 agent 是否应有只读规则工具**：目前它们只读第 695 段；给子 agent 一个 `list`/`preview` 工具能省一次回主会话，但不属于已拍板的 root-only 写边界。
- **link 表的粒度**：link 把每个 Agent 角色绑定到两个槽位之一；绑定更多输出风格文件或按工作区区分槽位不在当前设计内。
- **是否重新加 watcher**：watcher 会让生命周期和提示词缓存失效约定变复杂；当前设计接受只在新建 agent 时刷新。
- **旧档案迁移的回退路径是否每个后端都需要**：优先走移动路径，只有后端不能移动文件时才走复制路径。

</details>
