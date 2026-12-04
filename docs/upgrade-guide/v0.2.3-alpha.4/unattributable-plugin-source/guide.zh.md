---
kind: upgrade-guide
description: "消息来源指向没有当前 producer kind 的插件的 V3 会话会被拒绝迁移；已经写入合成 plugin:<name> kind 的 V4 代际会按 damaged history 报错。"
---

# 无法归属的 V3 插件来源会拒绝迁移

[English](guide.md) | 中文

## 变更

V3 到 V4 的转换过去会把已发布生产者映射表中没有的插件名改写成合成来源 kind `plugin:<name>`。这个 kind 不属于任何在装生产者，却能通过 V4 来源准入并留在迁移后的代际里，消息归属因此变成一个没有归属者的值。

现在这类来源会以 `SessionFormatUnsupportedMigrationError` 拒绝（`plugin source at seq <n> names "<name>", which has no current producer kind`）。打开会话时会报出原始代际路径并保持其不变；不会发布 `session.v4.jsonl` 或 `session.v4.jsonl.zstd` 后继。该拒绝覆盖 `user/message`、`system/message`、`assistant/message`、`tool/result`、`agent/inbox/spliced` 与 `session/title-llm-request` 中的消息。

转换也会拒绝位于已退役 `plugin:` 命名空间的直接 V3 来源 kind，因此 V3 日志无法再产生新的无归属 kind。

`dsh-v0.2.3-alpha.2` 发布了凭空生成 `plugin:<name>` 的那版转换，因此已安装的会话可能已经在已发布的 V4 代际中带有这个 kind。当前构建把这样的行按 damaged history 报错，而不是静默保留：原生 V4 准入与写入路径拒绝已退役的 `plugin` kind 及所有 `plugin:` 前缀 kind，打开会话时报告 `SessionPersistenceCorruptionError`，点名插件与原始日志路径。存储的代际保持不变，不会尝试改写。消息来源已经使用直接 `plugin:<name>` kind 的 V3 工件会以不支持的迁移拒绝，且不发布后继。

受影响：由 alpha.2 或本次变更之前的其他构建，从已发布转换表未收录的 V3 插件归属迁移而来的会话；以及已经包含直接 `plugin:` kind 的 V3 工件。第一方改名、同名第一方生产者与 `@deepseek-ai/dsh-system-prompt` 仍受支持。V4 生产者已写入的退役命名空间之外的直接来源 kind 不受影响。

## 迁移

1. 打开会话。V3 拒绝会点名插件、事件 seq 与原始日志路径；损坏的 V4 代际会按 damaged history 点名插件与原始日志路径。
2. 保留源代际。不要删除或改写它；已发布的代际是不可变证据。
3. 对 V3 拒绝，使用转换表已收录该生产者的 DSH 构建，或请插件维护者发布自己的直接来源 kind。第三方名称无法在本地修复，因为被拒绝的来源已经持久化。已经带有 `plugin:<name>` 的 V4 行不会因更新的表而修复；请把插件名和原始日志路径报告给其维护者。
4. 确认会话能打开，且被拒绝的 `session.v3.*` 文件旁没有出现 `session.v4.*` 文件。
