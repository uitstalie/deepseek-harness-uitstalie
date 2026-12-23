---
description: "Personality 插件页：在 Plugins 页上呈现输出风格、写作规则与角色卡配置。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-personality

[English](README.md) | 中文

## 概述

`dsh-client-ui-personality` 在 Plugins 页注册 personality bundle 页面：一个以 `@deepseek-ai/dsh-uitstalie-personality` 为键的 `plugins.bundle.config` 页，含输出风格、写作规则与角色卡配置三个标签面板。输出风格面板编辑普通与 super 两个槽位，显示来源、缺失与损坏状态，并通过宿主版本守卫保存。写作规则面板支持列表、新增、编辑、删除、启用、停用与预览；上限和校验由宿主负责，并返回常驻与按需规则。角色卡面板经共享的 `configForms` 表单编辑 `persona-card` 行的 volatile 字段 `active` 与 `maxBytes`。输出风格与写作规则面板只调用受控的 `remote.personality` 命名空间，stale 冲突显式提示并重新加载，从不直接读写本地任意路径；每个面板各自持有草稿与保存控件，离开页面丢弃暂存编辑。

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

输出风格面板编辑 `tone`、`length`、`leadWithConclusion`、`lists` 与 super 槽位的 `dispatchVoice`，枚举选项来自宿主。写作规则面板编辑规则 id、文本、顺序与启用状态。保存或操作会带上编辑前读取的版本；stale 冲突会重新加载当前状态并显示冲突提示，不覆盖文件。角色卡面板编辑 `active` 与 `maxBytes`，空文本清除覆盖值；personality 行的 `name` 与 `outputStyleLinks` 保持仅 YAML。切换标签保留各面板草稿，离开页面丢弃暂存编辑。

<a id="understand-the-implementation"></a>

## 理解实现

`src/client/index.ts` 在缺少 `remote.personality` 时挂载该命名空间，注册八种语言的 `settings.output-style`、`settings.writing-rules` 与 `settings.persona-card` 词典，并以 `PERSONALITY_BUNDLE_PACKAGE` 为键贡献一个 `plugins.bundle.config` 页面；不注册 `settings.section`。`src/client/PersonalityBundlePage.tsx` 在这一次注册中渲染三个标签面板。`src/client/store.ts` 与 `src/client/settings.ts` 的页面控制器只持有视图状态；请求与校验属于宿主，宿主在每个规则视图里返回上限与常驻/按需拆分。`src/client/OutputStyleSection.tsx`、`src/client/WritingRulesSection.tsx` 与 `src/client/PersonaCardSection.tsx` 只负责呈现，所有文案来自各自词典。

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
- **角色卡保持默认关闭**：`persona-card` 行保持 `enabledByDefault: false`；表单只编辑它的 volatile `active` 卡 id 与字节预算，卡文件仍在页面之外管理。

<a id="dev-note"></a>

### 开发备注

无。
