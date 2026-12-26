---
description: "Offline DeepSeek V4 tokenizer: the bundled 128k-vocabulary byte-level BPE asset and the counting helpers used by the token calculator and preset budget gates."
kind: "package-reference"
---

# @deepseek-ai/dsh-deepseek-tokenizer

English | [中文](README.zh.md)

## Summary

`dsh-deepseek-tokenizer` owns the offline DeepSeek V4 tokenizer used by the token-calculator plugin and the repository's preset-face budget gate. It bundles the model's byte-level BPE tokenizer (128,000 vocabulary entries, 127,741 merges, 1,283 added tokens) as a gzipped asset and exposes lazy loading plus exact counting. It has no tool, prompt, or plugin-row surface.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Dev Note](#dev-note)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## Use this package

```ts
import { countTokens } from '@deepseek-ai/dsh-deepseek-tokenizer'

const count = countTokens('Hello!')
```

The package has no configuration and writes nothing. `countTokens` returns tokens, UTF-16 characters, and UTF-8 bytes; `encodeTokens` returns token ids; `loadTokenizer` loads and caches the asset. `addSpecialTokens` prepends BOS only when requested.

<a id="understand-the-implementation"></a>
## Understand the implementation

- `src/tokenizer.ts` loads `assets/deepseek-v4.tokenizer.json.gz` lazily (about 1.9 MiB compressed, 6.4 MiB parsed) and caches it for the process. The file is the HuggingFace `LlamaTokenizerFast` tokenizer shipped with DeepSeek V4; no network, Python, or native binding is involved.
- The pretokenizer is the tokenizer's own chain: `Split` on runs of one to three digits, `Split` on CJK runs, the long word/punctuation/whitespace regex, then `ByteLevel` (no regex). Ignoring that chain changes counts on mixed scripts.
- Byte-level BPE maps UTF-8 bytes through the GPT-2 byte table, then applies merged-pair ranks; added tokens are matched literally before BPE and count as one token each.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The reference counts in `tests/tokenizer.spec.ts` were produced with the HuggingFace `tokenizers` 0.22.2 implementation over the same `tokenizer.json`; a deliberate tokenizer update must refresh them together with the asset.

</details>

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **DeepSeek V4 only** — the asset is that model's tokenizer. Another provider or a future tokenizer revision needs its own asset.
- **No chat-template framing** — the count covers the text as given. Role markers, tool-call scaffolding, and image tokens are deployment concerns.
- **Synchronous** — counting runs on the calling thread; callers cap the input size when they expose it to a model.
