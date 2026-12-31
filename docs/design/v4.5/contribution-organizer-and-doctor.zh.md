# 通用贡献组织者与只读 doctor 诊断

[English](contribution-organizer-and-doctor.md) | 中文

状态：已实施；包含在当前安装的 Windows 构建中｜2026-12-24；状态同步于 2026-12-26｜来源：用户对 v4.5 的方向决定。实现已进入源码与 `origin/cli-desktop`；这里记录的决策已冻结，没有开放的设计问题。2026-12-26 的架构决定把 FWK core 作为提供 prompt 接口点的底层插件：`dafeiyu` 拥有宿主层中立 `name` 兜底与按 agent 的 `promptVariables` 接口点，其他所有自研 bundle 都依赖 FWK core。

> 目标设计状态（2026-12-31）：本页记录较早实现的 FWK core 贡献机制与 doctor 设计，在替换代码落地前仍是当前实现的历史记录。FWK 的目标设计见 [FWK refresh 工具设计](fwk-refresh-design.zh.md)；凡本页描述 FWK 目标工具、归属、规则承载或所需机制之处，均由该文档取代。`doctor` 仍作为宿主只读诊断保留，不是 FWK 模型工具。

## 用户决定

- 直接删除 FWK core 能力列表，不再修“等待能力门值”。
- `fwk/dafeiyu` 只提供通用贡献接口：提示词段、工具、agent/turn 钩子、释放、作用域等通用能力；不持有功能开关、功能配置或任何具体功能规则。
- FWK core 是提供 prompt 接口点的底层插件；其余所有自研 bundle 都声明对它依赖的 `dsh.bundle.requires`，`dafeiyu` 拥有宿主层中立 `name` 兜底与按 agent 的 `promptVariables` 接口点，personality 通过该接口点贡献配置的 `name`，不再直接注册全局变量。
- 每个功能的主开关归自己的插件：Plugins 页插件行，或该插件自己的配置与页面。
- 诊断提供两个入口：agent 可调用的 `doctor` 工具与用户输入的 `/doctor` 命令，共用同一只读诊断核心。
- 审计报告 P1 第一条（宿主提供可等待运行态的原子能力开关）撤回，被本决定取代。

## 架构

### 通用贡献组织者

`@deepseek-ai/dsh-dafeiyu` 通过 `ctx.dafeiyu` 提供两个方法。`register({ id, create })` 校验非空唯一 id 与 `create` 函数，立即启动 `create(runtime)`，并返回 disposer。`create` 返回通用贡献或 `undefined`。贡献可带 `scope: 'root' | 'all'`、`tools()`、`promptSections(agent)`、`promptVariables(agent)`、`onAgentCreated(agent)`、`onTurnEnd(input)` 与 `dispose()`。组织者按 agent 接线提示词段、提示词变量与 agent 钩子，把工具注册在宿主工具注册表上一次以保持预设 `tool-face` 规则生效，在子 agent 上拒绝 root 作用域工具，在会话内串行分发完成的回合，隔离失败，阻止被取代的激活 generation 发布，在贡献激活时接线存活 agent（空闲 agent 立即，忙碌 agent 在回合结束后），串行执行重载（`app-boot/config-reload`），等待异步 dispose 后再重建，卸载时撤销全部注册。组织者通过可选的 `systemPrompt` 注入注册宿主层中立的 `name` 提示词变量（`an AI agent`）并随组织者一起移除，使引用 `{{name}}` 的 preset 模板在可选 personality 能力停用、卸载或重载期间仍可组装；没有 `systemPrompt` 的组合仍可启动。贡献的 `promptVariables(agent)` 条目注册在 `agent.ctx.systemPrompt` 上，在接线期间覆盖该兜底。`status()` 是同步只读快照，返回每个已注册项的 `id`、`state`（`starting`、`active`、`failed`、`stopped`）、可选一行失败摘要与可选最近回合时间戳。

组织者没有 `capabilities.<id>.enabled` 字段、没有 `enabledByDefault`、没有契约版本、没有 label/description 元数据、没有设置分区链接、没有启用门 API、没有 `loader/volatile-update` 门值协调，也没有 `remote.dafeiyu` 状态命名空间。它不知道任何功能名称或功能规则。行 schema 不声明任何字段。

### 各插件自管开关

每个提供方在自己的插件行启用并加载期间注册通用贡献，在卸载或自己的配置关闭该功能时注销。Plugins 页插件开关是唯一主启用入口，没有第二个组织者级开关或中间态。

| 提供方 | 贡献 id | 行为 |
|---|---|---|
| `memory` | `memory` | 行启用期间注册固定提示词段与三件记忆工具；`/memory` 注册在同一行生命周期上。 |
| `personality` | `personality` | 行启用期间注册人格提示词段、经 `promptVariables` 贡献 `name` 提示词变量，并注册 `personality_analyze` / `personality_apply`；停用、卸载或重载期间保留组织者的中性 `name` 兜底，重新启用时在存活 agent 上恢复配置名或缺省名。 |
| `persona-card` | `persona`、`director` | 行自己的 volatile `enabled` 选项默认 `false`，只有在该行自己的设置页设为 true 才启用 `persona` 提示词段与 `persona_state` 工具；`director` 保持出厂默认行为；`/persona` 与 `/director` 随插件行生命周期启停。 |
| `token-calculator` | `tokens` | 行启用期间注册 `count_tokens`；`/tokens` 随同一生命周期启停。 |
| `tool-dsh-store` | `store.rules`、`store.skills`、`store.index` | 行启用期间注册 `manage_rules`、`manage_skills` 与 `workspace_index`；只读规则 Remote 保持独立。 |
| `workspace-tools` | `workspace-tools` | 行启用期间注册其工具与工作区提示词段。 |
| `doctor` | `doctor` | 由 FWK core 挂载；行启用期间注册 `doctor` 工具与 `/doctor` 命令。 |

功能命令仍归所属插件所有，与工具、提示词段随同一插件行启停。

### FWK core 页面

`ui-dafeiyu` 只为 `@deepseek-ai/dsh-uitstalie-fwk-core` 贡献 `plugins.bundle.config` 页面外壳，并声明 `fwkCore.dsh` 子 slot。页面不渲染能力列表、状态列表、开关、组织者表单或提供方设置链接。`ui-tool-dsh-store` 仍通过该 slot 贡献 `.dsh` 设置（`store-atom.ensureRoot`、`tool-dsh-store.indexRoot`）与只读工作区规则浏览器，因此 `.dsh` 设置与规则浏览保持可用。

### 只读 doctor

`@deepseek-ai/dsh-doctor` 由 FWK core bundle 作为 `doctor` 行装配。核心 `collectDoctorReport(ctx)` 读取 `ctx.dafeiyu.status()`、`ctx.dafeiyu.legacyConfig()`，并在组合提供时读取 `ctx.pluginManager.listBundles({ names })` 与 `ctx.pluginManager.listPlugins()`。它返回一份稳定排序的结构化报告：`healthy`、`bundles`、`contributions` 与 `issues`。bundle 按名称排序，贡献按 id 排序，问题按严重程度、代码、主题与说明排序。bundle 事实报告安装、选中、实时启用、可用性与管理错误；贡献事实报告状态与失败摘要；问题覆盖失败/启动中/已停止的贡献、被停用或缺失的 bundle、bundle 依赖阻止、缺失或失败的行、plugin manager 可用性与陈旧旧配置。报告从不包含配置值或凭据。

`doctor` 工具是一条带 `minRole: 'agent'` 的通用 `ctx.dafeiyu` 贡献，因此既有宿主工具面、预设 `tool-face` 与角色规则不变。`/doctor` 是注册在同一插件行上的命令。两者都调用 `collectDoctorReport(ctx)`；工具返回结构化报告，渲染文本与 `/doctor` 返回的文本相同。没有问题时报 `Doctor: healthy — no issues found.`，否则列出每个健康项与失败原因。核心不写配置、不修复、不重建贡献，也不依赖被检查功能是否启用。关闭 FWK core 时 doctor 工具与命令随 bundle 撤下；重新启用时恢复。

## 旧配置兼容策略

`dafeiyu` 行 schema 不声明任何受支持字段。既有 profile 仍可能带 `dafeiyu.capabilities.<id>.enabled`。启动不会失败：组织者忽略陈旧键，不解释也不应用它们，在启动日志告警一次并列出陈旧键名，并通过 `ctx.dafeiyu.legacyConfig()` 暴露排序后的键名。doctor 报告按每个 `dafeiyu.capabilities.<id>` 主题列出 `legacy-capability-config` 警告。这些键下的值从不作为开关读取、校验或返回。诊断不编辑也不删除 profile 配置。用户从 profile 删除 `dafeiyu.capabilities`，改用插件行或各插件自己的设置页启用或停用各功能。生成的配置目录只列出空的 `dafeiyu` 行 schema 与新的插件内字段，例如 `persona-card.enabled`。

## 被取代的审计改进方向

[插件原子动作审查报告](plugin-atomic-action-audit.zh.md) 的历史证据保持不变。以下改进方向已撤回或被取代，不再是工作项：

- P1 第一条（宿主提供可等待运行时终态的组织者能力开关原子）撤回；能力列表与通用门被删除而不是修复。
- 跨包共性问题第 2 条中关于 `ui-dafeiyu`/`dafeiyu` 开关等待与第 4 条中关于组织者门 `settle` 的部分，随门移除而不再适用。
- 后续任何关于修改能力门值、能力列表条目或 `enabledByDefault`/`capabilities.<id>.enabled` 开关的改进方向不再适用；功能只通过自己的插件行或自身配置启停。
- 审计的 P1 已全部修复或撤回；保留的 P2/P3 是待用户审阅与选择的改进方向，尚未批准、尚未实施。本决定不重新打开已撤回的能力门事项。
