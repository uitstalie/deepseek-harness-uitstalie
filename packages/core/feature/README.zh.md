---
description: "分支特性开关：feature.ts 用构建期层与运行时层登记每一项附加行为，feature 服务为消费方的 gate 提供 isEnabled()/isDisabled()。"
kind: "package-reference"
---

# @deepseek-ai/dsh-feature

[English](README.md) | 中文

## 概述

`feature` 拥有分支当前有效的特性开关。`src/feature.ts` 是唯一定义点：每个名字带构建期层、运行时默认值与 settings 键。服务把运行时层发布为 `ctx.feature.<name>.isEnabled()` / `.isDisabled()`。本发行版每个运行时默认值都是 `true`，而 `FeatureService.Config` 从定义点读这些默认值，所以默认值只有一处可改。不组合 `feature` 条目读到全关；把某项置 `false` 即回到 upstream。只定义有真实消费方的开关：`softToolPolicy` gate 文件工具的软策略桥接，`agentInstructions` gate 已注册的 agent 上下文来源以及发布给 plus 加载器的原生基线 API，`toolPairRepair` gate provider 调用前的请求内工具配对修复，`compactionUnload` gate 关闭轮次的工具结果卸载步骤，`compactionWholeTurnUnload` gate 整轮卸载层并要求同时启用 `compactionUnload` 与 `workspaceDecisionSeam`，`signalDiscipline` gate harness 自有的 hard-boundary 与 signal-discipline 提示段，`workspaceRole` gate 持久 Workspace 角色驱动的 Agent 角色、commander 默认预设、持久角色读写与客户端投影，`subagentPresetDefault` 控制委派子 agent 工具中未配置的独立 spawn 子级默认使用 `subagent-slim` 还是继承父预设，`headlessPolicy` gate headless 的 `--policy` 开关与配置字段，`alwaysVisibleTools` 控制每个预设工具面是否把 `ALWAYS_VISIBLE` 基线追加到其 allow 列表，`workspaceDecisionSeam` gate 委派 Agent 与关闭轮次卸载查询的决策账本接缝，`workspaceDispatchRelations` gate 跨 Workspace 会话读取的派发关系授权，`workspaceStorageMirror` gate per-domain 存储镜像接缝，`providerDeveloperInstructions` gate 在不支持工具更新的路由上保留非工具 developer 指令，`systemReminderFence` gate 对运行时上下文贡献文本中 system-reminder 定界符的转义。服务在加载期拒绝未知开关名并列出接受的开关名；启用的特性如果缺少其依赖，也会在加载期被拒绝，错误会点名相关 settings 键以及是启用依赖还是关闭该特性。

消费方在 gate 时解析服务（`featureEnabled(ctx, name)`），因此在 settings 里编辑 feature 条目后无需重启消费方即可生效；服务不存在按关闭处理，构建期层优先。

## 目录

- [使用本包](#use-this-package)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

在 bundle 层挂载服务，并把分支附加行为 gate 在它上面：

```ts
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-feature'

declare const ctx: Context

if (ctx.feature.isEnabled('softToolPolicy')) {
  // branch-only work
}
```

必须整体跳过注册的消费方在 `apply` 里提前返回；工具内部的调用点按调用 gate。构建期层是 `FEATURES[name].built`：不含该特性的构建不带它的代码，`isEnabled()` 不论 settings 如何都是 `false`。

原生包从 `@deepseek-ai/dsh-feature/constant` 读取共享的分支常量：提示段序、段名、默认主体名、始终可见工具基线、可选 bundle 行、默认预设与卸载默认值、Workspace 与 Agent 角色字面量，以及分支服务名（特性开关、基线 agent 指令 API、`.dsh` 存储、系统环境、决策账本与派发关系）。该模块是纯 TypeScript，不导入任何 Node 或 Cordis 运行期模块，构建期与客户端消费方因此共用同一份定义。

<a id="known-limitations-and-deferred-work"></a>

## 已知限制与后续工作

无。

<a id="dev-note"></a>

### 开发备注

<details>
<summary>维护者工作上下文：点击展开</summary>

无。

</details>
