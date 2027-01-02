---
description: "FWK refresh agent 工具：提供固定自查规则，并对 AGENTS.md 与 .dsh/ 文档进行只读写作规范校验。"
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh

[English](README.md) | 中文

## 概述

`dsh-refresh` 是 FWK 拥有的 `refresh` agent 工具。它通过通用 `dafeiyu` 贡献注册只读外壳：`all` 原样返回固定自查规则文本；`list` 报告校验项名称、所有者与说明；`help` 补充参数与写作规范；校验项调用路由到已注册校验项。内置 `project_overview` 校验项用 P1-P9 规则校验 `AGENTS.md` 与 `.dsh/workspace/index.md`，并探测 `.dsh/workspace/docs/` 链接目标而不读取正文。它绝不生成、写入、更新、归档、删除或修改文档，不保存状态，也不碰 `.dsh/state.json`。它只在调用者已注册的工作区内工作，不提供 UI、斜杠命令、RPC 或确认卡片。`doctor` 保持不变。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

FWK core 在 `doctor` 与 `system-environment` 旁插入 `refresh` 行；停用或卸载该插件行会一起撤下工具、内置校验项与 `ctx.refresh` 注册服务。配置重载只重建 `dafeiyu` 贡献，校验项注册表与内置校验项保持挂载；只有卸载插件行才释放注册表。插件需要 `ctx.dafeiyu` 与 `ctx.tools`；`ctx.fs` 按校验项调用读取，缺失时显式失败。调用者会话必须能解析到已注册工作区；不会回退到其他工作区。

插件提供带 `register(item)` 的 `ctx.refresh` 供所有者子插件注册校验项。注册要求唯一非空的校验项名、所有者、说明与 execute 函数；返回的 disposer 移除该校验项。校验项不提供拥有路径、自定义渲染、文档写入或任意操作；其 execute 函数只返回 `{ status, message }`。校验项定义的参数通过 `params` 字段原样传递；外壳不校验、不规范化、不增加校验项参数。校验项调用不做串行化。

<a id="understand-the-implementation"></a>

## 理解实现

- `src/index.ts` 提供校验项注册服务、注册内置 `project_overview` 校验项，并通过 `dafeiyu` 贡献注册外壳工具。其他插件通过 `ctx.refresh.register` 注册校验项。校验函数和提示文本常量只供包内使用。
- `src/registry.ts` 负责校验项查找与拒绝重名。
- `src/tool.ts` 定义外壳提示词与 `all`/`list`/`help`/`item`/`params` schema，原样返回固定 `all` 规则与 list/help 摘要，把 `params` 原样传给所选校验项，直接展示校验项的 `message`；校验项调用只返回其 `status` 与 `message`。
- `src/project-overview.ts` 读取 `AGENTS.md` 与 `.dsh/workspace/index.md` 而不写入它们，报告 `needs_changes` 并点名缺失文档或带文件、行号、规则与修法的 lint 违规，探测索引中指向 `.dsh/workspace/docs/` 的本地链接目标是否存在且不读取正文，只有两份文档都存在且全部检查通过才返回 `ok`；它从不读写 `.dsh/state.json`。
- `src/lint.ts` 基于文件字节实现 P1-P9：目标路径与无 NUL 的严格 UTF-8（P1）、仅 LF 与恰好一个结尾换行（P2）、每个正文段落一个物理行（P3）、唯一 H1 开头且不跳级与标题非空（P4）、围栏代码块成对（P5）、`AGENTS.md` 指向 `.dsh/workspace/index.md` 的链接（P6）、旧 `workspace-index` 标记不存在（P7）、索引链接解析到工作区内 `.dsh/workspace/docs/` 下实际存在的文件（P8），以及索引列表项带链接与非空说明文字（P9）。它绝不写文件。
- `src/workspace.ts` 解析调用者已注册工作区、打开并约束工作区根、读取原始文件字节并探测工作区内路径；读取失败以带类型的文件系统错误抛出。

<a id="model-experience"></a>

## 模型体验

### `refresh` 工具

#### 模型看到什么

模型看到一个 `refresh` 工具，可选字段为 `all`、`list`、`help`、`item` 与 `params`，描述为：当需要增加、调整或修改 AGENTS.md 或 .dsh/ 中的内容时，使用该工具进行写作规范检查。`all` 原样返回固定自查规则文本，且不能与其他参数组合；`list` 返回可用校验项及其名称、所有者与说明；`help` 返回所选校验项的名称、所有者、说明、参数与写作规范；校验项调用只返回 `status`（`ok` 或 `needs_changes`）与 `message`，外壳直接展示 `message`。内置 `project_overview` 的 `message` 逐条列出缺失目标，或每条违规的文件、适用时的行号、P1-P9 规则与具体修法，随后给出写作指导。读取失败与内部错误作为工具错误返回，不伪装成 `needs_changes`。

#### Token 影响

工具声明为启用 FWK core bundle 的宿主工具面中所有代理（包括子代理）增加固定 schema，其中包含 `all` 选择参数。List 与 help 输出随已挂载校验项数量与参数列表增长；校验输出随固定目标文档的诊断数量增长；`all` 以普通工具结果返回固定规则文本。

#### KV Cache 影响

工具 schema 稳定，属于工具前缀；结果作为普通工具结果追加在可复用前缀之后，all、list、help 或校验不改动任何提示词段。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 内容与组织规则是 `all`、help 与校验 message 返回给 Agent 的写作指导；`all` 不执行语义审计，lint 只硬性检查机械规则 P1-P9。
- lint 按行解析 Markdown，只识别 ATX 标题与行内链接；setext 标题与引用式链接不在 P1-P9 范围内。
- **工作区文档仍由 Agent 负责**：`project_overview` 只探测链接目标并报告机械违规；它不写文档、不更新索引，也不替代已移除的存储工具。原生指令加载器注入 `AGENTS.md`；Agent 只有在按需打开时才读取 `.dsh/workspace/index.md`。
- 已有的 `.dsh/state.json` 文件会被忽略并保持原样；工具既不读取也不删除它。

<a id="dev-note"></a>

### 开发备注

真实组合测试在隔离临时工作区上挂载本地文件系统、dafeiyu、refresh 插件与内存工作区注册表。运行 `pnpm exec vitest run packages/uitstalie/refresh/tests`。
