---
description: "Client UI 领域使用的工作区导航服务类型"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-navigation

[English](README.md) | 中文

## 概述

`ctx.uiWorkspace` 的服务定义：打开工作区与会话、新建与 fork、归档与置顶，以及驱动 Host 目录选择的 Client UI 能力。[ui-workspace](../ui-workspace/README.zh.md) 实现该服务并由 Web 客户端挂载；[ui-sidebar](../ui-sidebar/README.zh.md) 等使用方通过 `ctx.get('uiWorkspace')` 读取。本包只包含类型：两个面的 `apply` 都不注册任何内容。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

插件包把本包列入 `devDependencies`，只用 `import type` 从 `@deepseek-ai/dsh-client-navigation/client` 导入。导入其中任一类型同时声明 Cordis `Context` 的 `uiWorkspace` 成员，因此 `ctx.get('uiWorkspace')` 与 `ctx.uiWorkspace` 直接带上服务类型，无需 cast：

| 类型 | 用途 |
|---|---|
| `UiWorkspace` | 完整服务：`openSession`、`openWorkspace`、`connectWorkspace`、`startSession`、`forkSession`、归档与置顶操作、`pickDirectory`、`listDirectory`、`createDirectory` 以及 `whenAccess`。提供方按结构实现，使用方通过 Context 成员调用 |
| `StartSessionOptions` | `startSession`、`openWorkspace` 或 `connectWorkspace` 为所开会话施加的内容准备与 Agent 预设 |

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本包只发布声明。`src/client/types.ts` 声明两个类型并扩充 Cordis `Context`；Client 面重新导出该模块，两个面的 `apply` 都不注册任何内容，因此本包声明了 `packages/client/` 下每个包所需的 `dsh.client` 行，却不携带任何行为。提供方声明 `inject: ['uiWorkspace', ...]`，因此 Cordis 会一直挂起侧边栏及其他使用方，直到 `ui-workspace` 提供该服务。

引入本包是为了让提供方与其使用方共享同一份服务类型，同时不必在两者之间建立 TypeScript 项目引用：`ui-workspace` 引用了 `ui-sidebar` 声明相关 slot 的包，因此 `ui-sidebar` 反向引用 `ui-workspace` 会构成循环项目图（`TS6202`）。两侧改为引用本包。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [ui-workspace](../ui-workspace/README.zh.md) —— 服务实现、其会话与工作区界面，以及目录流程。
- [ui-sidebar](../ui-sidebar/README.zh.md) —— 新建会话操作调用 `startSession` 的外壳。
- [Web Client 架构](../../../docs/subsystems/web-client.zh.md) —— UI 适配层在 Client 分层中的位置。

-----

<a id="model-experience"></a>
## 模型体验

无，本包声明 Client 服务类型，不注册任何面向模型的内容。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 只想使用单个成员的使用方仍需编译提供方的完整服务类型，包括其工作区、会话与目录类型。
- `StartSessionOptions` 继承 [ui-conversation](../ui-conversation/README.zh.md) 的 `DraftInitializationOptions`，因此本包不能被 `ui-conversation` 引用；该包通过自己的本地类型别名读取 `ctx.uiWorkspace`。
- 类型模块必须留在 `src/client/` 下：Typert 会把声明 `dsh.client` 且导出 `./client` 的包登记为两个面，若 Host 入口能到达 Client 类型模块，该模块就会进入 Host 程序。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
