---
description: "自研插件 bundle 的只读宿主 doctor 诊断，通过 /doctor 命令提供。"
kind: "package-reference"
---

# @deepseek-ai/dsh-doctor

[English](README.md) | 中文

## 概述

`dsh-doctor` 检查自研插件 bundle 的健康状态，并通过人类可用的只读 `/doctor` 宿主命令提供一个共享核心。它不是模型工具，也不承载规则。报告覆盖每个 bundle 的安装、选择与实时启用状态，每个已注册通用贡献及其状态或失败摘要，依赖阻塞或缺失条目，以及陈旧的 `dafeiyu.capabilities` 遗留键。它从不写配置、修复插件、重建贡献，也不返回凭据或配置值。FWK core bundle 挂载它；停用该 bundle 会撤下命令，启用时恢复。

## 目录

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## 使用本包

FWK core bundle 在 `dafeiyu` 组织者之后插入 `doctor` 行。它需要 `ctx.dafeiyu`；在已组合时读取 `ctx.pluginManager`，并在存在 `ctx.commands` 时注册 `/doctor`。

输入：

```text
/doctor
```

命令返回结构化报告格式化后的文本；健康时 `kind: 'success'`，存在问题时 `kind: 'error'`。无问题时以 `Doctor: healthy — no issues found.` 开头，列出每个 bundle 的 `installed`、`selected`、`enabled` 与 `availability` 事实，每个已注册贡献的状态与失败摘要，以及每个问题的严重级别、代码、主题与消息。

共享报告结构：

```text
{
  healthy: boolean
  bundles: [{ name, installed: 'yes' | 'no' | 'unknown', selected: 'yes' | 'no' | 'unknown',
              enabled: 'yes' | 'no' | 'unknown', availability, healthy, error? }]
  contributions: [{ id, state: 'starting' | 'active' | 'failed' | 'stopped', failure? }]
  issues: [{ severity: 'error' | 'warning' | 'info', code, subject, message }]
}
```

bundle 按名称排序，贡献按 id 排序，问题按严重级别、代码、主题与消息排序。仅当 `issues` 为空时 `healthy` 为 true。受检 bundle 是八个自研 bundle 包：FWK core、home-backup、memory、models、personality、token-calculator、workspace 与 writing-lint。

遗留配置：仍包含 `dafeiyu.capabilities.<id>.enabled` 的 profile 正常启动。组织者忽略并报告这些键；doctor 按键名把每个键列为 `legacy-capability-config`。键下的值从不返回。请从 profile 移除 `dafeiyu.capabilities`，改用 Plugins 页或各插件自身设置。

## 理解实现

`src/core.ts` 拥有 `collectDoctorReport(ctx)` 与 `formatDoctorReport(report)`。它读取 `ctx.dafeiyu.status()`、`ctx.dafeiyu.legacyConfig()`，以及已挂载时的 `ctx.pluginManager.listBundles({ names })` 与 `ctx.pluginManager.listPlugins()`。缺失 plugin manager 或不可读的插件清单会成为明确问题，绝不猜测为健康。未选择的 bundle 是 `bundle-disabled`；没有报告的记录是 `bundle-missing`；`bundle-requires` 管理错误是 `bundle-dependency-blocked`；已选择 bundle 行没有活动条目、被停用、失败或未激活时各有自己的问题代码。贡献的 `failed`、`starting` 与 `stopped` 状态连同摘要报告。

`src/command.ts` 定义 `/doctor`；`src/index.ts` 在存在 `ctx.commands` 时注册命令。没有模型工具注册，也没有工具 schema。核心不调用任何变更 plugin manager 的方法、不重建贡献、不写文件系统。

## 模型体验

None, as the package registers no tool, prompt section, context source, or session message; the human command result stays outside model requests.

#### KV Cache 影响

无。本包不增加提示词或工具面。

## 已知限制与延后工作

- **bundle 列表固定** — 核心知道八个已发布的自研 bundle 包名；新增自研 bundle 须加入 `SELF_DEVELOPED_BUNDLES`。
- **实时启用状态需要 plugin manager** — 没有 `pluginManager` 时 bundle 状态报告 `unknown` 并带明确问题，而不是推断。
- **不自动修复** — 诊断只报告；由用户移除陈旧配置或修复被停用或失败的插件。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文（点击展开）</summary>

诊断核心刻意保持只读且与具体功能无关。它读取组织者快照与 plugin-manager 事实；新增自研 bundle 时扩展 `SELF_DEVELOPED_BUNDLES`。

</details>
