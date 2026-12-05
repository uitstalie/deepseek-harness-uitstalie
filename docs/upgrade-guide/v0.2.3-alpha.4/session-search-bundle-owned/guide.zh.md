---
kind: upgrade-guide
description: "`session_search` 归可选的 session-search bundle 所有；web、headless 与 Desktop profile 默认选中它。"
---

# 会话搜索归属其 bundle

[English](guide.md) | 中文

## 变更

`dsh-base` 原先挂载 `tool-session-query` 并在首次搜索时打开会话查询存储，于是每个由 base 派生的组合都提供 `session_search`，与是否选中可选的 session-search bundle 无关。选中该 bundle 会再挂一份，启用时会因工具重名失败。

base 层不再声明该工具与存储配置；这两行归可选的 session-search bundle 所有。其隔离的会话查询服务把派生索引放在 DSH home 下的 `storages/session-search.sqlite`；首次构建在后台运行，不绑定任何工具的取消信号，因此两个搜索工具在完成前返回进度与索引路径；之后的启动复用索引。随包发布的 `acp`、`web` 与 `headless` profile 模板现在默认选中该 bundle，所以这些名字的新 profile 仍然自带 `session_search`。`sdk` 与自定义 profile 不默认选中：嵌入式 SDK 的存储目录归宿主所有，在宿主没选的路径里建 sqlite 属于越界，需要时由嵌入方显式启用。没有该 bundle 的 profile 不提供 `session_search` 工具；关闭 bundle 会移除该工具。 <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 索引落盘与后台建库 -->

仍保持上一版精确默认 bundle 列表的 `web`、`headless` 或 Desktop 应用的 `desktop` profile，下次启动时迁移到当前默认；被用户改过的列表保持不变。迁移会记录在 profile 里，所以之后再把该 bundle 关掉会保持关闭，不会在下一次启动时又被迁移回来。`allow` 列表点名该 bundle 拥有的工具的 preset，在 bundle 关闭时会拒绝挂载并点名该工具与应启用的 bundle，而不是把它从工具面里静默丢掉。

## 迁移

1. 升级后启动 `dsh`；仍使用安装方默认列表的 `web` 与 `headless` profile 会自动获得 session-search bundle。
2. 升级后启动 Desktop 应用；它的 `desktop` profile 按同样条件迁移——目录由应用创建，但该 profile 的默认 bundle 列表归安装方所有。
3. 需要会话历史搜索的 `sdk` 或自定义 profile，在插件管理器或 profile 的 bundle 列表中启用 `@deepseek-ai/dsh-experimental-session-search` 后重启；自行管理 profile 的 SDK 嵌入方同样处理。
4. 不应提供搜索的 profile 保持不选中该 bundle；工具会缺席，而不是由 base 层静默挂载。若某个 preset 的 `allow` 点名只有该 bundle 提供的工具，它会拒绝挂载并点名缺失的工具，因此关闭 bundle 不会留下不完整的工具面。
5. 确认 bundle 启用时 Agent 工具列表只出现一次 `session_search`，关闭时不出现。
6. 启用后的首次启动在后台构建索引；此间搜索返回进度，完成后再试。 <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 首次建库的迁移步骤 -->
