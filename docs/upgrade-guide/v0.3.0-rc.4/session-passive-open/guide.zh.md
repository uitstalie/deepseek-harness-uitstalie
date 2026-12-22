---
kind: upgrade-guide
description: "在 Web 或 Desktop 中打开历史 Session 不再恢复其 Agent；历史读取保持被动，直到提示词或其他 live 操作解析该 Agent。"
---

# 打开 Session 历史保持被动

[English](guide.md) | 中文

## 变更

随产品提供的 Web 与 Desktop Client 现在被动跟随冷 Session，不再激活其 Agent。此前打开历史 Session 会恢复 Agent，并让其完整作用域保留到应用关闭。提示词、队列编辑、模型选择、重命名及其他需要 live Agent 的操作会按需解析它。

Host 的 `session/follow` 请求仍接受 `activate: true`；依赖“打开历史即恢复冷 Agent”的集成显式保留该字段。命令目录只为 Host 已报告为 live 的 Agent 预热；打开斜杠菜单或提交命令时才会按需解析 Agent。

## 迁移

1. 原先依赖 Web 或 Desktop UI 打开 Session 来存储中断轮次修复事件或恢复后台工作的代码，须先发送提示词或显式解析 Agent，再执行这些工作。
2. 直接调用 `session.follow` 且期望打开即恢复冷 Agent 的集成，须在请求中保留 `activate: true`；被动查看方省略该字段。
3. 验证冷 Session 打开历史时不新增 live Agent，随后发送提示词并确认 Agent 恢复并接受该轮次。
