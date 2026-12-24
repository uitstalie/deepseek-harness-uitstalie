---
kind: upgrade-guide
description: "删除 FWK core 能力列表与通用 dafeiyu 能力门；各功能改由自己的插件行或设置启用，旧 dafeiyu.capabilities 配置被忽略并报告。"
---

# 通用贡献组织者与各插件自管开关

[English](guide.md) | 中文

## 变更

FWK core 能力列表与 `dafeiyu.capabilities.<id>.enabled` 组织者门已删除。`dafeiyu` 现在只注册通用贡献（提示词段、工具、agent 与 turn 钩子、释放与作用域），没有功能列表、功能元数据或启用开关。FWK core 插件页只保留 `.dsh` 规则浏览与存储设置。

各功能由 Plugins 页上自己的插件行或自己的插件设置启用或停用。`memory`、`personality`、`persona-card`、`token-calculator`、`tool-dsh-store` 与 `workspace-tools` 行在行启用期间注册通用贡献，其工具、提示词段与斜杠命令随该行撤下与恢复。角色卡保持默认关闭：`persona-card.enabled` 选项默认 `false`，在该行自己的设置页编辑；导演注保持默认行为。

只读诊断提供 agent `doctor` 工具与 `/doctor` 斜杠命令，两者报告同一份结构化 bundle、贡献、依赖与陈旧配置健康报告。两个入口随 FWK core bundle 的启用状态启停。

仍包含 `dafeiyu.capabilities` 的旧 profile 可以正常启动。组织者忽略陈旧键而不是应用它们，在启动日志告警一次并列出键名，并把键名作为 `legacy-capability-config` 暴露给 doctor 报告。这些值从不作为开关读取，也从不返回。

## 迁移

1. 从 profile 的 `cordis.patch.yml`（或任何设置了它的 home/overlay patch）删除 `dafeiyu.capabilities` 段。它不再改变行为，只会作为陈旧配置被报告。
2. 用 Plugins 页上的插件行启用或停用各功能。没有独立开关的功能跟随所属插件行；`token-calculator`、`tool-dsh-store` 与 `workspace-tools` 行随所属行常开，没有额外的组织者开关。
3. 如果角色卡此前通过 `dafeiyu.capabilities.persona.enabled` 启用，在 `persona-card` 行自己的设置页设置 `enabled` 选项（或在 profile patch 写 `persona-card.enabled: true`）。其出厂默认仍为关闭；导演注贡献随该行保持默认开启。
4. 运行 `/doctor` 或 `doctor` 工具，确认报告健康且不再有 `legacy-capability-config` 问题。doctor 从不编辑 profile；由用户删除陈旧键。
