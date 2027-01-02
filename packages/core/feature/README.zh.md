---
description: "分支特性开关：feature.ts 用构建期层与运行时层登记每一项附加行为，feature 服务为消费方的 gate 提供 isEnabled()/isDisabled()。"
kind: "package-reference"
---

# @deepseek-ai/dsh-feature

[English](README.md) | 中文

## 概述

通过 `feature` 可以在设置中单独启用或关闭分支特性。本发行版的每个[已定义开关](src/feature.ts)都默认为 `true`。省略 `feature` 条目会关闭所有开关。遇到未知开关时，服务无法加载，错误消息会列出可用的开关名。

每次调用都检查 `ctx.feature` 的消费方无需重启即可应用设置变更。运行时设置无法启用构建时排除的特性。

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

原生包从 `@deepseek-ai/dsh-feature/constant` 读取共享的分支常量：提示段序、段名、默认主体名、始终可见工具基线、可选 bundle 行、默认预设、Workspace 与 Agent 角色字面量，以及分支服务名（`feature` 与 `systemEnvironment`）。该模块是纯 TypeScript，不导入任何 Node 或 Cordis 运行期模块，构建期与客户端消费方因此共用同一份定义。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

无。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文：点击展开</summary>

无。

</details>
