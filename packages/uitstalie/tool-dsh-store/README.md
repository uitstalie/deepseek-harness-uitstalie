---
description: "Workspace rule and skill management tools over the .dsh store."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-dsh-store

English | [中文](README.zh.md)

## Summary

`tool-dsh-store` reads and writes workspace rules and skills through [`store-atom`](../store-atom/README.md). The `store.rules` and `store.skills` contributions register `manage_rules` and `manage_skills` respectively. Disabling the plugin withdraws both contributions.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### The .dsh directory is the store

`.dsh` is already this repository's project-level convention: project rules live under `.dsh/rules`, project skills live under `.dsh/skills`, and test fixtures write `.dsh/runtime.json`. The store owns that one directory, so a caller names a target relative to `.dsh` instead of assembling an absolute path. The `dshStore` service is provided by [`@deepseek-ai/dsh-store-atom`](../store-atom/README.md) and injected here; the tools below are its main model-facing consumers.

### What the tool does

`manage_rules` operates on `.dsh/rules/` and `manage_skills` operates on `.dsh/skills/`; both take an `action` of `list`, `read`, `write`, or `delete` and a path relative to `.dsh`, and a write states its expectation as `expect: create` or `expect: replace`. Every write goes through the store atom's domain atoms: create uses `createIfAbsent`, replace reads the file version and uses `replaceIfVersion`, and delete uses the observed version with `deleteFile`; validation, duplicate refusal (trimmed rule text; declared skill name), and per-root serialization run inside those atoms. A rule write must name a Markdown file under `rules/`, carry non-empty text, and not repeat the trimmed text of another rule file. A skill write must name `skills/<name>.md` or `skills/<name>/SKILL.md` and carry YAML frontmatter with `name` and a non-empty `description`; the path name must match the frontmatter `name`. Both tools refuse a path outside their own namespace, including `.dsh/memory`. Generic `write` / `edit` / `apply_patch` / `str_replace_editor` tools and raw `ctx.fs` mutations that target `.dsh/rules` or `.dsh/skills` are refused at the write boundary and pointed at these two tools; reads and other `.dsh` paths stay unaffected.

The index implementation is not registered as a model tool. `workspace_index` takes a required `action` of `status`, `refresh`, or `check`, an optional `scope` (`global`, `workspace`, or `all`, default `all`), optional `dryRun` for `refresh`, and optional `maxEntries` for list caps. It has no `path` parameter: targets are fixed relative to the tool's `indexRoot` configuration (default the store's `$DSH_HOME`) and the calling workspace's `AGENTS.md`. `refresh` builds and validates the complete model (registry, sibling discovery, workspace scan, and marker) before writing any index, structure, or `AGENTS.md` marker, writes structures before the global index only through guarded atomic filesystem writes (`createIfAbsent` or `replaceIfVersion` with the observed version), and returns line-change counts plus explicit truncation records. `global` targets only the index; `workspace` targets only the current workspace's structure and `AGENTS.md` block; `all` writes both. No refresh writes another workspace's structure: a cross-workspace structure request is refused with `WORKSPACE_INDEX_SCOPE_INVALID`. A duplicate, nested, or unpaired `AGENTS.md` block aborts every refresh with `WORKSPACE_INDEX_MARKER_INVALID` before anything is written. A missing `workspaceRegistry` service means an empty registry; a mounted registry whose `list()` throws fails every action with `WORKSPACE_INDEX_REGISTRY_FAILED`, and a failed registry or required scan fails `refresh` and `dryRun` with `WORKSPACE_INDEX_MODEL_INCOMPLETE` instead of publishing an empty or partial index.

### Model capabilities

| Contribution | Tool | Default | Surface |
|---|---|---|---|
| `store.rules` | `manage_rules` | enabled | Rules domain tool over `.dsh/rules/` |
| `store.skills` | `manage_skills` | enabled | Skills domain tool over `.dsh/skills/` |

`list` and `read` inspect files. `write` and `delete` modify them.

### Paths are validated before they are used

`normalizeStorePath` accepts a `.dsh`-relative path and rejects every form that could leave the root or name something different on another platform: absolute POSIX paths and UNC prefixes, Windows drive letters, `..` escapes, `~`, `$`, and `%` expansions, Windows reserved device names, illegal characters, and segments ending in a dot or space. A doubled separator, a `.` segment, and surrounding whitespace are normalized rather than rejected, because they name the same target.

### Store operations

| Operation | Function | Result |
|---|---|---|
| Ensure the root exists | `ensureStoreRoot` | Whether this call created it |
| Create a folder | `createStoreFolder` | `{ path, kind: 'directory' }` |
| Create a file atomically if absent | `createStoreFile` | `{ path, kind: 'file' }`; an existing target rejects with `FS_ALREADY_EXISTS` |
| Replace a file under the required observed version | `writeFile` | `{ path, version }`; a missing target rejects with `FS_NOT_FOUND`, a changed one with `FS_STALE_VERSION` |
| Delete a file under the observed version | `deleteStoreFile` | `{ path, kind: 'file' }`; a stale or missing version rejects |
| Query a target | `queryStoreTarget` | Target kind, direct children, and optionally file text |
| Remove a directory target | `removeStoreTarget` | `{ path, kind: 'directory' }`; a populated directory requires `recursive`, files use `deleteStoreFile` |

The `store-ops` helpers take an absolute path that the path layer has already confined to the root plus the `FileSystem` service; `writeFile` takes the `.dsh`-relative path and resolves it itself, and it is the write path for a plugin that owns a namespace. Every mutation receives the calling session's resolved policy, so a confining provider fences the same call. The `memory/**` area stays writable through the service for the memory capability; the rules and skills tools accept only their own paths. `workspace_index` reuses `ctx.dshStore` for project-root and global-root discovery, but writes its generated files and current-workspace `AGENTS.md` block through the injected `FileSystem` with a policy widened only by the index root and current workspace root; each target still uses a single atomic guarded write.

### Generated workspace index

The global `index.md` has a fixed `updated` / `commit` / `generator` header and four columns (`项目`, `一句话`, `入口`, `状态`). It covers registered workspaces plus non-hidden sibling directories under the same parents; only registered-and-present rows are `活`, all other undecidable rows are `unknown`, and a missing scaffold entry is `absent`. Same-basename workspaces use `<name>-<id8>` folders under `projects/` and name that final structure path in the conflicting row's entry cell. A row cap writes `其余 N 个项目略，完整清单见 <parent>` instead of silently dropping rows.

Each `structure.md` carries `updated`, `commit`, `workspace`, `root`, `generator`, then six sections: `目录构成` (top-level directory counts), `关键文件与入口` (`path:line` anchors), `常用命令` (actual package.json scripts and command text), `最近验证读数`, `已知过期项`, and `不读目录` (existing heavy dependency/build/report directories). Directory, key-file, and command sections use explicit counts; list caps keep the true total and write `其余 N 个略，完整清单见 <coordinate>`. Missing or unreadable git HEAD or package.json becomes `unknown` rather than a guess. `status` reports each generated file's existence, header fields, declared entry count, and one of `fresh` / `stale` / `unknown` / `absent`; `check` returns `ok` and a `problems` array (codes include `stale-entry`, `count-mismatch`, `stale-commit`, `invalid-marker`, `target-missing`, `unknown-value`) instead of throwing for a stale or unknown index. `check` validates `path:line` entries, section counts, commit freshness, the `AGENTS.md` marker block, and missing target files.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`src/api.ts` registers the tools from `src/rules.ts` and `src/skills.ts` with `ctx.dafeiyu` at `minRole: 'agent'`. `src/workspace-index.ts` scans and validates the project index.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Workspace store tool

#### What the model sees

The model sees two tools. `manage_rules` and `manage_skills` each take a required `action` of `list`, `read`, `write`, or `delete`, a `path` relative to `.dsh` when the action names a target, `text` for `write`, and `expect` of `create` or `replace` for `write`. A rules list renders `- .dsh/rules/api.md (24 bytes)`, a rule read prints `.dsh/rules/api.md:` followed by its text, a write answers `Created file .dsh/rules/api.md.` or `Replaced file .dsh/rules/api.md.`, a delete answers `Deleted file .dsh/rules/api.md.`, and a missing read answers `Not found: .dsh/rules/absent.md.`; the skills tool renders the same shapes without byte counts.

#### Token effect

Each request includes the visible tool definitions. Lists grow with the number of files. A read returns the complete file.

#### KV Cache effect

Prefix-stable while the definitions and visibility are unchanged. Results are ordinary tool results appended after the reusable prefix, so they invalidate no earlier entry.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits describe what the package deliberately does not do.

- **Content checks cover `rules`, `skills`, and `projects`** — a `mcp.json` namespace is deliberately not checked, because no plugin in the harness reads one; validating it would invent a convention instead of protecting an existing consumer. `projects/**` accepts only its four named documents (see [store-atom](../store-atom/README.md)), and every store write runs these checks; rules and skills add duplicate refusal and domain serialization.
- **`memory/` stays reserved for the memory capability** — the domain tools accept only `rules/` and `skills/` paths, and artifact publication refuses `memory/` matched without case because a case-insensitive filesystem aliases `Memory/...`; the service stays writable for the memory capability.
- **The root is fixed to `.dsh`** — it is not configurable, so one workspace has exactly one store.
- **A read-only session keeps no store root** — creating it is a write, so it appears the first time the session may write, and a query placed before that reports the root as missing.
- **Plugin enablement controls visibility and every registered contribution is profile-wide** — each tool registers at `minRole: 'agent'`, so agent and super callers in every composition that mounts the plugin see a registered contribution while subagent callers do not; every registered contribution still resolves the store root from each session.
- **The generated index covers current-workspace structures only** — `scope: workspace` / `all` writes `structure.md` and the `AGENTS.md` block only for the calling session's project root; the global index scans every registered workspace and sibling directory read-only, and never writes another workspace's structure. Same-parent siblings are candidates at directory level: registered-and-present rows are `活`, every other undecidable row is `unknown` (never a guessed frozen/deletable state).
- **Git HEAD and package data are read locally** — HEAD comes from `.git/HEAD` plus loose or packed refs; a missing/unreadable git directory or package.json produces `unknown`, which `check` surfaces as an `unknown-value` problem, and `refresh` still writes the rest. `最近验证读数` stays `unknown` and `已知过期项` stays `无` until a verifier supplies machine-recomputable values.
- **Storage writes are conditional** — `writeFile` requires `expected`; `createFile` uses `createIfAbsent`; `writeObserved` treats an omitted version as observed absence and only creates; file deletion requires the observed version. There is no supported unconditional overwrite path, and a conflict fails explicitly instead of being retried into a silent overwrite.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is non-authoritative working context: open questions and directions that are not decided. Shipped behavior and accepted rationale live in the sections above and in the package code.

- **Whether a `mcp.json` namespace should exist at all** — it would need a consuming plugin before the store could meaningfully validate its contents.

</details>
