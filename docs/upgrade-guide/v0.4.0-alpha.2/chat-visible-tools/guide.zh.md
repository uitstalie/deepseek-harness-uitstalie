---
kind: upgrade-guide
description: "chat 预设的工具面只由 tool-face.allow 决定并追加始终可见基线，默认暴露六个工具。"
---

# chat 预设增加始终可见工具

[English](guide.md) | 中文

## 变更

`chat` 预设此前在两处过滤工具：`tool-registry-native` 行上的 allow 列表与 `tool-face` 行上的另一张列表。即使启用 `feature.alwaysVisibleTools`，`tool-registry-native` 列表也会隐藏 `workspace_message_edit` 与 `workspace_message_retract`。

现在 `tool-registry-native` 行只选择原生 root，不再带 allow 列表；`tool-face.allow` 是 chat 工具面的唯一所有者。默认 `feature.alwaysVisibleTools: true` 时，chat 暴露 `web_fetch`、`web_search`、`workspace_message_edit`、`workspace_message_retract`、`workspace_message_send` 与 `writing_lint`。`feature.alwaysVisibleTools: false` 时只暴露 `web_fetch` 与 `web_search`。

## 迁移

1. 在 profile 对 `preset-chat` 声明的覆盖中，移除 `tool-registry-native` 行的任何 `allow`，只在 `tool-face.allow` 表达所需工具面。
2. 在 chat 会话首次模型请求中确认变更：`feature.alwaysVisibleTools` 为 true 时 `requestHeader.tools` 列出上述六个工具，为 false 时只列出 `web_fetch` 与 `web_search`。
