---
description: "读取已结算 shell 结果写入其持久化呈现元数据的终端字段，使 Host 渲染器与 Client 卡片呈现同一个退出状态与输出主体。"
kind: "package-library"
---

# @deepseek-ai/dsh-shell-result-meta

[English](README.md) | 中文

## 概述

用 `shellResultMeta(meta)` 读取已结算 shell 结果记录的输出主体与进程状态，而不是从面向模型的文本里重新推导。[`dsh-tool-bash`](../../shell/tool-bash/README.zh.md) 随结果写入这些字段，[`dsh-tool-bash`](../../shell/tool-bash/README.zh.md) 与 [`dsh-client-ui-tool`](../../client/ui-tool/README.zh.md) 的终端卡片都通过本库读回，因此自身输出以标记样式行结尾的命令会保留该行，卡片也不会编造它并未收到的状态。本库不注册服务，也不执行任何动作。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

### 读取一条结算结果

把工具结果持久化的 `meta` 载荷交给 `shellResultMeta()`。可识别的载荷返回 `{ output, exitCode?, signal? }`，其余返回 `undefined`，调用方按纯文本呈现面向模型的内容且不带退出徽标。

```ts
import { shellResultMeta } from '@deepseek-ai/dsh-shell-result-meta'

declare const meta: unknown

const terminal = shellResultMeta(meta)
const status = terminal?.signal ?? terminal?.exitCode
```

只有 `output` 为字符串、且进程结束方式恰好记录为一种时载荷才可识别：字符串 `signal` 且无 `exitCode`、整数 `exitCode`、或表示没有退出码的 `exitCode: null`。其余组合一律视为不可识别，因此畸形载荷无法产出伪造的状态。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>Implementation internals — click to expand</summary>

`shellResultMeta()` 是对载荷自有字段的一次收窄：拒绝非记录、拒绝非字符串 `output`、拒绝与退出码并存的信号，并接受整数或 `null` 退出码。声明的 `ShellResultMeta` 接口即返回类型；函数不复制载荷，也不修改它。

### 源码地图

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `ShellResultMeta`、结算结果收窄及其字段规则 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Utility package map](../README.zh.md) — 相邻的无状态辅助库。
- [`dsh-tool-bash`](../../shell/tool-bash/README.zh.md) — 写入这些字段并渲染面向模型的结果。
- [`dsh-client-ui-tool`](../../client/ui-tool/README.zh.md) — 读取这些字段的 Client 终端卡片。

-----

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **载荷天生无类型** — 持久化的工具结果跨越持久化边界，因此函数校验它而不是信任静态接口；早于本契约记录的字段报告 `undefined`，按纯文本呈现。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>Working context for maintainers — click to expand</summary>

本库取代的副本曾分别位于 `dsh-tool-bash` 的渲染器与 Client 卡片中。保持单一实现：呈现读取生产者记录的内容，两侧都不为状态重新解析面向模型的文本。

</details>
