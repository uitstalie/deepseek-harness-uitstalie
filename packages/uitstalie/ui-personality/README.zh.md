---
description: "Personality 插件页：在 Plugins 页上呈现输出风格、写作规则与角色卡配置。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-personality

[English](README.md) | 中文

## 概述

`dsh-client-ui-personality` 在 Plugins 页注册 personality bundle 页面：一个以 `@deepseek-ai/dsh-uitstalie-personality` 为键的 `plugins.bundle.config` 页，含三个标签面板。输出风格面板通过带版本守卫的 `remote.personality` 命名空间编辑普通与 super 槽位。写作规则面板支持列表、新增、编辑、删除、启用、停用与预览；校验与上限由宿主负责。角色卡面板经 `configForms` 编辑 `persona-card` 行的 volatile 字段 `enabled`、`active` 与 `maxBytes`，并承载角色卡导入/删除区块：选择或粘贴 Character Card V2/V3 JSON，查看宿主给出的真实警告、隔离字段名、内容摘要与摘要值，点击确认后记录设置页批准，并通过带守卫文件写入与 provider 重载安装已批准提案。每个面板各自持有草稿与保存控件，离开页面丢弃暂存编辑。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

在 bundled personality bundle 补丁中与 `personality`、`persona-card` 提供者一起挂载本行。页面出现在 personality bundle 的 Plugins 详情页；Settings 不保留自研输出风格或写作规则入口。

```yaml
- id: ui-personality
  name: '@deepseek-ai/dsh-client-ui-personality'
```

输出风格面板编辑 `tone`、`length`、`leadWithConclusion`、`lists` 与 super 槽位的 `dispatchVoice`，枚举选项来自宿主。写作规则面板编辑规则 id、文本、顺序与启用状态。保存或操作会带上编辑前读取的版本；stale 冲突会重新加载当前状态并显示冲突提示，不覆盖文件。角色卡面板编辑 `active` 与 `maxBytes`，空文本清除覆盖值；personality 行的 `name` 与 `outputStyleLinks` 保持仅 YAML。导入/删除区块预检时零落盘，展示实际警告、隔离字段名、将写入内容摘要、内容摘要值与提案摘要；只有它的确认按钮会记录 UI 批准再安装，取消则拒绝且不写文件。页面自己创建的待确认提案和 agent 创建的提案都可以在这里查看与确认。切换标签保留各面板草稿，离开页面丢弃暂存编辑。

<a id="understand-the-implementation"></a>

## 理解实现

`src/client/index.ts` 在缺少 `remote.personality` 时挂载该命名空间，注册 `settings.output-style`、`settings.writing-rules`、`settings.persona-card` 与 `settings.persona-import` 词典（最后一个提供中英文本，其余六种语言槽位复用英文），并以 `PERSONALITY_BUNDLE_PACKAGE` 为键贡献一个 `plugins.bundle.config` 页面；不注册 `settings.section`。`src/client/PersonalityBundlePage.tsx` 在这一次注册中渲染三个标签面板。`src/client/store.ts`、`src/client/settings.ts` 与 `src/client/persona-import.ts` 的页面控制器只持有视图状态；请求与校验属于宿主，宿主在每个规则视图里返回上限与常驻/按需拆分。`src/client/OutputStyleSection.tsx`、`src/client/WritingRulesSection.tsx`、`src/client/PersonaCardSection.tsx` 与 `src/client/PersonaImportSection.tsx` 只负责呈现，所有文案来自各自词典。导入控制器调用 `remote.personality.listPersonaCards`、`listPersonaCardProposals`、`previewPersonaCardImport`、`previewPersonaCardDelete`、`approvePersonaCardProposal`、`rejectPersonaCardProposal`、`installPersonaCardProposal` 与 `reloadPersonaCards`；确认总是先批准、再安装同一个提案 id。

<a id="model-experience"></a>

## 模型体验

无：这里没有任何内容直接进入模型。页面只调用 `remote.personality`，所有提示词段、工具 schema 与模型可见规则写入都由 personality 提供者负责。

#### KV Cache 影响

无；本包既不装配也不发送 provider 请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **损坏文件在此只读**：无法解析的文件会显示宿主错误并在磁盘修好前拒绝保存。
- **这里不编辑 style 条目**：具体 `style` 条目在 `PERSONALITY.md`；输出风格页只编辑两个 YAML 槽位。
- **写入只刷新页面状态**：与工具一致，保存后的文件在活跃 agent 重新装配时生效；页面不会向在线 agent 推送提示词刷新。
- **角色卡保持默认关闭**：`persona-card` 行自己的 volatile `enabled` 选项默认 `false`；表单同时编辑该选项、volatile `active` 卡 id 与字节预算，导入/删除区块通过带守卫的宿主提案管理卡文件。在这里启用是 persona 贡献唯一的用户开关；组织者没有能力门。导入只支持 V2/V3 JSON（不支持 PNG/CharX），导入/删除词典有中文与英文文案，其余六种语言显示英文。

<a id="dev-note"></a>

### 开发备注

无。
