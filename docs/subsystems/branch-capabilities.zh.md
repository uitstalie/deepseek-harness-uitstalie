# 分支能力

[English](branch-capabilities.md) | 中文

本页列出 [`uitstalie`](../../packages/uitstalie/README.zh.md) 包组的 Cordis 服务及其调用方。各包的 README 说明配置和模型可见行为。

源码：[`packages/uitstalie/README.zh.md`](../../packages/uitstalie/README.zh.md)

## 指令来源

原生 [`agent-instructions`](../../packages/context/agent-instructions/README.zh.md) 加载用户和项目指令。工作区的常驻指令写入 `AGENTS.md`。

## 工作区文档校验

[`refresh`](../../packages/uitstalie/refresh/README.zh.md) 通过 `ctx.refresh` 注册只读校验项。用普通文件工具维护文档，再运行 `project_overview` 检查工作区入口和索引。

## models.dev 目录

[`@deepseek-ai/dsh-models-dev`](../../packages/uitstalie/models-dev/README.zh.md) 提供 `ctx.modelsDev`：启动拉取、磁盘缓存新鲜度窗口、陈旧缓存回退、provider 与 model 查询、harness 形状默认值，以及用户配置的额外请求参数。`models-dev/updated` 携带来源宣告目录被替换；既拉取不到也没有缓存时，以 `none` 来源提供空目录，而不是阻塞启动。

## 宿主环境

[`@deepseek-ai/dsh-system-environment`](../../packages/uitstalie/system-environment/README.zh.md) 提供 `ctx.systemEnvironment`：平台事实、`win32` 与 `posix` 两种路径方言、环境变量查询，以及用户与 Harness 主目录。由一个服务回答这些问题，插件不必各自再判一次路径拼写与主目录解析。

## 贡献组织者

[`@deepseek-ai/dsh-dafeiyu`](../../packages/uitstalie/dafeiyu/README.zh.md) 以通用贡献组织者的形式提供 `ctx.dafeiyu`。记忆、人格或 `refresh`这类提供方在自己的插件行启用期间注册通用贡献（提示词段、工具、agent 与回合钩子、释放与作用域）；组织者拥有注册表、按 agent 接线、宿主工具注册、完成回合分发、失败隔离、重载清理与释放。它没有功能门、功能配置或能力列表，也没有 `remote.dafeiyu` 面。由 FWK core bundle 挂载的 [`@deepseek-ai/dsh-doctor`](../../packages/uitstalie/doctor/README.zh.md) 为只读 `doctor` 工具与 `/doctor` 命令读取 `ctx.dafeiyu.status()` 与 `ctx.dafeiyu.legacyConfig()`。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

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
 * Read the effective OS account independently of the configured environment map.
 * @returns the account name reported by the host.
 * @throws the host lookup error when the account cannot be resolved.
 */
username(): string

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
