---
description: "FWK refresh agent tool: fixed self-review rules and read-only writing-rule validation for AGENTS.md and .dsh/ documents."
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh

English | [中文](README.zh.md)

## Summary

`dsh-refresh` is the FWK `refresh` agent tool. It registers a read-only shell through `dafeiyu`: `all` returns fixed self-review rules, `list` reports validation items, `help` adds parameters and writing rules, and item calls route to registered items. The built-in `project_overview` item lints `AGENTS.md` and `.dsh/workspace/index.md` with P1-P9 rules and probes `.dsh/workspace/docs/` link targets without reading them. It never generates, writes, updates, archives, deletes, or modifies documents, keeps no state, and does not touch `.dsh/state.json`. It works only in the caller's registered workspace and provides no UI, slash command, RPC, or confirmation card. `doctor` is unchanged.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

FWK core inserts the `refresh` row beside `doctor` and `system-environment`; disabling or unloading that plugin row withdraws the tool, the built-in item, and the `ctx.refresh` registration service. A profile config reload rebuilds the `dafeiyu` contribution while the item registry and its built-in item stay mounted; only unloading the plugin row disposes the registry. The plugin needs `ctx.dafeiyu` and `ctx.tools`; `ctx.fs` is read per item call and its absence is an explicit failure. The caller session must resolve to a registered workspace; there is no fallback to another workspace.

The plugin provides `ctx.refresh` with `register(item)` for owner subplugins. Registration requires a unique non-empty item name, owner, description, and execute function; the returned disposer removes the item. A validation item provides no owned paths, custom renderer, document writing, or arbitrary operations; its execute function returns only `{ status, message }`. Item-defined parameters travel in the `params` field unchanged; the shell does not validate, normalize, or add item parameters. Item calls are not serialized.

<a id="understand-the-implementation"></a>

## Understand the implementation

- `src/index.ts` provides the item registration service, registers the built-in `project_overview` item, and registers the shell tool through the `dafeiyu` contribution. Other plugins register checks through `ctx.refresh.register`. The lint function and message constants are internal.
- `src/registry.ts` owns item lookup and duplicate-name refusal.
- `src/tool.ts` defines the shell prompt and `all`/`list`/`help`/`item`/`params` schema, returns the fixed `all` rules and list/help summaries, passes `params` through to the selected item, displays the item's `message` directly, and returns only its `status` and `message` for item calls.
- `src/project-overview.ts` reads `AGENTS.md` and `.dsh/workspace/index.md` without writing them, reports `needs_changes` naming missing documents or lint violations with file, line, rule, and fix, probes local link targets in the index for existence under `.dsh/workspace/docs/` without reading their bodies, and returns `ok` only when both documents exist and pass all checks; it never reads or writes `.dsh/state.json`.
- `src/lint.ts` implements P1-P9 over file bytes: target path and strict UTF-8 without NUL (P1), LF only and one trailing newline (P2), one physical line per prose paragraph (P3), unique H1 first with no skipped heading levels or empty headings (P4), balanced fences (P5), AGENTS.md link to `.dsh/workspace/index.md` (P6), absence of legacy `workspace-index` markers (P7), index links resolving to existing files under `.dsh/workspace/docs/` inside the workspace (P8), and index list items carrying a link and non-empty descriptive text (P9). It never writes files.
- `src/workspace.ts` resolves the caller's registered workspace, opens and contains the workspace root, reads raw file bytes, and probes paths inside the workspace; read failures propagate as typed filesystem errors.

<a id="model-experience"></a>

## Model Experience

### The `refresh` tool

#### What the model sees

The model sees one `refresh` tool with optional fields `all`, `list`, `help`, `item`, and `params`, described as: When you need to add, adjust, or modify content in AGENTS.md or .dsh/, use this tool to check writing rules. `all` returns the fixed self-review rules verbatim and cannot be combined with another parameter; `list` returns the available validation items with their names, owners, and descriptions; `help` returns the selected item's name, owner, description, parameters, and writing rules; a validation-item call returns only `status` (`ok` or `needs_changes`) and `message`, and the shell displays `message` directly. The built-in `project_overview` message lists each missing target or each violation's file, line when applicable, P1-P9 rule, and concrete fix, followed by writing guidance. Read failures and internal errors are returned as tool errors, not `needs_changes`.

#### Token effect

The tool declaration adds a fixed schema to every agent, including subagents, in the host tool face where the FWK core bundle is enabled. The schema adds the `all` selector; list and help output grow with the mounted item count and parameter list, validation output grows with diagnostics, and `all` returns its fixed rule text as a tool result.

#### KV Cache effect

The tool schema is stable and contributes to the tool prefix. Results are ordinary tool results appended after the reusable prefix; no prompt section changes on all, list, help, or validation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Content and organization rules are agent writing guidance returned by all, help, and validation messages; `all` does not perform a semantic audit, and lint hard-checks only mechanical rules P1-P9.
- Lint parses Markdown line by line with ATX headings and inline links; setext headings and reference-style links are outside P1-P9.
- **Workspace documents remain agent-owned** — `project_overview` probes link targets and reports mechanical violations; it does not write documents, update the index, or provide a replacement for removed store tools. The native instruction loader injects `AGENTS.md`, while `.dsh/workspace/index.md` is read only when the agent opens it.
- An existing `.dsh/state.json` file is ignored and left untouched; the tool neither reads nor deletes it.

<a id="dev-note"></a>

### Dev Note

The real-composition tests mount the local filesystem, dafeiyu, the refresh plugin, and an in-memory workspace registry over isolated temporary workspaces. Run `pnpm exec vitest run packages/uitstalie/refresh/tests`.
