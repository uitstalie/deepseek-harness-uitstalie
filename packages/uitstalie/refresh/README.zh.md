---
description: "FWK refresh agent 工具：提供 list/help 与子项路由的总命令外壳，以及带 P1-P9 lint 与 .dsh/state.json 条目的纯校验 project_overview 子项。"
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh

[English](README.md) | 中文

## 概述

`dsh-refresh` 是 FWK 拥有的 `refresh` agent 工具。它通过通用 `dafeiyu` 贡献注册唯一一个 `refresh` 工具，作为总命令外壳。外壳只提供 `list`（子维护项、总数、所有者、说明）、`help`（子项参数与说明）以及到已注册子项的路由；子插件定义子项参数、写作规范、校验逻辑与操作。内置 `project_overview` 子项用确定性的 P1-P9 机械格式 lint 校验 `AGENTS.md` 与 `.dsh/workspace/index.md`。它绝不生成、写入、更新、归档、删除或修改文档；唯一的写入是在校验通过且覆盖范围变化时更新自己在 `.dsh/state.json` 的条目。它只在调用者已注册的工作区内工作，不提供文档工具、UI、斜杠命令、RPC 或确认卡片。`doctor` 保持不变且只读，从不调用 refresh。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

FWK core 在 `doctor` 与 `store-atom` 旁插入 `refresh` 行；停用或卸载该插件行会一起撤下工具、内置子项与 `ctx.refresh` 注册服务。配置重载只重建 `dafeiyu` 贡献，子项注册表与内置子项保持挂载；只有卸载插件行才释放注册表。插件需要 `ctx.dafeiyu` 与 `ctx.tools`；`ctx.fs` 按子项调用读取，缺失时显式失败。调用者会话必须能解析到已注册工作区；不会回退到其他工作区。

插件提供带 `register(item)` 的 `ctx.refresh` 供所有者子插件注册子项。注册要求唯一非空的子项名、所有者、说明与 execute 函数，并拒绝与已注册子项重叠的拥有路径。返回的 disposer 移除该子项及其拥有路径。子项定义的参数通过 `params` 字段原样传递；外壳不校验、不规范化、不增加子项参数。同一工作区内的子项调用按注册顺序串行。

<a id="understand-the-implementation"></a>

## 理解实现

- `src/index.ts` 提供子项注册服务、注册内置 `project_overview` 子项，并通过 `dafeiyu` 贡献注册外壳工具。
- `src/registry.ts` 负责子项查找、拒绝重名，以及基于精确路径、目录前缀与简单 `*`/`**` 模式的单所有者拥有路径检查。
- `src/tool.ts` 定义总命令提示词与 `list`/`help`/`item`/`params` schema，返回 list/help 摘要，把 `params` 原样传给所选子项，并按工作区路径串行化子项调用。
- `src/project-overview.ts` 读取 `AGENTS.md` 与 `.dsh/workspace/index.md` 而不写入它们，文件缺失报告 `missing`，存在时用 `src/lint.ts` 报告 `valid` 或带诊断的 `rule-violation`，计算覆盖范围摘要，并只比较或更新 `.dsh/state.json` 中的 `project_overview` 条目。只有两份文档都有效才校验通过；只有校验通过且摘要为未记录或已变化时才写状态条目。
- `src/lint.ts` 基于文件字节实现 P1-P9：拥有路径与无 NUL 的严格 UTF-8（P1）、仅 LF 与恰好一个结尾换行（P2）、每个正文段落一个物理行（P3）、唯一 H1 开头且不跳级与标题非空（P4）、围栏代码块成对（P5）、`AGENTS.md` 指向 `.dsh/workspace/index.md` 的链接（P6）、旧 `workspace-index` 标记不存在（P7）、索引链接解析到工作区内 `.dsh/workspace/docs/` 下实际存在的文件（P8），以及索引列表项带链接与非空说明文字（P9）。它绝不写文件。
- `src/state.ts` 校验 `{ version: 1, subcommands: { <name>: { sha256, updatedAt } } }`，写入时保留其他条目与顶层字段，并基于 `AGENTS.md` 与 `.dsh/workspace/` 的排序 `dir:<path>` 与 `file:<path>:<原始字节 sha256>` 记录（换行连接后按 UTF-8 取 `sha256`）计算摘要。格式错误的状态文件或状态写入失败都是显式失败。

<a id="model-experience"></a>

## 模型体验

### `refresh` 工具

#### 模型看到什么

模型看到一个 `refresh` 工具，可选字段为 `list`、`help`、`item` 与 `params`。`list` 返回工作区的子维护项、总数、所有者与说明；`help` 返回所选子项的参数与说明；子项调用路由到所选子项并原样返回该子项的结果。内置 `project_overview` 子项按文档返回 `valid`、`rule-violation` 或 `missing`，带规则 ID、路径、可按行定位的行号、消息与修正指导的 lint 诊断，供 Agent 使用的写作规范，以及状态比较与更新报告。

#### Token 影响

工具声明为启用 FWK core bundle 的宿主工具面中每个 root agent 增加固定 schema。List 与 help 输出随已挂载子项数量与参数列表增长；校验输出随两份固定目标文档的诊断数量增长。

#### KV Cache 影响

工具 schema 稳定，属于工具前缀；结果作为普通工具结果追加在可复用前缀之后，list、help 或校验不改动任何提示词段。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 内容与组织规则是 help 与校验返回给 Agent 的写作指导；lint 只硬性检查机械规则 P1-P9，不增加语义检查。
- lint 按行解析 Markdown，只识别 ATX 标题与行内链接；setext 标题与引用式链接不在 P1-P9 范围内。
- 拥有路径重叠检查精确路径、目录前缀与保守的模式比较；更复杂的模式交集等有具体所有者后再定。
- `project_overview` 绝不写文档、生成文件、更新索引、归档或删除内容；把规则迁入工作区文档、其他所有者子项、旧工具退场与真实工作区试用属于后续设计步骤。
- 按工作区的串行是进程内的；外部进程仍可能在读写之间修改文件或 `.dsh/state.json`，并在下次调用时被检测到。

<a id="dev-note"></a>

### 开发备注

真实组合测试在隔离临时工作区上挂载本地文件系统、dafeiyu、refresh 插件与内存工作区注册表。运行 `pnpm exec vitest run packages/uitstalie/refresh/tests`。
