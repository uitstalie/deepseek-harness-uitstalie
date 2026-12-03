---
kind: upgrade-guide
description: "已发布 v0 会话中不带 code 的 turn/end 错误会被拒绝迁移，而不是被写上一个伪造的 UNKNOWN code。"
---

# 不带 code 的 v0 错误会拒绝迁移

[English](guide.md) | 中文

## 变更

v0 到 v1 的转换过去会给没有 `code` 字段的 `turn/end` 错误写入 `code: "UNKNOWN"`。源日志从未记录这个分类，迁移后的日志却声称存在一个编码为 `UNKNOWN` 的错误，统计、遥测与错误处理都把它当作真实 code 读取。

现在这类行会以 `SessionFormatUnsupportedMigrationError` 拒绝。报错包含事件 seq 与原始源行，错误的 `cause` 也携带该行。打开会话时会报出原始代际路径并保持其不变；不会发布 `session.v4.jsonl` 或 `session.v4.jsonl.zstd` 后继。

受影响：`turn/end` 原因为 `{ kind: "error", message }` 且没有 `code`、也没有携带 code 的 `failure` 记录的已发布 v0 会话（最早的 alpha 代际）。

## 迁移

1. 打开会话。若迁移被拒绝，报错会给出 `turn/end` 的 seq 并打印原始行。
2. 保留 v0 代际。不要编辑它：已发布代际不可变，拒绝的目的就是不让编造的 code 进入后继。
3. 若要继续这段对话，用此次变更之前的版本打开并让它完成迁移，同时接受结果里的 `UNKNOWN` code 并不对应任何源事实。否则把 v0 文件作为历史证据保留，并新建会话。
4. 确认保留下来的会话仍报告同一个拒绝，且 `session.v0.*` 旁没有出现 `session.v4.*` 文件。
