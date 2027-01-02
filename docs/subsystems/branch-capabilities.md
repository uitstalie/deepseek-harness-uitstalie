# Branch capabilities

English | [中文](branch-capabilities.zh.md)

This page lists Cordis services and their consumers in the [`uitstalie`](../../packages/uitstalie/README.md) package group. Each package README describes its configuration and model-visible behavior.

Source: [`packages/uitstalie/README.md`](../../packages/uitstalie/README.md)

## Instruction sources

The native [`agent-instructions`](../../packages/context/agent-instructions/README.md) plugin loads user and project instructions. Put standing workspace instructions in `AGENTS.md`.

## Workspace document validation

[`refresh`](../../packages/uitstalie/refresh/README.md) registers read-only checks through `ctx.refresh`. Edit documents with ordinary file tools, then run `project_overview` to check the workspace instructions and index.

## The models.dev catalog

[`@deepseek-ai/dsh-models-dev`](../../packages/uitstalie/models-dev/README.md) provides `ctx.modelsDev`: the startup fetch, the disk-cache freshness window, the stale-cache fallback, provider and model queries, harness-shaped defaults, and the extra request parameters a user configures. `models-dev/updated` announces a replaced catalog with its origin, and a catalog neither fetched nor cached serves as empty under origin `none` instead of blocking startup.

## Host environment

[`@deepseek-ai/dsh-system-environment`](../../packages/uitstalie/system-environment/README.md) provides `ctx.systemEnvironment`: platform facts, the `win32` and `posix` path dialects, environment lookup, and the user and Harness home directories. One service answers these questions so each plugin does not decide path spelling and home resolution a second way.

## Contribution organizer

[`@deepseek-ai/dsh-dafeiyu`](../../packages/uitstalie/dafeiyu/README.md) provides `ctx.dafeiyu` as a generic contribution organizer. A provider such as memory, personality, or refresh registers generic contributions (prompt sections, tools, agent and turn hooks, disposal, and scope) while its own plugin row is enabled; the organizer owns the registry, per-agent wiring, host tool registration, completed-turn dispatch, failure isolation, reload cleanup, and disposal. It has no feature gate, feature configuration, or capability list, and no `remote.dafeiyu` face. The [`@deepseek-ai/dsh-doctor`](../../packages/uitstalie/doctor/README.md) package, mounted by the FWK core bundle, reads `ctx.dafeiyu.status()` and `ctx.dafeiyu.legacyConfig()` for its read-only `doctor` tool and `/doctor` command.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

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
