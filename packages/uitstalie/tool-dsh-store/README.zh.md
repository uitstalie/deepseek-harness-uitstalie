---
description: "面向模型的 .dsh 领域工具（manage_rules、manage_skills 与 workspace_index）与只读侧边栏 Remote，驱动存储原子包提供的 dshStore 服务。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-dsh-store

[English](README.md) | 中文

## 概述

`dsh-tool-dsh-store` 是工作区 `.dsh` 目录（项目规则、技能与运行时快照）的模型面与侧边栏面。其实现位于 [`@deepseek-ai/dsh-store-atom`](../store-atom/README.zh.md)。插件行启用期间，它注册三条通用 dafeiyu 贡献：`store.rules`（`manage_rules`）、`store.skills`（`manage_skills`）与 `store.index`（`workspace_index`）；卸载该行撤下三者，重新加载恢复。前两者拥有各自的 `.dsh` 命名空间；`workspace_index` 拥有其 `indexRoot`（默认 `$DSH_HOME`）下生成的 `index.md`、`structure.md` 与当前工作区 `AGENTS.md` 中的指针块。Web 侧边栏使用的 `remote.dshStore` 保持独立。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

### .dsh 目录就是存储区

`.dsh` 已经是本仓库的项目级约定：项目规则在 `.dsh/rules` 下，项目技能在 `.dsh/skills` 下，测试夹具写 `.dsh/runtime.json`。存储层只拥有这一个目录，调用方给出相对 `.dsh` 的目标，而不是自己拼绝对路径。`dshStore` 服务由 [`@deepseek-ai/dsh-store-atom`](../store-atom/README.zh.md) 提供并在此注入；下面的工具是它主要的模型面消费者。

### 工具做什么

三个工具覆盖 `.dsh` 模型面。`manage_rules` 作用于 `.dsh/rules/`，`manage_skills` 作用于 `.dsh/skills/`；二者都接收 `list`、`read`、`write` 或 `delete` 的 `action` 以及相对 `.dsh` 的路径，写操作须以 `expect: create` 或 `expect: replace` 声明预期。每次写都经过存储原子的领域原子：创建走 `createIfAbsent`，替换先读取文件版本再走 `replaceIfVersion`，删除使用观察到的版本走 `deleteFile`；校验、查重（规则去空白正文、技能声明的名称）与按根串行化都在这些原子内完成。规则写入必须指定 `rules/` 下的 Markdown 文件、携带非空正文，且不得与其他规则文件的去空白正文重复。技能写入必须指定 `skills/<name>.md` 或 `skills/<name>/SKILL.md`，并携带含 `name` 与非空 `description` 的 YAML frontmatter；路径名必须与 frontmatter 的 `name` 一致。两个工具都拒绝自己命名空间之外的路径，包括 `.dsh/memory`。通用 `write` / `edit` / `apply_patch` / `str_replace_editor` 工具以及原始 `ctx.fs` 对 `.dsh/rules` 或 `.dsh/skills` 的变更会在写入边界被拒绝，并指向这两个工具；读取与其他 `.dsh` 路径不受影响。

`workspace_index` 接收必填的 `action`（`status`、`refresh` 或 `check`）、可选的 `scope`（`global`、`workspace` 或 `all`，默认 `all`）、用于 `refresh` 的可选 `dryRun`，以及用于列表上限的可选 `maxEntries`。它没有 `path` 参数：目标固定相对工具的 `indexRoot` 配置（默认存储的 `$DSH_HOME`）与调用工作区的 `AGENTS.md`。`refresh` 在写入任何索引、structure 或 `AGENTS.md` 标记之前先构建并校验完整模型（注册表、同级目录发现、工作区扫描与标记），再只通过带守卫的原子文件系统写入（`createIfAbsent` 或带观察版本的 `replaceIfVersion`）先写 structure 后写全局 index，并返回行变更计数与显式截断记录。`global` 只写索引；`workspace` 只写当前工作区的 structure 与 `AGENTS.md` 块；`all` 两者都写。任何 refresh 都不写其他工作区的 structure：跨工作区写入 structure 的请求以 `WORKSPACE_INDEX_SCOPE_INVALID` 拒绝。`AGENTS.md` 块重复、嵌套或不成对会让每次 refresh 在写入任何内容之前以 `WORKSPACE_INDEX_MARKER_INVALID` 中止。`workspaceRegistry` 服务未挂载才视为空注册表；服务存在而 `list()` 抛错时，所有动作都以 `WORKSPACE_INDEX_REGISTRY_FAILED` 失败，注册表或必需扫描失败会让 `refresh` 与 `dryRun` 以 `WORKSPACE_INDEX_MODEL_INCOMPLETE` 失败，而不是发布空索引或部分索引。

### 模型能力

| 贡献 | 工具 | 默认 | 面 |
|---|---|---|---|
| `store.rules` | `manage_rules` | 启用 | `.dsh/rules/` 上的规则领域工具 |
| `store.skills` | `manage_skills` | 启用 | `.dsh/skills/` 上的技能领域工具 |
| `store.index` | `workspace_index` | 启用 | 全局索引、当前工作区结构与 `AGENTS.md` 指针块 |

租约分类按 action 决定：`manage_rules` 与 `manage_skills` 的 `list`/`read` 属于读类，`workspace_index` 的 `status`/`check` 属于读类；变更动作（`write`/`delete` 与 `refresh`）属于写类。

### 路径先校验再使用

`normalizeStorePath` 接受 `.dsh` 相对存储根的路径，并拒绝一切可能越出根、或在不同平台上指向别处的形态：POSIX 绝对路径与 UNC 前缀、Windows 盘符、`..` 逃逸、`~`、`$`、`%` 展开、Windows 保留设备名、非法字符，以及以点或空格结尾的段。重复分隔符、`.` 段与首尾空白只做归一而不拒绝，因为它们指向同一个目标。

### 存储操作

| 操作 | 函数 | 结果 |
|---|---|---|
| 确保根存在 | `ensureStoreRoot` | 本次调用是否创建了根目录 |
| 建目录 | `createStoreFolder` | `{ path, kind: 'directory' }` |
| 文件缺失时原子创建 | `createStoreFile` | `{ path, kind: 'file' }`；目标已存在时以 `FS_ALREADY_EXISTS` 拒绝 |
| 按必需的观察版本替换文件 | `writeFile` | `{ path, version }`；目标缺失以 `FS_NOT_FOUND` 拒绝，版本过期以 `FS_STALE_VERSION` 拒绝 |
| 按观察版本删除文件 | `deleteStoreFile` | `{ path, kind: 'file' }`；版本过期或目标缺失时拒绝 |
| 查询目标 | `queryStoreTarget` | 目标类型、直接子项，以及可选的正文 |
| 删除目录目标 | `removeStoreTarget` | `{ path, kind: 'directory' }`；非空目录需要 `recursive`，文件使用 `deleteStoreFile` |

`store-ops` 辅助函数接收的绝对路径已由路径层限定在根内，并配合 `FileSystem` 服务使用；`writeFile` 直接接收 `.dsh` 相对存储根的路径并自行解析，是拥有某个命名空间的插件所用的写路径。每次写操作都会带上调用会话解析出的策略，因此限定型后端围栏的是同一次调用。`memory/**` 区域经服务对 memory 能力保持可写；规则与技能工具只接受各自的路径。`workspace_index` 复用 `ctx.dshStore` 发现项目根与全局根，但通过注入的 `FileSystem` 写生成文件与当前工作区的 `AGENTS.md` 块；其策略只额外放行索引根与当前工作区根，每个目标仍使用一次带守卫的原子写。

### 生成的工作区索引

全局 `index.md` 有固定的 `updated` / `commit` / `generator` 头部与四列（`项目`、`一句话`、`入口`、`状态`）。它覆盖已注册工作区，以及这些工作区父目录下的非隐藏同级目录；只有已注册且存在的行是 `活`，其他无法判定的行是 `unknown`，没有脚手架的入口是 `absent`。同名工作区在 `projects/` 下使用 `<name>-<id8>` 目录，并在冲突行的入口列写出该最终 structure 路径。行数超过上限时写 `其余 N 个项目略，完整清单见 <parent>`，而不是静默丢弃行。

每个 `structure.md` 带 `updated`、`commit`、`workspace`、`root`、`generator`，随后是六段：`目录构成`（顶层目录条目数）、`关键文件与入口`（`path:line` 锚点）、`常用命令`（`package.json` 中的实际脚本与命令文本）、`最近验证读数`、`已知过期项` 与 `不读目录`（实际存在的依赖/构建产物/报告目录）。目录、关键文件与命令段使用显式计数；列表上限保留真实总数，并写 `其余 N 个略，完整清单见 <coordinate>`。缺失或无法读取的 git HEAD 或 `package.json` 写成 `unknown` 而不是猜测。`status` 报告每个生成文件的存在性、头部字段、声明的条目数与 `fresh` / `stale` / `unknown` / `absent` 之一；`check` 返回 `ok` 与 `problems` 数组（代码包括 `stale-entry`、`count-mismatch`、`stale-commit`、`invalid-marker`、`target-missing`、`unknown-value`），而不是在索引过期或未知时抛异常。`check` 校验 `path:line` 入口、各段计数、commit 新鲜度、`AGENTS.md` 标记块与目标缺失。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节：点击展开</summary>

路径层、存储操作、命名空间撰写校验、策略门禁与 `dshStore` 服务都位于 [`@deepseek-ai/dsh-store-atom`](../store-atom/README.zh.md)，由该包的 README 记录；本包保留领域工具与 Remote。`src/rules.ts` 与 `src/skills.ts` 构建 `manage_rules` 与 `manage_skills`，各自限定在自己的命名空间。`src/index-tool.ts` 在 `src/workspace-index.ts`（标记解析、工作区发现、扫描、校验、带守卫的原子写）之上构建 `workspace_index`；`src/render/index.ts` 与 `src/render/structure.ts` 是两份生成文档的纯渲染/解析器。`src/remote.ts` 是侧边栏使用的只读 Remote 命名空间：因为工作区行可能还没有会话，它按**工作区根**寻址；读取前先拿宿主的工作区注册表核对该根；它的列表就是指令加载器自己的保留集合，因此面板显示的正是进入模型的那一组。`src/index.ts` 注入 `ctx.dafeiyu`、`ctx.dshStore`、`ctx.tools` 与 `ctx.fs`，以 `minRole: 'agent'` 向 `ctx.dafeiyu` 注册三条通用贡献并挂载 Remote；`workspace_index` 在组合提供 `ctx.workspaceRegistry` 时也读取它。注册的贡献为组织者接线的 agent 与 super 调用方暴露工具；插件行是唯一启用开关。

</details>

-----

<a id="model-experience"></a>
## 模型体验

### 工作区存储工具

#### 模型看到的内容

模型看到三个工具。`manage_rules` 与 `manage_skills` 各带必填的 `action`（取 `list`、`read`、`write` 或 `delete`）、在动作指名目标时相对 `.dsh` 的 `path`、`write` 用的 `text`，以及 `write` 用的 `expect`（`create` 或 `replace`）。规则的列表渲染为 `- .dsh/rules/api.md (24 bytes)`，规则读取打印 `.dsh/rules/api.md:` 后接正文，写入回答 `Created file .dsh/rules/api.md.` 或 `Replaced file .dsh/rules/api.md.`，删除回答 `Deleted file .dsh/rules/api.md.`，读取不存在的规则回答 `Not found: .dsh/rules/absent.md.`；技能工具渲染同样的形态，但不带字节数。`workspace_index` 接收必填的 `action`（`status` / `refresh` / `check`）与可选的 `scope`、`dryRun`、`maxEntries`；结果渲染为一行紧凑标题、逐文件变更/状态行以及 `[code] path: message` 问题行，其 `presentCall` 卡片为 `workspace index: <action>`。

#### Token 影响

工具可见时每次请求都有固定的 schema 开销。结果本身很小：列表随匹配文件数量增长，读取返回该文件的完整正文；`workspace_index` 返回计数、头部与有界问题清单，截断行保留完整清单坐标。生成文件本身受配置的列表上限约束。

#### KV Cache 影响

在定义与可见性不变时前缀稳定。结果只是追加在可复用前缀之后的普通工具结果，不会使更早的条目失效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明本包当前**有意不做**的事。

- **内容校验覆盖 `rules`、`skills` 与 `projects`**：`mcp.json` 刻意不校验：harness 里没有任何插件读它，为它写校验等于凭空发明一个约定，而不是保护已有消费者。`projects/**` 只接受它命名的四份文档（见 [store-atom](../store-atom/README.zh.md)），并且每次存储写都会运行这些校验；规则与技能另加查重与领域串行化。
- **`memory/` 保留给 memory 能力**：领域工具只接受 `rules/` 与 `skills/` 路径；产物发布拒绝不区分大小写匹配的 `memory/`，因为大小写不敏感的文件系统上 `Memory/...` 与 `memory/...` 指向同一处；服务本身仍为 memory 能力保留写入权限。
- **根目录固定为 `.dsh`**：不做配置项，因此一个工作区只有一个存储区。
- **只读会话不保留存储根**：创建它属于写操作，因此根会在会话首次可写时出现；在此之前查询会如实报告根不存在。
- **插件启用控制可见性，已注册贡献在 profile 内全局生效**：每个工具以 `minRole: 'agent'` 注册，因此挂载本插件的每个组合里，agent 与 super 调用方能看到已注册贡献，subagent 调用方看不到；每条已注册贡献仍按各自的会话解析存储根。
- **生成的索引只写当前工作区 structure**：`scope: workspace` / `all` 只为调用会话所属项目根写 `structure.md` 与 `AGENTS.md` 块；全局索引只读扫描每个注册工作区及同级目录，绝不写其他工作区的 structure。同父目录的同级目录按目录粒度成为候选：已注册且存在的行是 `活`，其他无法判定的行是 `unknown`（不猜成冻结或可删）。
- **Git HEAD 与包数据来自本地读取**：HEAD 取自 `.git/HEAD` 及松散或打包引用；缺失或不可读的 git 目录或 `package.json` 写成 `unknown`，`check` 以 `unknown-value` 问题显式报告，`refresh` 仍写其余内容。`最近验证读数` 保持 `unknown`、`已知过期项` 保持 `无`，直到验证器提供机器可复算的值。
- **存储写默认条件写**：`writeFile` 必须携带 `expected`；`createFile` 走 `createIfAbsent`；`writeObserved` 把省略版本视为观察到缺失、只做缺失时创建；文件删除必须携带观察到的版本。不存在受支持的无条件覆盖路径，冲突会显式失败，而不是通过重试悄悄覆盖。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文：点击展开</summary>

本开发备注是非权威的工作上下文：尚未决定的问题与方向。已发布行为与已确认的理由在上文各节与包内代码里。

- **`mcp.json` 这个命名空间是否该存在**：需要先有一个消费它的插件，存储层才谈得上有意义地校验其内容。

</details>
