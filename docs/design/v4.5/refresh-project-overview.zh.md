# refresh project_overview 子命令

[English](refresh-project-overview.md) | 中文

状态：FWK `refresh project_overview` 子命令的设计草案；待评审；未实施｜2026-12-31 记录｜来源：用户要求按子命令拆分 FWK 设计，先设计对 `AGENTS.md` 与 `.dsh/workspace/index.md` 的维护命令 `refresh project_overview`；用户进一步要求把可机械检查的格式规则改为由 lint 脚本硬性判断并阻断写入，内容组织规则沿用之前设计，并按子命令把 `sha256` 校验值存到单独的 `.dsh/state.json`。本文只设计这个子命令；[以工具为中心的 FWK 重设计](fwk-tool-first.zh.md) 负责总命令外壳，[refresh state.json](refresh-state-json.zh.md) 负责状态文件。它不改变任何代码、配置、包 README 或工作区数据。

## 范围

`project_overview` 是 FWK 注册到唯一工具 `refresh` 的内置子维护项。它维护两份工作区文档：工作区根下的 `AGENTS.md`，以及工作区索引 `.dsh/workspace/index.md`。它是 `refresh` 列出的子项之一，不是单独的模型工具，不是 `/` 宿主命令，也不注册自己的工具。

该子项自己拥有参数、写作规范、校验逻辑和操作。`refresh` 只列出它、展示它的帮助、把发给 `project_overview` 的调用路由给它并返回结果；校验与写入由子项自行完成。之前设计的内容与组织规则保留：`AGENTS.md` 是每次加载的简短指南；索引是实际存在的工作区文档与规则的地图，只有 `AGENTS.md` 引用它。确定性检查能够判断的格式规则由子项的 lint 脚本在写入前硬性检查。

## 参数与调用

Agent 在 `refresh` 工具调用中用已注册的子项名 `project_overview` 选择该子项，并传入子项定义的参数。`refresh list` 与 `refresh help` 报告子项名、所有者、说明和参数列表；参数定义属于该子项的注册内容。

| 参数 | 类型 | 必需 | 含义 |
|---|---|---|---|
| `files` | 对象数组，每项为 `{ "path": string, "content": string }` | 否 | 要提交或替换的 `AGENTS.md` 和/或 `.dsh/workspace/index.md` 内容。`path` 必须恰好是这两个拥有路径之一；其他路径由子项拒绝。`content` 是要校验并写入的完整 Markdown 文档。 |

不带 `files` 调用 `project_overview` 时按当前工作区核对：创建缺失部分，用 lint 脚本校验已有部分，并在被索引的工作区文档变化时更新索引。没有单独的 `init` 参数或 `init` 操作：缺失文件的初始化是同一次调用内部的一条路径。没有单独的 `check` 操作：每次调用都在任何写入前用 lint 脚本校验。

调用示例（工具参数，不是宿主命令）：

- 发现子项：带 `list` 调用 `refresh`；带 `help` 与子项 `project_overview` 调用 `refresh`。
- 按工作区核对：带子项 `project_overview` 且不带 `files` 调用 `refresh`。
- 提交两份文档：带子项 `project_overview` 且 `files` 含 `AGENTS.md` 与 `.dsh/workspace/index.md` 调用 `refresh`。

子项只接受它拥有的两个路径，并且只在调用 Agent 的已登记工作区内操作。

## 初始化与更新行为

每次 `project_overview` 调用都把当前工作区当作事实源来读取，并分别处理两份文档，因此一次调用能处理混合状态。

- **`AGENTS.md`。** `AGENTS.md` 缺失且 `files` 提供了内容时，子项先 lint 再写入提交的文档。缺失且未提交内容时，子项按工作区实际的约定、布局和流程生成简短初稿，然后 lint 并写入。已存在且 `files` 提供新内容时，子项先 lint 提交的文档，仅当字节不同时写入，相同则报告未变化且不写盘。已存在且未提交内容时，子项校验现有文档的格式并返回格式诊断与内容规则；它不会静默改写 Agent 的正文。现有文档违反机械格式规则时，结果列出违反的规则与修正指导，由 Agent 重新提交整份改写后的文档。
- **工作区索引。** `.dsh/workspace/index.md` 缺失时，子项按 `.dsh/workspace/docs/` 下实际存在的工作区文档创建它，用标题分组并附简短说明的链接，并按需创建 `.dsh/workspace/docs/`。索引已存在且 `files` 提供新内容时，子项先 lint 提交内容，有变化时写入。索引已存在且未提交内容时，子项在实际工作区文档与索引不再一致时更新条目，lint 结果内容，仅在有变化时写入。它不编造规则；尚无文档的索引明说这一点。
- **生成内容与移除。** 工作区变化使 FWK 生成的入门内容或派生索引内容过时时，子项在替换或移除前先归档，并在结果中报告移除。它不静默删除 Agent 未要求移除的工作区文档。
- **未变化调用与恢复。** 覆盖的工作区状态与已记录的 `project_overview` 状态一致且提交内容也没有差异时，调用报告每项未变化且不写盘，包括 `.dsh/state.json`。如果上一次调用中断，再次调用 `project_overview` 会从当前工作区继续：已符合且一致的部分保留，缺失部分创建，提交且符合规范的变更写入。每次实际写入都报告是创建、更新还是移除。

## 内容与组织规则

这些规则沿用之前的内容与组织设计。它们是子项向 Agent 说明、由 Agent 必须遵循的写作规范；只有下一节的机械格式子集由 lint 脚本硬性检查。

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

工作区规则就是普通工作区文档，没有独立的规则存储或规则格式。完整规则、流程、示例和检查要求放在 `.dsh/workspace/docs/` 下的专用 Markdown 文档里，由索引编目，但在被打开前不进入指令基线。一条点名工具（例如 `writing_lint`）的规则放在解释该工具检查什么的说明旁边。

## 机械格式 lint

`project_overview` 子项拥有一个确定性 lint 脚本，检查 `AGENTS.md` 与 `.dsh/workspace/index.md` 的机械格式规则。该脚本是子项校验逻辑的一部分；它不是模型工具，不是 `/` 宿主命令，也不通过 `refresh list` 暴露为另一个子项。它读取文件字节，只报告能够确定性判断的内容。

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

调用时机：每次 `project_overview` 调用在比较或写入每个目标文档前都运行该 lint 脚本。脚本会在提交内容、生成或派生内容，以及子项校验现有内容时运行。任一规则失败的文件不写入；同一次调用中符合规范且有变化的文件仍可提交，未变化且符合规范的文件保持不动。

失败诊断：每条违规报告规则 ID、文件路径、规则可按行定位时的行号、点名违反规则的具体消息，以及修正指导。结果把该目标标记为 `rule-violation`；现有字节保持不变，子项报告写入被阻断。只有对覆盖文件实际写入成功后，`project_overview` 状态条目才更新。

lint 脚本不检查的规则：需要语义判断的内容与组织质量，包括指南是否简短且用于每次会话、指令是否是带原因的祈使句、是否编造规则、内容是否反映实际工作区约定、布局和流程、条目是否简短说明主题并说明什么时候阅读、规则正文是否被抄进索引、空索引是否明说这一点，以及正文段落是否是 `P7` 旧标记之外的尾部追加指南区。lint 脚本不声称检查这些，本设计也不在上述机械规则之外增加检查，不在阻断失败写入之外增加安全机制。

## 结果与状态更新

每次调用按目标路径返回：所有者（`FWK`）、子项（`project_overview`）、目标路径、结果（`created`、`updated`、`unchanged`、`removed`、`blocked` 或 `rule-violation`）、带规则 ID 与修正指导的 lint 诊断，以及 `project_overview` 状态条目是否更新。符合规范的写入会报告状态比较结果（`matched`、`changed` 或 `unrecorded`）与状态更新。

`.dsh/state.json` 中的 `project_overview` 条目记录该子项覆盖范围的 `sha256`：工作区根下的 `AGENTS.md` 与 `.dsh/workspace/` 子树，计算方式见 [refresh state.json](refresh-state-json.zh.md)。每次调用开始时，子项读取该条目、计算当前覆盖范围哈希并与记录值比较。缺失条目为 `unrecorded`；值不同表示覆盖内容已变化或被外部修改，子项据此重新校验覆盖文档并报告变化；值一致且内容未变时报告未变化且不写盘。每次对覆盖内容成功创建、更新、移除或归档后，子项在同一提交路径内只原子更新 `.dsh/state.json` 中自己的条目；写入失败时条目保持原样并报告失败。其他子命令的条目被保留，且绝不被该子项修改。

## 待用户确认的假设

- 子项名 `project_overview` 与 `.dsh/state.json` 中的键 `project_overview`。
- 状态文件位置 `.dsh/state.json` 及其 JSON 结构，见 [refresh state.json](refresh-state-json.zh.md)。
- `files` 参数名与子项形状 `{ path, content }`；没有单独的 `init`、`check` 或 `action` 参数。
- lint 脚本规则 ID `P1`–`P9` 与确切的机械检查集合，包括唯一 H1 标题结构、单行段落，以及索引链接解析到 `.dsh/workspace/docs/` 下。
- `project_overview` 覆盖范围为 `AGENTS.md` 加 `.dsh/workspace/` 子树，按 [refresh state.json](refresh-state-json.zh.md) 所述计算哈希。
