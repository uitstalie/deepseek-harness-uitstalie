# FWK refresh 工具设计

[English](fwk-refresh-design.md) | 中文

状态：v4.5 交付设计，`refresh` 基础能力与 `all` 扩展已在 `packages/uitstalie/refresh` 实现；`workspace-file` 注册 `project_index`｜2027-01-01｜来源：用户要求先记录 `refresh all` 设计，再实现。本文取代 [以工具为中心的 FWK 重设计](fwk-tool-first.zh.md) 与 [refresh project_overview 子命令](refresh-project-overview.zh.md)，并整体作废 [refresh state.json](refresh-state-json.zh.md)：`refresh` 只做只读校验，不读写 `.dsh/state.json`。

## 职责

`refresh` 是本工作区文档的只读校验工具，不是维护命令，不保存校验历史，也不为后续刷新记录进度。唯一内置的校验项 `project_overview` 检查 `AGENTS.md` 和 `.dsh/workspace/index.md` 的内容，并探测索引中指向 `.dsh/workspace/docs/` 的本地链接目标是否存在。Agent 用普通文件工具创建和修改这些文档，再调用它检查。

工具不写文档，不创建目录，不修复内容，不保存状态，也不根据上次结果改变本次结论。校验调用读取当前磁盘内容并给出本次结果，不读取被链接文档的正文；`all` 只解析调用者的注册工作区身份并返回固定文本。workspace-file 所有者项复用同一只读校验结果与注册服务。

## 调用

`refresh` 仍是一个模型工具，支持四种调用。

- `list`：列出可用的校验项。
- `help` 加 `item`：说明某个校验项的参数和用途。
- `item` 加可选的 `params`：执行该校验项。`project_overview` 不定义参数。
- `all: true`：返回固定的自查规则文本；不能与其他参数组合。

`project_overview` 的调用读取 `AGENTS.md` 与 `.dsh/workspace/index.md` 的内容，并对索引中的本地链接目标做存在性检查（只探测、不读取目标正文）；不接收文件内容、路径或重写参数，也不隐式写入任何文件。

## workspace-file 注册的 `project_index` 项

`workspace-file` 通过既有 `ctx.refresh` 服务注册 `project_index`。该项不接收参数，原样复用现有只读 `workspace_index check` 逻辑，不增加或改变规则。它读取 `.dsh/projects/index.md` 与索引到的 `structure.md` 文件，再把既有检查结果与诊断放入标准 `{ status, message }` 返回值。它不创建、更新或删除文件。

挂载 `workspace-file` 时，`refresh list` 与 `help` 显示该项。缺少 refresh 注册服务时，`workspace-file` 加载失败，不会静默省略该项。此项不改变 `project_overview` 或 `all`。

## all 固定规则响应

顶层布尔参数 `all` 为 `true` 时，`refresh` 原样返回下列固定自查规则文本，指导 Agent 审查并判断是否更新 `.dsh/` 与 `AGENTS.md`；工具不替 Agent 执行文档修改。

`all` 与 `list`、`help`、`item`、`params` 互斥；当 `all` 为 `true` 且调用同时提供其中任一参数时，工具返回参数错误。该调用仍要求调用者属于已注册工作区，并且只做工作区身份解析，不读取或写入工作区文档，也不读写 `.dsh/state.json`。

`all` 不改变既有 `list`、`help` 或 `project_overview` 行为。

```text
审查所有的面向agent的非结构化文本，包括项目设计文档，AGENTS.md或者CLAUDE.md，.dsh/下面的所有文档，找到那些可以被替换为固定测试项，代码，规范脚本，lint等的内容，然后通过评估证明那些文本是真的必要且符合当前现状的文本，应该被留在相关文档中。
首先列出当前的所有文档的清单。记录其文字数量（而非token数量），并将按照以下方面进行分类
1需要被删除的信息，包括错误引导，过期信息，重复信息，不符合现状的描述文档等
2.可以被转换为测试和脚本的信息，比如代码规范，写作规范，校验规则，固定化动作，等等
3.不可简化的信息，比如文笔规则，这种就无法转化为具体的脚本或者lint,但是是非常重要的信息，等等
4.矛盾信息，比如拧巴的记忆文档，历史和现状冲突的信息，等等

对于这些信息，列出你认为的判断和做法，然后以表格的形式交付给用户让用户判断是否进行操作。
```

## 返回契约

每个校验项的调用只返回两个字段。

```json
{
  "status": "ok",
  "message": "project_overview passed: AGENTS.md and .dsh/workspace/index.md comply with the rules."
}
```

- `status` 只有两个确定值：`ok` 表示两份文档都存在且通过全部检查；`needs_changes` 表示至少有一份文档缺失或存在规则违规。
- `message` 是给调用者的完整提示文本：成功时说明检查通过；需要修改时逐条给出文件、行号（适用时）、规则和具体修法。目标缺失也必须在这里点名。
- 校验项调用不再返回 `valid`、`targets`、`diagnostics`、`state`、`comparison`、`updated`、摘要或时间戳等字段。
- 读取失败或工具内部错误按普通工具错误返回，不伪装成 `needs_changes`。

`list` 返回校验项名称、所有者与说明；`help` 返回名称、所有者、说明、参数和写作规范（`writingRules`）。两者都不是校验结果，也不读写任何状态；`list` 不展开逐条写作规范。

## 校验项注册契约

校验项只提供只读校验，不提供写文档或任意操作。注册声明只包含名称、所有者、说明、参数与写作规范（`writingRules`）。校验执行函数的返回类型固定为 `{ status: "ok" | "needs_changes", message: string }`，不再返回任意 JSON，也不再提供 `ownedPaths`、`render` 或自定义结果渲染。外壳直接展示 `message`，用 `help` 展示 `writingRules`。读取失败和内部错误作为工具错误抛出，不折叠进 `needs_changes`。

## project_overview

`project_overview` 仍是唯一的 FWK 内置校验项。它检查工作区根目录下的 `AGENTS.md` 和 `.dsh/workspace/index.md`，并检查索引中指向 `.dsh/workspace/docs/` 的本地链接目标是否存在（只探测目标，不读取其正文），然后合并为一个整体状态和一段提示文本。其路径与 P1-P9 规则不变。

- 目标缺失时，状态为 `needs_changes`，提示文本点名缺失的文件和应由 Agent 补写的内容。
- 目标存在时运行机械格式检查；发现违规时，提示文本列出文件、行号、规则和修正办法。
- 只有两份文档都存在并且全部检查通过，状态才是 `ok`。此项不改变独立的 `project_index` 项。
- 校验不修改或创建任何文件，不读写 `.dsh/state.json`，也不比较上次摘要。

## 写作规范

内容是 Agent 的工作区文档，用普通文件工具编写；下面的内容与组织要求作为写作指导出现在 `help` 和提示文本中，不冒充自动语义判断。

`AGENTS.md` 应简短、面向每次会话；按标题组织约定、布局和工作流程；指令用祈使句，在原因影响判断时说明原因；指向 `.dsh/workspace/index.md`；只陈述当前工作区实际存在的约定。

`.dsh/workspace/index.md` 是按标题组织的普通 Markdown；每个条目简短说明主题，链接实际存在的工作区文档并说明什么时候阅读；规则正文留在被链接的文档中；只列出实际存在的文档；不自动注入每次请求。

以下机械规则由 `project_overview` 检查，提示文本使用这些规则编号。

| 规则 | 文件 | 检查 |
|---|---|---|
| P1 | 两份 | 目标为对应路径，内容是不含 NUL 的合法 UTF-8 文本。 |
| P2 | 两份 | 只使用 LF 换行，结尾恰好一个换行。 |
| P3 | 两份 | 每个正文段落占一个物理行，相邻非空正文行不能组成同一段。 |
| P4 | 两份 | 唯一的 H1 位于第一个非空内容之前；标题层级不跳级；标题文字非空。 |
| P5 | 两份 | 围栏代码块成对平衡，结束围栏不短于开始围栏。 |
| P6 | `AGENTS.md` | 包含指向 `.dsh/workspace/index.md` 的 Markdown 链接。 |
| P7 | `AGENTS.md` | 不出现旧的 `workspace-index:begin/end` 托管区标记。 |
| P8 | `.dsh/workspace/index.md` | 每个本地链接都指向工作区内 `.dsh/workspace/docs/` 下实际存在的文件，且不越出工作区。 |
| P9 | `.dsh/workspace/index.md` | 每个条目列表项都包含链接和同一项中的非空说明文字。 |

## 删掉的机制

这次设计明确删除以下内容，不再以兼容名义保留在 `refresh` 的契约、返回或执行路径中：

- `.dsh/state.json` 及其版本、条目、摘要、写入时间和原子替换。
- 按子命令记录摘要、比较未记录、变化、一致，以及根据比较更新状态。
- 返回中的 `comparison`、`updated`、摘要时间戳、按目标拆分的状态数组，以及“状态已更新”提示。
- 为解决自身状态写入而引入的工作区串行队列、锁和写失败处理。
- 把 `refresh` 当成维护命令、允许校验项写文档或执行副作用的约定。

旧的 `.dsh/state.json` 文件不再被本工具读取或写入，也不参与校验；本设计不要求自动删除工作区里已经存在的这个文件。

## 相关工具与历史内核的去留

本稿只重写 `refresh`，不再让 `refresh` 承担知识条目的退场操作，也不再使用旧共享 `refresh-core` 内核。按 FWK 总设计已定的方向：

- `workspace_index` 模型工具退场，不迁入 `workspace-file`；Agent 用普通文件工具写文档。其既有只读项目索引与结构检查逻辑由 `workspace-file` 以 `project_index` 名称注册到 `refresh`。
- `manage_rules` 与 `manage_skills` 在普通工作区文档覆盖它们当前服务的规则后退场；原生技能不在本次替换范围。
- `agent-instructions-plus` 不再把 `.dsh/rules` 或其他规则块注入指令基线；它保留为通用上下文来源切面，其他上下文来源另行处理。
- `refresh-core` 退场，新 `refresh` 不依赖它；全局记忆的 `refresh_global` 保持自己的工具范围，若仍使用旧内核则在后续实现中解耦。
- `doctor` 仍可作为宿主只读诊断，不是 FWK 模型工具；`refresh` 是 FWK 唯一的模型工具。

## 实现与文档影响（已批准）

`refresh` 保持现有工具、`list`、`help`、`project_overview` 与 `all` 契约。`workspace-file` 用既有 `ctx.refresh` 服务注册无参数 `project_index`，原样复用 `.dsh/projects/index.md` 与结构文件的 `workspace_index` 检查规则，不写文件；refresh 服务缺失时 `workspace-file` 加载失败。`project_overview` 的路径与 P1-P9 规则不变。

文档同步范围包括 `refresh`、`fwk-core`、`uitstalie` 的 README、包/本地化/工具目录生成项、相关 Web 快照，以及 v4.5 的 `fwk-tool-first`、`refresh-project-overview`、`refresh-state-json` 和索引；`knowledge-refresh-and-refresh-global` 中仍称新 `refresh` 消费 `workspaceTerms` 的文字须改为已不适用。

## 与旧设计的关系

本稿替换旧的 FWK 工具总设计和 `project_overview` 子命令设计，也取代旧 `refresh` 的知识退场含义。旧的状态文件设计整体作废，不再作为设计保留。实现时按本稿删除返回字段、状态读写和相关测试，只保留文档校验与提示文本；产品代码和仓库文档的修改另按指示执行。模型可见的 `refresh` 说明应为：当需要增加、调整或修改 AGENTS.md 或 .dsh/ 中的内容时，使用该工具进行写作规范检查。

仓库中 [fwk-tool-first](fwk-tool-first.zh.md) 与 [refresh-project-overview](refresh-project-overview.zh.md) 的原稿保留为历史记录，并标注已被本文取代；[refresh-state-json](refresh-state-json.zh.md) 的原稿保留为历史记录并标注整体作废，不再是设计依据。实现与文档同步以本文为准。
