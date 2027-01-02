# personality、JIRA 退场与 `.dsh` 工具的重排

[English](tool-surface-reorg.md) | 中文

## 1. 范围与结果

本文覆盖被重排的三组工具：

- personality 工具及其两个全局文件；
- JIRA 产品，以及只为它的认领/派发循环存在的 super agent 工具；
- `.dsh` 领域工具。

JIRA 产品一步移除。不保留别名、分阶段移除或兼容层。回滚等于重装上一版；被删除的本地账本与派发历史无法恢复。

## 2. 退场的 JIRA 面

JIRA 模型工具、执行器账本工具、认领/派发工具、super agent 控制与账本工具、三个 JIRA 技能、`/jira` 命令、写守卫、注入行与回合结束账本结算全部移除。`packages/jira` 包与派发核心包删除。Web app 组合不再挂载 JIRA 服务、agent 或面板行，也不再提供执行器预设。

JIRA 只保留云端数据仓：GitHub 上的 cloudstore 仓库及其内容与历史，按数据原样保留，不接入任何工具或流程，不作为设计能力，也不需要凭据或 remote 接入说明。代码中没有 JIRA endpoint、project、tenant 或 timeout 设置；本地账本的路径与审计设置随账本一起移除。

本地 JIRA 账本 `$DSH_HOME/jira` 与 `.superagent` 下的派发历史已删除，不可恢复；没有模型工具读取已删除路径。工作区任务存储从空白开始，不导入旧历史。

受影响的对象：期望旧工具的提示词、技能与评测集；引用 JIRA 行或执行器预设的 profile 与 patch；失去本地数据的 JIRA 面板与 CLI 用户；以及转录里提到旧调用的已存储 Session，新调用返回 `unknown tool`。

## 4. Personality

`personality_analyze` 保持只读并对子代理可用。`personality_apply` 只对 root agent 开放，拥有两个全局文件：只传 `candidates`（画像）或 `writingRules`（规则文件）之一，外加字面量 `confirm: true`。两个文件不与全局记忆合并；它们有各自的生命周期、评审流程与提示词段。

## 6. 最终工具面

| 命名空间 | 所有者 | 成员 |
|---|---|---|
| `memory_*` | 记忆设计 | `memory_write`、`memory_forget`、`memory_search` |
| `personality_*` | 本次改动 | `personality_analyze`、`personality_apply` |
| `manage_rules`、`manage_skills`、`workspace_index` | 本次改动 | 默认启用的领域工具：规则与技能各自限定在自己的命名空间内；`workspace_index` 拥有生成的全局索引、当前工作区结构与 `AGENTS.md` 块 |
| 已退场 | — | JIRA 与 super agent 工具组，无别名 |

## 7. 风险与回滚

- 本地 JIRA 账本与派发历史已删除；删除后不可恢复。云端只保留 cloudstore 数据仓，按数据原样，不接入工具或流程。
- 移除是一个发布，没有分阶段路径。回滚靠重装上一版；被删数据不会回来。
- 仍引用旧工具或 JIRA 行的提示词与预设会显式失败：工具调用返回 `unknown tool`，命名已移除行的 patch 在加载时失败。
- `.dsh` 边界由 store 执行；`.dsh/memory` 下的产物路径被拒绝，而不是被复制。

## 9. 验证

实现改动记录了实际执行的门禁：仓库 typecheck、受影响包测试（工作区工具、personality、memory、角色可见性、组合）、文档同步、配置与插件目录、包路径、升级指南与双语配对。重建组合的工具目录不含任何退场名称，`packages/jira` 不再存在。
