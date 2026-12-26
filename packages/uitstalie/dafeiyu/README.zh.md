---
description: "宿主侧贡献组织者：通用贡献注册表、按 agent 接线、完成回合分发、失败隔离、重载清理与只读健康快照。"
kind: "package-reference"
---

# @deepseek-ai/dsh-dafeiyu

[English](README.md) | 中文

## 概述

`dafeiyu` 是插件通用贡献的宿主侧组织者。它持有贡献注册表、宿主工具注册、按 agent 的提示词接线、完成回合分发、失败隔离、重载清理、卸载，以及只读的 `status()` 与 `legacyConfig()` 查询。它没有用户面能力门、没有能力列表元数据、没有启用开关，也没有任何具体功能规则：每个提供方按自己的插件配置与生命周期决定何时注册或撤销贡献。

它提供 `ctx.dafeiyu`，本身没有模型面。FWK core bundle 在提供方行之前挂载它；提供方声明 `inject: ['dafeiyu']`。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

组织者行不接受任何配置字段：

```yaml
- id: dafeiyu
  name: '@deepseek-ai/dsh-dafeiyu'
```

提供方注册一个通用贡献，并拿到撤销用的 disposer：

```text
const off = ctx.dafeiyu.register({
  id: 'example',
  async create(runtime) {
    return {
      scope: 'all',
      tools: () => exampleTools(runtime.ctx),
      promptSections: () => [EXAMPLE_PROMPT_SECTION],
      promptVariables: () => [{ name: 'example_role', provider: () => 'helper' }],
      onAgentCreated: agent => wireExample(agent),
      onTurnEnd: input => observeTurn(input),
      dispose: () => releaseExampleResources(),
    }
  },
})
```

`register()` 对空 id、重复 id 或缺少 `create` 函数按贡献 id 报错。`create()` 立即执行，可以返回贡献、promise 或 `undefined`；返回 `undefined` 时注册仍存在但状态为 `stopped`。调用返回的 disposer 会移除注册并释放该贡献的工具、提示词段、提示词变量与已接纳的钩子。提供方在自己的插件行启用并加载时注册，在卸载或自己的配置关闭该功能时注销。组织者层没有第二个开关，也没有可翻转的配置字段。

组织者通过可选的 `systemPrompt` 注入注册宿主层中立的 `name` 提示词变量（`an AI agent`），使引用 `{{name}}` 的模板在可选 personality 能力停用、卸载或重载期间仍可组装；该注册随组织者一起移除。没有 `systemPrompt` 的组合仍可启动并通过单测。贡献可以在 `promptVariables(agent)` 中按 agent 添加变量，这些变量注册在 `agent.ctx.systemPrompt` 上，在贡献接线期间覆盖该宿主默认值。

`status()` 按注册顺序为每个已注册贡献返回一条 `ContributionStatus`：`id`、`state`（`starting`、`active`、`failed` 或 `stopped`）、可选的一行 `failure` 摘要与可选的 `lastTurnAt` 时间戳。`status()` 是同步快照，不读磁盘，也不重新执行 `create()`。`legacyConfig()` 返回当前行配置上遗留的已移除 `dafeiyu.capabilities` 键名的排序点分路径；只返回键名，从不返回配置值。

行 schema 不声明任何字段。包含 `dafeiyu.capabilities.<id>.enabled` 的旧 profile 仍可启动：组织者忽略陈旧键，在启动日志中告警一次并列出键名，同时通过 `legacyConfig()` 提供给 doctor 诊断。陈旧键不再门控任何功能。从 profile 删除 `dafeiyu.capabilities`，改用 Plugins 页或插件自己的设置页启用或停用各功能。

<a id="understand-the-implementation"></a>
## 理解实现

`src/index.ts` 导出 `Dafeiyu` 服务，`src/api.ts` 是其实现，`src/types.ts` 保存提供方、贡献、运行时、回合、状态与配置类型。

每个注册保留提供方、`AbortController`、就绪 promise、当前贡献、状态与失败摘要、最近回合时间戳、宿主工具 disposer，以及每个已接线 agent 的一组 agent 级 disposer。`register()` 一被调用就启动 `create()`。promise 未结算时记录为 `starting`；成功就发布为 `active`；reject 或接线、工具注册、回合钩子失败会记录一行失败摘要并标为 `failed`，不影响其他贡献。注册不会自动重试。

工具注册在宿主工具注册表上而不是单个 agent 上，因此预设的 `tool-face` 可以隐藏它们；预设无法隐藏注册在自己 agent 作用域上的工具。替换宿主工具定义前会等待运行中的 agent 空闲；工具服务尚未就绪时会等到服务出现再发布。`root` 作用域的贡献会在子 agent 上拒绝其宿主工具。提示词段经 `agent.ctx.systemPrompt.section` 注册，提示词变量经 `agent.ctx.systemPrompt.variable` 注册；所有 disposer 都会保留，最后调用 `onAgentCreated`，接线失败会先回滚该 agent 的变量与段，再只把该贡献标为失败，不触及其他贡献。

在每个 `turn/end` 事件（包括中止与出错的回合），组织者解析存活 agent、应用作用域过滤，并在会话内串行调用各贡献的 `onTurnEnd`；不同会话并行分发。钩子失败会被隔离并记为对应贡献的失败。只处理成功回合的提供方自行检查 `input.event.data.reason.kind`。

每次激活都有自己的 generation、中止控制器与就绪 resolver。被取代的 `create()` 结果只销毁自己创建的资源：不能覆盖更新的激活，也不能把它标为失败。激活还会接线尚未接线的存活 agent：空闲 agent 立即获得新的变量、提示词段与钩子，忙碌 agent 在回合结束后切换；已经携带该注册的 agent 留给显式重新接线路径。`app-boot/config-reload` 同步停止每个注册，并按注册串行执行先退役再重建，等待异步 `dispose()` 完成后才重新创建，并重新接线此前已接线的 agent；忙碌的 agent 在回合结束后再重新接线。服务卸载与注册撤销会中止接纳、等待已接纳的回合钩子、等待贡献 disposer，然后撤销宿主工具与 agent 级注册。

这里没有 `remote.dafeiyu` 命名空间，也没有浏览器状态列表。`doctor` 包通过 `ctx.dafeiyu.status()` 与 `ctx.dafeiyu.legacyConfig()` 读取健康信息。

<a id="model-experience"></a>
## 模型体验

### 无模型面

#### 模型看到什么

没有直接内容。组织者不注册任何工具、提示词段、上下文源或会话消息；只有提供方通过 `tools`、`promptSections` 或 `promptVariables` 提供时才会出现，其文本、取值与 schema 归提供方所有。唯一内建变量是中立 `name` 兜底（`an AI agent`），只在引用 `{{name}}` 的段没有覆盖性贡献时被插值。

#### Token 影响

没有直接的 token 影响。已接线的贡献只增加其提供方声明的内容；组织者不添加自己的包装文本、schema 或消息。

#### KV Cache 影响

自身没有影响。提供稳定提示词段或工具 schema 的提供方决定前缀行为，组织者从不改写已有贡献。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- **同名注册会让后一个贡献失败** — 两个贡献注册同名工具或提示词段时不作仲裁；后注册的失败并标为 `failed`，先注册的保留。
- **根作用域变量不进入子作用域** — `root` 作用域贡献的 `promptVariables` 对子 agent 不可见；子 agent 保留宿主 `name` 兜底或自己的作用域值。
- **异步销毁会推迟下一次创建** — `Contribution.dispose` 可以返回 promise，重载时组织者会等它完成后再创建替代贡献；永不结算的释放会拖住重载，提供方应自行给清理设界。
- **停止的注册仍在列表中** — `create()` 返回 `undefined` 或重载正在排空注册时状态为 `stopped`；提供方必须调用 disposer 才能移除记录。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

组织者刻意不感知具体功能：功能名称、配置键、插件行与启用规则都属于提供方包。检测已移除的 `capabilities` 配置只是为了报告陈旧键名，不解释其下任何值。

</details>
