# Branch capabilities

English | [中文](branch-capabilities.zh.md)

This page owns the Cordis services the [`uitstalie`](../../packages/uitstalie/README.md) package group adds on top of the upstream harness: the always-on instruction sources, the `.dsh` store, the models.dev catalog, the host environment atom, the capability organizer, and the workspace information toolset's durable task records. Each package README owns the behavior, configuration, and model-visible text of its package; this page records the shared service contracts and their ownership.

Source: [`packages/uitstalie/README.md`](../../packages/uitstalie/README.md)

## Instruction sources

[`@deepseek-ai/dsh-agent-instructions`](../../packages/context/agent-instructions/README.md) loads the user-global and project `AGENTS.md`-compatible chain, and [`@deepseek-ai/dsh-agent-instructions-plus`](../../packages/uitstalie/agent-instructions-plus/README.md) appends always-on context sources — starting with `.dsh/rules` — to that baseline. `ctx.agentInstructionsApi` exposes the baseline service; `ctx.agentContextSources` registers one source, whose rendered text and change-detection digest join the same prompt context. Both keep the byte budgets, refresh rules, and omissions on their package READMEs.

## The `.dsh` store

[`@deepseek-ai/dsh-store-atom`](../../packages/uitstalie/store-atom/README.md) provides `ctx.dshStore`: exactly two roots (`$DSH_HOME` as `global` and `<projectRoot>/.dsh` as `workspace`), path confinement, namespace authoring checks for `rules`, `skills`, and `projects`, workspace-rules discovery, and version-guarded reads and writes. It is the code-level common module the domain tools reuse for their own paths. Providers write their own area through this interface instead of assembling paths. The store's domain tools — `manage_rules` under capability id `store.rules`, `manage_skills` under `store.skills`, and `workspace_index` under `store.index` (all enabled by default, `minRole: agent`) — and the sidebar Remote drive the same package; there is no generic cross-namespace `.dsh` model tool. `workspace_index` renders the global `index.md`, current-workspace `structure.md`, and the `AGENTS.md` pointer block under its configured `indexRoot` (default `$DSH_HOME`), using `ctx.fs` and the optional `ctx.workspaceRegistry`.

## The models.dev catalog

[`@deepseek-ai/dsh-models-dev`](../../packages/uitstalie/models-dev/README.md) provides `ctx.modelsDev`: the startup fetch, the disk-cache freshness window, the stale-cache fallback, provider and model queries, harness-shaped defaults, and the extra request parameters a user configures. `models-dev/updated` announces a replaced catalog with its origin, and a catalog neither fetched nor cached serves as empty under origin `none` instead of blocking startup.

## Host environment

[`@deepseek-ai/dsh-system-environment`](../../packages/uitstalie/system-environment/README.md) provides `ctx.systemEnvironment`: platform facts, the `win32` and `posix` path dialects, environment lookup, and the user and Harness home directories. One service answers these questions so each plugin does not decide path spelling and home resolution a second way.

## Capability organizer

[`@deepseek-ai/dsh-dafeiyu`](../../packages/uitstalie/dafeiyu/README.md) provides `ctx.dafeiyu` and the read-only `ctx.dafeiyuRemote` status face. A provider such as memory, personality, the `.dsh` store tools, or the workspace information toolset declares one capability; the organizer owns the registry, the enable gate, per-agent tool registration and prompt wiring, completed-turn dispatch, failure isolation, and disposal, so a provider never subscribes to lifecycle events itself.

## Workspace information toolset

[`@deepseek-ai/dsh-workspace-tools`](../../packages/uitstalie/workspace-tools/README.md) provides `ctx.workspaceTasks`: the dispatch tasks with their receipts, intent cards and versions, messages, and artifact references under `$DSH_HOME/workspaces/<workspace-id>/`, with the budget, state-version, and isolation checks a dispatch performs before it writes.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxagentcontextsources--agentcontextsources"></a>

### `ctx.agentContextSources` — `AgentContextSources`

The source registry provided as `ctx.agentContextSources`.

```ts cordis-catalog
/**
 * Register one source.
 * @param source - the source to register.
 * @returns the disposer removing it.
 */
register(source: AgentContextSource): () => void

/**
 * List the registered sources in registration order.
 * @returns a detached list.
 */
list(): readonly AgentContextSource[]
```

Source: [`packages/uitstalie/agent-instructions-plus/src/sources.ts`](../../packages/uitstalie/agent-instructions-plus/src/sources.ts)

<a id="ctxagentinstructionsapi--agentinstructionsapi"></a>

### `ctx.agentInstructionsApi` — `AgentInstructionsApi`

Reusable loader operations for the branch's plus loader, which decorates the baseline this service produced without importing its implementation module.

Source: [`packages/context/agent-instructions/src/index.ts`](../../packages/context/agent-instructions/src/index.ts)

<a id="ctxdafeiyu--dafeiyu"></a>

### `ctx.dafeiyu` — `Dafeiyu`

Host-side capability organizer.

Providers register a CapabilityProvider; the organizer owns the enable gate, calls `create()` once for an enabled registration, wires the contribution onto each matching agent, dispatches completed turns serially per session, and records failures without stopping other capabilities.

```ts cordis-catalog
/**
 * Register one capability provider.
 *
 * `create()` runs immediately when the enable gate is open; a duplicate id,
 * an unsupported contract version, or an invalid v2 descriptor is rejected
 * with an error naming the id.
 * @param provider - the capability declaration to register.
 * @returns the disposer that removes the registration and its contributions.
 * @throws Error when the service is disposed, the id is already registered,
 *   `contractVersion` is neither `1` nor `2`, or a v2 descriptor lacks its
 *   list metadata.
 */
register(provider: CapabilityProvider): () => void

/**
 * Read the current capability snapshot. Never reads disk and never calls
 * `create()` again; a configured id without a provider is reported as
 * `missing`, and a still-settling registration as `disabled`.
 * @returns one status record per registered provider, followed by configured ids that have no provider.
 */
status(): readonly CapabilityStatus[]
```

Source: [`packages/uitstalie/dafeiyu/src/api.ts`](../../packages/uitstalie/dafeiyu/src/api.ts)

<a id="ctxdafeiyuremote--dafeiyuremote"></a>

### `ctx.dafeiyuRemote` — `DafeiyuRemote`

The `remote.dafeiyu` namespace: one read over the organizer's live snapshot.

Mounted by the `Dafeiyu` constructor on its own fiber, so the organizer row alone is a complete browser surface.

```ts cordis-catalog
/**
 * The live capability snapshot: registration, gate, state, failure, turn
 * clock, and the v2 list metadata. Never reads disk and never re-runs
 * `create()`.
 * @returns one status record per registered provider, then configured ids without a provider.
 */
@Remote status(): readonly CapabilityStatus[]
```

Source: [`packages/uitstalie/dafeiyu/src/remote.ts`](../../packages/uitstalie/dafeiyu/src/remote.ts)

<a id="ctxdshstore--dshstore"></a>

### `ctx.dshStore` — `DshStore`

The `.dsh` base interface. Every method addresses one of two roots — the user's `$DSH_HOME` (`global`) or the session workspace's `.dsh` (`workspace`, the default). The workspace root is derived from the session's project, never from a caller-supplied path; the global root is `$DSH_HOME` and takes no session.

```ts cordis-catalog
/**
 * Normalize one store-relative path without touching the filesystem.
 * @param path - the model- or caller-supplied path.
 * @returns the validated display path.
 * @throws {StorePathError} when the path leaves the store root.
 */
normalizePath(path: string): string

/**
 * Whether a normalized path belongs to the rules namespace.
 * @param path - store-relative display path.
 * @returns `true` for `rules` itself and every path below it.
 */
isRulesPath(path: string): boolean

/**
 * Whether a normalized path belongs to the memory namespace.
 * @param path - store-relative display path.
 * @returns `true` when the first path segment is `memory`, case-insensitively.
 */
isMemoryPath(path: string): boolean

/**
 * Scan one workspace root's rules with the loader's own retention and deduplication rules.
 * @param projectRoot - canonical workspace root.
 * @param options - source byte cap and cancellation.
 * @returns the retained rule files and set digest.
 */
scanRules(projectRoot: string, options: { readonly maxSourceBytes: number; readonly signal?: AbortSignal }): Promise<RulesScan>

/**
 * Query one target below a workspace root's store without a Session.
 * @param projectRoot - canonical workspace root.
 * @param path - store-relative path.
 * @param options - cancellation.
 * @returns the queried target, including file text.
 */
queryAt(projectRoot: string, path: string, options?: { readonly signal?: AbortSignal }): Promise<StoreQueryResult>

/**
 * Resolve the project root that owns the session's `.dsh` directory.
 * @param session - session whose cwd anchors discovery.
 * @param signal - cancellation for the filesystem probes.
 * @returns the absolute project root.
 */
projectRootFor(session: Session, signal?: AbortSignal): Promise<string>

/**
 * Resolve one absolute `.dsh` root without creating it.
 * @param scope - `global` for `$DSH_HOME`, `workspace` for the project's `.dsh`.
 * @param session - session whose project owns the workspace root; required for `workspace`.
 * @param signal - cancellation for the filesystem probes.
 * @returns the absolute store root.
 */
rootFor(scope: StoreScope, session?: Session, signal?: AbortSignal): Promise<string>

/**
 * Resolve and, when writing is allowed, create one store root.
 * @param scope - `global` for `$DSH_HOME`, `workspace` for the project's `.dsh`.
 * @param session - session whose policy gates a workspace root; required for `workspace`.
 * @param signal - cancellation for the filesystem probes.
 * @returns the absolute store root.
 */
prepare(scope: StoreScope, session?: Session, signal?: AbortSignal): Promise<string>

/**
 * Create a file below the store root.
 * @param session - session whose policy gates the call; for `global` the root is
 *   `$DSH_HOME` and the session supplies only the mode.
 * @param path - store-relative target path.
 * @param content - complete file text.
 * @param options - scope and cancellation.
 * @returns the created target record.
 */
createFile(session: Session | undefined, path: string, content: string, options?: StoreCallOptions): Promise<StoreCreateResult>

/**
 * Write one file below the store root with an optional version guard.
 *
 * This is the provider-facing write: it skips the `rules` and `skills`
 * authoring checks, because a plugin that owns a namespace persists its own
 * content there and no model-authoring rule applies to it. A workspace write
 * uses the calling Session's policy; a global write keeps that mode and
 * grants only `$DSH_HOME` to the fence for this call.
 * @param session - session whose policy gates the call; for `global` the root is
 *   `$DSH_HOME` and the session supplies only the mode.
 * @param path - store-relative target path; the root itself is refused.
 * @param content - complete file text.
 * @param options - scope, cancellation, and the version the file must still carry.
 * @returns the written path and the version a later guarded write can expect.
 * @throws Error when the path is empty, or when `workspace` is requested without a session.
 * @throws StorePathError when the path leaves the store root.
 * @throws FsError `FS_SANDBOX_DENIED` for a read-only workspace, or
 *   `FS_STALE_VERSION` when `expected` no longer matches the file.
 */
writeFile(session: Session | undefined, path: string, content: string, options?: StoreWriteOptions): Promise<StoreWriteResult>

/**
 * Read one store file without the session policy gate, because reading is
 * allowed in every mode.
 *
 * The returned version is the value a later guarded `writeFile` passes as
 * `expected`. A provider reads the file, composes the next text, and writes
 * it back with that version, so a concurrent writer surfaces as
 * `FS_STALE_VERSION` instead of a silent overwrite.
 * @param session - session whose project owns a workspace store; omit for global.
 * @param path - store-relative target path.
 * @param options - scope and cancellation.
 * @returns the target path plus the text and version when it is a regular file.
 * @throws StorePathError when the path leaves the store root.
 */
readFile(session: Session | undefined, path: string, options?: StoreCallOptions): Promise<StoreReadResult>

/**
 * Create a folder below the store root.
 * @param session - session whose policy gates the call; for `global` the root is
 *   `$DSH_HOME` and the session supplies only the mode.
 * @param path - store-relative target path.
 * @param options - scope and cancellation.
 * @returns the created target record.
 */
createFolder(session: Session | undefined, path: string, options?: StoreCallOptions): Promise<StoreCreateResult>

/**
 * Inspect one store target.
 * @param session - session whose project owns a workspace store; omit for global.
 * @param path - store-relative target path.
 * @param options - scope and cancellation.
 * @returns the target kind, direct children, and (for a file) its text.
 */
query(session: Session | undefined, path: string, options?: StoreCallOptions): Promise<StoreQueryResult>

/**
 * Remove one store target.
 * @param session - session whose policy gates the call; for `global` the root is
 *   `$DSH_HOME` and the session supplies only the mode.
 * @param path - store-relative target path.
 * @param options - scope, recursive removal, and cancellation.
 * @returns the removed target record.
 */
remove(session: Session | undefined, path: string, options?: StoreRemoveOptions): Promise<StoreRemoveResult>
```

Types: [Session](session.md)

Source: [`packages/uitstalie/store-atom/src/service.ts`](../../packages/uitstalie/store-atom/src/service.ts)

<a id="ctxfeature--featureservice"></a>

### `ctx.feature` — `FeatureService`

Named, settings-editable feature switches; see FeatureService.

```ts cordis-catalog
/**
 * Whether one named feature is active.
 *
 * @param name - The feature name.
 * @returns `true` only when the build contains the feature and the runtime layer enables it.
 */
isEnabled(name: FeatureName): boolean

/**
 * The inverse of {@link FeatureService.isEnabled}.
 *
 * @param name - The feature name.
 * @returns `true` when the feature is inactive.
 */
isDisabled(name: FeatureName): boolean
```

Source: [`packages/uitstalie/feature/src/api.ts`](../../packages/uitstalie/feature/src/api.ts)

<a id="ctxmodelsdev--modelsdevcatalog"></a>

### `ctx.modelsDev` — `ModelsDevCatalog`

The models.dev catalog service, mounted as a default-exported service class: the Loader materializes `Config` through the static schema and instantiates it with the resulting ResolvedConfig, which registers `modelsDev` on the context and removes it with the fiber.

Three state fields move together — `data` (the served catalog), `origin` (where it came from), and `fetchedAt` (when) — and only `adopt()` replaces them, so a reader always sees one consistent set.

```ts cordis-catalog
/** Resolve after the first load (network or cache fallback) settles; load failures are absorbed here and never reject. */
whenReady(): Promise<void>

/**
 * Every provider id in the catalog.
 * @returns the provider ids in catalog parse order.
 */
listProviders(): string[]

/**
 * Provider summary rows, the list source of the models.dev settings page.
 * Sorted by id for stable output; an empty catalog returns an empty array so
 * the page renders an empty state (`origin: 'none'`) instead of failing,
 * because the catalog is advisory.
 * @returns one summary per provider with its protocol dialect, endpoint, credential variable names, and model count.
 */
@Remote async listCatalogProviders(): Promise<CatalogProviderSummary[]>

/**
 * Model summary rows for one provider, the subset-selection source of the settings page.
 * @param providerId - the models.dev provider id.
 * @returns the model summaries sorted by id; an unknown provider returns an empty array.
 */
@Remote async listCatalogModels(providerId: string): Promise<CatalogModelSummary[]>

/**
 * Read one provider entry.
 * @param providerId - the models.dev provider id, such as `deepseek`.
 * @returns the provider entry, or undefined when the catalog has none.
 */
getProvider(providerId: string): ModelsDevProvider | undefined

/**
 * Read one model entry.
 * @param providerId - the models.dev provider id.
 * @param modelId - the model id within that provider.
 * @returns the model entry, or undefined when the catalog has none.
 */
getModel(providerId: string, modelId: string): ModelsDevModel | undefined

/**
 * Resolve a harness provider route to the models.dev provider id.
 * @param route - the harness route, such as `deepseek-official`.
 * @returns the configured alias target, or the route unchanged when no alias matches.
 */
resolveRoute(route: string): string

/**
 * Map one model to harness-shaped defaults: context window, modalities,
 * reasoning level, pricing, and protocol dialect hints.
 * @param route - the harness route or models.dev provider id.
 * @param modelId - the model id.
 * @returns the mapped defaults, or undefined for an unknown model rather than an empty object.
 */
resolveModelDefaults(route: string, modelId: string): ModelDefaults | undefined

/**
 * Resolve the extra request parameters for one route and model.
 *
 * Merge order, later entries winning per key:
 * 1. the dataset's `experimental.modes[mode].provider`, only when the caller passes a mode;
 * 2. the provider-level `extraParams` the user configured;
 * 3. the model-level `extraParams` the user configured.
 * User configuration outranks the dataset: the dataset is a shared default,
 * local configuration states deployment intent.
 *
 * @param route - the harness route or models.dev provider id.
 * @param modelId - the model id.
 * @param mode - an optional models.dev experimental mode name, such as `fast`.
 * @returns the merged headers and body; an empty object when nothing applies.
 */
resolveExtraParams(route: string, modelId: string, mode?: string): ExtraParams

/**
 * List every body key one route configures, as the union of provider-level
 * and model-level keys. The writer — the deepseek-extra-params plugin —
 * registers one top-level field slot per key at startup, which must happen
 * before any request arrives; only user configuration contributes keys, so
 * the dataset's mode-level bodies never join the automatic injection.
 *
 * @param route - the harness route or models.dev provider id.
 * @returns the deduplicated, sorted key list.
 */
configuredBodyKeys(route: string): string[]

/**
 * Refetch the dataset, ignoring the cache freshness window. Concurrent calls
 * share one fetch; a failure is logged and keeps the current catalog rather
 * than rejecting to the caller.
 * @returns fulfillment after the fetch, or after its failure is absorbed.
 */
refresh(): Promise<void>
```

Source: [`packages/uitstalie/models-dev/src/api.ts`](../../packages/uitstalie/models-dev/src/api.ts)

<a id="ctxsystemenvironment--systemenvironment"></a>

### `ctx.systemEnvironment` — `SystemEnvironment`

One host's environment facts and the comparisons built on them.

Every method answers the same question the same way: `normalizePath` produces the comparison spelling (separators normalized, trailing separator dropped, case folded on Windows), and `samePath`/`isUnder` are defined on top of it.

```ts cordis-catalog
/**
 * One environment value. A Windows lookup is case-insensitive, because the OS is.
 * @param name - variable name.
 * @returns the value, or undefined when unset.
 */
env(name: string): string | undefined

/**
 * The user's home directory (`HOME`, or `USERPROFILE` on Windows).
 * @returns the home directory path.
 */
homeDir(): string

/**
 * The resolved Harness home: `$DSH_HOME`, or `<home>/.dsh`.
 * @returns the Harness home path.
 */
dshHome(): string

/**
 * The spelling used for comparison on this platform.
 * @param value - any path spelling.
 * @returns absolute normalization with the comparison case.
 */
normalizePath(value: string): string

/**
 * Whether two paths name the same target under this platform's rules.
 * @param left - first path.
 * @param right - second path.
 * @returns true when the comparison spellings are equal.
 */
samePath(left: string, right: string): boolean

/**
 * Whether `child` is `parent` or lies below it.
 * @param parent - the enclosing directory.
 * @param child - the candidate path.
 * @returns true for the directory itself and every descendant; false for a sibling prefix such
 *   as `/a/bc` against `/a/b`.
 */
isUnder(parent: string, child: string): boolean

/**
 * Join path segments with this platform's dialect.
 * @param segments - path segments.
 * @returns the joined path.
 */
join(...segments: string[]): string
```

Source: [`packages/uitstalie/system-environment/src/api.ts`](../../packages/uitstalie/system-environment/src/api.ts)

<a id="ctxworkspacetasks--workspacetasksservice"></a>

### `ctx.workspaceTasks` — `WorkspaceTasksService`

The task-record path provided as `ctx.workspaceTasks`.

```ts cordis-catalog
/**
 * Create the task record for one dispatch, against an active card version.
 * @param input - the workspace, card reference, brief, coverage, and idempotency key.
 * @param signal - cancellation for the store reads and writes.
 * @param session - calling session, whose sandbox mode gates the record write.
 * @returns the created or replayed task identity.
 * @throws WorkspaceIntentError when the card, coverage, or required fields refuse.
 */
createDispatchTask(input: DispatchTaskInput, signal?: AbortSignal, session?: Session): Promise<DispatchTaskIdentity>

/**
 * Cancel a dispatch task whose Session never started; a terminal task is left unchanged.
 * @param input - the workspace, task, and reason recorded on the task.
 * @param signal - cancellation for the store reads and writes.
 * @param session - calling session, whose sandbox mode gates the record write.
 * @returns whether the task moved to `cancelled`.
 */
cancelDispatchTask(input: CancelDispatchTaskInput, signal?: AbortSignal, session?: Session): Promise<boolean>
```

Types: [Session](session.md)

Source: [`packages/uitstalie/workspace-tools/src/service.ts`](../../packages/uitstalie/workspace-tools/src/service.ts)

<a id="models-dev-events"></a>

### `models-dev/*` events

<a id="models-devupdated--emit"></a>

#### `models-dev/updated` — emit

The served catalog was replaced, by the startup load or by a successful `refresh()`. Consumers, such as a model list in the UI, reload from it.

```ts cordis-catalog
/**
 * The served catalog was replaced, by the startup load or by a successful
 * `refresh()`. Consumers, such as a model list in the UI, reload from it.
 * @param origin - where the new catalog came from.
 * @mode emit
 */
'models-dev/updated'(this: ModelsDevCatalog, origin: CatalogOrigin): void
```

Source: [`packages/uitstalie/models-dev/src/api.ts`](../../packages/uitstalie/models-dev/src/api.ts)
<!-- END GENERATED cordis-surface -->
