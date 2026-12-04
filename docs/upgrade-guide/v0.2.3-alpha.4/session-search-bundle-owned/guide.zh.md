---
kind: upgrade-guide
description: "`session_search` 归可选的 session-search bundle 所有；web 与 headless profile 默认选中它。"
---

# 会话搜索归属其 bundle

[English](guide.md) | 中文

## 变更

`dsh-base` 原先挂载 `tool-session-query` 并在首次搜索时打开会话查询存储，于是每个由 base 派生的组合都提供 `session_search`，与是否选中可选的 session-search bundle 无关。选中该 bundle 会再挂一份，启用时会因工具重名失败。

base 层不再声明该工具与存储配置；这两行归可选的 session-search bundle 所有，由它隔离的会话查询服务在首次搜索时打开存储。随包发布的 `acp`、`web` 与 `headless` profile 模板现在默认选中该 bundle，所以这些名字的新 profile 仍然自带 `session_search`。`sdk` 与自定义 profile 不默认选中：嵌入式 SDK 的存储目录归宿主所有，在宿主没选的路径里建 sqlite 属于越界，需要时由嵌入方显式启用。没有该 bundle 的 profile 不提供 `session_search` 工具；关闭 bundle 会移除该工具。

仍保持上一版精确默认 bundle 列表的 `web` 或 `headless` 安装，下次启动时迁移到当前模板；被用户改过的列表保持不变。

## 迁移

1. 升级后启动 `dsh`；仍使用安装方默认列表的 `web` 与 `headless` profile 会自动获得 session-search bundle。
2. 需要会话历史搜索的 `sdk` 或自定义 profile，在插件管理器或 profile 的 bundle 列表中启用 `@deepseek-ai/dsh-experimental-session-search` 后重启；自行管理 profile 的 SDK 嵌入方同样处理。
3. 不应提供搜索的 profile 保持不选中该 bundle；工具会缺席，而不是由 base 层静默挂载。
4. 确认 bundle 启用时 Agent 工具列表只出现一次 `session_search`，关闭时不出现。
