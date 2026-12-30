---
description: "自研插件包的只读 doctor 诊断：doctor agent 工具与 /doctor 命令共用同一份结构化健康报告。"
kind: "package-reference"
---

# @deepseek-ai/dsh-doctor

[English](README.md) | 中文

## 概述

`dsh-doctor` 检查自研插件包的健康，并通过 agent 可调用的 `doctor` 工具与用户可输入的 `/doctor` 命令暴露同一只读核心。报告涵盖每个 bundle 的安装、选中与实时启用状态，每个已注册通用贡献的状态或失败摘要，依赖阻止或缺失项，以及遗留的旧版 `dafeiyu.capabilities` 键。它不写配置、不修复插件、不重建贡献，也不返回凭据或配置值。FWK core bundle 挂载它；关闭该 bundle 时两个入口一起撤下，重新启用时一起恢复。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

FWK core bundle 在 `dafeiyu` 组织者之后插入 `doctor` 行。它需要 `ctx.dafeiyu` 与 `ctx.tools`；组合提供 `ctx.pluginManager` 时读取它，存在 `ctx.commands` 时注册 `/doctor`。

agent 侧调用无参数的 `doctor` 工具：

```text
doctor()
```

用户侧输入：

```text
/doctor
```

两个入口返回同一份报告。工具的规范值是结构化报告，渲染文本是格式化后的报告；`/doctor` 返回同一段格式化文本，健康时 `kind: 'success'`，存在任何问题时 `kind: 'error'`。健康时文本以 `Doctor: healthy — no issues found.` 开头，列出每个 bundle 的 `installed`、`selected`、`enabled` 与 `availability` 事实、每个已注册贡献的状态与失败摘要，以及每个问题的严重程度、代码、主题与说明。

健康输出示例：

```text
Doctor: healthy — no issues found.

Bundles (8):
  [ok] @deepseek-ai/dsh-uitstalie-fwk-core: installed=yes, selected=yes, enabled=yes, availability=profile
  ...

Contributions (5):
  [active] doctor
  ...

Issues: none.
```

有问题的头部给出问题数量，每个问题写明代码与主题，例如 `[error] contribution-failed (broken): Contribution "broken" failed: ...`、`[warning] bundle-disabled (name): ...`、`[error] bundle-dependency-blocked (name): ...` 或 `[warning] legacy-capability-config (dafeiyu.capabilities.memory): ...`。

共享报告结构如下：

```text
{
  healthy: boolean
  bundles: [{ name, installed: 'yes' | 'no' | 'unknown', selected: 'yes' | 'no' | 'unknown',
              enabled: 'yes' | 'no' | 'unknown', availability, healthy, error? }]
  contributions: [{ id, state: 'starting' | 'active' | 'failed' | 'stopped', failure? }]
  issues: [{ severity: 'error' | 'warning' | 'info', code, subject, message }]
}
```

bundle 按名称排序，贡献按 id 排序，问题按严重程度、代码、主题与说明排序。只有当 `issues` 为空时 `healthy` 才为 true。检查的 bundle 是八个自研 bundle 包：FWK core、home-backup、memory、models、personality、token-calculator、workspace 与 writing-lint。

旧配置：仍包含 `dafeiyu.capabilities.<id>.enabled` 的 profile 可以正常启动。组织者忽略并报告这些键；doctor 按每个键名列出 `legacy-capability-config`，从不返回键下的值。请从 profile 删除 `dafeiyu.capabilities`，改用 Plugins 页或各插件自己的设置。

<a id="understand-the-implementation"></a>
## 理解实现

`src/core.ts` 持有 `collectDoctorReport(ctx)` 与 `formatDoctorReport(report)`。它读取 `ctx.dafeiyu.status()`、`ctx.dafeiyu.legacyConfig()`，并在挂载时读取 `ctx.pluginManager.listBundles({ names })` 与 `ctx.pluginManager.listPlugins()`。缺失的 plugin manager 或不可读的插件清单会成为明确的问题，而不是猜测为健康。未选中的 bundle 报 `bundle-disabled`；没有记录的报 `bundle-missing`；`bundle-requires` 管理错误报 `bundle-dependency-blocked`；选中 bundle 的行没有存活条目、被禁用、失败或非 active 时各有对应问题代码。贡献的 `failed`、`starting` 与 `stopped` 状态会附带摘要。

`src/tool.ts` 定义参数为空、输出 schema 为报告 JSON 的 `doctor` 工具；`src/command.ts` 定义 `/doctor`；`src/index.ts` 通过一条带 `minRole: 'agent'` 的通用贡献 `ctx.dafeiyu.register({ id: 'doctor', create })` 注册工具，并在 `ctx.commands` 存在时注册命令。两个处理器都调用 `collectDoctorReport(ctx)`，没有第二套检查逻辑。工具注册走组织者的宿主工具面，因此预设的 `tool-face` 可以像隐藏其他宿主工具一样隐藏 `doctor`。

核心不调用任何修改型 plugin manager 方法、不触发贡献重建、不写文件系统。它不依赖被检查的功能插件是否启用：只需要组织者、plugin manager（可选）以及承载它的工具/命令服务。

<a id="model-experience"></a>
## 模型体验

### `doctor` 工具

#### 模型看到什么

工具声明 `doctor`，参数为空对象，描述说明它是自研插件包的只读健康诊断。一次调用返回格式化报告文本，规范值为结构化报告。

#### Token 影响

工具声明为宿主工具面暴露的 `agent` 及以上角色增加固定 schema；默认预设可见。一次调用返回紧凑的报告文本；不添加提示词段。

#### KV Cache 影响

工具 schema 稳定，参与工具前缀。调用结果只在调用后出现在会话中。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- **bundle 列表固定** — 核心知道八个随源码发布的自研 bundle 包名；新增自研 bundle 必须加入 `SELF_DEVELOPED_BUNDLES`。
- **实时启用状态依赖 plugin manager** — 没有 `pluginManager` 时 bundle 状态报 `unknown` 并给出明确问题，不进行推断。
- **不自动修复** — 诊断只报告；由用户或 agent 清理陈旧配置或修复被停用、失败的插件。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文：点击展开</summary>

诊断核心刻意只读且不感知具体功能。它读取组织者快照与 plugin manager 事实；新增自研 bundle 时扩展 `SELF_DEVELOPED_BUNDLES`。

</details>
