---
description: "离线 DeepSeek V4 分词器：随包携带的 128k 词表 byte-level BPE 资产，以及 token calculator 与 preset 预算门禁共用的计数辅助。"
kind: "package-reference"
---

# @deepseek-ai/dsh-deepseek-tokenizer

[English](README.md) | 中文

## 概述

`dsh-deepseek-tokenizer` 拥有 token-calculator 插件与仓库 preset-face 预算门禁共用的离线 DeepSeek V4 分词器。它把模型的 byte-level BPE 分词器（128,000 词表、127,741 merges、1,283 added tokens）作为 gzip 资产随包携带，并暴露懒加载与精确计数。它没有工具、提示词段或插件行面。

## 目录

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [开发备注](#dev-note)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## Use this package

```ts
import { countTokens } from '@deepseek-ai/dsh-deepseek-tokenizer'

const count = countTokens('Hello!')
```

本包没有配置，也不写文件。`countTokens` 返回 token、UTF-16 字符与 UTF-8 字节数；`encodeTokens` 返回 token id；`loadTokenizer` 加载并缓存资产。`addSpecialTokens` 只在明确要求时前置 BOS。

<a id="understand-the-implementation"></a>
## Understand the implementation

- `src/tokenizer.ts` 懒加载 `assets/deepseek-v4.tokenizer.json.gz`（压缩约 1.9 MiB，解析后 6.4 MiB），并在进程内缓存。该文件是 DeepSeek V4 随附的 HuggingFace `LlamaTokenizerFast` tokenizer；不依赖网络、Python 或原生绑定。
- pretokenizer 使用 tokenizer 自带的链：`Split` 一到三位数字、`Split` CJK 连续段、长的词/标点/空白正则，最后是 `ByteLevel`（不启用正则）。忽略这条链会让混合文种的计数偏差。
- byte-level BPE 先按 GPT-2 字节表把 UTF-8 字节映射为符号，再应用 merge rank；added tokens 在 BPE 之前按字面匹配，每个算一个 token。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文：点击展开</summary>

`tests/tokenizer.spec.ts` 里的参考计数由 HuggingFace `tokenizers` 0.22.2 对同一份 `tokenizer.json` 运行得到；有意升级分词器时必须与资产一起刷新。

</details>

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **只支持 DeepSeek V4** — 资产是这一个模型的分词器。换 provider 或分词器新版本需要自己的资产。
- **不含对话模板框架** — 计数覆盖的是给定文本本身。角色标记、工具调用脚手架、图片 token 属于部署层。
- **同步执行** — 计数运行在调用线程上；把它暴露给模型时由调用方限制输入大小。
