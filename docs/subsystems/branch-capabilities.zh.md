# 分支能力

[English](branch-capabilities.md) | 中文

本页拥有 [`uitstalie`](../../packages/uitstalie/README.zh.md) 包组在上游 Harness 之上追加的 Cordis 服务：常驻指令来源、`.dsh` 存储、models.dev 目录、宿主环境原子、能力组织者，以及工作区信息工具集的持久任务记录。每个包 README 拥有该包的行为、配置与模型可见文本；本页记录共享的服务契约及其归属。

源码：[`packages/uitstalie/README.zh.md`](../../packages/uitstalie/README.zh.md)

## 指令来源

[`@deepseek-ai/dsh-agent-instructions`](../../packages/context/agent-instructions/README.zh.md) 加载用户全局与项目级 `AGENTS.md` 兼容链条，[`@deepseek-ai/dsh-agent-instructions-plus`](../../packages/uitstalie/agent-instructions-plus/README.zh.md) 在该基线上追加常驻上下文来源：首先是 `.dsh/rules`。`ctx.agentInstructionsApi` 暴露基线服务；`ctx.agentContextSources` 注册单个来源，其渲染文本与变更检测摘要在同一提示词上下文中生效。字节预算、刷新规则与省略策略都由各自的包 README 拥有。

## `.dsh` 存储

[`@deepseek-ai/dsh-store-atom`](../../packages/uitstalie/store-atom/README.zh.md) 提供 `ctx.dshStore`：恰好两个根（`$DSH_HOME` 为 `global`，`<projectRoot>/.dsh` 为 `workspace`）、路径收敛、`rules`、`skills` 与 `projects` 命名空间内容校验、工作区规则发现，以及带版本守卫的读写。它是各领域工具复用同一份存储逻辑的代码层 common 模块。提供方通过该接口写自己的区域，而不是自行拼装路径。该存储的领域工具：能力 id `store.rules` 下的 `manage_rules`、`store.skills` 下的 `manage_skills` 与 `store.index` 下的 `workspace_index`（均默认启用，`minRole: agent`）：与 Sidebar Remote 驱动同一个包；不存在跨命名空间的通用 `.dsh` 模型工具。`workspace_index` 在其配置的 `indexRoot`（默认 `$DSH_HOME`）下渲染全局 `index.md`、当前工作区 `structure.md` 与 `AGENTS.md` 指针块，使用 `ctx.fs` 与可选的 `ctx.workspaceRegistry`。

## models.dev 目录

[`@deepseek-ai/dsh-models-dev`](../../packages/uitstalie/models-dev/README.zh.md) 提供 `ctx.modelsDev`：启动拉取、磁盘缓存新鲜度窗口、陈旧缓存回退、provider 与 model 查询、harness 形状默认值，以及用户配置的额外请求参数。`models-dev/updated` 携带来源宣告目录被替换；既拉取不到也没有缓存时，以 `none` 来源提供空目录，而不是阻塞启动。

## 宿主环境

[`@deepseek-ai/dsh-system-environment`](../../packages/uitstalie/system-environment/README.zh.md) 提供 `ctx.systemEnvironment`：平台事实、`win32` 与 `posix` 两种路径方言、环境变量查询，以及用户与 Harness 主目录。由一个服务回答这些问题，插件不必各自再判一次路径拼写与主目录解析。

## 贡献组织者

[`@deepseek-ai/dsh-dafeiyu`](../../packages/uitstalie/dafeiyu/README.zh.md) 以通用贡献组织者的形式提供 `ctx.dafeiyu`。记忆、人格、`.dsh` 存储工具或工作区信息工具集这类提供方在自己的插件行启用期间注册通用贡献（提示词段、工具、agent 与回合钩子、释放与作用域）；组织者拥有注册表、按 agent 接线、宿主工具注册、完成回合分发、失败隔离、重载清理与释放。它没有功能门、功能配置或能力列表，也没有 `remote.dafeiyu` 面。由 FWK core bundle 挂载的 [`@deepseek-ai/dsh-doctor`](../../packages/uitstalie/doctor/README.zh.md) 为只读 `doctor` 工具与 `/doctor` 命令读取 `ctx.dafeiyu.status()` 与 `ctx.dafeiyu.legacyConfig()`。

## 工作区信息工具集

[`@deepseek-ai/dsh-workspace-tools`](../../packages/uitstalie/workspace-tools/README.zh.md) 提供 `ctx.workspaceTasks`：`$DSH_HOME/workspaces/<workspace-id>/` 下的派发任务及其回执、消息与产物引用，以及派发写入前执行的 brief、幂等、状态版本与隔离校验。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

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

Host-side contribution organizer.

Providers register a ContributionProvider; the organizer calls `create()` once per registration, wires the contribution onto each matching agent, dispatches completed turns serially per session, and records failures without stopping other contributions.

```ts cordis-catalog
/**
 * Register one contribution provider.
 *
 * `create()` runs immediately; a duplicate id or a missing id is rejected
 * with an error naming the contribution.
 * @param provider - the contribution declaration to register.
 * @returns the disposer that removes the registration and its contributions.
 * @throws Error when the service is disposed, the id is empty or already
 *   registered, or `create` is not a function.
 */
register(provider: ContributionProvider): () => void

/**
 * Read the current contribution health snapshot. Never reads disk and never
 * calls `create()` again.
 * @returns one status record per registered provider in registration order.
 */
status(): readonly ContributionStatus[]

/**
 * Read the removed legacy capability switch keys present on this row's
 * effective configuration. Only key names are reported, never their values.
 * @returns sorted dotted paths below the row, for example `capabilities.memory`.
 */
legacyConfig(): readonly string[]
```

Source: [`packages/uitstalie/dafeiyu/src/api.ts`](../../packages/uitstalie/dafeiyu/src/api.ts)

<a id="ctxdshstore--dshstore"></a>

### `ctx.dshStore` — `DshStore`

The `.dsh` base interface. Every method addresses one of two roots — the user's `$DSH_HOME` (`global`) or the session workspace's `.dsh` (`workspace`, the default). Every workspace file mutation is conditional: create is `createIfAbsent`, replace requires the observed version and runs `replaceIfVersion`, and file delete requires the observed version.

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
 * List every managed rule file under the caller workspace's `.dsh/rules` with
 * observed store versions, exact content SHA-256, and write time. Never writes
 * or creates the store root.
 * @param session - calling session whose project owns the store.
 * @param options - cancellation.
 * @returns managed rules in stable path order.
 */
listRules(session: Session, options?: StoreCallOptions): Promise<StoreListedEntry[]>

/**
 * List every managed skill document under the caller workspace's `.dsh/skills`
 * with observed store versions, exact content SHA-256, and write time. Never
 * writes or creates the store root.
 * @param session - calling session whose project owns the store.
 * @param options - cancellation.
 * @returns managed skills in stable path order.
 */
listSkills(session: Session, options?: StoreCallOptions): Promise<StoreListedEntry[]>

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
 * Create one file below the store root with an atomic `createIfAbsent`.
 * An existing target is refused with `FS_ALREADY_EXISTS`; it is never overwritten.
 * Rules and skills pass namespace validation, duplicate refusal, and the
 * per-root domain lock before the guarded create.
 * @param session - session whose policy gates the call; for `global` the root is
 *   `$DSH_HOME` and the session supplies only the mode.
 * @param path - store-relative target path.
 * @param content - complete file text.
 * @param options - scope and cancellation.
 * @returns the created target record with the version after the write.
 * @throws FsError `FS_ALREADY_EXISTS` when the target already exists.
 */
createFile( session: Session | undefined, path: string, content: string, options?: StoreCallOptions, ): Promise<StoreCreateResult & { version?: string }>

/**
 * Replace one existing file below the store root under an observed version guard.
 * `expected` is required; the write is `replaceIfVersion`. A missing target
 * fails with `FS_NOT_FOUND` and a changed target with `FS_STALE_VERSION`.
 * Rules and skills pass namespace validation, duplicate refusal, and the
 * per-root domain lock before the guarded replace.
 * @param session - session whose policy gates the call; for `global` the root is
 *   `$DSH_HOME` and the session supplies only the mode.
 * @param path - store-relative target path; the root itself is refused.
 * @param content - complete file text.
 * @param options - scope, cancellation, and the required observed version.
 * @returns the written path and the version a later guarded write can expect.
 * @throws Error when `expected` is missing, the path is empty, or `workspace` is requested without a session.
 * @throws StorePathError when the path leaves the store root.
 * @throws FsError `FS_NOT_FOUND` when the target is gone, `FS_STALE_VERSION`
 *   when its version moved, or `FS_SANDBOX_DENIED` for a read-only workspace.
 */
writeFile(session: Session | undefined, path: string, content: string, options: StoreWriteOptions): Promise<StoreWriteResult>

/**
 * Persist one file from an observation: an observed version replaces it with
 * `replaceIfVersion`; an observed absence creates it with `createIfAbsent`.
 * There is no unconditional overwrite: an omitted `expected` never replaces
 * an existing file. Rules and skills receive the same domain checks as
 * {@link createFile} and {@link writeFile}.
 * @param session - session whose policy gates the call.
 * @param path - store-relative target path.
 * @param content - complete file text.
 * @param options - scope, cancellation, and the version observed by a read.
 * @returns the written path and the version after the write.
 */
writeObserved(session: Session | undefined, path: string, content: string, options?: StoreObservedWriteOptions): Promise<StoreWriteResult>

/**
 * Create one rule document with full namespace validation, duplicate refusal,
 * domain serialization, and an atomic `createIfAbsent`.
 * @param session - owning session whose project owns the workspace store.
 * @param path - store-relative rule path, for example `rules/api.md`.
 * @param text - complete rule text.
 * @param options - cancellation.
 * @returns the created path and its version.
 */
createRule(session: Session, path: string, text: string, options?: StoreCallOptions): Promise<StoreWriteResult>

/**
 * Replace one existing rule under the observed version guard, with namespace
 * validation, duplicate refusal, and domain serialization.
 * @param session - owning session whose project owns the workspace store.
 * @param path - store-relative rule path.
 * @param text - complete replacement rule text.
 * @param options - cancellation and the required observed version.
 * @returns the written path and its version.
 */
replaceRule(session: Session, path: string, text: string, options: StoreWriteOptions): Promise<StoreWriteResult>

/**
 * Delete one rule using the version observed by this call's own read.
 * @param session - owning session.
 * @param path - store-relative rule path.
 * @param options - cancellation and an optional version from the caller's read.
 * @returns the removed path and kind.
 */
deleteRule(session: Session, path: string, options?: StoreCallOptions & { readonly expected?: string }): Promise<StoreRemoveResult>

/**
 * Create one skill document with namespace/frontmatter/path validation,
 * duplicate-name refusal, domain serialization, and an atomic `createIfAbsent`.
 * @param session - owning session whose project owns the workspace store.
 * @param path - store-relative skill path.
 * @param text - complete skill document.
 * @param options - cancellation.
 * @returns the created path and its version.
 */
createSkill(session: Session, path: string, text: string, options?: StoreCallOptions): Promise<StoreWriteResult>

/**
 * Replace one existing skill under the observed version guard, with namespace
 * validation, duplicate-name refusal, and domain serialization.
 * @param session - owning session whose project owns the workspace store.
 * @param path - store-relative skill path.
 * @param text - complete replacement skill document.
 * @param options - cancellation and the required observed version.
 * @returns the written path and its version.
 */
replaceSkill(session: Session, path: string, text: string, options: StoreWriteOptions): Promise<StoreWriteResult>

/**
 * Delete one skill document using the version observed by this call's own read.
 * @param session - owning session.
 * @param path - store-relative skill path.
 * @param options - cancellation and an optional version from the caller's read.
 * @returns the removed path and kind.
 */
deleteSkill(session: Session, path: string, options?: StoreCallOptions & { readonly expected?: string }): Promise<StoreRemoveResult>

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
 * Remove one store target. A regular file requires the version observed from
 * an earlier read and is deleted with the guarded `deleteFile`; a directory
 * keeps its recursive cleanup semantics and never rewrites file content.
 * @param session - session whose policy gates the call; for `global` the root is
 *   `$DSH_HOME` and the session supplies only the mode.
 * @param path - store-relative target path.
 * @param options - scope, the observed version for a file, recursive removal, and cancellation.
 * @returns the removed target record.
 */
remove(session: Session | undefined, path: string, options?: StoreRemoveOptions): Promise<StoreRemoveResult>
```

Types: [Session](session.zh.md)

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

Source: [`packages/core/feature/src/api.ts`](../../packages/core/feature/src/api.ts)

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
 * Protocols the host accepts for a new route; the settings page renders its
 * protocol selector from this list.
 * @returns the accepted protocol names in dropdown order.
 */
@Remote routeEditorMeta(): RouteEditorMeta

/**
 * Build the host-owned default draft for one catalog provider. Unknown
 * providers fail explicitly.
 * @param providerId - models.dev provider id.
 * @returns the initial draft with host defaults for route id, name, protocol, endpoint, and credential reference.
 */
@Remote async defaultRouteDraft(providerId: string): Promise<ProviderDraft>

/**
 * Validate, materialize, and check conflicts for a batch without writing
 * settings or credentials. The preview contains no one-time secret.
 * @param drafts - object keyed by catalog provider id whose values are route drafts.
 * @returns materialized routes, credential creation plan, and the revision read.
 */
@Remote async previewRouteBatch(drafts: Record<string, JsonValue>): Promise<RouteBatchPreview>

/**
 * Create new routes and their missing one-time credentials as one guarded
 * combination. Preflight validates every draft and conflict before the first
 * write; settings are written with the freshly read namespace revision; each
 * credential is created with an atomic set-if-absent; a later credential
 * failure restores the prior settings with a conditional replace and removes
 * only unchanged credentials created by this call.
 * @param drafts - object keyed by catalog provider id whose values are route drafts.
 * @returns the created route ids and credential references, never secret values.
 */
@Remote async commitRouteBatch(drafts: Record<string, JsonValue>): Promise<RouteBatchReceipt>

/**
 * Refetch the dataset, ignoring the cache freshness window. Concurrent calls
 * share one fetch; a failure is logged and keeps the current catalog rather
 * than rejecting to the caller.
 * @returns fulfillment after the fetch, or after its failure is absorbed.
 */
refresh(): Promise<void>
```

Source: [`packages/uitstalie/models-dev/src/api.ts`](../../packages/uitstalie/models-dev/src/api.ts)

<a id="ctxpersonacardadmin--personacardadmin"></a>

### `ctx.personaCardAdmin` — `PersonaCardAdmin`

Host service owning persona card proposals and guarded install/delete operations.

```ts cordis-catalog
/**
 * List valid cards from disk, annotating whether the live provider cache has each loaded.
 * @returns the listing with invalid and symlinked entries reported.
 */
async listCards(): Promise<PersonaCardListingView>

/**
 * Reload the provider cache and report the actual files and availability.
 * @returns the reload report mapped to the wire view.
 */
async reload(): Promise<PersonaCardReloadView>

/**
 * Validate and preview a Character Card V2/V3 import. No files are written.
 * @param request - raw JSON text, optional desired card id, and replace flag.
 * @param actor - creating agent session; absent for the settings UI.
 * @returns the pending proposal view with warnings, quarantine names, summary, and digest.
 */
async previewImport( request: PersonaCardImportRequest, actor?: { readonly sessionId?: string }, ): Promise<PersonaCardProposalView>

/**
 * Preview deleting one existing valid card. No files are changed.
 * @param request - card id to delete.
 * @param actor - creating agent session; absent for the settings UI.
 * @returns the pending delete proposal with observed version and digest.
 */
async previewDelete( request: PersonaCardDeleteRequest, actor?: { readonly sessionId?: string }, ): Promise<PersonaCardProposalView>

/**
 * List proposals newest first. No payload is exposed beyond the bounded summary and names.
 * @param filter - optional owning session filter; UI callers omit it.
 * @returns proposal views after lazy expiry.
 */
listProposals(filter?: { readonly sessionId?: string }): readonly PersonaCardProposalView[]

/**
 * Read one proposal; a session-bound actor may only read its own or an unowned UI proposal.
 * @param proposalId - proposal id.
 * @param actor - optional owning session.
 * @returns proposal view after lazy expiry.
 */
getProposal(proposalId: string, actor?: { readonly sessionId?: string }): PersonaCardProposalView

/**
 * Record a real user approval. Only UI or the user's slash command call this.
 * @param proposalId - pending proposal id.
 * @param input - approval channel and, for a slash command, the invoking session.
 * @returns approved proposal view.
 */
approve(proposalId: string, input: { readonly channel: 'settings-ui' | 'slash-command'; readonly sessionId?: string }): PersonaCardProposalView

/**
 * Record a user rejection or cancellation without writing files.
 * @param proposalId - proposal id.
 * @param input - channel, optional session, and whether this is a cancel.
 * @returns decided proposal view.
 */
reject(proposalId: string, input: { readonly channel: 'settings-ui' | 'slash-command'; readonly sessionId?: string; readonly cancel?: boolean }): PersonaCardProposalView

/**
 * Install an approved import or execute an approved delete exactly once. The approval is
 * consumed before the first await; a replay, changed digest, wrong session, or expired proposal
 * is refused. A write or reload failure reports the actual file state and availability.
 * @param proposalId - approved proposal id.
 * @param actor - optional agent session performing the install after user approval.
 * @returns final proposal view with its receipt.
 */
async install(proposalId: string, actor?: { readonly sessionId?: string }): Promise<PersonaCardProposalView>
```

Source: [`packages/uitstalie/persona-card/src/admin.ts`](../../packages/uitstalie/persona-card/src/admin.ts)

<a id="ctxrefresh--refreshservice"></a>

### `ctx.refresh` — `RefreshService`

Registration surface provided as `ctx.refresh`.

```ts cordis-catalog
/**
 * Register one validation item while the owner is mounted.
 * @param item - item definition, parameters, writing rules, and validation operation.
 * @returns disposer that removes the registration.
 */
register(item: RefreshItemRegistration): () => void
```

Source: [`packages/uitstalie/refresh/src/types.ts`](../../packages/uitstalie/refresh/src/types.ts)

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
 * Create the task record for one dispatch.
 * @param input - the workspace, brief, and idempotency key.
 * @param signal - cancellation for the store reads and writes.
 * @param session - calling session, whose sandbox mode gates the record write.
 * @returns the created or replayed task identity.
 * @throws WorkspaceTaskError when a required field is missing.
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

Types: [Session](session.zh.md)

Source: [`packages/uitstalie/workspace-tools/src/service.ts`](../../packages/uitstalie/workspace-tools/src/service.ts)

<a id="ctxworkspaceterms--workspacetermsservice"></a>

### `ctx.workspaceTerms` — `WorkspaceTermsService`

Service provided by workspace-tools for workspace terminology listing and conditional per-entry retirement.

```ts cordis-catalog
/**
 * List active terms with versions and digests without writing.
 * @param session - calling session whose workspace owns `terms.md`.
 * @param signal - cancellation.
 * @returns the terms snapshot.
 */
list(session: Session, signal?: AbortSignal): Promise<WorkspaceTermsSnapshot>

/**
 * Re-read one active term by key.
 * @param session - calling session.
 * @param term - term key.
 * @param signal - cancellation.
 * @returns current state, or undefined when absent.
 */
read(session: Session, term: string, signal?: AbortSignal): Promise<WorkspaceTermState | undefined>

/**
 * Conditionally remove one term line under the expected document version and digests.
 * @param session - calling session.
 * @param input - term key and expected version/digests.
 * @param signal - cancellation and write policy.
 * @returns retired, stale, or failed.
 */
retire(session: Session, input: WorkspaceTermRetireInput, signal?: AbortSignal): Promise<WorkspaceTermRetireResult>
```

Types: [Session](session.zh.md)

Source: [`packages/uitstalie/workspace-tools/src/terms-service.ts`](../../packages/uitstalie/workspace-tools/src/terms-service.ts)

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
