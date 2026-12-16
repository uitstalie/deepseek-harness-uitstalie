---
description: "The model-facing .dsh store tools (rules and skills domain tools plus the default-off generic tool) and the read-only sidebar Remote over the store atom's dshStore service."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-dsh-store

English | [中文](README.zh.md)

## Summary

`dsh-tool-dsh-store` is the model-facing and sidebar surface over a workspace's `.dsh` directory, which holds project rules, project skills, and runtime snapshots. The store implementation (`ctx.dshStore`, path confinement, the version-guarded `writeFile`, namespace checks, and the session policy gate) lives in [`@deepseek-ai/dsh-store-atom`](../store-atom/README.md); this package consumes it. Its model face is three dafeiyu capabilities: `store.rules` (`manage_rules`) and `store.skills` (`manage_skills`) are enabled by default; the legacy `store` capability carries the generic `tool-dsh-store` tool and is disabled by default, so `capabilities.store.enabled=true` restores it. `store.index` is reserved for the paused `workspace_index` work and is not registered. `remote.dshStore` for the Web sidebar stays separate.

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

Three tools cover the `.dsh` directory. `manage_rules` operates on `.dsh/rules/` and `manage_skills` operates on `.dsh/skills/`; both take an `action` of `list`, `read`, `write`, or `delete` and a path relative to `.dsh`, and a write states its expectation as `expect: create` or `expect: replace`. A rule write must name a Markdown file under `rules/`, carry non-empty text, and not repeat the trimmed text of another rule file. A skill write must name `skills/<name>.md` or `skills/<name>/SKILL.md` and carry YAML frontmatter with `name` and a non-empty `description`; the path name must match the frontmatter `name`. The generic `tool-dsh-store` tool takes an `action` of `create`, `query`, or `delete` and a path relative to `.dsh`: `create` writes a file or makes a folder, `query` lists a folder or reads a file, and `delete` removes a file or a folder — a populated folder only when the call also sets `recursive`. It applies the same namespace checks when it creates a rule or skill and refuses to modify `.dsh/memory`.

### Model capabilities

| Capability | Tool | Default | Surface |
|---|---|---|---|
| `store.rules` | `manage_rules` | enabled | Rules domain tool over `.dsh/rules/` |
| `store.skills` | `manage_skills` | enabled | Skills domain tool over `.dsh/skills/` |
| `store` | `tool-dsh-store` | disabled | Generic `.dsh` escape hatch; `capabilities.store.enabled=true` restores it |
| `store.index` | — | not registered | Reserved for the paused `workspace_index` tool |

Lease classification is action-scoped for `manage_rules` and `manage_skills`: `list` and `read` are read-class calls, while `write` and `delete` are write-class calls. The generic `tool-dsh-store` declares the write class for every action.

### Paths are validated before they are used

`normalizeStorePath` accepts a `.dsh`-relative path and rejects every form that could leave the root or name something different on another platform: absolute POSIX paths and UNC prefixes, Windows drive letters, `..` escapes, `~`, `$`, and `%` expansions, Windows reserved device names, illegal characters, and segments ending in a dot or space. A doubled separator, a `.` segment, and surrounding whitespace are normalized rather than rejected, because they name the same target.

### Store operations

| Operation | Function | Result |
|---|---|---|
| Ensure the root exists | `ensureStoreRoot` | Whether this call created it |
| Create a folder | `createStoreFolder` | `{ path, kind: 'directory' }` |
| Create a file | `createStoreFile` | `{ path, kind: 'file' }` |
| Write a file with an optional version guard (service only) | `writeFile` | `{ path, version }`; a stale `expected` rejects with `FS_STALE_VERSION` |
| Query a target | `queryStoreTarget` | Target kind, direct children, and optionally file text |
| Remove a target | `removeStoreTarget` | `{ path, kind }`; a populated directory requires `recursive` |

The `store-ops` helpers take an absolute path that the path layer has already confined to the root plus the `FileSystem` service; `writeFile` takes the `.dsh`-relative path and resolves it itself, and it is the write path for a plugin that owns a namespace. Every mutation receives the calling session's resolved policy, so a confining provider fences the same call. The `memory/**` area is writable through the service but read-only for the tools: `query` reaches it through the generic tool while `create` and `delete` are refused, and the domain tools accept only rules and skills paths.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The path layer, the store operations, the namespace authoring checks, the policy gate, and the `dshStore` service live in [`@deepseek-ai/dsh-store-atom`](../store-atom/README.md), whose README documents them; this package keeps the model tools and the Remote. `src/rules.ts` and `src/skills.ts` build `manage_rules` and `manage_skills`, and `src/tool.ts` builds the generic `tool-dsh-store` tool with its `memory` reservation: it refuses `create` and `delete` on that prefix, so the reservation lives in the tool layer while the service stays writable. `src/remote.ts` is the read-only Remote namespace the sidebar uses: it is addressed by workspace root because a workspace row may have no session, it checks that root against the Host's workspace registry before reading anything, and its listing is the instruction loader's own retained set, so the panel shows exactly what reaches the model. `src/index.ts` injects `ctx.dshStore`, registers the three capabilities with `ctx.dafeiyu` at `minRole: 'agent'`, and mounts the Remote; an enabled capability registers its tool for the agent and super callers the organizer wires, while `store` stays off until `capabilities.store.enabled=true`.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Workspace store tool

#### What the model sees

By default the model sees two tools: `manage_rules` and `manage_skills`, each with a required `action` of `list`, `read`, `write`, or `delete`, a `path` relative to `.dsh` when the action names a target, `text` for `write`, and `expect` of `create` or `replace` for `write`. A rules list renders `- .dsh/rules/api.md (24 bytes)`, a rule read prints `.dsh/rules/api.md:` followed by its text, a write answers `Created file .dsh/rules/api.md.` or `Replaced file .dsh/rules/api.md.`, a delete answers `Deleted file .dsh/rules/api.md.`, and a missing read answers `Not found: .dsh/rules/absent.md.`; the skills tool renders the same shapes without byte counts. When `capabilities.store.enabled=true`, the model also sees `tool-dsh-store` with a required `action` of `create`, `query`, or `delete`, a required `path` relative to `.dsh`, and optional `target`, `content`, and `recursive`; it answers `Created file .dsh/rules/api.md.`, `Deleted directory .dsh/rules.`, or `Not found: .dsh/rules/absent.md.`, and a folder query lists its direct children as `- file .dsh/rules/api.md (24 bytes)`.

#### Token effect

Fixed schema cost for every visible tool on each request. Results stay small: a folder query grows with the number of direct children, and a file query returns that file's complete text. Leaving `store` disabled keeps only the two smaller domain schemas; enabling it adds the generic tool's schema and result text to every request.

#### KV Cache effect

Prefix-stable while the definitions and visibility are unchanged. Results are ordinary tool results appended after the reusable prefix, so they invalidate no earlier entry.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits describe what the package deliberately does not do.

- **Content checks cover `rules`, `skills`, and `projects`** — a `mcp.json` namespace is deliberately not checked, because no plugin in the harness reads one; validating it would invent a convention instead of protecting an existing consumer. `projects/**` accepts only its four named documents (see [store-atom](../store-atom/README.md)); `writeFile` skips these authoring checks by design, so `workspace_records` validates explicitly.
- **`memory/` is matched without case** — on a case-insensitive filesystem `Memory/...` aliases `memory/...`, so the tools refuse `memory`, `Memory`, and every descendant; the service stays writable for the memory capability.
- **The root is fixed to `.dsh`** — it is not configurable, so one workspace has exactly one store.
- **A read-only session keeps no store root** — creating it is a write, so it appears the first time the session may write, and a query placed before that reports the root as missing.
- **Capabilities gate visibility and every enabled capability is profile-wide** — each tool registers at `minRole: 'agent'`, so agent and super callers in every composition that mounts the plugin see an enabled capability while subagent callers do not; the generic `tool-dsh-store` is absent unless `capabilities.store.enabled=true`, and every enabled capability still resolves the store root from each session.
- **`store.index` is reserved, not registered** — the id is reserved for `workspace_index` while that work is paused, so no tool or capability by that name is registered. `docs/tool-catalog.md` lists all three model tools because its catalog mount enables the `store` capability.
- **Omitting `expected` makes `writeFile` unconditional** — it creates or replaces whatever is there without a staleness check; the `createIfAbsent` guard is a separate `FileSystem.writeText` mapping that the store service does not expose yet.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is non-authoritative working context: open questions and directions that are not decided. Shipped behavior and accepted rationale live in the sections above and in the package code.

- **Whether a `mcp.json` namespace should exist at all** — it would need a consuming plugin before the store could meaningfully validate its contents.

</details>
