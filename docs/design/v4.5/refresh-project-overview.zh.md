# refresh project_overview 子命令

[English](refresh-project-overview.md) | 中文

状态：第一片已在 `packages/uitstalie/refresh` 实现（纯校验子项、P1-P9 lint、project_overview 状态条目）；待评审｜2026-12-31 按用户澄清修正；第一片于 2026-12-31 实现｜来源：用户要求按子命令拆分 FWK 设计，先设计对 `AGENTS.md` 与 `.dsh/workspace/index.md` 的校验命令 `refresh project_overview`；用户进一步澄清，本设计只约定文档协作规则与位置：Agent 用常规工作区文件工具自己写 `AGENTS.md` 与 `.dsh/workspace/index.md`，写完后运行 `refresh project_overview` 校验，`project_overview` 只校验，绝不生成、写入、更新、归档、删除或修改文档。内容与组织规则沿用之前设计，机械格式规则由只报告诊断的 lint 脚本硬性校验，按子命令的 `sha256` 校验值保存在单独的 `.dsh/state.json`。本文只设计这个子命令；[以工具为中心的 FWK 重设计](fwk-tool-first.zh.md) 负责总命令外壳，[refresh state.json](refresh-state-json.zh.md) 负责状态文件。第一片已在 `packages/uitstalie/refresh` 实现并通过隔离组合测试验证；该子项仍然不写任何文档。

> 状态更新（2026-12-31）：已被 [FWK refresh 工具设计](fwk-refresh-design.zh.md) 取代，仅作历史记录。新设计保留无参数只读校验项 `project_overview` 与 P1-P9 规则，但返回改为 `status`/`message`，不再返回 `valid`、`targets`、`diagnostics`、`state`、`comparison` 等字段，也不读写 `.dsh/state.json`。替换实现已在源码中落地。本文正文保持历史原样。

## 范围

`project_overview` 是 FWK 注册到唯一工具 `refresh` 的内置子维护项。它读取并校验两份工作区文档：工作区根下的 `AGENTS.md`，以及工作区索引 `.dsh/workspace/index.md`。它是 `refresh` 列出的子项之一，不是单独的模型工具，不是 `/` 宿主命令，也不注册自己的工具。

该子项拥有自己的校验逻辑、写作规范与结果报告。`refresh` 只列出它、展示它的帮助、把发给 `project_overview` 的调用路由给它并返回结果。Agent 用常规工作区文件工具写这两份文档，自行创建或更新目录结构与其他工作区文档，然后带子项 `project_overview` 调用 `refresh` 校验磁盘上现有文档。除下文所述自己的校验状态条目外，子项绝不生成、写入、更新、归档、删除或修改任何文档、目录或状态条目。之前设计的内容与组织规则仍是 Agent 的写作规范；确定性检查能够判断的格式规则由校验硬性检查。

## 参数与调用

Agent 在 `refresh` 工具调用中用已注册的子项名 `project_overview` 选择该子项。`refresh list` 与 `refresh help` 报告子项名、所有者、说明与参数列表；子项不定义参数，因此调用它会校验当前磁盘上存在的两份文档。没有 `files`、`content`、`path` 或重写参数，也没有单独的 `init`、`update` 或 `check` 操作。

调用示例（工具参数，不是宿主命令）：

- 发现子项：带 `list` 调用 `refresh`；带 `help` 与子项 `project_overview` 调用 `refresh`。
- 校验：用常规文件工具写好 `AGENTS.md` 与 `.dsh/workspace/index.md` 后，带子项 `project_overview` 调用 `refresh`。
- 再次校验：用常规文件工具修正报告中的诊断后，再次带子项 `project_overview` 调用 `refresh`。

子项只读取调用 Agent 已登记工作区内的两个拥有路径，绝不修改它们。

## 校验行为

每次 `project_overview` 调用都读取磁盘上现有的两份文档并分别校验，因此一次调用能覆盖混合状态。它报告校验结果与诊断；绝不修复或重写任何内容。

- **`AGENTS.md`。** 文件缺失时，结果以 `missing` 结果与诊断报告校验失败；子项不创建它。文件存在时，子项运行下文的机械格式 lint，并报告 `valid` 或带诊断的 `rule-violation`。它不改写正文、不生成初稿，也不通过调用接受替换内容。
- **工作区索引。** `.dsh/workspace/index.md` 缺失时，结果以 `missing` 结果与诊断报告校验失败；子项既不创建索引，也不创建 `.dsh/workspace/docs/`。文件存在时，子项运行相同的 lint 并报告 `valid` 或 `rule-violation`。它不按工作区文档增加、移除或更新条目，索引条目由 Agent 维护。
- **两份文档都校验。** 每个目标报告自己的结果；只有两份文档都存在且通过 lint 规则时校验才通过。缺失文档、格式违规或仍需修正的内容，都是交给 Agent 用常规文件工具处理的校验失败或诊断，绝不是自动修复。
- **不写文档也不自动修复。** 无论结果如何，子项不写入任何文档，不创建或移除目录，不归档或删除任何内容，也不更新索引条目。该子项唯一可能执行的写入，是在校验通过且覆盖内容与记录摘要不同时，写入 `.dsh/state.json` 中自己的状态条目。

## 内容与组织规则

这些规则沿用之前的内容与组织设计，仍是 Agent 写两份文档时遵循的写作规范。子项在帮助与校验指导中说明它们；它们不是自动语义检查，只有下一节的机械格式子集由硬性校验。

`AGENTS.md` 的规则：整份 `AGENTS.md` 是受规范约束的文档，不采用尾部追加的指南区；内容保持简短并用于每次会话；按标题和子标题组织约定、布局和流程；每条指令用祈使句，并在原因影响判断时给出原因；指向 `.dsh/workspace/index.md`；不抄写详细规则，不编造规则；只陈述当前工作区实际存在的约定、布局和流程。

`.dsh/workspace/index.md` 的规则：它是按标题和子标题组织的普通 Markdown；每条条目简短说明主题、链接到实际存在的工作区文档或规则，并说明什么时候阅读；把规则正文留在被链接的文档里，不抄写规则正文；只列出实际存在的文档，尚无文档时明说这一点；它只被 `AGENTS.md` 引用，不注入每次请求。

示例只展示形式，不是通用文案；措辞属于各个工作区。

```markdown
# AGENTS

## Conventions
Run `writing_lint` before publishing a document, because published documents must follow the fixed style. Read the referenced style rule before changing it.

## Layout
Keep detailed rules in their dedicated workspace documents. Find them through `.dsh/workspace/index.md`; this file keeps only what every task needs.

## Workflow
Read `.dsh/workspace/index.md` before changing conventions or running checks, because it identifies the detailed rule and the tool that applies.
```

```markdown
# Workspace index

## Documentation
### Writing standards
- [Documentation style](docs/writing-style.md): read before editing a published document; lists the required checks and the `writing_lint` rule.
```

工作区规则就是普通工作区文档，没有独立的规则存储或规则格式。完整规则、流程、示例和检查要求放在 `.dsh/workspace/docs/` 下的专用 Markdown 文档里，由索引编目，但在被打开前不进入指令基线。Agent 用常规工作区文件工具写这些文档与索引条目。一条点名工具（例如 `writing_lint`）的规则放在解释该工具检查什么的说明旁边。

## 机械格式 lint

`project_overview` 子项拥有一个确定性 lint 脚本，检查 `AGENTS.md` 与 `.dsh/workspace/index.md` 的机械格式规则。该脚本是子项校验逻辑的一部分；它不是模型工具，不是 `/` 宿主命令，也不通过 `refresh list` 暴露为另一个子项。它读取文件字节，只报告能够确定性判断的内容；它不写任何文件。

| 规则 ID | 文件 | 检查 |
|---|---|---|
| `P1` | 两者 | 目标路径恰好是拥有路径之一（`AGENTS.md` 或 `.dsh/workspace/index.md`），内容为不含 NUL 字节的合法 UTF-8 文本。 |
| `P2` | 两者 | 换行只使用 `LF`（无 `CRLF`），文件以恰好一个结尾换行结束。 |
| `P3` | 两者 | 每个正文段落占一个物理行；相邻的非空正文行不能构成同一段落。标题、列表项、表格行与围栏代码块不适用。 |
| `P4` | 两者 | Markdown 标题以唯一的 H1 作为第一个非空内容开头，标题层级每次最多加一，不跳级，标题文字非空。 |
| `P5` | 两者 | 围栏代码块成对平衡：每个开始围栏都有相同标记字符且长度不短于开始围栏的结束围栏。 |
| `P6` | `AGENTS.md` | 文档包含一个 Markdown 链接，其解析后的工作区相对目标是 `.dsh/workspace/index.md`。 |
| `P7` | `AGENTS.md` | 不出现旧 FWK 托管指南区标记（`<!-- workspace-index:begin -->` ... `<!-- workspace-index:end -->`）；这里只检查标记块，不判断正文。 |
| `P8` | `.dsh/workspace/index.md` | 条目中的每个本地 Markdown 链接都解析到工作区内 `.dsh/workspace/docs/` 下实际存在的文件，路径不越出工作区。 |
| `P9` | `.dsh/workspace/index.md` | 条目列表中的每个 Markdown 列表项都包含链接，并在同一项中有非空的说明文字。 |

调用时机：每次 `project_overview` 校验调用都在报告结果前对每份存在的文档运行该 lint 脚本。缺失文档报告 `missing` 而不运行 lint。脚本只读取字节，针对 Agent 写好的当前文件运行；它绝不作为写入前置条件运行，因为子项不执行任何文档写入。

失败诊断：每条违规报告规则 ID、文件路径、规则可按行定位时的行号、点名违反规则的具体消息，以及修正指导。结果把该目标标记为 `rule-violation`；校验失败，不写入任何文档，也不更新 `project_overview` 状态条目。Agent 用常规文件工具修正文档后再次调用 `project_overview`。缺失文件报告 `missing` 诊断，同样不写文档也不更新状态。

lint 脚本不检查的规则：需要语义判断的内容与组织质量，包括指南是否简短且用于每次会话、指令是否是带原因的祈使句、是否编造规则、内容是否反映实际工作区约定、布局和流程、条目是否简短说明主题并说明什么时候阅读、规则正文是否被抄进索引、空索引是否明说这一点，以及正文段落是否是 `P7` 旧标记之外的尾部追加指南区。lint 脚本不声称检查这些，本设计也不在上述机械规则之外增加检查，不在报告诊断与失败时不更新状态条目之外增加安全机制。

## 结果与状态更新

每次调用按目标路径返回：所有者（`FWK`）、子项（`project_overview`）、目标路径、结果（`valid`、`rule-violation` 或 `missing`）、带规则 ID、行号、消息与修正指导的 lint 诊断，以及状态比较与更新。只有两个目标都报告 `valid` 时校验才通过。

`.dsh/state.json` 中的 `project_overview` 条目记录该子项覆盖范围的 `sha256`：工作区根下的 `AGENTS.md` 与 `.dsh/workspace/` 子树，计算方式见 [refresh state.json](refresh-state-json.zh.md)。每次调用开始时，子项读取该条目、计算当前覆盖范围哈希并与记录值比较。缺失条目为 `unrecorded`；值不同为 `changed`；值一致为 `matched`。校验通过且覆盖范围摘要与记录值不同或条目缺失时，子项原子写入 `.dsh/state.json` 中只属于自己的条目，带新摘要与时间戳；它不写任何文档。文档缺失或违反规则导致校验失败时，子项不写任何文档，也不更新状态条目，并报告失败。校验通过且摘要一致时，报告未变化且不写盘，包括 `.dsh/state.json`。格式错误的状态文件或状态写入失败报告为显式失败，且不写任何文档。其他子命令的条目被保留，且绝不被该子项修改。

## 待用户确认的假设

- 子项名 `project_overview` 且子项无参数，以及 `.dsh/state.json` 中的键 `project_overview`。
- 纯校验语义：没有 `files`、`content` 或 `path` 参数，不写文档、不生成、不自动更新索引，也不归档、删除或创建目录。
- 结果名 `valid`、`rule-violation` 与 `missing`，诊断携带规则 ID、路径、可按行定位时的行号、消息与修正指导。
- lint 脚本规则 ID `P1`–`P9` 与确切的机械检查集合，包括唯一 H1 标题结构、单行段落，以及索引链接解析到 `.dsh/workspace/docs/` 下。
- 状态文件位置 `.dsh/state.json` 及 JSON 结构，见 [refresh state.json](refresh-state-json.zh.md)；只有校验通过且覆盖范围与记录摘要不同时才更新条目。
- `project_overview` 覆盖范围为 `AGENTS.md` 加 `.dsh/workspace/` 子树，按 [refresh state.json](refresh-state-json.zh.md) 所述计算哈希。
