---
description: "FWK refresh agent tool: read-only scan, evidence-validated propose, and archive-first conditional retirement for current-workspace rules, skills, and terms."
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh

English | [中文](README.zh.md)

## Summary

`dsh-refresh` is the FWK-owned `refresh` agent tool. It registers one `refresh` tool through a generic `dafeiyu` contribution with actions `scan`, `propose`, and `apply`; there is no delete action, UI, slash command, RPC, or confirmation card. It manages only the caller's currently registered workspace: `.dsh/rules` and `.dsh/skills` through store-atom, and current `.dsh/projects/terms.md` entries through the optional workspace-tools `workspaceTerms` service. It never reads or writes `$DSH_HOME/memory`, never targets archive or audit files, never edits text, and never touches raw paths, wildcards, parent segments, or another workspace. `doctor` stays unchanged and read-only and never calls refresh.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

FWK core inserts the `refresh` row beside `doctor` and `store-atom`; disabling or unloading that plugin row withdraws the tool and its in-memory candidates. The plugin needs `ctx.dafeiyu` and `ctx.tools`; `ctx.dshStore` and `ctx.workspaceTerms` are read per call so scan can report `unavailable` for an unmounted domain while a mounted domain's read failure is reported as `failed` with its diagnostic. The caller session must resolve to a registered workspace; there is no fallback to another workspace or the global root.

`candidateTtlMs` configures candidate lifetime in milliseconds (default ten minutes). Restart or unload invalidates every candidate. Apply is refused for a read-only session.

<a id="understand-the-implementation"></a>

## Understand the implementation

- `src/index.ts` builds one shared `RefreshEngine` and registers the tool contribution; `src/adapter.ts` implements the workspace domain adapter.
- Scan lists every managed rule and skill file with its observed store version, exact text content digest, effective write time, and first-line summary; terms come from the current `terms.md` snapshot with document version, document digest, line digest, and confirmation-derived effective time. Scan never creates `.dsh`, `refresh/`, archive, or audit paths.
- Propose resolves evidence through `@deepseek-ai/dsh-refresh-core`: only host-recorded events read via `sessionQuery.readEvent` count. Real human decisions require `user/message` with host-recorded `source.kind === 'user'`; workspace/agent deliveries use the distinct `workspace-message` source kind added in dsh-llm and dsh-session-controller, and other injected user-role messages keep their own source kinds. Tool observations require a successful non-error `tool/result` from a workspace-tools tool and can retire only terms declared as `fact`; rules, skills, conventions, and preferences reject them. Evidence must be strictly later than the target effective time and the excerpt must appear verbatim.
- Apply validates the whole selected id subset (unknown, expired, used, duplicate, bound to another user/session/workspace, or read-only are refused), consumes the subset synchronously, writes an immutable `.dsh/refresh/audit/<runId>/plan.json`, then per item re-reads and rechecks version/digest/evidence/newer knowledge. Rules and skills are archived as whole `content.md` plus `manifest.json` under `.dsh/refresh/archive/<runId>/<candidateId>/`; terms archive whole `terms.md` plus `entry.txt`. Archive content is read back and content digest verified before `deleteRule`, `deleteSkill`, or `workspaceTerms.retire` is called with expected version. Each archive checkpoint and result is a separate create-if-absent audit file. Archive failure leaves the target active; archive success with retire conflict/failure reports `stale`/`failed` with both archive and active locations and never retries blindly.
- Restore is human-only: rules via `manage_rules`, skills via `manage_skills`, terms via `workspace_records append`; manifests and audit records name the path, digest, and tool.

<a id="model-experience"></a>

## Model Experience

### The `refresh` tool

#### What the model sees

The model sees one `refresh` tool with `action: scan | propose | apply`. Scan returns domain availability and stable references. Propose returns an opaque single-use candidate id and exact preview with `reasonAuthor: agent judgment`. Apply returns per-item `retired`, `stale`, `failed`, or `not_attempted` with archive/active paths, last completed step, restore details, and counts; it never claims all-or-nothing.

#### Token effect

The tool declaration adds a fixed schema to every root agent in the host tool face where the FWK core bundle is enabled. Scan output is bounded by the managed entry count; propose and apply render concise previews and per-item lines without dumping unrelated content.

#### KV Cache effect

The tool schema is stable and contributes to the tool prefix. Results are ordinary tool results appended after the reusable prefix; no prompt section changes on scan, propose, or apply.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Candidates are process-local and expire after `candidateTtlMs`; replay, unknown, expired, and cross-session/local-user/workspace ids are refused.
- Rules and skills written before the process have effective time from the local backend's modification time when available; an unknown time prevents evidence-based retirement.
- Terms confirmations have date granularity (UTC day start).
- Refresh never rewrites or reformats text and does not touch AGENTS.md, generated indexes, source code, ordinary docs, historical decisions/outputs, in-progress state, session logs, configuration, credentials, archive, or audit files.
- Automatic cleanup, UI, slash commands, RPC, and delete actions are deferred and not provided.

<a id="dev-note"></a>

### Dev Note

The real-composition tests use isolated temporary workspaces and an isolated `$DSH_HOME`, mounting local filesystem, store-atom, the real session query engine, workspace-tools, dafeiyu, and the refresh plugin. Run `pnpm exec vitest run packages/uitstalie/refresh/tests`.
