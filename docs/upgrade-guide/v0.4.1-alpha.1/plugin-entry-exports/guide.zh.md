---
kind: upgrade-guide
description: "插件须从 agent 的 preset 子路径导入 currentPresetId，并停止从 refresh 插件入口导入内部实现。"
---

# 更新预设与 refresh 的导入方式

[English](guide.md) | 中文

## 变更

`@deepseek-ai/dsh-agent` 入口不再导出 `currentPresetId`，读取函数改由 `@deepseek-ai/dsh-agent/preset` 导出。`@deepseek-ai/dsh-refresh` 入口不再导出 `lintDocument`、`REFRESH_DESCRIPTION` 和 `PROJECT_OVERVIEW_*` 常量。`refresh` 工具和 `project_overview` 校验项的名称与行为不变。

## 迁移

1. 将读取函数的导入改为 `import { currentPresetId } from '@deepseek-ai/dsh-agent/preset'`，其余 agent 导入保持不变。
2. 移除对 refresh 内部实现的导入。检查工作区文档时，向 `refresh` 传入 `item: project_overview`。注册自定义校验项时使用 `ctx.refresh.register`。
3. 构建插件，在空白会话中切换预设，确认读取函数返回新的预设 ID。向 `refresh` 传入 `list: true`，确认列表中有 `project_overview`。
