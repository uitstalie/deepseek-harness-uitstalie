# 隐藏 Goal 命令与模型工具

[English](hide-goal-command-and-tools.md) | 中文

状态：已实施；已进入源码与 `origin/cli-desktop`；未包含在当前安装的 Windows 构建中｜2026-12-25；状态同步于 2026-12-26｜来源：用户决定「ban掉goal」，并澄清「隐藏goal命令和工具就行」。没有待决事项。实现只改动 bundle 组合与测试；本文记录结果状态与验证。

## 用户决定

- 隐藏内置用户命令 `/goal`，以及面向模型的 `get_goal`、`create_goal`、`update_goal` 工具。
- 不删除 Goal 子系统，不移除 `goal-round-driver`，不移除 GoalBar 或其他 Goal UI。
- 保留上游代码、已安装包、生成引用和已有 Goal 数据；不迁移、不改写。
- 改动只涉及 bundle 组合与测试；不修改真实 profile，不迁移或改写 Goal 数据，也不重启 GUI。实现已进入源码与 `origin/cli-desktop`；当前安装的 Windows 构建早于该改动，不包含它。在实现提交之后构建本地安装包属于单独的打包步骤。

## 状态与不涉及范围

改动作用于随附组合。它通过不加载两个插件行，把这两个插件的入口从内置命令目录和模型工具注册表移除。它不移除 Goal 服务、`goal` 投影、`goals` Remote 或 `goal-round-driver`，也不是针对插件、直接服务调用或手动修改过的 profile 的权限规则。

本改动只实现隐藏机制和受影响组合。移除驱动器或 Goal UI、改写旧 Goal 数据、修改 Goal 提示词或修改 Goal 服务都不在本决定范围内。

## 当前暴露点

下面的清单描述禁用两行之前的组合；实现结果见「已实施的改动」与「隐藏后的行为」。

### 用户命令

`packages/goal/command-goal/src/index.ts` 通过 `ctx.commands.register` 注册命令名 `goal`、定义 id `@deepseek-ai/dsh-command-goal`、描述和处理函数。该包没有配置字段。命令只在插件的 `apply` 运行时存在；停止插件会通过注册表 effect 移除注册。

`packages/interaction/commands/src/index.ts` 从有效注册构建 `list` 和 `find`。它的 `execute` 解析命令名，并在名称不存在时返回 `undefined`，此时还未追加 `command/run` 或调用处理函数。在 Web 与 Desktop 中，`packages/client/ui-commands/src/client/service.ts` 用 `remote.commands.list` 填充斜杠菜单，并把返回 `undefined` 的执行映射为既有的 `unknown or malformed command` 结果。SDK 服务端通过 `queryCommand` 读取 `commands.list`；描述项缺失时，输入留在普通提示词路径，不会执行命令。ACP 与 headless 在本仓库没有命令列表或命令执行消费方，因此它们的 Goal 暴露是模型工具面。

有些命令呈现会特意保留。`packages/interaction/commands/src/builtin.ts` 保留 `goal` 身份和 `goal`/`目标` 别名，用于已有描述项；`packages/client/ui-commands/src/client/presentation.ts` 保留 Goal 图标、标签和菜单分区位置；`packages/client/ui-goal/src/client/goal-command-input.ts`、`packages/client/ui-goal/src/client/GoalCommandReference.tsx` 与 `packages/client/ui-goal/src/client/user-text-rules.ts` 渲染历史 `/goal` 命令记录和文本。这些路径没有描述项时不会创建命令，因此可以在隐藏命令时保留。

### 模型工具与提示词

`packages/goal/tool-goal/src/index.ts` 在 `ctx.tools` 上注册 `get_goal`、`create_goal` 和 `update_goal`，注册一个 `tool:goal` 系统提示词段，并注册仅宿主的 `goalToolTurn` 投影。它唯一的配置是 `blockedAfterConsecutiveRounds`，没有启用开关。如果该行被禁用，`apply` 不会运行：模型收不到 Goal 工具 schema、Goal 策略段或新的 `goalToolTurn` 投影注册。

已经包含 `goalToolTurn` 检查点的 Session 会保留这些行。如其源码所述，`packages/session/session-projection/src/index.ts` 的投影注册表会在键注销后保留检查点行，并在该键重新注册时重新折叠日志。已有 `tool-goal` 消息和 Goal 记录同样留在 Session 日志中，通过普通工具和上下文呈现渲染；不需要也不提议迁移数据。

实现之前，`dsh-web-app` 与 `dsh-sdk-preset` 的 `cordis` preset 的 `tool-defer` 列表写着 `create_goal`、`update_goal` 和 `get_goal`。实现删除了这些条目。基础 `repeat-tool-reminder` 排除列表中的 `update_goal` 在隐藏后不起作用，作为可选项保留。

### 文档面

生成的 `docs/tool-catalog.md` 及其中文配对列出三个 Goal 工具 schema，`docs/config-catalog.md` 及其配对列出 `tool-goal` 配置。`packages/goal/tool-goal`、`command-goal` 和 `goal-round-driver` 的包 README、Goal 子系统页、术语表和扩展 cookbook 也描述 `/goal` 与模型工具。这些是包与组合参考，不是运行时发现；保留包意味着这些参考对自定义组合仍然有效。

本实现更新 v4.5 设计记录及其 README 登记。包 README 以及生成的工具目录和配置目录仍作为自定义组合的包级参考保留，不手动编辑。

### 组合与 profile

当前模板列表位于 `packages/util/official-bundles/src/bundles.ts`。`desktop` profile 通过 `APPLICATION_PROFILE_DEFAULTS` 使用 Web 模板。

| Profile | Bundle 层 | 隐藏前的 Goal 行 |
|---|---|---|
| `web`、`desktop` | `dsh-base` + `dsh-web-app`（加会话搜索） | 宿主有 `goal`、`goal-round-driver` 和 `ui-goal`；宿主 `command-goal` 与 `tool-goal` 在 preset 之前已经禁用；preset 按下表挂载。 |
| `headless` | `dsh-base` + `dsh-headless`（加会话搜索） | 来自 `dsh-base` 的 `goal`、`goal-round-driver`、`command-goal` 和 `tool-goal`。 |
| `acp` | `dsh-base` + `dsh-acp-app`（加会话搜索） | 同样的四个 `dsh-base` 行。 |
| `sdk` | `dsh-base` + `dsh-sdk-app` | 同样的四个 `dsh-base` 行。 |
| `sdk-preset` | `dsh-base` + `dsh-sdk-app` + `dsh-sdk-preset` | 同样的两个宿主行被 `dsh-sdk-preset` 禁用；其 preset 按下表挂载。 |
| `sdk-minimal`、`cua-mcp` | 各自的 bundle | 两个组合都没有 Goal 命令或 Goal 工具行。 |

`dsh-web-app` 和 `dsh-sdk-preset` 中的随附 preset 使用同样的划分：

| Preset | `command-goal` / `tool-goal` 行 | 隐藏前状态 |
|---|---|---|
| `cordis`、`standard`、`ptc` | 两者都挂在 preset 自己的 `plugins` 列表中。 | 隐藏前已挂载且可调用；现已由实施改动禁用。 |
| `allround` | 继承 `cordis` 并添加文档工具。 | 隐藏前继承两者；现继承被禁用的两行。 |
| `actor`、`commander`、`reviewer`、`subagent-slim` | 两者都在 `remove` 中。 | 已经隐藏。 |
| `chat`、`minimal` | 两者都未挂载。 | 已经不存在。 |

具体的 preset 行位于 `packages/bundle/web-app/presets/` 和生成的镜像 `packages/bundle/sdk-preset/presets/`。`packages/bundle/web-app/cordis.patch.yml` 禁用宿主 `command-goal` 与 `tool-goal` 行，以便 preset agent 拥有这些行；它的 `goal`、`goal-round-driver` 与 `ui-goal` 宿主行保持挂载。

## 最小隐藏机制

### 评估过的选择

| 选择 | 评估 |
|---|---|
| 在各现有 profile patch 中禁用行 | 只覆盖顶层 `dsh-base` 行。Web、Desktop 和 `sdk-preset` 的挂载点在各 preset 的 `plugins` 列表内；通过 profile patch 覆盖 preset 会按 id 替换其 `config.plugins`，需要重述整份上游列表。现有 profile 也各不相同，新 profile 不会获得改动。不推荐作为机制。 |
| 为 `command-goal` 和 `tool-goal` 增加启用标志 | 给两个上游包增加代码与配置，仍然加载两个包，并且每个挂载点都要设置标志。`command-goal` 当前没有配置可扩展。不是最小改动。 |
| 增加命令/工具注册表拒绝列表 | 在注册表引入新的横切行为，影响自定义插件和命令，也超出隐藏两个内置行的范围。没有请求，也不是最小改动。 |
| 在每个随附组合挂载点禁用两行 | 使用 bundle 与 preset patch 中已有的 Loader 行属性 `disabled`。无需 TypeScript 改动、注册表策略或 profile 重写；现有派生 preset 的 `remove` 引用仍然有效。推荐。 |

不推荐用删除行代替禁用。`actor` 等派生 preset 在 `remove` 列表中写了 `command-goal` 和 `tool-goal`；删除继承行会让这些 preset 声明引用不存在的 id。保留带 `disabled: true` 的行，也让上游插件名保留，便于以后有意重新启用。

### 已实施的改动

1. 在 `packages/bundle/base/cordis.patch.yml` 中，实现为 `command-goal` 与 `tool-goal` 行设置 `disabled: true`。`goal` 与 `goal-round-driver` 行保持启用。
2. 在 `packages/bundle/web-app/presets/cordis.patch.yml`、`standard.patch.yml` 和 `ptc.patch.yml` 中，实现为两行设置 `disabled: true`，并在 `packages/bundle/sdk-preset/presets/` 中重复同样的三处改动，让 Web 与 SDK 的 preset 工具面保持一致。派生 preset 的既有 `remove` 列表和已禁用宿主行不变。
3. 实现从 `packages/bundle/web-app/presets/cordis.patch.yml` 与 `packages/bundle/sdk-preset/presets/cordis.patch.yml` 的 `tool-defer` 列表中删除 `create_goal`、`update_goal` 和 `get_goal`，并更新描述被移除或被禁用行的注释。基础的重复提醒排除项是可选的清理。
4. `packages/goal/command-goal`、`packages/goal/tool-goal`、Goal 服务、`goal-round-driver`、`packages/client/ui-goal`、命令身份映射、历史命令渲染、包清单、生成的工具/配置目录和全部 Goal 数据保持不变。

这是 bundle patch 的配置改动；它不新增产品配置字段或 TypeScript 注册表行为。

Web、headless、ACP 与 SDK 中专门验证 Goal 的测试夹具通过显式测试 overlay 重新启用这两行，因此仍保留对 Goal 子系统与 GoalBar 的覆盖。shipped 组合测试则断言两行不存在。这属于测试夹具范围，不是随附 profile 的变更。

## 隐藏后的行为

### 命令与工具

禁用两行后，`ctx.commands.list` 不包含 `goal` 描述项，`find` 返回不了 Goal 命令。直接对 `/goal` 执行 `execute` 解析为 `undefined`，不追加 `command/run`；Web 输入器报告既有的未知命令结果，SDK 则把文本留在普通提示词路径。两条路径都不能调用被隐藏的处理函数或创建 Goal。保留的 `goal`/`目标` 别名映射没有描述项可选，因此不会暴露新入口。

模型工具列表不包含 `get_goal`、`create_goal` 或 `update_goal` schema，系统提示词不包含 `tool:goal` 策略段，直接工具调用无法解析这些名称。模型也收不到 `goalToolTurn` 投影；旧检查点行保留，供以后重新启用时使用。

### Goal 服务、驱动器与 GoalBar

`goal` 服务、其持久事件与投影、`goals` Remote、`goal-round-driver` 和 `ui-goal` 保持不变。GoalBar 仍显示已有 Goal，其编辑、暂停、恢复和清除动作仍直接调用 `remote.goals`；这些动作不是被隐藏的命令或工具。GoalBar 不创建 Goal；其源码说明创建属于可选的 `/goal` 命令，因此隐藏后没有内置创建入口。

按用户决定，驱动器保持挂载。因此已处于 active 且 armed 的实时 Goal 仍可继续获得自动轮次，但模型没有 Goal 工具来标记完成或阻塞。驱动器保留的轮次提示词仍让模型读取当前 Goal 并遵循 goal-tool 策略。在 Web 与 Desktop 中，人仍可通过 GoalBar 暂停、恢复、编辑或清除 Goal。达到轮次上限时，驱动器记录既有的 `round-limit` 阻塞原因。后续进程启动或 Session 恢复时，驱动器会解除 active Goal 的激活，不自动继续；Web 或 Desktop 中的人可通过 GoalBar 恢复，而 headless、ACP 与 SDK 没有留下的内置恢复入口。

已有 Session 保留旧的 `/goal` 命令记录、`tool-goal` 消息和 Goal 状态。Goal 命令输入渲染器和通用工具/上下文渲染继续显示这些记录；不删除或迁移历史。插件或直接调用 `ctx.goals`、`remote.goals` 的代码仍能创建或修改 Goal，因为服务是有意保留的；隐藏命令和工具不是对 Goal 服务的权限限制。

### 这种隐藏的限度

这是默认组合选择，不是安全边界。人可以在自定义 profile 中重新启用被禁用的行，自定义插件也可以直接挂载 `command-goal` 或 `tool-goal`。`goal`、`get_goal`、`create_goal` 和 `update_goal` 名称未被保留，其他插件可以注册同名项。保证只覆盖随附 profile 与上面列出的行，不声称 Goal 能力无法被组合出来。

携带修改后 bundle patch 的升级会把禁用行应用到现有随附 profile，不改写其 profile 文件或 Goal 数据。显式覆盖这些行 id 的 profile 保留自己的覆盖；本设计不编辑或替换它。

## 待决事项

隐藏这两行不需要额外决定。保留的驱动器提示词中过时的 Goal 指引，以及 GoalBar 仍能修改已有 Goal 的能力，都是按要求保留驱动器和 UI 的直接结果。修改其中任何一项都是单独的范围决定，不是本设计的隐藏要求。

## 验证与记录结果

实现验证覆盖以下检查；记录的结果见文末。

- **命令缺失：** 对 `web`、`desktop`、`headless`、`acp`、`sdk` 和 `sdk-preset`，有效命令列表没有 `goal` 描述项；`goal` 与 `目标` 都无法解析；直接执行 `execute('/goal ...')` 返回 `undefined`，且不追加 `command/run`。Web 斜杠菜单没有 Goal 行，SDK 把 `/goal` 留在普通提示词路径。反向测试覆盖描述项与别名的直接查找。
- **工具缺失：** 每个受影响 profile 的模型请求都不包含 `get_goal`、`create_goal` 或 `update_goal`；请求没有 `tool:goal` 提示词段；直接调用每个名称都会解析失败，且不写入 `goal/change`。`tool-defer` 列表与任何工具面快照不再包含这三个名称。
- **Preset 与 profile 覆盖：** `dsh-web-app` 与 `dsh-sdk-preset` 的 `cordis`、`standard`、`ptc` 都列出相同的禁用行；`allround` 继承禁用状态；`actor`、`commander`、`reviewer` 和 `subagent-slim` 声明仍能加载，因为其 `remove` id 存在。`sdk-minimal` 与 `cua-mcp` 不变。`packages/bundle/web-app/tests/presets.spec.ts` 与 preset 一致性检查按新预期行更新。
- **保留的 Goal 行为：** `goal`、`goal-round-driver` 和 `ui-goal` 行仍加载。已有 Goal 在 GoalBar 中显示；其编辑、暂停、恢复和清除动作通过 `remote.goals` 工作。包含 `/goal` 命令记录、`tool-goal` 消息和 `goalToolTurn` 检查点的种子旧 Session 可以打开并渲染，不会报投影缺失；其数据与检查点保持不变。
- **驱动器边界情况：** 存在实时 active 且 armed 的 Goal 时，驱动器仍会排入轮次；模型收不到 Goal 工具；GoalBar 可以暂停或清除；达到上限时驱动器记录 `round-limit`。重启或恢复后 active Goal 处于未激活状态，Web 或 Desktop 可通过 GoalBar 恢复。该测试记录保留驱动器带来的预期残余行为。
- **范围限度：** 手动挂载任一个包的自定义 profile 仍会暴露它；自定义命令或工具可以复用这些名称。这被记录为组合边界，不被呈现为安全保证。
- **Goal 专项夹具：** headless 的 `goal-tools` 快照、ACP 的 goal-round-driver 快照和 Web 的 `/goal` 测试通过显式测试 overlay 重新启用两行；GoalBar 测试保留。`packages/sdk/server/tests/goal-parity.spec.ts` 手动挂载这些包，仍是组件级覆盖，不能作为随附 SDK profile 暴露它们的证据。
- **实现验证：** bundle 组合测试通过（47 项），shipped profile 暴露测试通过（2 项），headless 与 ACP 的 Goal 专项测试通过（3 项），Web 的 Goal 与组合测试通过，SDK 的 Goal 专项快照通过。刷新后的 SDK/ACP/session 快照语料通过 329 项；`compaction-output-reserve` 与 `compaction-summary-headroom` 在恢复原始 `dsh-base` 行后仍以同样方式失败，因此这两个失败是既有的预算漂移。双语配对通过；`test:docs` 为 19 项通过、3 项既有失败（README 的 concrete terms、包 README 摘要以及 v4 commit-hash 引用）。
