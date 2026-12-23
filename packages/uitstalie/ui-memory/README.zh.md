---
description: "memory 能力的浏览器面：一个插件配置页面，编辑 memory 行的 volatile 窗口、预算与摘要模型字段。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-memory

[English](README.md) | 中文

## 概述

`dsh-client-ui-memory` 是 memory provider 的设置页。它把 `memory` 行 12 个 volatile 字段中的 7 个（detail、brief、forget 的轮次年龄，`MEMORY.md` 保留的会话数，正文预算，以及摘要 provider 与模型）作为一次带修订号的变更保存。其余 5 个（`maxEntries`、`openTtlDays`、`filesTtlDays`、`supersessionMinSharedTags`、`summarizeEveryTurns`）仍留在 profile YAML 里：它们控制保留、清理与摘要频率。它不持有记忆数据，也不注册工具：宿主 provider 在下次写入或摘要时应用保存的值。没有 `configForms` 时，本页显示不可用提示。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

自研 memory bundle 的补丁会连同 `memory` provider 一起插入本行。页面以 `@deepseek-ai/dsh-uitstalie-memory` 为键注册 `plugins.bundle.config`，不注册 `settings.section`，因此 Settings 不包含自研记忆分区。页面随后出现在 memory bundle 的 Plugins 详情页上，能力列表里的 Memory 链接经 `pluginNavigation.openBundle` 使用 provider 的旧 `settings.sectionId` 打开它。关闭 bundle 会随行撤下页面；重新开启恢复两者。

```yaml
- id: ui-memory
  name: '@deepseek-ai/dsh-client-ui-memory'
```

清空字段会清除 profile 覆盖值并回落到 schema 默认值；数字字段不是正整数时保存按钮保持禁用。离开页面会丢弃未保存的暂存编辑。

<a id="understand-the-implementation"></a>

## 理解实现

`src/client/index.ts` 注册 `settings.memory` 文案字典，并以 bundle 包名为键贡献 `plugins.bundle.config` 页面。它从可选的 `configForms` 服务读取 `memory` 行的共享配置表单，因此没有设置服务的组合会显示不可用提示，而不是可点击但无效的控件。

`src/client/settings.ts` 从已接受快照生成文本草稿，标出无法解析的数字字段，并只经一次 `mutate` 调用、以快照修订号为栅栏写入发生变化的字段。`src/client/MemorySection.tsx` 只负责展示：渲染字段、就地校验以及保存与放弃操作，所有文案来自字典；页面卸载时调用放弃操作，从而在离开页面时丢弃未保存的暂存值。

<a id="model-experience"></a>

## 模型体验

无：本页只编辑 memory 行的 volatile 字段，不贡献任何 prompt 文本、工具 schema 或记忆写入；其余全部属于 provider。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **不编辑记忆内容** ： 本页只编辑 provider 配置；`MEMORY.md` 条目由工具与摘要任务写入。
- **表单依赖设置服务** ： 组合未挂载 `configForms` 时，本页显示不可用提示且不提供控件。
- **页面依赖 memory bundle** ： 旧分区 id 映射到自研 memory bundle 页面；未启用该 bundle 时页面与所在行都会被撤下。

<a id="dev-note"></a>

### 开发备注

无。
