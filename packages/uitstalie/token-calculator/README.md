---
description: "DeepSeek V4 token calculator: an offline 128k-vocabulary byte-level BPE tokenizer, the count_tokens tool for budgeting prompts, and the /tokens command for humans."
kind: "package-reference"
---

# @deepseek-ai/dsh-token-calculator

English | [中文](README.zh.md)

## Summary

`token-calculator` measures DeepSeek V4 tokens offline. It bundles the model's byte-level BPE tokenizer (128,000 vocabulary entries, 127,741 merges, 1,283 added tokens) as a gzipped asset, registers the model-facing `count_tokens` tool as one generic `dafeiyu` contribution, and registers `/tokens` for humans on the same plugin row. Use it before spending a prompt budget on system instructions, memory blocks, or generated documents.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

Mount the row next to the organizer; it needs no configuration:

```yaml
- id: token-calculator
  name: '@deepseek-ai/dsh-token-calculator'
```

An agent then sees one tool, and a human can count without the model:

```ts
// count_tokens({ text: 'Hello!' }) -> { tokens: 2, characters: 6, bytes: 6 }
```

```text
/tokens --bos Hello!
3 tokens (6 characters, 6 bytes, with BOS).
```

The row registers one generic `dafeiyu` contribution with id `tokens` while this plugin row is enabled; disabling the row or unloading the plugin withdraws the tool and the `/tokens` command together. There is no organizer capability gate or `capabilities.tokens.enabled` switch. Counting is pure and offline: nothing is written and no model call is made.

Web and Desktop profiles install this package through the `@deepseek-ai/dsh-uitstalie-token-calculator` bundle, which declares `dsh.bundle.requires` on `@deepseek-ai/dsh-uitstalie-fwk-core`; enabling the bundle installs or reuses FWK core before selecting it. The token-calculator row on the Plugins page is its only switch. The package owns no settings form and no bundle cleanup path; removing the bundle only offers the profile-owned tarball copy.

## Understand the implementation

- Counting comes from the native [`@deepseek-ai/dsh-deepseek-tokenizer`](../../llm/deepseek-tokenizer/README.md) package: its lazy-loader reads the bundled DeepSeek V4 byte-level BPE asset (about 1.9 MiB compressed) and caches it for the process.
- The tokenizer's own pretokenizer chain and byte-level BPE live in that package; this capability owns only the model-facing tool, command, and row lifecycle.
- `src/tool.ts` is the `count_tokens` tool: required `text`, optional `addSpecialTokens` (prepends BOS), and a 256 KiB per-call cap so one call cannot block the event loop for long.
- `src/commands.ts` is `/tokens [--bos] <text>`; it shares the same tokenizer and byte cap, and reports usage instead of counting an empty input.
- `src/index.ts` registers the generic contribution and the command on the plugin row's lifecycle; the tool is wired by the organizer per agent, while the command is registered whenever a command registry is composed. Unloading the row withdraws both; loading it again restores both.

## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The reference counts in the native tokenizer package's `tests/tokenizer.spec.ts` were produced with the HuggingFace `tokenizers` 0.22.2 implementation over the same `tokenizer.json`; a deliberate tokenizer update must refresh them together with the asset.

</details>

## Model Experience

### The `count_tokens` tool

#### What the model sees

One tool named `count_tokens` with a required `text` string and an optional `addSpecialTokens` boolean. It answers `N tokens (C characters, B bytes).` The description says the count uses DeepSeek V4's bundled tokenizer, that BOS is excluded by default, and that texts above 256 KiB are refused. A call that exceeds the cap fails with a message that names the cap; nothing is written.

#### Token effect

The tool adds its fixed schema to every request with the token-calculator plugin row enabled (well under 200 tokens). Each call's result is one short line, and the measured text is not echoed back into the context.

#### KV Cache effect

The schema and description are constants, so the tool contributes a stable prefix while it stays enabled. Results are ordinary tool results appended at the tail; enabling or disabling the token-calculator plugin row is what changes the prefix.

## Known Limitations and Deferred Work

- **DeepSeek V4 only** — the asset is that model's tokenizer. Another provider or a future tokenizer revision needs its own asset; counts are not an estimate for other models.
- **No chat-template framing** — the count covers the text as given. Role markers, tool-call scaffolding, and image tokens are deployment concerns; add the relevant text yourself, or pass `addSpecialTokens` only for BOS.
- **Synchronous and capped** — one call measures at most 256 KiB and runs on the host thread (roughly a tenth of a second per 10 KiB of mixed text); larger prompts must be measured in pieces.
- **The asset is bundled** — the package carries about 1.9 MiB compressed so counting works offline; updating the tokenizer means replacing the asset and the reference counts in the tests.
- **No prompt-cost display** — this package exposes counting, not a pricing or UI surface; the settings pages and token badges remain the client's business.
