---
description: ".dsh 存储原子：dshStore 基础接口，支持 global（$DSH_HOME）与 workspace（.dsh）两种范围、项目根发现、路径围栏、命名空间作者校验（rules、skills、projects），以及条件写。"
kind: "package-reference"
---

# @deepseek-ai/dsh-store-atom

[English](README.md) | 中文

## 概述

`store-atom` 拥有 `ctx.dshStore` 背后的 `.dsh` 存储：项目根发现、路径围栏、存储操作、`rules`、`skills` 与 `projects` 命名空间作者校验，以及按会话的沙箱门。它只认两个根：`$DSH_HOME`（`global`）与 `<projectRoot>/.dsh`（`workspace`）。**存储写默认条件写：** 创建走 `createIfAbsent`，替换必须携带观察到的 `expected` 版本，文件删除也必须携带观察到的版本，无条件覆盖不是受支持路径。领域工具与侧边栏 Remote 复用本接口。

它提供 `ctx.dshStore`，自身没有模型面。分支组合层在 `web-app` 里把它挂在消费它的工具行之前；消费方声明 `inject: ['dshStore']`。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

## 使用本包

<a id="use-this-package"></a>

每个组合层挂一次，且在任何 `ctx.dshStore` 消费方之前：

```yaml
- id: store-atom
  name: '@deepseek-ai/dsh-store-atom'
  config:
    ensureRoot: true
```

提供方随后用相对于存储根的路径读写自己的区域。工作区 scope 是默认值；全局 scope 传 `{ scope: 'global' }`，其中**写**要传入调用会话，让会话的沙箱模式约束这次调用（根仍是 `$DSH_HOME`）：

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

`createFile` 始终走 `createIfAbsent`，目标已存在时报 `FS_ALREADY_EXISTS`；`writeFile` 必须携带 `expected`（先前读取或写入返回的版本）并走 `replaceIfVersion`，目标缺失报 `FS_NOT_FOUND`，版本已变报 `FS_STALE_VERSION`。`writeObserved` 让观察显式且没有旁路：带观察版本时只替换那个版本，省略版本表示调用方已观察到目标缺失，只做缺失时创建。`remove` 删除普通文件必须携带 `expected` 并走受守卫的 `deleteFile`；目录清理保持递归语义。规则与技能通过领域原子 `createRule` / `replaceRule` / `deleteRule` 与 `createSkill` / `replaceSkill` / `deleteSkill` 撰写，它们在按根串行化的领域锁内完成命名空间与 frontmatter 校验、重复规则正文与重复技能名校验，再做条件持久化。通用文件工具以及触碰 `.dsh/rules` 或 `.dsh/skills` 的原始 `ctx.fs` 变更一律拒绝，并指向 `manage_rules` / `manage_skills`；读取与其他 `.dsh` 路径不受影响。`ensureRoot` 控制可写会话是否在**首次变更**时创建 `<projectRoot>/.dsh`（写路径按需 prepare，atom 不订阅 Agent 生命周期）；`prepare('global')` 会创建 `$DSH_HOME` 本身。

## 理解实现

<a id="understand-the-implementation"></a>

- `src/service.ts`：服务本体：根解析、各项操作、策略门，以及 `dshStore` 接口。
- `src/paths.ts`：存储内路径的规范化与围栏，拒绝绝对路径、`..`、盘符与保留设备名。
- `src/namespaces.ts`：`rules/**`、`skills/**` 与 `projects/**` 的作者校验，以及保留给 memory 能力的 `memory` 区域（产物发布会拒绝它）。
- `src/policy.ts`：解析会话的沙箱策略，并对 `read-only` 会话的变更抛出共享拒绝标记。
- `src/rules.ts`：`.dsh/rules/**` 的工作区规则发现（路径顺序、按去空白内容去重、逐文件上限、集合 digest）。atom 自己的重复校验与指令加载器共用同一份扫描，因此 atom 拥有 rules 区域，却不依赖指令 provider。
- `src/store-ops.ts`：服务与 Remote 共用的文件系统操作。
- `src/boundary.ts`：保留命名空间写入边界：模型工具守卫、文件系统 intent 守卫，以及拒绝原始 `ctx.fs` 触碰 `.dsh/rules` / `.dsh/skills` 的包装；存储自己的通过校验的写入使用包装前的原始原语。

`projects/**` 只接受 `projects/terms.md`、`projects/decisions.md`、`projects/state.md` 与 `projects/outputs.md`。`terms.md` 必须以固定头开始，只允许标题、空行与符合既定格式的条目行，且至多 200 条。每份生成投影以固定投影头开始，后接一行摘要行，其 12 位十六进制 `body-sha256` 必须与后面的正文一致。模块导出 `isProjectsPath`、`PROJECTS_DIRECTORY`、`PROJECT_DOCUMENT_NAMES`、`PROJECTS_NAMESPACE_PATTERN`、`TERMS_DOCUMENT_HEADER`、`TERMS_ENTRY_PATTERN`、`MAX_TERMS_ENTRIES`、`PROJECTION_HEADERS`、`projectionBodyDigest` 与 `renderProjectionDocument`，以及 `ProjectDocumentName` 与 `ProjectionDocumentName` 两个类型。

`@deepseek-ai/dsh-store-atom/namespaces` 子路径向同级包导出 `RULES_NAMESPACE_PATTERN`、`SKILLS_NAMESPACE_PATTERN` 与 `skillFrontmatterName`；Loader 入口只保留插件字段。

工作区根是 `<projectRoot>/.dsh`，项目根由会话 cwd 按 `.git` 标记发现。挂载了环境原子时，全局根取 `ctx.systemEnvironment.dshHome()`，否则回退 `resolveDshHome()`（设置了 `$DSH_HOME` 就用它，否则 `~/.dsh`）；挂载时包含判定也由该原子提供，独立组合则保留本原子自己的路径检查。任何会话模式下都可以读。工作区写用会话策略；全局写沿用同一个模式（`read-only` 会话仍会拒绝），并只为这次调用把存储自己的根 `$DSH_HOME` 授予进程内围栏，因此 `$DSH_HOME` 下的普通文件操作仍到不了那里。

为只读刷新提供 `dshStore.listRules` 与 `dshStore.listSkills`：不创建根目录，列出受管文件的观察到的 store 版本、精确文本 内容摘要、生效写入时间、首行摘要与精确文本。写入时间在存储写该文件时记录在进程内存中（绑定返回版本）；没有匹配记录时由可选的 `FileSystem.modifiedAt` 能力给出后端修改时间，未知值报告为 null 不猜测。`deleteRule` 与 `deleteSkill` 已接受期望版本，并在每根目录域锁内执行带守卫的 `deleteFile`。

<a id="model-experience"></a>
## 模型体验

间接：经由工作区规则扫描（其保留文件由常驻指令来源渲染进提示词上下文），以及 [`@deepseek-ai/dsh-tool-dsh-store`](../tool-dsh-store/README.zh.md) 中的领域工具 `manage_rules`、`manage_skills` 与 `workspace_index`，它们驱动本服务；`workspace_index` 用 `projectRootFor` 与 `rootFor` 定位生成的索引目标。存储本身不构造任何消息。

#### KV Cache 影响

经指令来源进入提示词的规则会延长可复用前缀；规则被编辑会重新发出该基线，并从该点起使复用失效。存储自身的读写不影响任何已缓存前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **只有两个根。** 调用要么指向 `$DSH_HOME`，要么指向会话工作区的 `.dsh`；没有第三个根，也没有调用方提供的绝对路径，提供方无法把存储指向任意目录。
- **全局 scope 是授予，不是围栏。** 全局写沿用调用会话的模式，围栏只为这一次调用授予存储自己的根；约束目标的是存储的路径检查，不是围栏。把任意存储路径暴露给模型的调用方仍可写到 `$DSH_HOME` 下任何位置。
- **工作区 scope 仍需要会话。** 根解析与写入门来自会话的项目与策略。全局写可以选传会话来取模式；不传就用部署默认模式，两种情况下根都仍是 `$DSH_HOME`。
- **每次写都运行命名空间校验。** `createFile`、`writeFile` 与 `writeObserved` 在落盘前校验 `rules`、`skills` 与 `projects` 内容；规则与技能领域原子还增加查重与按根串行化。需要新命名空间的插件应把校验加入原子，而不是用原始文件系统调用绕过。

### 开发备注

<a id="dev-note"></a>

<details>
<summary>维护者工作上下文：点击展开</summary>

本包从 `@deepseek-ai/dsh-tool-dsh-store` 抽出，让存储实现被复用，而不是从工具包导入。面向模型的领域工具与 Remote 留在工具包里作为消费方。

</details>
