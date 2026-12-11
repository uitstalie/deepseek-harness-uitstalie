---
description: "分支特性开关：feature.ts 用构建期层与运行时层登记每一项附加行为，feature 服务为消费方的 gate 提供 isEnabled()/isDisabled()。"
kind: "package-reference"
---

# @deepseek-ai/dsh-feature

[English](README.md) | 中文

## 概述

`feature` 拥有分支的特性开关。`src/feature.ts` 是唯一定义点：每个名字带构建期层、运行时默认值与 settings 键。服务把运行时层发布为 `ctx.feature.<name>.isEnabled()` / `.isDisabled()`。本发行版每个运行时默认值都是 `true`，而 `FeatureService.Config` 从定义点读这些默认值，所以默认值只有一处可改。不组合 `feature` 条目读到全关；把某项置 `false` 即回到 upstream。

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
import { featureEnabled } from '@deepseek-ai/dsh-feature'

declare const ctx: Context

if (featureEnabled(ctx, 'softToolPolicy')) {
  // branch-only work
}
```

必须整体跳过注册的消费方在 `apply` 里提前返回；工具内部的调用点按调用 gate。构建期层是 `FEATURES[name].built`：不含该特性的构建不带它的代码，`isEnabled()` 不论 settings 如何都是 `false`。

<a id="known-limitations-and-deferred-work"></a>

## 已知限制与后续工作

- `workspaceSlots` 是客户端侧特性；宿主服务无法 gate 客户端插件，所以该开关已定义但尚未接线。
- `writableRoots`、`sandboxSoftPolicy`、`bashGuards` 在当前树里没有分支本地代码；开关留给将来落在它们后面的附加行为。

<a id="dev-note"></a>

### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
