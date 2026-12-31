# refresh state.json

[English](refresh-state-json.md) | 中文

状态：第一片已在 `packages/uitstalie/refresh` 实现（project_overview 的 `.dsh/state.json` 读取、校验、比较与更新）；待评审｜2026-12-31 按用户澄清修正；第一片于 2026-12-31 实现｜来源：用户要求按子命令把 `sha256` 校验值保存到单独的 `state.json`，取代 `.dsh/fwk-state.json` 中整个 `.dsh` 的单一 ID；设计记录位置与 JSON 结构、按子命令的条目、读取、比较与更新时机、外部修改检测，以及未变化不写盘。用户进一步澄清，`refresh project_overview` 是纯校验且绝不写入文档，因此只校验的子命令仅在校验通过且覆盖内容与记录摘要不同时更新自己的条目。本文就状态文件取代[以工具为中心的 FWK 重设计](fwk-tool-first.zh.md) 中的统一状态 ID 一节。第一片已在 `packages/uitstalie/refresh` 实现 project_overview 校验条目的读写；不存在文档写入路径。

> 状态更新（2026-12-31）：整体作废，仅作历史记录。按 [FWK refresh 工具设计](fwk-refresh-design.zh.md)，`.dsh/state.json` 的状态条目、摘要比较与更新机制全部删除，不再作为设计依据；本设计不要求自动删除已有的 `.dsh/state.json` 文件。作废已在源码中落地：`refresh` 不再读写 `.dsh/state.json`。

## 范围

FWK 在每个工作区的 `.dsh/state.json` 保存一个状态文件。它为每个会更新它的子命令保存一个条目；每个条目记录该子命令在其自身覆盖范围上的 `sha256`。该文件取代 `.dsh/fwk-state.json` 及其整个 `.dsh` 的单一 ID。该文件不是 Agent 通过 `refresh` 写入的文档；每个子命令在操作中读取、比较并更新自己的条目。`project_overview` 这类只校验的子命令不写工作区文档；它只在校验通过且覆盖内容与记录摘要不同时写入自己的状态条目。

## 位置与 JSON 结构

状态文件位于工作区根下的 `.dsh/state.json`。JSON 对象有版本字段和以已注册子项名为键的映射：

```json
{
  "version": 1,
  "subcommands": {
    "project_overview": {
      "sha256": "<64 lowercase hex characters>",
      "updatedAt": "2026-12-31T00:00:00Z"
    }
  }
}
```

`version` 是状态格式版本。`subcommands` 把每个子项名映射到它的条目。每个条目恰好有 `sha256` 与 `updatedAt`：`sha256` 是该子项覆盖范围的小写十六进制摘要，`updatedAt` 是最后一次写入该条目的 UTC 时间。条目只在该子命令首次记录其覆盖范围的成功操作后存在；只校验的子命令只在首次校验通过后记录条目。子命令不为其他子项创建条目。格式错误的 JSON 文件、不支持的 `version`，或缺少合法 `sha256` 的条目，都是点名文件与原因的显式失败；它绝不被当作缺失文件，也绝不静默重置。文件缺失属于未记录状态。

## 按子命令的条目

每个保存状态的 `refresh` 子维护项都用已注册的子项名作为键。`project_overview` 使用下文描述的 `project_overview` 条目。其他子项定义自己的覆盖范围并只写自己的条目；例如维护自己工作区文档的子项 `other_item` 写入 `subcommands.other_item.sha256`。`refresh` 外壳不读取、校验或写入状态条目；`list` 与 `help` 保持状态文件不变。子项之间允许覆盖范围重叠；它们的条目相互独立，各自比较自身覆盖范围的哈希。

所有者子插件卸载后，其子项不再出现在后续调用中，但已有条目与已有文件一样原样留在文件中；它绝不被当作过时内容删除。

## project_overview 覆盖范围与计算

`project_overview` 的覆盖范围是工作区根下的 `AGENTS.md` 加上整个 `.dsh/workspace/` 子树，包括 `.dsh/workspace/index.md`、`.dsh/workspace/docs/` 下的全部文件，以及 `.dsh/workspace/` 下的目录。覆盖范围之外的文件，例如 `.dsh/state.json`、`.dsh/refresh/` 或其他工作区文件，不参与哈希。

计算方式：按相对于工作区的路径、使用 `/` 分隔符排序枚举覆盖条目；目录记录为 `dir:<path>`，普通文件记录为 `file:<path>:<原始文件字节的 sha256>`；用换行连接各记录，对连接后文本的 UTF-8 字节取 `sha256`。缺失的覆盖文件或目录不产生记录，因此创建或移除会改变摘要。摘要即保存在 `subcommands.project_overview.sha256` 中的 64 位小写十六进制字符。

## 读取、比较与更新时机

子命令在操作开始时读取自己的条目。如果 `.dsh/state.json` 不存在，或 `subcommands` 中没有该条目，状态为 `unrecorded`。子命令计算当前覆盖范围摘要并与记录的 `sha256` 比较：

- 摘要一致、内容没有差异且操作成功：报告 `unchanged` 且不写盘，包括 `.dsh/state.json`；
- 摘要不同：报告 `changed`，因为覆盖内容已变化或被外部修改，重新校验覆盖文档并报告外部变化；
- 文件或条目缺失：报告 `unrecorded`，并按当前工作区校验覆盖文档。

操作成功且覆盖内容与记录摘要不同后，子命令在同一提交路径内原子写入更新后的条目，带新摘要与 `updatedAt`。只校验的子命令按以下规则执行：校验通过且摘要与记录值不同或条目缺失时，只写 `.dsh/state.json` 中自己的条目，不写任何工作区文档；覆盖文档缺失或违反规则导致校验失败时，不写任何文档，也不更新自己的条目，并报告失败。写入保留 `subcommands` 中的所有其他条目并保持版本。如果状态写入失败，结果报告失败且条目保持原样；子命令绝不在未更新时报告状态已更新。没有记录覆盖范围变化且没有经过变化后校验通过的调用不重写状态文件。

## 外部修改检测

覆盖内容在子命令自身操作之外发生的任何变化，包括人、其他工具或共享覆盖范围的其他子命令的编辑，都会改变计算出的摘要。下次调用时该子命令看到不同的 `sha256`，报告 `changed` 与当前状态；它重新校验并报告变化，而不是假设记录的哈希仍然有效。除了按正常操作规则处理外，它不回滚或覆盖外部修改；只校验的子命令完全不修改文档，只在校验通过时更新自己的条目。

## 待用户确认的假设

- 状态文件位置与文件名 `.dsh/state.json`。
- 顶层字段 `version` 与 `subcommands`，以及每条目的字段 `sha256` 与 `updatedAt`。
- 每个子项的键是已注册子项名；JSON 中不另存别名或 `coverage` 字段。
- `project_overview` 覆盖范围为 `AGENTS.md` 加 `.dsh/workspace/`，记录格式为 `dir:<path>` 与 `file:<path>:<字节的 sha256>` 以换行连接。
- 只校验的子命令仅在校验通过且覆盖范围摘要与记录值不同时创建或更新自己的条目；校验失败时文档与条目都保持不变。
- 格式错误的状态文件是显式失败，不是静默重置。
