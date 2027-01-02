---
description: "uitstalie 包组：分支自有的能力与插件：指令来源、.dsh 存储、多协议 LLM 适配器与目录、memory、personality，以及它们的 Web 挂载面，供浏览本组的读者阅读。"
kind: "package-group"
---

# uitstalie/ — 分支自有能力家族

[English](README.md) | 中文

## 概述

`uitstalie` 是本分支自有的包组：本分支在上游 harness 之上新增的能力与插件，而不是上游产品包。宿主侧提供常驻指令来源、`.dsh` 存储服务及其模型工具、自有的多协议 LLM 适配器与 models.dev 目录，以及把 memory 与 personality 接到 root agent（智能体）上的组织者。浏览器侧新增 models.dev 设置页与侧栏 rules 面板。每个包 README 负责各自的包级约定；设计记录放在 [goal/](../../goal/)。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

每行给出包的贡献，以及它挂接的 `ctx` 键或界面。

| 包 | 职责 | ctx 键或挂载面 |
|---|---|---|
| [`agent-instructions-plus`](agent-instructions-plus/README.zh.md) | 把注册的常驻上下文来源（首先是 `.dsh/rules`）追加到原生指令基线 | `ctx.agentContextSources` |
| [`dafeiyu`](dafeiyu/README.zh.md) | 通用贡献组织者：注册表、含提示词变量的按 agent（智能体）接线、宿主层中立 `name` 兜底、轮次分发、失败隔离、重载清理与只读健康快照；无功能门或配置 | `ctx.dafeiyu` |
| [`doctor`](doctor/README.zh.md) | 自研插件包的只读诊断：`doctor` 工具与 `/doctor` 共用同一份结构化健康报告 | `ctx.dafeiyu` 贡献；`/doctor` 命令 |
| [`fwk-core`](fwk-core/README.zh.md) | 合并后的 FWK core 自研内置插件 bundle：通用贡献组织者与 prompt 接口点、doctor 诊断与 `.dsh` 存储、rules 工具、rules 侧栏入口、存储配置 | `dsh.bundle.patch` 行 |
| [`refresh`](refresh/README.zh.md) | FWK 拥有的只读 `refresh` 校验外壳（`list`/`help` 与校验项路由），以及带 P1-P9 lint 与链接目标存在性探测、只返回 `status`/`message` 的 `project_overview` 校验项 | `ctx.dafeiyu` 贡献；`ctx.refresh` 注册 |
| [`refresh-core`](refresh-core/README.zh.md) | 保留给 memory refresh_global 的中立 refresh 协议内核：候选、证据校验、不可变归档与审计 | 普通库 |
| [`home-backup`](home-backup/README.zh.md) | 把 sessions、storages 与 profile 配置定时快照到 `$DSH_HOME` 之外，并保留有限份数 | 宿主定时器；不注册 `ctx` 键 |
| [`home-backup-bundle`](home-backup-bundle/README.zh.md) | FWK home backup 自研内置插件 bundle：组合 `home-backup` 并依赖 FWK core | `dsh.bundle.patch` 行 |
| [`llm-plus`](llm-plus/README.zh.md) | 自有的多协议 LLM 适配器，带 OAuth 登录流与热更新的路由 | 注册到 `ctx.llm` |
| [`memory`](memory/README.zh.md) | 只留全局的记忆能力：固定提示词段、`memory_write`/`memory_forget`/`memory_search` 三件工具、`$DSH_HOME/memory/GLOBAL.md` 及其归档，以及旧文件迁移命令 | 注册到 `ctx.dafeiyu` |
| [`memory-bundle`](memory-bundle/README.zh.md) | 大肥鱼 memory 自研内置插件 bundle：组合 `memory` 与 `ui-memory` 并依赖 FWK core | `dsh.bundle.patch` 行 |
| [`models-dev`](models-dev/README.zh.md) | models.dev 目录服务：启动拉取、磁盘缓存回落、路由默认值与额外请求参数 | `ctx.modelsDev` |
| [`models`](models/README.zh.md) | FWK models 自研内置插件 bundle：把 `models-dev`、`llm-plus` 与 `ui-models-dev` 组合为一个可移除插件，并依赖 FWK core | `dsh.bundle.patch` 行 |
| [`personality`](personality/README.zh.md) | 人格能力提供者：全局 `PERSONALITY.md`、`OUTPUT_STYLE.yaml` 与 `WRITING_RULES.yaml`、三个提示词段，以及 analyze/apply 工具 | 注册到 `ctx.dafeiyu` |
| [`persona-card`](persona-card/README.zh.md) | 角色扮演角色卡格式：纯 `persona/v1` 校验/渲染器、安全的 Character Card V2/V3 JSON 导入器，以及带 `/persona` 选择、卡目录 watcher、persona 状态与 depth-0 `/director` 导演注的 per-session provider（不是部署 persona 预设） | 注册到 `ctx.dafeiyu` |
| [`personality-bundle`](personality-bundle/README.zh.md) | 大肥鱼 personality 自研内置插件 bundle：组合 `personality`、`ui-personality` 与 `persona-card`，依赖 FWK core | `dsh.bundle.patch` 行 |
| [`store-atom`](store-atom/README.zh.md) | `.dsh` 存储原子：`dshStore` 基础接口，含项目根发现、路径围栏、`rules`、`skills` 与 `projects` 命名空间撰写校验、工作区规则发现与带版本守卫的读写 | `ctx.dshStore` |
| [`system-environment`](system-environment/README.zh.md) | 宿主环境原子：平台事实、路径拼写与比较、环境变量查找，以及用户 home 与 Harness home | `ctx.systemEnvironment` |
| [`token-calculator`](token-calculator/README.zh.md) | 离线 DeepSeek V4 token 计算器内部包：内置 byte-level BPE 分词器、`count_tokens` 工具，以及用于提示词预算的 `/tokens` 命令 | 注册到 `ctx.dafeiyu` |
| [`token-calculator-bundle`](token-calculator-bundle/README.zh.md) | FWK token calculator 自研内置插件 bundle：组合 `token-calculator` 并依赖 FWK core | `dsh.bundle.patch` 行 |
| [`tool-dsh-store`](tool-dsh-store/README.zh.md) | 面向模型的 `.dsh` 领域工具（`manage_rules`、`manage_skills` 与 `workspace_index`），以及基于存储原子的只读 rules Remote | `ctx.dshStore` 消费方 |
| [`tool-writing-lint`](tool-writing-lint/README.zh.md) | 注册 `writing_lint` 工具，对指定文件运行内置写作检查器，并通过自带读取器读取用户写作规则 | 注册到 `ctx.tools` |
| [`ui-dafeiyu`](ui-dafeiyu/README.zh.md) | FWK core bundle 页外壳：承载 `.dsh` 规则与存储配置段；无能力列表或组织者开关 | `plugins.bundle.config` |
| [`ui-memory`](ui-memory/README.zh.md) | memory 插件页：编辑 provider 的 volatile 窗口、保留会话数、预算与摘要模型字段 | `plugins.bundle.config` |
| [`ui-personality`](ui-personality/README.zh.md) | 由 personality Remote 命名空间与配置表单支撑的 personality bundle 页，含输出风格、写作规则与角色卡标签页 | `plugins.bundle.config` |
| [`ui-models-dev`](ui-models-dev/README.zh.md) | bundle 配置页：浏览目录并把选中的提供商物化为 `llm-plus` 路由 | `plugins.bundle.config` |
| [`ui-tool-dsh-store`](ui-tool-dsh-store/README.zh.md) | `.dsh` 设置、规则浏览器，以及读取工作区 `.dsh/rules` 的 Web 侧栏入口 | `fwkCore.dsh` slot；工作区行菜单 |
| [`workspace-file`](workspace-file/README.zh.md) | 工作区只读视图与项目校验 | `ctx.workspaceFile` |
| [`workspace-taskmanager`](workspace-taskmanager/README.zh.md) | 无锁任务生命周期、回执、持久消息、产物、总览、判断、状态卡与会话派发控制；不写 `.dsh/projects`，不提供租约保护 | 注册到 `ctx.dafeiyu` |
| [`workspace-tools`](workspace-tools/README.zh.md) | 保留旧 workspace 工具包作为过渡门面与兼容导出 | 兼容包 |
| [`workspace-bundle`](workspace-bundle/README.zh.md) | FWK workspace bundle：挂载无锁 `workspace-taskmanager` 与旧 `workspace_records` 门面，并依赖 FWK core | `dsh.bundle.patch` 行 |
| [`writing-lint-bundle`](writing-lint-bundle/README.zh.md) | FWK writing lint 自研内置插件 bundle：组合 `tool-writing-lint` 并依赖 FWK core | `dsh.bundle.patch` 行 |

-----

<a id="related-documentation"></a>
## 相关文档

- [记忆层设计](../../goal/memory.md)：`dsh-memory` 背后的遗忘窗口、`.dsh/memory` 存储、摘要分层与工具面。
- [角色扮演 persona 卡设计](../../goal/persona.md)：助手侧卡格式、CCv2/V3 安全导入与部署 persona 的边界。
- [人格层重写设计](../../docs/design/dafeiyu-personality-plugin.zh.md)：`dsh-personality` 背后的全局档案、输出风格、写作规则与 analyze/apply 工具。
- [通用贡献组织者与 doctor 设计](../../docs/design/v4.5/contribution-organizer-and-doctor.zh.md)：通用贡献接口、各插件自管开关、旧配置策略与只读 doctor 双入口。
- [规则与指令来源](../../goal/rules.md)：`.dsh/rules` 如何经指令 seam 进入模型。
- [.dsh 目录插件设计](../../goal/dsh-dir-plugin.md)：`dsh-tool-dsh-store` 背后的存储接口、命名空间校验与领域工具。
- [LLM 流式子系统](../../docs/subsystems/llm-streaming.zh.md)：`llm-plus` 实现的、`models-dev` 为其解析路由的消息、请求与流式分片约定。
- [系统提示词子系统](../../docs/subsystems/system-prompt.zh.md)：`agent-instructions-plus`、`memory` 与 `personality` 贡献的段与来源装配。

-----

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文：点击展开</summary>

本组只由分支补丁层挂载（`packages/bundle/base/cordis.patch.uitstalie.yml` 与 `packages/bundle/web-app/cordis.patch.uitstalie.yml`）。这些包不发布，因此其 API 不承诺上游兼容性。

</details>
