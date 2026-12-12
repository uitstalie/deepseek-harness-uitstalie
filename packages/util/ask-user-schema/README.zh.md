---
description: "ask-user 工具的参数与答案 schema，由 dsh-tool-ask-user 与工作区感知的 ask_user_question_plus 变体共享，使两个工具保持同一份线上契约。"
kind: "package-library"
---

# @deepseek-ai/dsh-ask-user-schema

[English](README.md) | 中文

## 概述

`askUserQuestionParameters` 与 `askUserQuestionOutputSchema` 是 ask-user 工具的线上 schema。[`dsh-tool-ask-user`](../../interaction/tool-ask-user/README.zh.md) 用它们注册 `ask_user_question`，[`dsh-workspace-tools`](../../uitstalie/workspace-tools/README.zh.md) 用同一份参数和同一份答案形状加上自己的 `forwardedTo` 字段注册 `ask_user_question_plus`。两个工具向宿主 user-questions 服务发出同一种请求，因此 schema 放在本包而不是任一插件入口。本包不注册服务，也不导出插件。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

### 构建工具定义

把参数交给 `defineTool()`，把答案 schema 交给它的输出 schema。追加输出字段的变体展开共享的 `properties` 再附加自己的字段，共享的答案字段因此只有一处定义。

```ts
import { askUserQuestionOutputSchema, askUserQuestionParameters } from '@deepseek-ai/dsh-ask-user-schema'
import { defineTool } from '@deepseek-ai/dsh-tools'

const tool = defineTool({
  name: 'ask_user_question',
  description: 'Ask the user one or more questions before continuing.',
  parameters: askUserQuestionParameters,
  output: {
    schema: askUserQuestionOutputSchema,
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  },
  lease: 'exempt',
  execute: async () => ({ answers: [] }),
})
```

参数只接受宿主服务理解的字段：每项的 `id` 与 `question`，以及可选的 `header`、`options` 与 `multi_select`。答案携带 `id`、选中的标签，以及可选的 `custom` 文本。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>Implementation internals — click to expand</summary>

两个常量都是普通对象，并用 `satisfies` 对照工具 schema 规格检查，因此工具注册表无法表达的字段会在此处编译失败，而不是等到注册时。模块只导入 schema 类型，没有运行时依赖，也没有状态。

### 源码地图

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | 共享的提问参数与答案 schema |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Utility package map](../README.zh.md) — 相邻的无状态辅助库。
- [`dsh-tool-ask-user`](../../interaction/tool-ask-user/README.zh.md) — 注册共享 schema 的宿主工具。
- [`dsh-workspace-tools`](../../uitstalie/workspace-tools/README.zh.md) — 扩展答案的工作区感知变体。

-----

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **本 schema 固定的是线上契约，不是宿主服务签名** — 自带额外字段的提供方应扩展工具定义而不是本模块，因为两个工具读取同一份请求。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>Working context for maintainers — click to expand</summary>

参数与答案 schema 曾各自留在两个工具包内。插件入口不得导出它们——插件入口只导出 Loader 加载的内容——因此共享定义放在这个 leaf 包中。

</details>
