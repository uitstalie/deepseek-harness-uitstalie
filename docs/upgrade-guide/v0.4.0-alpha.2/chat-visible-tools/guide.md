---
kind: upgrade-guide
description: "The chat preset now exposes six tools by default because its tool-face allow list is the only owner and appends the always-visible baseline."
---

# Chat preset gains the always-visible tools

English | [中文](guide.zh.md)

## Change

The `chat` preset previously filtered its tools in two places: an allow list on the `tool-registry-native` row and another on its `tool-face` row. The `tool-registry-native` list hid `workspace_message_edit` and `workspace_message_retract` even when `feature.alwaysVisibleTools` was enabled.

The `tool-registry-native` row now selects the native root without an allow list, and `tool-face.allow` is the only owner of the chat face. With the default `feature.alwaysVisibleTools: true`, chat exposes `web_fetch`, `web_search`, `workspace_message_edit`, `workspace_message_retract`, `workspace_message_send`, and `writing_lint`. With `feature.alwaysVisibleTools: false`, it exposes only `web_fetch` and `web_search`.

## Migration

1. In a profile override of the `preset-chat` declaration, remove any `allow` on the `tool-registry-native` row and express the intended face only in `tool-face.allow`.
2. Confirm the change from the chat session's first model request: `requestHeader.tools` lists the six tools above when `feature.alwaysVisibleTools` is true, and only `web_fetch` and `web_search` when it is false.
