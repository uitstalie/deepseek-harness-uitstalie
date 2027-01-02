---
description: "FWK workspace 自研内置插件 bundle：工作区会话、派发任务、消息、产物、项目记录与 super agent 的 read_inputs 顾问，依赖 FWK core。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-workspace

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-uitstalie-workspace` 是 FWK workspace 自研内置插件 bundle。补丁挂载独立无锁的 `workspace-taskmanager`，并保留 `workspace-tools` 作为 `workspace_records` 兼容所有者；bundle 依赖 `@deepseek-ai/dsh-uitstalie-fwk-core`。`workspace-file` 独立拥有 `read_inputs` 与 `.dsh/projects` 只读视图。Web 与 Desktop profile 默认安装并选中该 bundle；Headless、ACP 与 SDK profile 不默认安装。

## 目录

- [使用本包](#use-this-package)
- [存储与移除](#storage-and-removal)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

该 bundle 是 Web 与 Desktop 的 profile 依赖。安装或启用它会先从随附本地 tarball 或已有 profile 依赖解析 FWK core 需求，并把 core 选在 workspace 之前。闭包安装失败时恢复 `package.json` 与 `pnpm-lock.yaml` 且不保存选择。bundle 补丁先挂载 `workspace-taskmanager`，再以 `facadeOnly: true` 挂载旧 `workspace-tools` 兼容行。taskmanager 拥有任务、消息、产物、总览、判断、状态卡与会话工具；旧行提供 `workspace_records` 和 `ask_user_question_plus`，即使 taskmanager 被停用也不恢复旧任务工具。`read_inputs` 由独立的 `workspace-file` 提供。

工作区工具集只有 YAML 行配置，没有 UI 数据通道。它的插件页是带启用开关与 Remove 的标准详情页，不注册 `plugins.bundle.config` 页面，也不注册 `settings.section`。停用 bundle 会撤下两行及各自贡献；启用时恢复。`workspace-file` 仍由 FWK core 独立挂载。能力提供方映射把旧的 `workspace` 与 `workspace-tools` 分区 id 解析到本 bundle 页面。

<a id="storage-and-removal"></a>
## 存储与移除

工作区存储路由、镜像、迁移辅助与活动工作保护位于 `dsh-base` 引用的内置 `@deepseek-ai/dsh-workspace-storage` 包；`workspace-tools` 消费该包，不再拥有路由。因此移除 workspace bundle 会保留现有工作区数据与存储访问。该 bundle 不声明清理路径：工作区记录、会话、存储、项目文档、工作区 `.dsh` rules 与 skills、用户文件及其他 bundle 数据始终保留。Host 只把该 bundle 自有行的 profile patch 覆盖与其 profile 自有 tarball 副本列为可选清理项，默认保留。

工作区会话仍在运行或派发任务仍处于活动状态时，内置保护会阻止移除，并在 Host 方案与 Plugins 确认页列出活动工作；确认按钮在该工作结束前不可提交。没有活动工作时，移除保留全部共享数据，之后可从目录重装并复用这些数据。只勾选 profile 自有 tarball 清理时，只删除该副本，全部工作区数据仍保留。

<a id="model-experience"></a>
## 模型体验

间接通过 workspace-taskmanager 贡献生效，该贡献拥有任务、消息、产物、总览、判断、状态卡与会话工具 schema。

#### KV Cache 影响

该 bundle 本身不定义 schema；taskmanager 行与兼容行各自贡献其所有者的工具与提示词段。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **仅 YAML 配置**：工作区与 super agent 设置没有表单数据通道，继续留在 YAML 行；不虚构表单页面。
- **移除等待活动工作结束**：运行中的工作区会话或活动派发任务会阻止移除；必须先结束或取消该工作，才能执行清理方案。
- **共享数据不是清理项**：工作区记录、会话、存储、项目文档、工作区 `.dsh` 数据与用户文件从不提供删除。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
