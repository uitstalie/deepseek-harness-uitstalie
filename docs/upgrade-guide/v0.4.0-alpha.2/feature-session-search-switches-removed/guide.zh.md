---
kind: upgrade-guide
description: "移除 feature.sessionIndexStatus 与 feature.sessionSearchDefaultBundle 两个 settings 键；profile 模板与 SQLite 引擎行拥有对应决定。"
---

# 移除两个会话搜索特性开关

[English](guide.md) | 中文

## 变更

`feature.sessionIndexStatus` 与 `feature.sessionSearchDefaultBundle` 已从 `feature` 条目中移除。索引开关从未控制随附的 `session-search-sqlite` 预热，只会隐藏可选 `session-query-sqlite` 索引的真实状态。模板开关只改变插件管理器的 `selectedByDefault` 显示字段，从未改变新 profile 实际选中的组合包。

`PROFILE_TEMPLATES` 中的字面量列表是随附 profile 默认选中哪些组合包的唯一所有者。`session-search-sqlite.warmup` 拥有后台预热，`session-query-sqlite.openAt` 与 `indexAt` 拥有该引擎的打开与后台建库。`FeatureService` 现在会在加载期拒绝未知开关名，因此仍设置任一已移除键的 profile 或 settings 文件会在加载时失败并点名未知开关。

## 迁移

1. 从 profile 补丁与已保存 settings 的 `feature` 条目中移除 `sessionIndexStatus` 与 `sessionSearchDefaultBundle`。
2. 要改变后台索引行为，请编辑引擎行（`session-search-sqlite` 的 `warmup`，或 `session-query-sqlite` 的 `openAt` 与 `indexAt`）或 profile 的组合包列表；要改变新随附 profile 的默认选择，请使用包含或省略该组合包的模板。
3. 启动 profile，确认加载不再报告 `feature: unknown switch`；在 profile 的插件列表或引擎状态中确认预期的组合包选择与预热行为。
