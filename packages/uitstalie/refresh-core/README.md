---
description: "Neutral refresh protocol kernel shared by FWK refresh and memory refresh_global: scan projection, in-memory bound candidates, session-evidence verification, immutable archives and audits."
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh-core

English | [中文](README.zh.md)

## Summary

`dsh-refresh-core` owns the mechanics shared by the workspace `refresh` tool and the global-memory `refresh_global` tool. It is a plain library with no capability registration: FWK and the memory provider each register their own tool over this kernel. The kernel projects read-only scans, resolves host-recorded session evidence through the optional `sessionQuery` service, keeps single-use candidates in process memory bound to local user, session, workspace, and target, writes create-if-absent archives and audits, revalidates each item before apply, and reports per-item `retired`, `stale`, `failed`, and `not_attempted` outcomes. It has no dependency on the memory package.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

Owning plugins construct one `RefreshEngine` per plugin instance with an adapter factory `(session, workspace) => RefreshDomainAdapter`, or call `createRefreshTool` to obtain a tool definition plus a candidate-store disposer. The adapter owns four domain operations: `scan`, `read`, `archive`, `retire`, plus `isWritable`. Rules, skills, and terms come from the FWK refresh adapter; active global entries come from the memory provider's adapter. The kernel never imports either domain implementation.

`RefreshEngine` exposes `scan(session, workspace, signal)`, `propose(session, workspace, input, signal)`, and `apply(session, workspace, candidateIds, signal)`. Candidate ids are opaque `rc-` prefixed random values held only in this instance; TTL is configured by the owning plugin (`candidateTtlMs`, default ten minutes). Unload or process restart drops every live candidate.

<a id="understand-the-implementation"></a>

## Understand the implementation

- `src/engine.ts` owns scan projection, candidate binding and one-time consumption, plan/step/result ordering, stale revalidation, and per-item result merging.
- `src/evidence.ts` reads one host event through `sessionQuery.readEvent`, verifies session id, sequence, time, role, source kind, verbatim excerpt, success and owning tool for `tool/result` evidence, and enforces strictly later evidence and real-user-only retirement for rules, skills, conventions, and preferences. Real-user evidence requires host-recorded `source.kind === 'user'`; workspace-message injection uses the distinct `workspace-message` source kind.
- `src/archive.ts` writes exact active text and a manifest under `.dsh/refresh/archive/<runId>/<candidateId>/` with create-if-absent, reads back both, and compares content digest before the domain may retire the target.
- `src/file-store.ts` performs every archive and audit write as a conditional create over `ctx.dshStore` and reads back verified content; existing paths are never overwritten.
- `src/context.ts` computes content digest digests, local user identity, and caller workspace resolution; `src/tool.ts` builds the shared tool schema, argument validation, rendering, and `scan`/`propose`/`apply` dispatch.
- Audit plans are written before the first archive or active change: `.dsh/refresh/audit/<runId>/plan.json` for workspace runs and `$DSH_HOME/memory/refresh/audit/<runId>/plan.json` for global runs. Archive checkpoints and per-item results are separate immutable files, so a crash between steps leaves the plan, archive, and last completed step readable.

<a id="model-experience"></a>

## Model Experience

### The shared refresh protocol tools

#### What the model sees

The model sees one tool per owning domain. Both tools expose only `action: scan | propose | apply` with stable references returned by scan. Scan output lists per-domain availability and target references, versions, digests, effective times, and summaries. Propose returns the opaque candidate id and an exact preview labelled with `reasonAuthor: agent judgment`, the exact active text, resolved evidence, archive location, retention statement, and restore instruction. Apply returns the run id, audit path, per-item status, archive/active locations, last completed step, and restore details.

#### Token effect

The kernel adds no tool or prompt section itself; each owning plugin contributes one fixed tool schema to root agents where it is mounted. Results are bounded to per-domain availability, scanned targets, previews, and per-item results.

#### KV Cache effect

Neither owning tool changes prompt sections or earlier messages. Tool schemas stay stable and call results are appended as ordinary tool results after the reusable prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Candidates are process-local; a restart or unload invalidates them.
- Effective times for rules and skills come from a write time bound to the observed store version or the backend's modification time; when neither is available, observation evidence cannot retire the target.
- Evidence verification is mechanical; semantic sufficiency stays the calling agent's judgment.
- No UI, slash command, RPC, timer, or automatic hook is part of this kernel.

<a id="dev-note"></a>

### Dev Note

Tests cover read-only scan/propose, evidence rejection, candidate binding, replay/expiry, stale changes, archive failure and partial failure audit readability. Run `pnpm exec vitest run packages/uitstalie/refresh/tests packages/uitstalie/memory/tests/refresh-global.spec.ts`.
