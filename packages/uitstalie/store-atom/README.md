---
description: "The .dsh store atom: the dshStore base interface with the global ($DSH_HOME) and workspace (.dsh) scopes, project-root discovery, path confinement, namespace authoring checks (rules, skills, projects), and conditional writes."
kind: "package-reference"
---

# @deepseek-ai/dsh-store-atom

English | [中文](README.zh.md)

## Summary

`store-atom` owns the `.dsh` store behind `ctx.dshStore`: project-root discovery, path confinement, store operations, `rules`, `skills`, and `projects` checks, and the session sandbox gate. It recognizes exactly two roots: `$DSH_HOME` (`global`) and `<projectRoot>/.dsh` (`workspace`). **Store writes are conditional:** creation uses `createIfAbsent`, replacement requires the observed `expected` version, file deletion uses the observed version, and unconditional overwrite is unsupported. Domain tools and the sidebar Remote reuse this interface.

It provides `ctx.dshStore` and has no model surface of its own. The branch composition mounts it in the `web-app` layer before the tool that consumes it; consumers declare `inject: ['dshStore']`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Mount the row once per composition, before any consumer of `ctx.dshStore`:

```yaml
- id: store-atom
  name: '@deepseek-ai/dsh-store-atom'
  config:
    ensureRoot: true
```

A provider then reads and writes its own area with a store-relative path. The workspace scope is the default; the global scope takes `{ scope: 'global' }`, and a **write** passes the calling session so its sandbox mode gates the call (the root is still `$DSH_HOME`):

```ts
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { DshStore } from '@deepseek-ai/dsh-store-atom'

declare const ctx: Context & { dshStore: DshStore }
declare const session: Session
declare const signal: AbortSignal
const text = '# Memory\n'
const read = await ctx.dshStore.readFile(session, 'memory/sessions/MEMORY.md', { signal })
const written = read.version === undefined
  ? await ctx.dshStore.createFile(session, 'memory/sessions/MEMORY.md', text, { signal })
  : await ctx.dshStore.writeFile(session, 'memory/sessions/MEMORY.md', text, { expected: read.version, signal })
const globalRead = await ctx.dshStore.readFile(undefined, 'personality/PERSONALITY.md', { scope: 'global' })
const globalWrite = await ctx.dshStore.writeObserved(session, 'personality/PERSONALITY.md', text, {
  ...(globalRead.version === undefined ? {} : { expected: globalRead.version }),
  scope: 'global',
})
```

`createFile` always uses `createIfAbsent` and reports an existing target as `FS_ALREADY_EXISTS`; `writeFile` requires `expected` (the version an earlier read or write returned) and uses `replaceIfVersion`; a missing target reports `FS_NOT_FOUND` and a changed target reports `FS_STALE_VERSION`. `writeObserved` makes the same observation explicit without a bypass: an observed version replaces that exact version, while an omitted version means the caller observed absence and creates only if absent. `remove` requires `expected` for a regular file and uses the guarded `deleteFile`; directory cleanup keeps recursive semantics. Rules and skills are authored through the domain atoms `createRule` / `replaceRule` / `deleteRule` and `createSkill` / `replaceSkill` / `deleteSkill`, which validate the namespace and frontmatter, refuse duplicate rule text and duplicate skill names under a per-root domain lock, and then persist conditionally. Generic file tools and raw `ctx.fs` mutations touching `.dsh/rules` or `.dsh/skills` are refused with a pointer to `manage_rules` / `manage_skills`; reads and unrelated `.dsh` paths are unaffected. `ensureRoot` controls whether a writable session gets `<projectRoot>/.dsh` created on its first mutation (writes are prepared lazily; the atom never subscribes to the agent lifecycle); a global `prepare('global')` creates `$DSH_HOME` itself.

## Understand the implementation

- `src/service.ts` — the service itself: root resolution, the operations, the policy gate, and the `dshStore` interface.
- `src/paths.ts` — store-relative path normalization and confinement rejects absolute paths, `..`, drive letters, and reserved device names.
- `src/namespaces.ts` — authoring checks for `rules/**`, `skills/**`, and `projects/**`, and the `memory` area reserved for the memory capability (artifact publication refuses it).
- `src/policy.ts` — resolves the session's sandbox policy and refuses mutations for a `read-only` session with the shared denial marker.
- `src/rules.ts` — workspace-rules discovery for `.dsh/rules/**` (path order, trimmed-content deduplication, per-file cap, set digest). The atom's own duplicate check and the instructions loader consume the same scan, so the atom owns the rules area without depending on an instruction provider.
- `src/store-ops.ts` — the filesystem operations shared by the service and the Remote.
- `src/boundary.ts` — the reserved-namespace write boundary: the model-tool guard, the filesystem intent guards, and the wrapper that refuses raw `ctx.fs` mutations of `.dsh/rules` / `.dsh/skills` while the store atom's own validated writes use the pre-boundary primitives.

`projects/**` accepts only `projects/terms.md`, `projects/decisions.md`, `projects/state.md`, and `projects/outputs.md`. `terms.md` must start with its fixed header, accept only headings, blank lines, and entry lines of the documented shape, and hold at most 200 entries. Each generated projection starts with its fixed projection header and a digest line whose 12-hex `body-sha256` matches the body after it. The module exports `isProjectsPath`, `PROJECTS_DIRECTORY`, `PROJECT_DOCUMENT_NAMES`, `PROJECTS_NAMESPACE_PATTERN`, `TERMS_DOCUMENT_HEADER`, `TERMS_ENTRY_PATTERN`, `MAX_TERMS_ENTRIES`, `PROJECTION_HEADERS`, `projectionBodyDigest`, and `renderProjectionDocument`, plus the `ProjectDocumentName` and `ProjectionDocumentName` types.

The `@deepseek-ai/dsh-store-atom/namespaces` subpath exports `RULES_NAMESPACE_PATTERN`, `SKILLS_NAMESPACE_PATTERN`, and `skillFrontmatterName` to sibling packages; the Loader entry keeps only the plugin fields.

The workspace root is `<projectRoot>/.dsh`, where the project root is discovered from the session cwd by the `.git` marker. The global root is `ctx.systemEnvironment.dshHome()` when that atom is mounted, and `resolveDshHome()` (`$DSH_HOME`, else `~/.dsh`) otherwise; a mounted atom also supplies the containment comparison, while an independent composition keeps the atom's own path check. Reads are allowed in every session mode. A workspace write uses the session's policy; a global write keeps that same mode (a `read-only` session still refuses) and grants only `$DSH_HOME`, the store's own root, to the in-process fence for that call, so an ordinary file operation elsewhere under `$DSH_HOME` still cannot reach it.

For read-only refresh, `dshStore.listRules` and `dshStore.listSkills` enumerate managed files with their observed store version, exact text content digest, effective write time, first-line summary, and exact text without creating the root. The write time is recorded in process memory when this store writes the file (bound to the returned version); when no recorded version matches, the optional `FileSystem.modifiedAt` capability supplies the backend modification time and an unknown value is reported as null instead of guessed. `deleteRule` and `deleteSkill` already accept an expected version and perform the guarded `deleteFile` under the per-root domain lock.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the workspace-rules scan whose retained files the always-on instruction source renders into the prompt context, and through the domain tools `manage_rules`, `manage_skills`, and `workspace_index` in [`@deepseek-ai/dsh-tool-dsh-store`](../tool-dsh-store/README.md), which drive this service; `workspace_index` uses `projectRootFor` and `rootFor` for its generated index targets. The store itself builds no message.

#### KV Cache effect

Rules that reach the prompt through the instruction source extend the reusable prefix; a rule edit re-emits that baseline and invalidates reuse from that point. The store's own reads and writes affect no cached prefix.

## Known Limitations and Deferred Work

- **Two roots and no more.** A call addresses `$DSH_HOME` or the session workspace's `.dsh`; there is no third root and no caller-supplied absolute path, so a provider cannot point the store at an arbitrary directory.
- **The global scope is granted, not fenced.** A global write keeps the calling session's mode and the fence grants the store's own root for that one call; the store's path check, not the fence, is what confines the target. A caller that exposes arbitrary store paths can still write anywhere under `$DSH_HOME`.
- **The workspace scope still requires a session.** Root resolution and its write gate derive from the session's project and policy. A global write accepts one optional session for the mode; omitting it uses the deployment default mode, and the root stays `$DSH_HOME` either way.
- **Every write runs the namespace checks.** `createFile`, `writeFile`, and `writeObserved` validate `rules`, `skills`, and `projects` content before persisting, and the rules/skills domain atoms add duplicate refusal and per-root serialization. A plugin that needs a new namespace shape adds it to the atom rather than bypassing validation with a raw filesystem call.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The package was extracted from `@deepseek-ai/dsh-tool-dsh-store` so the store implementation is reused rather than imported from a tool package. The model-facing domain tools and the Remote stay in the tool package as consumers.

</details>
