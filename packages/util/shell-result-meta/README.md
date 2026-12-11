---
description: "Reads the terminal fields a settled shell result records in its persisted presentation metadata, so the Host renderer and the Client card present the same exit status and output body."
kind: "package-library"
---

# @deepseek-ai/dsh-shell-result-meta

English | [中文](README.zh.md)

## Summary

Use `shellResultMeta(meta)` to read the output body and process status a settled shell result recorded, instead of re-deriving them from the model-facing text. [`dsh-tool-bash`](../../shell/tool-bash/README.md) writes those fields with the result, and both [`dsh-tool-bash`](../../shell/tool-bash/README.md) and the [`dsh-client-ui-tool`](../../client/ui-tool/README.md) terminal card read them back through this library, so a command whose own output ends in a marker-like line keeps that line and a card never invents a status it was not told. The library registers no service and executes nothing.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Read one settled result

Pass the tool result's persisted `meta` payload to `shellResultMeta()`. A recognized payload yields `{ output, exitCode?, signal? }`; anything else yields `undefined`, and the caller presents the model-facing text without an exit pill.

```ts
import { shellResultMeta } from '@deepseek-ai/dsh-shell-result-meta'

declare const meta: unknown

const terminal = shellResultMeta(meta)
const status = terminal?.signal ?? terminal?.exitCode
```

A payload is recognized only when `output` is a string and the process end is recorded exactly one way: a string `signal` with no `exitCode`, an integer `exitCode`, or `exitCode: null` for a run that ended without one. Any other combination is treated as unrecognized, so a malformed payload cannot produce a fabricated status.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`shellResultMeta()` is a single narrowing over the payload's own fields: it rejects non-records, rejects a non-string `output`, rejects a signal beside an exit code, and accepts an integer or `null` exit code. The declared `ShellResultMeta` interface is the return type; the function never copies the payload and never mutates it.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `ShellResultMeta`, the settled-result narrowing, and its field rules |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Utility package map](../README.md) — adjacent stateless helpers.
- [`dsh-tool-bash`](../../shell/tool-bash/README.md) — records these fields and renders the model-facing result.
- [`dsh-client-ui-tool`](../../client/ui-tool/README.md) — the Client terminal card that reads them.

-----

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The payload is untyped by construction** — a persisted tool result crosses a durable boundary, so the function validates it rather than trusting a static interface; fields recorded before this contract existed report `undefined` and render as plain text.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The copy this library replaced lived in `dsh-tool-bash`'s renderer and in the Client card. Keep one implementation: presentation reads what the producer recorded, and neither side re-parses model-facing text for a status.

</details>
