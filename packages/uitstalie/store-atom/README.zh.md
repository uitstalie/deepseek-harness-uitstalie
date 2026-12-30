---
description: ".dsh 存储原子：dshStore 基础接口，提供全局（$DSH_HOME）与工作区（.dsh）作用域、项目根发现、路径收敛、项目记录校验与条件写入。"
kind: "package-reference"
---

# @deepseek-ai/dsh-store-atom

[English](README.md) | 中文

## 概述

`store-atom` 拥有 `ctx.dshStore` 背后的 `.dsh` 存储：项目根发现、路径收敛、存储操作、项目记录校验与会话沙箱门。它只识别两个根：`$DSH_HOME`（`global`）与 `<projectRoot>/.dsh`（`workspace`）。**存储写入带条件：** 创建使用 `createIfAbsent`，替换要求读取时观察到的 `expected` 版本，文件删除使用观察到的版本，不支持无条件覆盖。

它提供 `ctx.dshStore`，自身没有模型面。分支组合在 `web-app` 层、消费它的工具之前挂载它；消费方声明 `inject: ['dshStore']`。

## 目录

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## 使用本包

在每个组合中挂载一次该行，并放在任何 `ctx.dshStore` 消费者之前：

```yaml
- id: store-atom
  name: '@deepseek-ai/dsh-store-atom'
  config:
    ensureRoot: true
```

提供方之后用存储内的路径读写自己的区域。工作区作用域是默认值；全局作用域传 `{ scope: 'global' }`，写入时传调用会话来让沙箱模式把关（根仍是 `$DSH_HOME`）：

```ts
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { DshStore } from '@deepseek-ai/dsh-store-atom'

declare const ctx: Context & { dshStore: DshStore }
declare const session: Session
declare const signal: AbortSignal
const text = '# Memory\n'
const read = await ctx.dshStore.readFile(session, 'memory/sessions/MEMORY.md', { signal })
const written = read.version === undefined
  ? await ctx.dshStore.createFile(session, 'memory/sessions/MEMORY.md', text, { signal })
  : await ctx.dshStore.writeFile(session, 'memory/sessions/MEMORY.md', text, { expected: read.version, signal })
const globalRead = await ctx.dshStore.readFile(undefined, 'personality/PERSONALITY.md', { scope: 'global' })
const globalWrite = await ctx.dshStore.writeObserved(session, 'personality/PERSONALITY.md', text, {
  ...(globalRead.version === undefined ? {} : { expected: globalRead.version }),
  scope: 'global',
})
```

`createFile` 总是使用 `createIfAbsent`，已有目标报告 `FS_ALREADY_EXISTS`；`writeFile` 要求 `expected`（早先读写返回的版本）并使用 `replaceIfVersion`；缺失目标报告 `FS_NOT_FOUND`，变化目标报告 `FS_STALE_VERSION`。`writeObserved` 把同一观察显式化而没有绕过：有观察版本就替换该确切版本，未给版本表示调用方观察到缺失，仅在缺失时创建。`remove` 对普通文件要求 `expected` 并使用带守卫的 `deleteFile`；目录清理保留递归语义。`ensureRoot` 控制可写会话是否在首次变更时创建 `<projectRoot>/.dsh`（写入惰性准备；原子从不订阅 agent 生命周期）；全局 `prepare('global')` 会创建 `$DSH_HOME` 自身。

## 理解实现

- `src/service.ts` ：服务本身：根解析、操作、策略门与 `dshStore` 接口。
- `src/paths.ts` — 存储内的路径规范化与收敛，拒绝绝对路径、`..`、盘符与保留设备名。
- `src/namespaces.ts` ：`projects/**` 与记忆能力拥有的 `memory` 区域的写入校验。
- `src/policy.ts` — 解析会话沙箱策略，并以共享拒绝标记拒绝对 `read-only` 会话的变更。
- `src/store-ops.ts` — 服务与消费方共享的文件系统操作。

`projects/**` 只接受 `projects/terms.md`、`projects/decisions.md`、`projects/state.md` 与 `projects/outputs.md`。`terms.md` 必须以固定文件头开头，只接受标题、空行与文档规定形状的词条行，且最多 200 条。每个生成投影以固定投影头与摘要行开头，12 位十六进制 `body-sha256` 必须与后续正文匹配。模块导出 `isProjectsPath`、`PROJECTS_DIRECTORY`、`PROJECT_DOCUMENT_NAMES`、`PROJECTS_NAMESPACE_PATTERN`、`TERMS_DOCUMENT_HEADER`、`TERMS_ENTRY_PATTERN`、`MAX_TERMS_ENTRIES`、`PROJECTION_HEADERS`、`projectionBodyDigest` 与 `renderProjectionDocument`，以及 `ProjectDocumentName` 和 `ProjectionDocumentName` 类型。

工作区根是 `<projectRoot>/.dsh`，项目根从会话 cwd 按 `.git` 标记发现。全局根在挂载该原子时为 `ctx.systemEnvironment.dshHome()`，否则为 `resolveDshHome()`（`$DSH_HOME`，再否则 `~/.dsh`）；挂载的原子也提供包含比较，独立组合保留原子自己的路径检查。所有会话模式都允许读取。工作区写入使用会话策略；全局写入保持同一模式（`read-only` 会话仍拒绝），并只为该次调用向进程内栅栏授予 `$DSH_HOME`（存储自己的根），因此 `$DSH_HOME` 下其他普通文件操作仍到不了它。

<a id="model-experience"></a>
## 模型体验

None, as the store has no model tool, prompt section, or instruction source; the workspace document tool `refresh` and the workspace toolset observe the workspace through their own contracts.

#### KV Cache 影响

无。存储不增加提示词或工具面。

## 已知限制与延后工作

- **只有两个根。** 调用只寻址 `$DSH_HOME` 或会话工作区的 `.dsh`；没有第三个根，也不接受调用方提供的绝对路径，因此提供方无法把存储指向任意目录。
- **全局作用域是授予不是隔离。** 全局写入保持调用会话模式，栅栏只为该次调用授予存储自己的根；约束目标的是存储路径检查，不是栅栏。暴露任意存储路径的调用方仍可写 `$DSH_HOME` 下任何位置。
- **工作区作用域仍需要会话。** 根解析与写入门派生自会话项目与策略。全局写入接受一个可选的会话用于模式；省略时使用部署默认模式，根仍是 `$DSH_HOME`。
- **项目记录路径在持久化前校验。** `createFile`、`writeFile` 与 `writeObserved` 在持久化前校验 `projects/**` 内容；其他 `.dsh` 区域由拥有它们的插件写入。

### 开发备注

<details>
<summary>维护者工作上下文（点击展开）</summary>

本包是 memory、personality、项目记录与工作区工具共享的纯存储接缝。

</details>
