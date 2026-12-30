---
description: "The .dsh store atom: the dshStore base interface with global ($DSH_HOME) and workspace (.dsh) scopes, project-root discovery, path confinement, project-record validation, and conditional writes."
kind: "package-reference"
---

# @deepseek-ai/dsh-store-atom

English | [中文](README.zh.md)

## Summary

`store-atom` owns the `.dsh` store behind `ctx.dshStore`: project-root discovery, path confinement, store operations, project-record validation, and the session sandbox gate. It recognizes exactly two roots: `$DSH_HOME` (`global`) and `<projectRoot>/.dsh` (`workspace`). **Store writes are conditional:** creation uses `createIfAbsent`, replacement requires the observed `expected` version, file deletion uses the observed version, and unconditional overwrite is unsupported.

It provides `ctx.dshStore` and has no model surface of its own. The branch composition mounts it in the `web-app` layer before the tools that consume it; consumers declare `inject: ['dshStore']`.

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

`createFile` always uses `createIfAbsent` and reports an existing target as `FS_ALREADY_EXISTS`; `writeFile` requires `expected` (the version an earlier read or write returned) and uses `replaceIfVersion`; a missing target reports `FS_NOT_FOUND` and a changed target reports `FS_STALE_VERSION`. `writeObserved` makes the same observation explicit without a bypass: an observed version replaces that exact version, while an omitted version means the caller observed absence and creates only if absent. `remove` requires `expected` for a regular file and uses the guarded `deleteFile`; directory cleanup keeps recursive semantics. `ensureRoot` controls whether a writable session gets `<projectRoot>/.dsh` created on its first mutation (writes are prepared lazily; the atom never subscribes to the agent lifecycle); a global `prepare('global')` creates `$DSH_HOME` itself.

## Understand the implementation

- `src/service.ts` — the service itself: root resolution, the operations, the policy gate, and the `dshStore` interface.
- `src/paths.ts` — store-relative path normalization and confinement rejects absolute paths, `..`, drive letters, and reserved device names.
- `src/namespaces.ts` — authoring checks for `projects/**` and the `memory` area owned by the memory capability.
- `src/policy.ts` — resolves the session's sandbox policy and refuses mutations for a `read-only` session with the shared denial marker.
- `src/store-ops.ts` — the filesystem operations shared by the service and its consumers.

`projects/**` accepts only `projects/terms.md`, `projects/decisions.md`, `projects/state.md`, and `projects/outputs.md`. `terms.md` must start with its fixed header, accept only headings, blank lines, and entry lines of the documented shape, and hold at most 200 entries. Each generated projection starts with its fixed projection header and a digest line whose 12-hex `body-sha256` matches the body after it. The module exports `isProjectsPath`, `PROJECTS_DIRECTORY`, `PROJECT_DOCUMENT_NAMES`, `PROJECTS_NAMESPACE_PATTERN`, `TERMS_DOCUMENT_HEADER`, `TERMS_ENTRY_PATTERN`, `MAX_TERMS_ENTRIES`, `PROJECTION_HEADERS`, `projectionBodyDigest`, and `renderProjectionDocument`, plus the `ProjectDocumentName` and `ProjectionDocumentName` types.

The workspace root is `<projectRoot>/.dsh`, where the project root is discovered from the session cwd by the `.git` marker. The global root is `ctx.systemEnvironment.dshHome()` when that atom is mounted, and `resolveDshHome()` (`$DSH_HOME`, else `~/.dsh`) otherwise; a mounted atom also supplies the containment comparison, while an independent composition keeps the atom's own path check. Reads are allowed in every session mode. A workspace write uses the session's policy; a global write keeps that same mode (a `read-only` session still refuses) and grants only `$DSH_HOME`, the store's own root, to the in-process fence for that call, so an ordinary file operation elsewhere under `$DSH_HOME` still cannot reach it.

<a id="model-experience"></a>
## Model Experience

None, as the store has no model tool, prompt section, or instruction source; the workspace document tool `refresh` and the workspace toolset observe the workspace through their own contracts.

#### KV Cache effect

None. The store adds no prompt or tool surface.

## Known Limitations and Deferred Work

- **Two roots and no more.** A call addresses `$DSH_HOME` or the session workspace's `.dsh`; there is no third root and no caller-supplied absolute path, so a provider cannot point the store at an arbitrary directory.
- **The global scope is granted, not fenced.** A global write keeps the calling session's mode and the fence grants the store's own root for that one call; the store's path check, not the fence, is what confines the target. A caller that exposes arbitrary store paths can still write anywhere under `$DSH_HOME`.
- **The workspace scope still requires a session.** Root resolution and its write gate derive from the session's project and policy. A global write accepts one optional session for the mode; omitting it uses the deployment default mode, and the root stays `$DSH_HOME` either way.
- **Project record paths validate before persistence.** `createFile`, `writeFile`, and `writeObserved` validate `projects/**` content before persisting; other `.dsh` areas are written by their owning plugins.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The package is a storage-only seam shared by memory, personality, project records, and the workspace tools.

</details>
