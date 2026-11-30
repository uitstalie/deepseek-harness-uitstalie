---
kind: upgrade-guide
description: "Agent 角色改由 preset 的四值 role 决定；三值 agent.options.role 在本版本内保留为回退。"
---

# Agent 角色改由 preset 决定

[English](guide.md) | 中文

## 变更

preset 所代表的档位此前是隐含的：Agent 的角色来自 `agent.options.role` 的三个值 `super`、`agent`、`subagent`，preset 本身不声明角色。`@deepseek-ai/dsh-agent-preset` 声明现在接受四值 `role`——`super`、`actor`、`reviewer`、`subagent-slim`——注册表按 Agent 组合的 preset 判定其角色。

[`PresetDefinition.role`](../../../../packages/preset/agent-preset-registry/src/definition.ts) 会出现在名册与 `resolve()` 中。[`presetRoleOf(agent)`](../../../../packages/preset/agent-preset-registry/src/index.ts) 返回声明的角色。未声明 `role` 的定义在本版本内回退到退役的三值词表：`super` 保持 `super`，`agent` 映射为 `actor`，`subagent` 映射为 `subagent-slim`；未绑定 preset 的子级按持久血缘解析为 `subagent-slim`。`AgentRole`、`agentRoleOf`、`minRole` 与 `ROLE_RANK` 本版本保持不变，下个版本退役。

受影响：维护 preset 的 profile 补丁与 preset 文件、读取 `agent.role` 或 `AgentRoles` 的插件，以及用工作区记录的 `role` 供给 Agent 角色的部署。

## 迁移

1. 在 `$DSH_HOME/profiles/<profile>/cordis.patch.yml` 或 bundle 提供的 preset 文件中，为你维护的每个 preset 声明补上 `role:`。取值必须是 `super`、`actor`、`reviewer` 或 `subagent-slim`；未知值会以 `agent-preset/invalid` 拒绝该声明。
2. 原先依赖 `agent.options.role` 的声明改用 preset 的 `role`；只有调用方仍需要兼容回退时才保留 `agent.options.role`。
3. 代码中改读 [`ctx.agentPresets.presetRoleOf(agent)`](../../../../packages/preset/agent-preset-registry/README.zh.md)，不再读 `agent.options.role`。`ctx.agents.roleOf(agent)` 在本版本内继续返回三值答案。
4. 确认修改后的 preset 出现在 preset 名册中并带有其角色，且由它组合的 Agent 报告该角色；未声明 `role` 的 preset 仍按上文回退。
