---
description: "FWK refresh agent tool: master-command shell with list/help and item routing plus the validation-only project_overview item with P1-P9 lint and .dsh/state.json entries."
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh

English | [中文](README.zh.md)

## Summary

`dsh-refresh` is the FWK-owned `refresh` agent tool. It registers one `refresh` tool through a generic `dafeiyu` contribution as a master-command shell. The shell provides only `list` (sub-maintenance items, total count, owner, description), `help` (item parameters and description), and routing to registered items; subplugins define item parameters, writing rules, validation logic, and operations. The built-in `project_overview` item validates `AGENTS.md` and `.dsh/workspace/index.md` with deterministic P1-P9 mechanical format lint. It never generates, writes, updates, archives, deletes, or modifies documents; its only write is its own `.dsh/state.json` entry when validation passes and coverage changes. It works only in the caller's registered workspace and provides no document tool, UI, slash command, RPC, or confirmation card. `doctor` stays unchanged and read-only and never calls refresh.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

FWK core inserts the `refresh` row beside `doctor` and `store-atom`; disabling or unloading that plugin row withdraws the tool, the built-in item, and the `ctx.refresh` registration service. A profile config reload rebuilds the `dafeiyu` contribution while the item registry and its built-in item stay mounted; only unloading the plugin row disposes the registry. The plugin needs `ctx.dafeiyu` and `ctx.tools`; `ctx.fs` is read per item call and its absence is an explicit failure. The caller session must resolve to a registered workspace; there is no fallback to another workspace.

The plugin provides `ctx.refresh` with `register(item)` for owner subplugins. Registration requires a unique non-empty item name, owner, description, and execute function, and refuses owned-path overlap with an already registered item. The returned disposer removes the item and its owned paths. Item-defined parameters travel in the `params` field unchanged; the shell does not validate, normalize, or add item parameters. Item calls in the same workspace are serialized in registration order.

<a id="understand-the-implementation"></a>

## Understand the implementation

- `src/index.ts` provides the item registration service, registers the built-in `project_overview` item, and registers the shell tool through the `dafeiyu` contribution.
- `src/registry.ts` owns item lookup, duplicate-name refusal, and single-owner owned-path checks over exact paths, directory prefixes, and simple `*`/`**` patterns.
- `src/tool.ts` defines the master-command prompt and `list`/`help`/`item`/`params` schema, returns list/help summaries, passes `params` through to the selected item, and serializes item calls per workspace path.
- `src/project-overview.ts` reads `AGENTS.md` and `.dsh/workspace/index.md` without writing them, reports `missing` for absent files, reports `valid` or `rule-violation` with diagnostics from `src/lint.ts`, computes the coverage digest, and compares or updates only the `project_overview` entry in `.dsh/state.json`. Validation passes only when both documents are valid; state entries are written only when validation passes and the digest is unrecorded or changed.
- `src/lint.ts` implements P1-P9 over file bytes: owned path and strict UTF-8 without NUL (P1), LF only and one trailing newline (P2), one physical line per prose paragraph (P3), unique H1 first with no skipped heading levels or empty headings (P4), balanced fences (P5), AGENTS.md link to `.dsh/workspace/index.md` (P6), absence of legacy `workspace-index` markers (P7), index links resolving to existing files under `.dsh/workspace/docs/` inside the workspace (P8), and index list items carrying a link and non-empty descriptive text (P9). It never writes files.
- `src/state.ts` validates `{ version: 1, subcommands: { <name>: { sha256, updatedAt } } }`, preserves other entries and top-level fields when writing, and computes the digest over `AGENTS.md` plus `.dsh/workspace/` records: sorted `dir:<path>` and `file:<path>:<raw-sha256>` lines joined with newlines then hashed as UTF-8. A malformed state file or failed state write is an explicit failure.

<a id="model-experience"></a>

## Model Experience

### The `refresh` tool

#### What the model sees

The model sees one `refresh` tool with optional fields `list`, `help`, `item`, and `params`. `list` returns the workspace's sub-maintenance items with total count, owner, and description; `help` returns the selected item's parameters and description; an item call routes to the selected item and returns that item's result unchanged. The built-in `project_overview` item returns `valid`, `rule-violation`, or `missing` per document, lint diagnostics with rule id, path, line where addressable, message, and correction guidance, the writing rules for the agent, and the state comparison and update report.

#### Token effect

The tool declaration adds a fixed schema to every root agent in the host tool face where the FWK core bundle is enabled. List and help output grow with the mounted item count and parameter list; validation output grows with the diagnostics of the two fixed target documents.

#### KV Cache effect

The tool schema is stable and contributes to the tool prefix. Results are ordinary tool results appended after the reusable prefix; no prompt section changes on list, help, or validation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Content and organization rules are agent writing guidance returned by help and validation; lint hard-checks only mechanical rules P1-P9 and adds no semantic checks.
- Lint parses Markdown line by line with ATX headings and inline links; setext headings and reference-style links are outside P1-P9.
- Owned-path overlap checks exact paths, directory prefixes, and conservative pattern comparisons; richer pattern intersections await a concrete owner.
- `project_overview` never writes documents, generates files, updates the index, or archives or deletes content; migration of rules into workspace documents, other owner items, retirement of old tools, and real-workspace trials are later design steps.
- Per-workspace serialization is process-local; external processes can still change files or `.dsh/state.json` between reads and writes and are detected on the next call.

<a id="dev-note"></a>

### Dev Note

The real-composition tests mount the local filesystem, dafeiyu, the refresh plugin, and an in-memory workspace registry over isolated temporary workspaces. Run `pnpm exec vitest run packages/uitstalie/refresh/tests`.
