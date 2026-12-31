# 以工具为中心的 FWK 重设计

[English](fwk-tool-first.md) | 中文

状态：FWK 总设计；第一片已实现（refresh 总命令外壳、纯校验 project_overview 子项、.dsh/state.json 条目）；其余设计步骤未实施｜2026-12-31 按用户多次澄清修正；第一片于 2026-12-31 实现｜来源：用户否决了此前的 FWK 设计与实现，丢弃了那些改动，并要求整个 FWK 按使用场景重新设计；2026-12-31 用户纠正核心结论：Agent 优先使用 refresh 工具校验这些 FWK 文档，写作规范由文档所有者定义，AGENTS.md 按规则重写，按子命令把 `sha256` 状态值保存在 `.dsh/state.json`，`refresh` 类似 CLI 的总命令，并按子命令拆分 FWK 设计，因此 `refresh` 是只提供 `list` 与 `help` 的总命令与路由外壳，子插件自行定义参数、写作规范、校验逻辑与子项操作。用户随后澄清，设计只约定文档协作规则与位置：Agent 用常规工作区文件工具自己写 `AGENTS.md` 与 `.dsh/workspace/index.md`，写完后运行 `refresh project_overview` 校验，`project_overview` 只校验，绝不生成、写入、更新、归档、删除或修改文档。本文取代较早的 FWK 目标设计，包括本文件历史中的五工具和两工具草案，以及旧记录中的 FWK 目标部分。`refresh project_overview` 子命令由 [refresh project_overview 子命令](refresh-project-overview.zh.md) 设计，状态文件由 [refresh state.json](refresh-state-json.zh.md) 设计。第一片实现位于 `packages/uitstalie/refresh`：外壳只提供 list/help/路由，内置子项只校验而不写文档，`.dsh/state.json` 记录按子命令的条目。其他所有者子项、规则迁移、旧工具退场、共享 refresh-core/refresh_global 删除与真实工作区试用仍未实施。

> 状态更新（2026-12-31）：已被 [FWK refresh 工具设计](fwk-refresh-design.zh.md) 取代，仅作历史记录。本文的 FWK 工具面与外壳设计、`list`/`help` 契约、`.dsh/state.json` 和状态条目、以及把 `refresh` 当作总命令与维护入口的约定不再作为当前设计；新设计只保留只读校验项，删除状态文件与状态读写。替换后的只读 `refresh` 工具已在源码中实现。本文正文保持历史原样。

## 结论

FWK 对模型只暴露一个工具：`refresh`。设计约定文档协作规则与位置：Agent 用常规工作区文件工具写 FWK 管理的文档，`refresh` 子项按各自所有者的写作规范校验其覆盖的文档。校验结果返回违反的具体规范与可执行的修正指导，让 Agent 用常规文件工具修正文档并再次校验。内置子项 `project_overview` 只校验 `AGENTS.md` 与 `.dsh/workspace/index.md`，绝不生成、写入、更新、归档、删除或修改文档。

`refresh` 是总命令与路由外壳：工具提示词是简短的总命令规则，`refresh` 自身只提供 `list` 与 `help`。`list` 返回工作区的子维护项、总数、每个子项的所有者与说明；`help` 返回所选子项的参数与说明。子插件或所有者定义每个子项的参数、写作规范、校验逻辑与子项操作；`refresh` 把调用路由给所选子项并返回该子项的结果，自身不定义子项参数、写作规范、校验逻辑或操作。FWK 注册内置子项 `project_overview` 校验 `AGENTS.md` 与 `.dsh/workspace/index.md`，其他所有者注册针对自己拥有的工作区文档与规则的子项。Agent 调用 `list` 与 `help`，选择校验目标文档或规则的子项，并用其所有者定义的参数调用该子项。

FWK 内部的指南、索引、工作区文档、规则、主题目录和诊断仍是职责与格式不同的部分。每个文档的写作规范由其所有者负责：FWK 在内置子项 `project_overview` 中定义 `AGENTS.md` 与 `.dsh/workspace/index.md` 的写作规范，其他工作区文件的参数、写作规范、校验逻辑与操作由各自的所有者子插件定义，并向 `refresh` 注册其子维护项。Agent 不需要先理解这些内部分工，可以先调用 `list` 与 `help` 查看有哪些子维护项、由谁定义、接受哪些参数，用常规文件工具写好文档，再经拥有它的子项校验。

规则现在是工作区内容，不再是独立的规则库或注入层。它们作为普通工作区文档存在，由 `.dsh/workspace/index.md` 编目管理。引用链是单向的：原生加载的 `AGENTS.md` 引用 `index.md`，`index.md` 列出并组织包括规则在内的工作区文档。只有 `AGENTS.md` 被自动加载；`index.md` 由 `AGENTS.md` 引用，不自动注入。Agent 用普通的工作区读取按需查看索引和被引用的文档。

## 一个工具，按项核对

| 工具 | Agent 的情况 | 调用做什么 | Agent 得到什么 |
|---|---|---|---|
| `refresh` | 要校验 `AGENTS.md`、索引或工作区文档；FWK 文档缺失、不符合写作规范，或工作区内容发生变化 | 用 `list` 或 `help` 时报告子维护项、总数、所有者、说明与所选子项的参数；子项调用时路由到所选子项，由子项自己的参数、写作规范、校验逻辑与操作校验其覆盖内容并执行其所有者定义的操作（内置 `project_overview` 只读取与校验，不写任何文档），且只按自己的校验规则更新状态条目 | 子项列表或帮助，或所选子项的结果，附路径、结果、诊断、修正指导与其状态条目更新 |

`project_overview` 调用校验磁盘上现有的两份文档并分别报告：一份有效、一份缺失时给出一份 `valid` 结果与一份 `missing` 诊断；格式违规时返回规则诊断，已有效的文档保持原样。校验绝不修复或创建文件。调用方不需要先判断是否已初始化：缺失文件报告为校验失败，由 Agent 用常规文件工具创建。

`refresh` 从调用 Agent 的已登记工作区取得工作区。子项只接受该工作区内的目标路径，不接受其他工作区或越界路径。Agent 用常规工作区文件工具写某份文档的新建、修正或替换内容，并经拥有它的子项校验；Agent 无需自行判断该改哪个存储部件。

Agent 写好的内容由拥有它的子项按写作规范校验。这样同一套工具面既能由 Agent 表达要写什么，也能让工具在文档本身不满足规范时告诉 Agent 违反了哪一条规范、该怎样修正，而不是只报告文件不一致。单独的 `init` 工具不在本设计中：Agent 用常规工作区文件工具创建文件，并调用子项进行校验。

## 子维护项、`list` 与 `help`

`refresh` 类似 CLI 的总命令：模型看到一条简短的总命令规则，工作则拆分为各个子维护项。子维护项是由子插件或所有者定义和注册、拥有一组工作区文档与规则及其参数、写作规范、校验逻辑与操作的单元；例如 FWK 的内置子项 `project_overview` 校验 `AGENTS.md` 与 `.dsh/workspace/index.md` 且不写任何文档，其他所有者的子项维护他们拥有的工作区文档与规则。工作区可用的子维护项就是该工作区已挂载的所有者注册，而不是写死在 FWK 里的固定列表。

`list` 是 `refresh` 的一种行为：返回当前工作区的子维护项及其总数；对每个子项展示子项名、所有者与说明。`help` 是 `refresh` 的另一种行为：返回所选子项的参数与说明，让 Agent 知道该子项接受哪些参数、做什么。`list` 与 `help` 只读取和报告；它们不写入任何文档，也不改变任何状态条目。

调用子项时，Agent 在 `refresh` 工具调用中点名该子项并传入子项定义的参数；子项校验自己的参数与内容并执行自己的操作。`refresh` 把调用路由到所选子项并返回该子项的结果；它不定义、规范化或校验子项参数，也不在 `list`、`help` 与路由之外增加操作或字段。`project_overview` 不定义参数且只校验；调用子项是带参数的 `refresh` 工具调用（JSON Schema 工具参数），不是 `/refresh` 宿主命令。

## FWK 现在有哪些内容，重设计取代什么

当前源码仍包含较早的 FWK 实现。重设计覆盖它的全部内容，包括已经发布的工具。

| 领域 | 当前实现 | 重设计用什么取代 |
|---|---|---|
| 每次加载的指引 | `agent-instructions-plus` 把 `.dsh/rules` 追加到原生指令基线；`workspace_index` 修改 `AGENTS.md` 中的指针块 | 原生对 `AGENTS.md` 的加载保持不变。FWK 不增加规则注入层，不再把 `.dsh/rules` 或其他规则块追加到每次请求。`AGENTS.md` 是受 `project_overview` 写作规范约束的完整文档；Agent 用常规文件工具重写并经 `project_overview` 校验，不采用尾部追加的指南区；`workspace_index` 不再写这个文件。 |
| 工作区索引与规则 | `workspace_index` 从注册表重新生成项目地图；`manage_rules` 和 `manage_skills` 写入独立的 `.dsh/rules` 与 `.dsh/skills` 存储；`agent-instructions-plus` 加载 `.dsh/rules` | 规则成为 `.dsh/workspace/docs/` 下的普通工作区文档，作为 `.dsh/workspace/index.md` 的条目管理。`project_overview` 按写作规范与格式 lint 校验索引内容而不创建或更新索引；Agent 用常规文件工具写索引并校验。没有注册表生成它，不再有独立规则存储或格式，规则绝不进入指令基线。 |
| 整理文档和目录 | 没有整理目录的模型工具；较早的重设计暴露文档和目录增删改查工具，并提出固定分区 | Agent 用普通工作区操作整理文档和目录；各所有者的子项按自己的写作规范校验，设计不引入独立的目录描述表注册表。主题目录就是真实目录。 |
| 替换过时指引 | `refresh` 退场工作区规则、技能和术语；`refresh_global` 退场全局记忆；共享 `refresh-core` 拥有候选、TTL、版本、摘要、归档和审计 | 单一的 `refresh` 现在路由子维护项：`project_overview` 校验 `AGENTS.md` 与索引，且仅在校验通过且覆盖内容不同时更新自己的 `state.json` 条目；它绝不生成、写入、更新、归档、删除或修改文档。较早的退场含义随之退役。其他子项按各自设计定义自己的操作。全局记忆保留自己的工具和范围；不再有共享 refresh 内核。 |
| 诊断 | `doctor` 工具和 `/doctor` 命令读取贡献与插件状态 | 不属于 FWK 模型工具面。宿主诊断保留为 `/doctor`，只读且不承载规则；每个子项在自己的结果里返回 Agent 需要的校验诊断与修正指导。 |

旧包 README、生成的目录和较早的设计记录在替换代码落地前如实描述当前实现。本文是 FWK 的总目标设计；其子命令与状态文档是各自部分的目标设计。

## 写作规则由文档所有者定义

### FWK 内置 project_overview 定义 AGENTS.md 与 index.md 的写作规范

`AGENTS.md` 与 `.dsh/workspace/index.md` 的写作规范由 FWK 定义，并随 FWK 内置子维护项 `project_overview` 注册，因此 `list` 展示该子项、所有者与说明，`help` 展示它的参数与说明。该子项定义并应用这些写作规范与校验逻辑；`project_overview` 只校验且不写任何文档，因此 Agent 用常规文件工具写文档并调用它校验。该子项的参数、校验行为、格式 lint、内容规则与状态条目由 [refresh project_overview 子命令](refresh-project-overview.zh.md) 设计。

`AGENTS.md` 的写作规范：整份 `AGENTS.md` 是受规范约束的文档，不采用尾部追加的指南区；内容保持简短并用于每次会话，按标题和子标题组织约定、布局和流程；每条指令用祈使句，并在原因影响判断时给出原因；指向 `.dsh/workspace/index.md`，不抄写详细规则，不编造规则；只陈述当前工作区实际存在的约定、布局和流程。可机械判断的格式规则由该子项的 lint 脚本硬性检查，失败时返回规则与修正诊断并判定校验失败，不写任何文档；内容与组织规则仍为上述写作规范。现有 `AGENTS.md` 违反规则时，子项返回具体违反的规则与修正指导，Agent 用常规文件工具重写并再次校验。

索引的写作规范：`.dsh/workspace/index.md` 是按标题和子标题组织的普通 Markdown；每条条目简短说明主题、链接到实际存在的工作区文档或规则，并说明什么时候阅读；把规则正文留在被链接的文档里，不抄写规则正文；只列出实际存在的文档，尚无文档时明说这一点；它只被 `AGENTS.md` 引用，不注入每次请求。可机械检查的格式规则由同一个 lint 脚本硬性检查；内容与组织规则仍为这些写作规范。

### 工具提示词是简短的总命令规则

`refresh` 的描述是给模型的简短总命令规则。它说明工具的用途、`list` 会展示工作区的子维护项、总数、所有者与说明、`help` 会展示子项的参数与说明，以及每个子项定义并应用自己的参数、写作规范、校验逻辑与操作；它指向各子项的所有者信息与被引用文档，不把详细规则抄进提示词：

“用 `refresh` 校验本工作区的 FWK 文档与规则。调用 `refresh` 的 `list` 查看工作区的子维护项、总数、所有者与说明；用 `refresh` 的 `help` 查看子项的参数与说明。用常规文件工具写工作区文档，再调用拥有它的子项按该所有者的规范校验：有效文档通过，不符合规范的内容返回违反的规范与修正指导且不写任何文档。`project_overview` 只校验 `AGENTS.md` 与 `.dsh/workspace/index.md`，绝不生成或修改文档。不要把详细规则抄进 `AGENTS.md` 或索引。”

`writing_lint` 在行动处展示了同样形式的规则：“发布前用 `writing_lint` 检查文稿，因为正式发布的文档必须遵循固定风格。该检查的规则通过工作区索引查阅被引用的风格文档。”

### 其他工作区文件的写作规范由各自所有者定义

除 `AGENTS.md` 与 `.dsh/workspace/index.md` 外，其他工作区文件（包括工作区文档和规则）的写作规范由各自的所有者子插件定义；它们定义自己的子项、参数、写作规范、校验逻辑与操作，并把子项注册到 `refresh`。所有者说明这些文件的写作规范、来源与组织要求；子项用这些规范校验 Agent 写好的内容，`refresh` 只路由调用，自身不校验内容。不把 FWK 对 `AGENTS.md` 与索引的写作规范泛化到所有工作区文档。需要详细规则说明时，所有者把正文留在被引用的工作区文档里，子项的帮助只给简短规则与原因。

### `AGENTS.md` 保存每次加载的简短指南

原生整份注入和最近文件语义保持不变。FWK 不增加规则注入层。`AGENTS.md` 是受 `project_overview` 写作规范约束的整份文档；Agent 用常规文件工具写它并经 `project_overview` 校验，不采用尾部追加的指南区。现有 `AGENTS.md` 不满足规范时，子项给出可执行修正诊断，并在 Agent 下次校验通过重写内容时判定有效。符合规范的指南简短且用于每次会话：把约定、布局和流程按标题和子标题分组；每条指令用祈使句，在能帮助 Agent 正确判断的地方补上原因；指向 `.dsh/workspace/index.md`，索引不自动注入，也只被 `AGENTS.md` 引用。

```markdown
# AGENTS

## Conventions
Run `writing_lint` before publishing a document, because published documents must follow the fixed style. Read the referenced style rule before changing it.

## Layout
Keep detailed rules in their dedicated workspace documents. Find them through `.dsh/workspace/index.md`; this file keeps only what every task needs.

## Workflow
Read `.dsh/workspace/index.md` before changing conventions or running checks, because it identifies the detailed rule and the tool that applies.
```

措辞属于各个工作区。示例只展示形式，不是通用文案。

### `index.md` 保存地图并管理工作区规则

`.dsh/workspace/index.md` 是工作区规则和其他文档的管理入口，只有 `AGENTS.md` 引用它。它告诉 Agent 有哪些内容、放在哪里、什么时候该打开。它是按标题和子标题组织的普通 Markdown，不注入每次请求。每条引用简短说明主题，链接一份工作区文档，并说明什么时候读它。规则正文留在被链接的工作区文档里。Agent 用常规文件工具写和修正它，并经 `project_overview` 按该子项的写作规范与 lint 校验。

```markdown
# Workspace index

## Documentation
### Writing standards
- [Documentation style](docs/writing-style.md): read before editing a published document; lists the required checks and the `writing_lint` rule.
```

### 工作区文档保存细节，包括规则

工作区规则就是普通工作区文档，没有独立的规则存储或规则格式。完整规则、流程、示例和检查要求放在 `.dsh/workspace/docs/` 下的专用 Markdown 文档里，由索引编目，但在被打开前不进入指令基线。每份工作区文档的写作规范由拥有它的子插件定义，并通过其注册的子项作为校验生效；Agent 用常规文件工具写这些文档，FWK 不为所有工作区文档规定统一的写作格式。一条点名工具（例如 `writing_lint`）的规则放在解释该工具检查什么的说明旁边。

## 每个子命令的 `sha256` 状态保存在 `state.json`

FWK 在每个工作区的 `.dsh/state.json` 维护一个状态文件，每个子命令一个条目，各自记录该子命令在自身覆盖范围上的 `sha256`。这取代此前保存在 `.dsh/fwk-state.json` 中整个 `.dsh` 的单一 ID。状态文件是共享存储；每个子项只拥有自己的条目，在操作中读取、比较并更新该条目，绝不修改其他子项的条目。`refresh` 外壳不读取、校验或写入状态条目；`list` 与 `help` 保持状态文件不变。卸载的子项与它已有的文件一样保留已有条目不动。

位置与 JSON 结构、按子命令的条目、读取、比较与更新时机、外部修改检测，以及未变化不写盘行为，由 [refresh state.json](refresh-state-json.zh.md) 定义。`project_overview` 条目覆盖 `AGENTS.md` 与 `.dsh/workspace/` 子树；只有校验通过且覆盖内容与记录摘要不同时才更新，校验失败时文档与条目都保持不变。格式错误的状态文件是显式失败，绝不被静默当作缺失或重置。

## 单一的 `refresh` 如何工作

`refresh` 是外壳：`list` 返回子维护项、总数、所有者与说明；`help` 返回所选子项的参数与说明；子项调用路由到 Agent 点名的子项，由该子项校验自己的参数与内容并执行自己的操作。外壳返回子项的结果，自身不拥有子项参数、写作规范、校验逻辑或操作。

- **`project_overview`。** 内置子项只校验 `AGENTS.md` 与 `.dsh/workspace/index.md`：Agent 用常规文件工具写两份文档并调用它校验；它读取当前文件、运行机械格式 lint、报告 `valid`、`rule-violation` 或 `missing`，绝不生成、写入、更新、归档、删除或修改文档。它的参数、校验行为、内容规则、lint 诊断、状态条目更新与假设由 [refresh project_overview 子命令](refresh-project-overview.zh.md) 设计。
- **其他子项。** 其他所有者通过注册定义各自子项的参数、写作规范、校验逻辑、操作与状态条目；`refresh` 把调用路由给它并返回结果，不应用也不拥有这些规则。
- **状态。** 每个子项只读取、比较并更新 `.dsh/state.json` 中自己的条目；未变化调用不写盘，包括状态文件；`project_overview` 只在校验通过且覆盖范围摘要不同时更新自己的条目；外部变化按 [refresh state.json](refresh-state-json.zh.md) 定义的自身覆盖范围哈希检测。

当工作区内容相同、校验通过且子项状态条目一致时，重复调用报告有效或未变化结果且不写盘。校验失败后，Agent 用常规文件工具修正文档并再次调用该子项；校验通过且覆盖内容变化时只更新该子项的状态条目。每次结果都报告校验结果、诊断与该子项的状态条目是否更新。

## 其他子插件向 FWK 的 refresh 工具注册子维护项

FWK 拥有唯一的模型工具 `refresh`。外壳拥有调用生命周期、`list`、`help` 与路由；它不把每份文件的写作规范、每个子项的参数或校验逻辑、每个子维护项写死在内部。每个所有者子插件挂载时注册自己的子维护项，卸载该子插件时移除注册。其他子插件不注册自己的工具，也不依赖独立的 refresh 插件。

一次注册定义该所有者的子维护项；每个子项只包含它的文件实际需要的东西：

- **子维护项。** 子项名、所有者与简短说明，由 `list` 报告、`help` 重复展示；所有者定义该子项及其覆盖内容。
- **参数。** 子项自己的参数名、类型与含义，以及自己的校验。`refresh` 带着这些参数路由，不增加、规范化或校验子项字段；`project_overview` 不定义参数。
- **拥有的文件。** 该子项覆盖的文档与规则所对应的工作区内路径或路径模式。一个路径只有一个所有者；路径重叠的声明在注册时拒绝。
- **写作规范。** 一段模型可见的规范，说明这些文件必须满足什么：什么内容属于这里，怎样组织，什么时候需要给出原因，哪些细节留在被引用的文档里，内容必须依据哪些当前工作区事实，以及违反时怎样修正。每段规范与工具自身采用同一形式：祈使句加原因，指向细节而不复述细节。
- **校验逻辑与操作。** 子项自己的校验，包括在定义机械规则处的确定性 lint 与诊断，以及自己的操作。`project_overview` 的操作只有校验且不写任何文档；其他所有者可按自己的设计定义改变其覆盖内容的操作。子项只读取、比较并更新自己的状态条目，只校验的子项只在校验通过且覆盖范围不同时更新它。

模型看到的是简短的总命令提示词；`list` 报告已挂载的子维护项、所有者、说明及总数；`help` 报告所选子项的参数与说明。Agent 调用子项时，子项应用自己的参数、写作规范、校验逻辑与操作。这些指导都属于同一个 `refresh` 工具；子插件不再注册别的工具。

结果报告由该子项定义的逐项内容，包括所有者、目标路径、结果，以及不符合时违反的具体规范和修正指导；状态成功更新时报告状态条目更新。人和 Agent 都能看出文件属于哪个所有者、按什么规范检查、来自哪些工作区事实。

| 所有者 | 子维护项 | 它维护的文档与规则 | 子项定义的参数、写作规范、校验与操作 |
|---|---|---|---|
| FWK | `project_overview` | 校验 `AGENTS.md` 与 `.dsh/workspace/index.md` | FWK 定义该子项的写作规范、机械格式 lint、无参数的纯校验操作，以及只在校验通过且覆盖范围变化时更新的 `project_overview` 状态条目；详情见 [refresh project_overview 子命令](refresh-project-overview.zh.md)。 |
| 其他文件所有者 | 自己的子维护项 | 属于该子插件的工作区文档与规则 | 它自己的参数、写作规范、校验逻辑、操作与状态条目。Agent 用普通工作区操作写入和维护工作区文档，并经 `refresh` 校验；所有者不通过回调生成正文。 |

`refresh` 通过 `list` 报告已挂载的子维护项及总数，通过 `help` 报告子项参数与说明。Agent 调用子项时，该子项校验自己的目标路径与内容，确认每个目标只有一个已挂载所有者且位于工作区内，并应用自己的操作；`project_overview` 只校验，并仅在校验通过且覆盖范围不同时更新自己的状态条目，不写任何文档。校验失败或子项失败时，该子项返回失败或违反规范的诊断，其现有文件保持原样；其他子项仍独立报告。所有者子插件卸载后，其注册消失，现有文件与状态条目保持原样，绝不被当作过时内容删除。某份文件没有已挂载的所有者时，没有子项声称拥有它，也不写入它。

这次注册只针对 `refresh` 的需要。它不是通用能力注册表，不暴露模型工具，也不在具体贡献者需要之前加入描述表、版本协商或 TTL。

## 一个工具背后保持轻量的部分

`project_overview` 子项及其写作规范与 lint 是注册到 `refresh` 的 FWK 内置所有者贡献；其他所有者遵循同一份贡献约定。内部拆分按不同职责划分，不按可调用面划分：

| 内部部分 | 职责 | 模型工具 |
|---|---|---|
| 子维护项注册表 | 收集已挂载所有者的子项定义供 `list` 与 `help` 使用，并解析 `refresh` 参数选中的子项 | 无；在 `refresh` 内使用 |
| 内置 project_overview 子项 | 按内容写作规范与机械格式 lint 校验 `AGENTS.md` 与索引，报告 `valid`、`rule-violation` 或 `missing` 诊断，并只在校验通过且覆盖范围变化时更新状态条目；详情见 [refresh project_overview 子命令](refresh-project-overview.zh.md) | 无；经 `refresh` 使用 |
| 状态文件访问 | 在 `.dsh/state.json` 保存按子命令的条目，各子项只读取、比较并更新自己的条目；详情见 [refresh state.json](refresh-state-json.zh.md) | 无；在各子项内使用 |
| 工作区文档访问 | 读取 `.dsh/workspace/docs/` 下的工作区文档与规则，包括主题目录；Agent 用常规文件工具写入它们 | 无；普通工作区读写访问文档，子项读取以进行校验 |
| 结果诊断 | 报告校验结果、已创建或更新的状态条目，以及附修正指导的违反规范诊断 | 通过子项在 `refresh` 结果中返回 |

每种机制只为需要它的操作存在：

| 机制 | 具体需要 | 不引入 |
|---|---|---|
| 状态文件的原子替换 | 子项更新 `.dsh/state.json` 中自己的条目，失败不能留下半份状态文件 | 跨互不相关的工作区文件的事务 |
| 同一工作区的短暂串行 | 同一工作区上的两次 `refresh` 不能把子项读取与操作或状态文件更新穿插成混合集合 | 长期租约，或为普通文档读取加锁 |
| 按子命令的 `sha256` 状态条目 | 用 `.dsh/state.json` 条目判断各子项覆盖范围的变化或外部修改并据此重新校验 | 每份文档各自的版本字段或摘要头，或由所有子项共享的整个 `.dsh` 单一 ID |

工作区只有 `.dsh/state.json` 这一个状态文件，保存各子命令在其覆盖范围上的 `sha256` 条目；普通 Markdown 文档本身不写版本字段或摘要头。工作区内容仍是事实源，每个状态条目用于判断其覆盖内容是否有变化或被修改。没有能力注册表、分区表、跨领域 refresh 内核、共享候选存储或通用租约服务。以后某个工具需要其中某种机制时，先说明它的操作和要防止的失败。

## 典型流程

- 发现子项：Agent 调用 `refresh` 的 `list` 查看工作区的子维护项、总数、所有者与说明，调用 `help` 查看子项的参数与说明，选择校验目标文档或规则的子项，并用其所有者定义的参数调用它。
- 新工作区：Agent 按需用常规文件工具创建 `AGENTS.md`、`.dsh/workspace/index.md` 与 `.dsh/workspace/docs/`，然后调用 `project_overview` 校验；缺失文件在写入前报告 `missing` 校验失败，校验通过后在 `.dsh/state.json` 记录 `project_overview` 条目。随后 Agent 按原生注入的 `AGENTS.md` 指引，打开 `.dsh/workspace/index.md`，读取相关的被引用文档。
- 编辑或修正 `AGENTS.md` 与索引：Agent 用常规文件工具写文档并调用 `project_overview`；lint 脚本返回机械格式诊断且不写任何内容，Agent 修正文件并再次校验，校验通过且覆盖范围变化时更新 `project_overview` 条目。
- 新增或修改规则：Agent 用常规文件工具写工作区文档与规则，并经所有者的子项校验；校验通过时更新该所有者子项的状态条目，需要时由 `project_overview` 校验更新后的索引条目。详细规则正文绝不注入每次请求。
- 工作区被外部修改：受影响子项的状态条目 `sha256` 与其覆盖范围不一致；该子项重新计算并校验覆盖文档，报告变化，且只在自身校验通过时更新自己的条目。
- 清理或部分设置后文件缺失：校验报告缺失目标；Agent 用常规文件工具创建它们并再次校验；没有子项自动重建缺失文件。

## 替换、文档与顺序

单一的 `refresh` 是 FWK 的完整目标工具面。实现可以分几次评审，但替换完成后，同一生成文件不再同时保留新旧写者。

1. 评审本设计以及子命令与状态设计。记录这些文档不授权实施。
2. 实现 `refresh` 总命令外壳：简短的总命令提示词、`list` 返回子项及总数、所有者与说明、`help` 返回子项参数与说明、所有者注册与子项调用路由、结果返回，以及同一工作区的短暂串行；外壳不定义子项参数、写作规范、校验逻辑或子项操作。
3. 按各自文档实现 `project_overview` 与 `.dsh/state.json`：无参数的纯校验子项、内容写作规范、机械格式 lint 脚本、`valid`、`rule-violation` 与 `missing` 结果、不写任何文档的诊断，以及只在校验通过且覆盖范围变化时更新的按子命令状态条目。在隔离工作区验证子项列出与帮助、缺失文件失败、lint 拒绝与用常规文件修正后重新校验、校验通过且不写文档、包括状态文件在内的未变化不写盘、状态条目只在校验通过且覆盖范围变化时创建或更新、格式错误状态失败、外部修改检测，以及子命令状态条目之间的隔离。
4. 把规则移入由 Agent 用常规文件工具写的普通工作区文档，并由 `project_overview` 校验索引。`workspace_index` 停止写 `AGENTS.md`；`agent-instructions-plus` 停止把 `.dsh/rules` 追加到原生基线；普通工作区编写覆盖了 `manage_rules` 和 `manage_skills` 当前服务的规则后，这两个工具退场。原生技能不在这次替换范围内。
5. 让旧 `refresh` 的退场含义与共享 `refresh-core` 内核退场，并以 `.dsh/state.json` 取代 `.dsh/fwk-state.json` 的处理。全局记忆保留自己的工具。删除没有剩余工具使用的 FWK 存储、格式和宿主接线。
6. 另行批准后，在一个工作区试用 `refresh`：调用 `list` 与 `help`，用常规文件工具写 `AGENTS.md` 与索引并经 `project_overview` 校验，提交不符合规范的内容确认返回 lint 诊断且不写任何文档，修正文件确认校验通过，并确认指南保持简短、索引引用有效、状态条目只在校验通过且覆盖范围变化时更新，以及规则从不被注入。随实现更新包 README 和生成目录。在获得批准前，其他工作区和已安装应用保持不动。

## 本次重写后的文档集

本文是 FWK 工具面与外壳的总设计；[refresh project_overview 子命令](refresh-project-overview.zh.md) 设计 `project_overview` 子项，[refresh state.json](refresh-state-json.zh.md) 设计状态文件。较早的 [知识 refresh 与全局记忆 refresh_global](knowledge-refresh-and-refresh-global.zh.md)、[通用贡献组织者与只读 doctor 诊断](contribution-organizer-and-doctor.zh.md)，以及[自研插件外置为可安装 bundle](uitstalie-plugin-externalization.zh.md) 中的 FWK 架构说明，现在只作为当前实现和历史记录；凡描述 FWK 工具、归属、规则承载或机制之处，均由本文及其子命令与状态文档取代。插件原子动作审计与审查仍是关于较早代码基线的历史报告。实现记录随代码一起更新，不提前写入。
