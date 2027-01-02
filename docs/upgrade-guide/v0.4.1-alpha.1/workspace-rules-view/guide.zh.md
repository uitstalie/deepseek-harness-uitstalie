---
kind: upgrade-guide
description: "FWK core 移除分支 .dsh 存储、workspace_index 工具与额外指令层，同时保留原生 AGENTS.md 注入和 refresh。"
---

# FWK core 移除分支工作区层

[English](guide.md) | 中文

## 变更

FWK core 不再挂载 `store-atom`、`tool-dsh-store` 或 `agent-instructions-plus`。`ctx.dshStore` 服务、`manage_rules`、`manage_skills` 与 `workspace_index` 工具均不可用，FWK 也不再把 `.dsh/rules` 追加到请求。前一轮移除的 `ui-tool-dsh-store` 插件行、`fwkCore.dsh` 插槽以及 `remote.dshStore.listRules` / `remote.dshStore.readRule` 方法同样不可用。原生 `AGENTS.md` 注入仍由 [`dsh-agent-instructions`](../../../../packages/context/agent-instructions/README.zh.md) 提供，`refresh` 仍可用于只读文档校验，`ctx.systemEnvironment` 是分支获取宿主事实的统一来源。

## 迁移

1. 从自定义 profile、补丁与客户端中移除三个退役行、前一轮的 `ui-tool-dsh-store` 插件行、`fwkCore.dsh` 插槽注册以及 `remote.dshStore.listRules` / `remote.dshStore.readRule` 调用。删除对 `feature.agentInstructions`、旧 `ctx.agentInstructionsApi` 和 `ctx.agentContextSources` 的自定义引用，并移除对 `ctx.dshStore`、`manage_rules`、`manage_skills` 和 `workspace_index` 的导入或调用。
2. 将工作区指引保留为普通的 `AGENTS.md` 与 `.dsh/workspace/` 文档。用普通文件工具编辑它们，再用 `item: project_overview` 调用 `refresh` 校验当前文件；不要重新建立 `.dsh/rules` 注入。
3. 保留原生 `dsh-agent-instructions` 行，以自动加载 `AGENTS.md`。需要平台、路径、环境、home 目录或本地用户名事实的分支消费者改为注入 `ctx.systemEnvironment`；`refresh_global` 使用该用户名把候选绑定到本地用户。
4. 启动更新后的 profile，确认 `refresh list` 可用、`project_overview` 能校验工作区文档，并确认没有注册 `manage_rules`、`manage_skills` 或 `workspace_index` 工具。
