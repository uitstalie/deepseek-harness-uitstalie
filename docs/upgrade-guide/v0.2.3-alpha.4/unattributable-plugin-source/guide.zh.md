---
kind: upgrade-guide
description: "消息来源指向没有当前 producer kind 的插件的 V3 会话会被拒绝迁移，而不是被写入一个凭空编出的来源 kind。"
---

# 无法归属的 V3 插件来源会拒绝迁移

[English](guide.md) | 中文

## 变更

V3 到 V4 的转换过去会把已发布生产者映射表中没有的插件名改写成合成来源 kind `plugin:<name>`。这个 kind 不属于任何在装生产者，却能通过 V4 来源准入并留在迁移后的代际里，消息归属因此变成一个没有归属者的值。

现在这类来源会以 `SessionFormatUnsupportedMigrationError` 拒绝（`plugin source at seq <n> names "<name>", which has no current producer kind`）。打开会话时会报出原始代际路径并保持其不变；不会发布 `session.v4.jsonl` 或 `session.v4.jsonl.zstd` 后继。该拒绝覆盖 `user/message`、`system/message`、`assistant/message`、`tool/result`、`agent/inbox/spliced` 与 `session/title-llm-request` 中的消息。

受影响：由某个插件写入、其消息归属名不在已发布转换表中的 V3 会话（第一方改名、同名第一方生产者与 `@deepseek-ai/dsh-system-prompt` 仍受支持）。V4 生产者已写入的直接来源 kind 不受影响。

## 迁移

1. 打开会话。若迁移被拒绝，报错会点名插件、事件 seq 与原始日志路径。
2. 保留源代际。不要删除或改写它；已发布的代际是不可变证据。
3. 使用转换表已收录该生产者的 DSH 构建，或请插件维护者发布自己的直接来源 kind。第三方名称无法在本地修复，因为被拒绝的来源已经持久化。
4. 确认会话能打开，且被拒绝的 `session.v3.*` 文件旁没有出现 `session.v4.*` 文件。
