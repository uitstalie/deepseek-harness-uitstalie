---
description: "统一的宿主环境来源：通过 ctx.systemEnvironment 提供平台事实、路径比较、环境变量、home 目录与本地用户名。"
kind: "package-reference"
---

# @deepseek-ai/dsh-system-environment

[English](README.md) | 中文

## 概述

`dsh-system-environment` 提供 `ctx.systemEnvironment`，作为分支包获取平台事实、路径拼写与比较、环境变量、用户 home、Harness home 与本地操作系统用户名的统一来源。两套规则（`win32` 与 `posix`）在任意宿主上都可用，因此 Windows 行为可以在 Linux 上测试，反之亦然。`refresh_global` 使用本服务提供的本地用户名，把候选绑定到本地用户。它没有模型面，也没有 UI；消费者注入此服务，而不是各自 import `node:path` / `node:os` 再独立回答同一个宿主问题。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

在任何消费者之前挂载这一行：

```yaml
- id: system-environment
  name: '@deepseek-ai/dsh-system-environment'
```

插件声明 `inject: ['systemEnvironment']`，然后问服务，而不是重新推导：

```ts
import { createSystemEnvironment } from '@deepseek-ai/dsh-system-environment/environment'

const ctx = { systemEnvironment: createSystemEnvironment() }
const workspaceRoot = '/workspace'
const candidate = '/workspace/src'
const left = candidate
const right = '/workspace/src/index.ts'
const under = ctx.systemEnvironment.isUnder(workspaceRoot, candidate)
const home = ctx.systemEnvironment.dshHome()
const programFiles = ctx.systemEnvironment.env('ProgramFiles')
const same = ctx.systemEnvironment.samePath(left, right)
```

`platform` 与 `env` 是行的测试缝：默认都取运行宿主，固定它们就是在 Linux 上验证 Windows 规则（反之亦然）的方式。

<a id="understand-the-implementation"></a>

## 理解实现

`src/api.ts` 从解析出的平台构造一个冻结值：

- `normalizePath` 是比较拼写：平台方言规范化分隔符、去掉结尾分隔符、Windows 折叠大小写。`samePath` 与 `isUnder` 都定义在它之上，因此同一条路径不会被两种方式比较。`isUnder('/a/b', '/a/bc')` 为 false；`C:\` 这类以分隔符结尾的根也已处理。
- `env(name)` 在 POSIX 上是精确查找，在 Windows 上不区分大小写，因为操作系统如此。
- `homeDir()` 取 `HOME`，Windows 上取 `USERPROFILE`（其次 `HOME`）；`dshHome()` 走共享的 `resolveDshHome`（`$DSH_HOME`，否则 OS home 下的 `.dsh`）。`username()` 读取系统账户名，供本地用户绑定使用；该服务不会把它作为模型可见值提供。
- `path`、`separator`、`delimiter` 暴露方言本身，供需要构建而不只是比较的调用方使用。

<a id="model-experience"></a>
## 模型体验

无：本服务只为其他插件回答宿主平台、路径、环境、home 目录与本地用户名问题，不构造提示词、工具 schema 或结果文本。

#### KV Cache 影响

无：这些答案只有经由使用它们的插件才到达模型，本服务不贡献任何请求内容。


## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **消费者必须使用本服务获取宿主事实。** 本包回答平台、路径、环境、home 目录与本地用户名问题；`refresh_global` 只用用户名把候选绑定到本地用户。本包不执行文件系统操作，也不证明目标存在。

<a id="dev-note"></a>

### 开发备注

无。
