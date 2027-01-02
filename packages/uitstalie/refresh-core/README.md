---
description: "Read and conditionally write workspace and global documents, and verify evidence, archives and audit records for refresh_global."
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh-core

English | [中文](README.zh.md)

## Summary

Memory and personality plugins can read a document, create it if absent, or replace the version they read. A conflicting write leaves the other writer’s content intact. The memory provider also uses this library to preview the retirement of a global entry, verify session evidence and record the outcome. The read-only FWK `refresh` validation tool is independent.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

Inject `fs` and `systemEnvironment` in the calling plugin. Import `readDocument` and `writeDocument` from the [package entry](src/index.ts). Workspace paths are relative to `.dsh` at the nearest Git root or, outside Git, the session’s recorded working directory. A missing working directory is an error. For global documents, pass `undefined` for the session and `{ scope: 'global' }` to address `$DSH_HOME`.

`readDocument(ctx, session, path)` returns the normalized path plus text and version for an existing file. Only an absent file returns just the path. Pass the observed version as `expected` to `writeDocument(ctx, session, path, content, options)` to replace that version. Omit it to create a new file. On conflict, read again and review the current content before retrying.

The memory provider calls `createRefreshTool` with a domain adapter and disposes the candidate list on unload. Candidate IDs belong to the proposing user, session, workspace and target. The default lifetime is ten minutes.

<a id="understand-the-implementation"></a>

## Understand the implementation

<details>
<summary>Document writes and retirement checks</summary>

[Document operations](src/documents.ts) use the filesystem provider for path containment and atomic writes. A read-only policy refuses writes. Under `workspace-write`, a global write adds the Harness home to the filesystem grants for that call only.

[The engine](src/engine.ts) verifies [session evidence](src/evidence.ts) through `sessionQuery` and rechecks each target before retirement. [Archive and audit writes](src/file-store.ts) create files without replacing existing ones. The engine writes a plan before changing active entries and records checkpoints and results separately. The [memory adapter](../memory/src/refresh-global.ts) owns the global archive.

</details>

<a id="model-experience"></a>

## Model Experience

### The shared refresh protocol tools

#### What the model sees

The memory provider exposes `refresh_global`. `scan` lists active entries and their references. `propose` returns a single-use candidate ID and a preview with the active text, evidence, reason, archive location and restore instructions. `apply` returns the audit path and each item’s status, last completed step and recovery details.

#### Token effect

The library registers no tools or prompt sections. The memory provider supplies the tool schema and returns only the requested scan, preview or results.

#### KV Cache effect

Tool results append after the reusable prefix. They do not change earlier messages or prompt sections.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Candidates expire on unload or process restart.
- Evidence checks verify the recorded event, not whether its meaning justifies retirement.

<a id="dev-note"></a>

### Dev Note

See [document operation tests](tests/documents.spec.ts) and [global memory refresh tests](../memory/tests/refresh-global.spec.ts).
