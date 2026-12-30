/**
 * models.dev catalog and host route service. It fetches the catalog once per
 * process with a disk cache TTL fallback, answers provider/model lookups, and
 * owns the route defaults, draft validation, materialization, conditional
 * batch commit, and rollback shared by the settings page, RPC methods, and the
 * `models_route` agent tool. Request headers and body live only on the
 * llm-pi-ai provider route; this service removed the old extraParams config.
 *
 * Load semantics: a fresh cache serves without network; a stale or missing
 * cache tries the source and falls back to the stale cache; a failed fetch
 * with no cache serves an empty catalog so startup is not blocked.
 *
 * @module @deepseek-ai/dsh-models-dev
 */

import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { ConditionalUnsetResult } from '@deepseek-ai/dsh-credentials'
import type { SettingsForms, SettingsDescriptor } from '@deepseek-ai/dsh-settings'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import {
  modelDefaults,
  parseCatalog,
  type ModelDefaults,
  type ModelsDevCatalogData,
  type ModelsDevModel,
  type ModelsDevProvider,
} from './catalog.ts'
import {
  buildDefaultDraft,
  materializeRoute,
  prepareDraft,
  redactSecretValues,
  ROUTE_PROTOCOLS,
  type PreparedRouteDraft,
} from './routes.ts'
import { modelsRouteTool } from './route-tool.ts'

// 类型面整体再导出，让消费方从包根一处拿全
export type * from './catalog.ts'

/** 默认数据集源；`file://` 开头的 URL 改为读磁盘（离线开发与测试夹具用）。 */
export const DEFAULT_SOURCE_URL = 'https://models.dev/api.json'
/** 载荷大小硬上限：文本完整缓冲后才解析，超限直接拒绝（实测全量约 4.4MB）。 */
export const MAX_CATALOG_BYTES = 32 * 1024 * 1024

/** 插件配置（全部可选；缺省值由 {@link ModelsDevCatalog.Config} 在 cordis 校验期物化）。 */
export interface Config {
  /** 数据集源 URL；file:// 读磁盘。 */
  sourceUrl?: string
  /** 磁盘缓存文件路径（默认 ~/.dsh/cache/models-dev.json）。 */
  cachePath?: string
  /** 缓存新鲜度窗口（毫秒）；窗口内零网络。 */
  cacheTtlMs?: number
  /** 单次拉取超时（毫秒）。 */
  timeoutMs?: number
  /**
   * harness provider 路由 → models.dev provider id 的映射。
   * 例子：harness 的 DeepSeek 路由叫 `deepseek-official`，数据集里叫 `deepseek`。
   * 未列出的路由原样当作 models.dev id 使用。
   */
  routeAliases?: Record<string, string>
}

/** Config schema 物化后的生效配置：每个字段都有值，构造器只接收这个类型。 */
export interface ResolvedConfig {
  /** 数据集源 URL。 */
  readonly sourceUrl: string
  /** 磁盘缓存文件路径。 */
  readonly cachePath: string
  /** 缓存新鲜度窗口（毫秒）。 */
  readonly cacheTtlMs: number
  /** 单次拉取超时（毫秒）。 */
  readonly timeoutMs: number
  /** harness provider 路由 → models.dev provider id 的映射。 */
  readonly routeAliases: Record<string, string>
}

/** 当前服务的目录来自哪里。'none' 表示空目录（网络与缓存都不可用）。 */
export type CatalogOrigin = 'network' | 'cache' | 'none'

// Remote 边界类型从 ./types 子路径公开（Typert 契约），包根再导出方便消费方
import type {
  CatalogModelSummary,
  CatalogProviderSummary,
  CredentialRollbackReport,
  JsonValue,
  ProviderDraft,
  RouteBatchPreview,
  RouteBatchReceipt,
  RouteCredentialPlan,
  RouteEditorMeta,
  RouteIssue,
} from './types.ts'
export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    modelsDev: ModelsDevCatalog
  }

  interface Events {
    /**
     * The served catalog was replaced, by the startup load or by a successful
     * `refresh()`. Consumers, such as a model list in the UI, reload from it.
     * @param origin - where the new catalog came from.
     * @mode emit
     */
    'models-dev/updated'(this: ModelsDevCatalog, origin: CatalogOrigin): void
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSettingsConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null
    && (error as { code?: unknown }).code === 'SETTINGS_CONFLICT'
}

/** Validated batch held between preflight and the conditional settings/credentials write. */
interface PreparedRouteBatch {
  readonly revision: number
  readonly beforeUser: Record<string, unknown>
  readonly prepared: readonly PreparedRouteDraft[]
  readonly routes: Readonly<Record<string, JsonValue>>
  readonly routeIds: readonly string[]
  readonly credentials: readonly {
    readonly providerId: string
    readonly routeId: string
    readonly ref: string
    readonly value: string
  }[]
  readonly secrets: readonly string[]
}

interface RouteRollbackState {
  readonly clean: boolean
  readonly settingsRestored: boolean
  readonly settingsRevision?: number
  readonly settingsError?: string
  readonly credentials: readonly CredentialRollbackReport[]
  readonly summary: string
}

/**
 * The models.dev catalog service, mounted as a default-exported service class:
 * the Loader materializes `Config` through the static schema and instantiates it
 * with the resulting {@link ResolvedConfig}, which registers `modelsDev` on the
 * context and removes it with the fiber.
 *
 * Three state fields move together — `data` (the served catalog), `origin`
 * (where it came from), and `fetchedAt` (when) — and only `adopt()` replaces
 * them, so a reader always sees one consistent set.
 */
export default class ModelsDevCatalog extends TypertRemoteService {
  static Config: z<Config, ResolvedConfig> = z.object({
    sourceUrl: z.string().default(DEFAULT_SOURCE_URL),
    cachePath: z.string().default(dshHomePath('cache', 'models-dev.json')),
    cacheTtlMs: z.number().step(1).min(1).default(3_600_000),
    timeoutMs: z.number().step(1).min(1).default(10_000),
    routeAliases: z.dict(z.string()).default({ 'deepseek-official': 'deepseek' }),
  })

  /** 冻结后的生效配置（物化 + 校验都通过后的值）。 */
  private readonly config: ResolvedConfig
  /** 当前服务的目录数据；空表 + origin='none' 表示"不可用"。 */
  private data: ModelsDevCatalogData = Object.create(null) as ModelsDevCatalogData
  private origin: CatalogOrigin = 'none'
  /** 当前目录的取得时间（epoch 毫秒）；空目录为 0。 */
  private fetchedAt = 0
  /** 首次加载的 settle promise；whenReady() 暴露给依赖方。 */
  private readonly ready: Promise<void>
  /** 服务级生命周期开关：dispose 时中止在途拉取。 */
  private readonly lifetime = new AbortController()
  /** 在途的 refresh()；并发 refresh 共享同一个 promise（防抖）。 */
  private refreshing: Promise<void> | undefined

  constructor(ctx: Context, config: ResolvedConfig) {
    // super() 即完成 ctx.modelsDev 注册（Service 基类契约），后续行注册失败会留下
    // 半注册状态——所以所有可能抛错的校验都放在 super 之后、异步加载开始之前
    super(ctx, 'modelsDev')
    if (Object.hasOwn(config, 'extraParams')
      && (config as { extraParams?: unknown }).extraParams !== undefined) {
      throw /* plain-error: legacy */ new Error(
        'models-dev: the extraParams setting was removed and no longer affects requests;'
        + ' configure headers and body on the llm-pi-ai provider route'
        + ' (llm-pi-ai.providers.<routeId>.headers / .body) instead',
      )
    }
    // 不重建对象：schema 物化后的值就是生效配置，重建会把 schema 保留的未知字段丢掉。
    this.config = Object.freeze(config)
    // 启动加载不阻塞构造（插件激活不等网络）；依赖方用 whenReady() 对齐
    this.ready = this.load()
    ctx.effect(() => async () => {
      this.lifetime.abort(/* plain-error: legacy */ new Error('models-dev service disposed'))
      const refreshing = this.refreshing
      await Promise.allSettled(refreshing === undefined ? [this.ready] : [this.ready, refreshing])
    }, 'models-dev.dispose')
    ctx.inject(['tools'], (scope) => {
      const tool = modelsRouteTool(this)
      scope.effect(() => scope.tools.register(tool), 'models-dev.route-tool')
    })
  }

  /** Resolve after the first load (network or cache fallback) settles; load failures are absorbed here and never reject. */
  whenReady(): Promise<void> {
    return this.ready
  }

  /** Where the served catalog came from: `network`, `cache`, or `none`. */
  get source(): CatalogOrigin {
    return this.origin
  }

  /** When the served catalog was obtained, in epoch milliseconds; 0 for an empty catalog. */
  get catalogFetchedAt(): number {
    return this.fetchedAt
  }

  /**
   * Every provider id in the catalog.
   * @returns the provider ids in catalog parse order.
   */
  listProviders(): string[] {
    return Object.keys(this.data)
  }

  /** Host-owned summary projection for one catalog provider. */
  private providerSummary(id: string, provider: ModelsDevProvider): CatalogProviderSummary {
    return {
      id,
      ...(provider.name === undefined ? {} : { name: provider.name }),
      ...(provider.npm === undefined ? {} : { npm: provider.npm }),
      ...(provider.api === undefined ? {} : { api: provider.api }),
      ...(provider.env === undefined ? {} : { env: [...provider.env] }),
      modelCount: Object.keys(provider.models).length,
    }
  }

  /** Host-owned summary projection for the models of one catalog provider. */
  private modelSummaries(providerId: string): CatalogModelSummary[] {
    const provider = this.data[providerId]
    if (provider === undefined) return []
    return Object.values(provider.models)
      .map(model => ({
        id: model.id,
        ...(model.name === undefined ? {} : { name: model.name }),
        ...(model.limit?.context === undefined ? {} : { contextWindow: model.limit.context }),
        ...(model.limit?.output === undefined ? {} : { maxTokens: model.limit.output }),
        ...(model.modalities?.input === undefined ? {} : { inputModalities: [...model.modalities.input] }),
        ...(model.reasoning === undefined ? {} : { reasoning: model.reasoning }),
      }))
      .sort((left, right) => left.id.localeCompare(right.id))
  }

  /** Host-owned default draft for one catalog provider. */
  private defaultDraftFor(providerId: string): ProviderDraft {
    const provider = this.data[providerId]
    if (provider === undefined) {
      throw new RemoteError('modelsDev/provider-unknown', `unknown catalog provider "${providerId}"`, { providerId })
    }
    return buildDefaultDraft(this.providerSummary(providerId, provider))
  }

  /**
   * Provider summary rows, the list source of the models.dev settings page.
   * Sorted by id for stable output; an empty catalog returns an empty array so
   * the page renders an empty state (`origin: 'none'`) instead of failing,
   * because the catalog is advisory.
   * @returns one summary per provider with its protocol dialect, endpoint, credential variable names, and model count.
   */
  @Remote
  async listCatalogProviders(): Promise<CatalogProviderSummary[]> {
    // 启动竞速：首次加载（网络或缓存兜底）未落地时目录是空的——Remote 调用方
    // 等到 ready 再答，页面不需要知道这条时间线
    await this.whenReady()
    return Object.entries(this.data)
      .map(([id, provider]) => this.providerSummary(id, provider))
      .sort((left, right) => left.id.localeCompare(right.id))
  }

  /**
   * Model summary rows for one provider, the subset-selection source of the settings page.
   * @param providerId - the models.dev provider id.
   * @returns the model summaries sorted by id; an unknown provider returns an empty array.
   */
  @Remote
  async listCatalogModels(providerId: string): Promise<CatalogModelSummary[]> {
    // 同 listCatalogProviders：等首次加载落地再答
    await this.whenReady()
    return this.modelSummaries(providerId)
  }

  /**
   * Read one provider entry.
   * @param providerId - the models.dev provider id, such as `deepseek`.
   * @returns the provider entry, or undefined when the catalog has none.
   */
  getProvider(providerId: string): ModelsDevProvider | undefined {
    return this.data[providerId]
  }

  /**
   * Read one model entry.
   * @param providerId - the models.dev provider id.
   * @param modelId - the model id within that provider.
   * @returns the model entry, or undefined when the catalog has none.
   */
  getModel(providerId: string, modelId: string): ModelsDevModel | undefined {
    return this.data[providerId]?.models[modelId]
  }

  /**
   * Resolve a harness provider route to the models.dev provider id.
   * @param route - the harness route, such as `deepseek-official`.
   * @returns the configured alias target, or the route unchanged when no alias matches.
   */
  resolveRoute(route: string): string {
    return this.config.routeAliases[route] ?? route
  }

  /**
   * Map one model to harness-shaped defaults: context window, modalities,
   * reasoning level, pricing, and protocol dialect hints.
   * @param route - the harness route or models.dev provider id.
   * @param modelId - the model id.
   * @returns the mapped defaults, or undefined for an unknown model rather than an empty object.
   */
  resolveModelDefaults(route: string, modelId: string): ModelDefaults | undefined {
    const providerId = this.resolveRoute(route)
    const model = this.getModel(providerId, modelId)
    if (!model) return undefined
    return modelDefaults(model, this.getProvider(providerId)?.npm)
  }

  /**
   * Protocols the host accepts for a new route; the settings page renders its
   * protocol selector from this list.
   * @returns the accepted protocol names in dropdown order.
   */
  @Remote
  routeEditorMeta(): RouteEditorMeta {
    return { protocols: [...ROUTE_PROTOCOLS] }
  }

  /**
   * Build the host-owned default draft for one catalog provider. Unknown
   * providers fail explicitly.
   * @param providerId - models.dev provider id.
   * @returns the initial draft with host defaults for route id, name, protocol, endpoint, and credential reference.
   */
  @Remote
  async defaultRouteDraft(providerId: string): Promise<ProviderDraft> {
    await this.whenReady()
    return this.defaultDraftFor(providerId)
  }

  /** Resolve the settings service or fail with an actionable diagnostic. */
  private settingsForms(): SettingsForms {
    const settings = this.ctx.get('settings')
    if (settings === undefined) {
      const message = 'settings service is unavailable: mount @deepseek-ai/dsh-settings with @deepseek-ai/dsh-config-editor in the profile composition'
      throw new RemoteError('modelsDev/service-unavailable', message, { service: 'settings', message })
    }
    return settings
  }

  /** Read the live llm-pi-ai namespace revision, user layer, and existing effective routes. */
  private readLlmPiAi(settings: SettingsForms): {
    readonly revision: number
    readonly beforeUser: Record<string, unknown>
    readonly routes: Record<string, unknown>
  } {
    let descriptors: SettingsDescriptor[]
    try {
      descriptors = settings.describe()
    } catch (error) {
      const message = `settings describe failed: ${messageOf(error)}`
      throw new RemoteError('modelsDev/service-unavailable', message, { service: 'settings', message })
    }
    const descriptor = descriptors.find(candidate => String(candidate.ns) === 'llm-pi-ai')
    if (descriptor === undefined) {
      const message = 'settings namespace "llm-pi-ai" is not configured; mount llm-pi-ai before managing model routes'
      throw new RemoteError('modelsDev/service-unavailable', message, { service: 'settings', message })
    }
    const value = isPlainRecord(descriptor.value) ? descriptor.value : {}
    const routes = isPlainRecord(value['providers']) ? value['providers'] : {}
    return {
      revision: descriptor.revision,
      beforeUser: isPlainRecord(descriptor.user) ? descriptor.user : {},
      routes,
    }
  }

  /**
   * Validate and materialize a draft batch read-only. Every field issue is
   * collected and reported with its field path; nothing is written.
   * @param drafts - object keyed by catalog provider id whose values are route drafts.
   * @returns the materialized routes, credential creation plan, and revision read.
   */
  private async prepareRouteBatch(drafts: unknown): Promise<PreparedRouteBatch> {
    const issues: RouteIssue[] = []
    if (!isPlainRecord(drafts)) {
      issues.push({
        providerId: '', field: 'drafts', code: 'invalid-drafts',
        message: 'drafts must be a JSON object keyed by catalog provider id',
      })
      throw new RemoteError('modelsDev/route-invalid', 'route batch is invalid: drafts must be a JSON object keyed by catalog provider id', { issues })
    }
    const entries = Object.entries(drafts)
    if (entries.length === 0) {
      issues.push({ providerId: '', field: 'drafts', code: 'empty-batch', message: 'at least one provider draft is required' })
      throw new RemoteError('modelsDev/route-invalid', 'route batch is invalid: at least one provider draft is required', { issues })
    }
    await this.whenReady()
    const settings = this.settingsForms()
    const current = this.readLlmPiAi(settings)
    const prepared: PreparedRouteDraft[] = []
    const modelsByProvider = new Map<string, CatalogModelSummary[]>()
    for (const [providerId, raw] of entries) {
      const provider = this.data[providerId]
      if (provider === undefined) {
        issues.push({
          providerId, field: 'providerId', code: 'unknown-provider',
          message: `unknown catalog provider ${JSON.stringify(providerId)}`,
        })
        continue
      }
      const models = this.modelSummaries(providerId)
      modelsByProvider.set(providerId, models)
      const defaults = buildDefaultDraft(this.providerSummary(providerId, provider))
      const result = prepareDraft(providerId, raw, defaults, models)
      issues.push(...result.issues)
      if (result.prepared !== undefined) prepared.push(result.prepared)
    }
    const secrets = prepared.flatMap(entry => entry.credential === undefined ? [] : [entry.credential.value])
    const targetCounts = new Map<string, number>()
    for (const entry of prepared) targetCounts.set(entry.routeId, (targetCounts.get(entry.routeId) ?? 0) + 1)
    for (const entry of prepared) {
      if ((targetCounts.get(entry.routeId) ?? 0) > 1) {
        issues.push({
          providerId: entry.providerId, field: 'routeId', code: 'route-id-duplicate',
          message: `routeId ${JSON.stringify(entry.routeId)} is targeted by more than one draft in this batch`,
        })
      }
      if (Object.hasOwn(current.routes, entry.routeId)) {
        issues.push({
          providerId: entry.providerId, field: 'routeId', code: 'route-exists',
          message: `route ${JSON.stringify(entry.routeId)} already exists; this operation only creates new routes`,
        })
      }
    }
    const credentialEntries = prepared.flatMap(entry => entry.credential === undefined ? [] : [{ entry, credential: entry.credential }])
    const credentialCounts = new Map<string, number>()
    for (const { credential } of credentialEntries) {
      credentialCounts.set(credential.ref, (credentialCounts.get(credential.ref) ?? 0) + 1)
    }
    const credentials = this.ctx.get('credentials')
    for (const { entry, credential } of credentialEntries) {
      if ((credentialCounts.get(credential.ref) ?? 0) > 1) {
        issues.push({
          providerId: entry.providerId, field: 'apiKeyEnv', code: 'credential-duplicate',
          message: `credential ${JSON.stringify(credential.ref)} is targeted by more than one draft in this batch`,
        })
        continue
      }
      if (credentials === undefined) {
        issues.push({
          providerId: entry.providerId, field: 'apiKeyEnv', code: 'credentials-unavailable',
          message: 'credentials service is unavailable; cannot create the one-time API key',
        })
        continue
      }
      try {
        const info = await credentials.describe(credentialRef(credential.ref))
        if (info.configured) {
          issues.push({
            providerId: entry.providerId, field: 'apiKeyEnv', code: 'credential-exists',
            message: `credential ${JSON.stringify(credential.ref)} is already configured and will not be overwritten`,
          })
        }
      } catch (error) {
        issues.push({
          providerId: entry.providerId, field: 'apiKeyEnv', code: 'credential-check-failed',
          message: `credential ${JSON.stringify(credential.ref)} could not be checked: ${redactSecretValues(messageOf(error), secrets)}`,
        })
      }
    }
    if (issues.length > 0) {
      const message = `route batch is invalid: ${issues.map(entry => `${entry.providerId === '' ? entry.field : `${entry.providerId}.${entry.field}`}: ${entry.message}`).join('; ')}`
      throw new RemoteError('modelsDev/route-invalid', message, { issues })
    }
    const routes: Record<string, JsonValue> = {}
    for (const entry of prepared) {
      routes[entry.routeId] = materializeRoute(entry, modelsByProvider.get(entry.providerId) ?? [])
    }
    return {
      revision: current.revision,
      beforeUser: current.beforeUser,
      prepared,
      routes,
      routeIds: prepared.map(entry => entry.routeId),
      credentials: credentialEntries.map(({ entry, credential }) => ({
        providerId: entry.providerId,
        routeId: entry.routeId,
        ref: credential.ref,
        value: credential.value,
      })),
      secrets,
    }
  }

  /**
   * Validate, materialize, and check conflicts for a batch without writing
   * settings or credentials. The preview contains no one-time secret.
   * @param drafts - object keyed by catalog provider id whose values are route drafts.
   * @returns materialized routes, credential creation plan, and the revision read.
   */
  @Remote
  async previewRouteBatch(drafts: Record<string, JsonValue>): Promise<RouteBatchPreview> {
    const batch = await this.prepareRouteBatch(drafts)
    const credentials: RouteCredentialPlan[] = batch.credentials.map(({ providerId, routeId, ref }) => ({
      providerId, routeId, ref,
    }))
    return {
      settingsNamespace: 'llm-pi-ai',
      expectedRevision: batch.revision,
      routes: batch.routes,
      credentials,
    }
  }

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
  @Remote
  async commitRouteBatch(drafts: Record<string, JsonValue>): Promise<RouteBatchReceipt> {
    const batch = await this.prepareRouteBatch(drafts)
    const settings = this.settingsForms()
    const ops = batch.routeIds.map(routeId => ({
      op: 'set' as const,
      path: ['providers', routeId],
      value: batch.routes[routeId],
    }))
    try {
      await settings.mutate('llm-pi-ai', ops, batch.revision)
    } catch (error) {
      if (isSettingsConflict(error)) {
        throw new RemoteError(
          'modelsDev/route-conflict',
          'settings namespace "llm-pi-ai" changed since it was read; no routes or credentials were written; re-read and retry',
          { routeIds: batch.routeIds, reason: 'revision' },
        )
      }
      const message = redactSecretValues(messageOf(error), batch.secrets)
      throw new RemoteError('modelsDev/commit-failed', `settings write failed: ${message}`, { message })
    }
    const created: { readonly ref: string; readonly value: string }[] = []
    let failed: { readonly ref: string; readonly message: string } | undefined
    if (batch.credentials.length > 0) {
      const credentials = this.ctx.get('credentials')
      for (const plan of batch.credentials) {
        try {
          if (credentials === undefined) throw /* plain-error: legacy */ new Error('credentials service is unavailable')
          const added = await credentials.setIfAbsent(credentialRef(plan.ref), plan.value)
          if (!added) {
            failed = {
              ref: plan.ref,
              message: `credential ${JSON.stringify(plan.ref)} became configured before it was written; the existing value was not overwritten`,
            }
            break
          }
          created.push({ ref: plan.ref, value: plan.value })
        } catch (error) {
          failed = { ref: plan.ref, message: redactSecretValues(messageOf(error), batch.secrets) }
          break
        }
      }
    }
    if (failed === undefined) {
      const after = this.readLlmPiAi(settings)
      return {
        settingsNamespace: 'llm-pi-ai',
        routeIds: [...batch.routeIds],
        credentialRefs: created.map(entry => entry.ref),
        revision: after.revision,
      }
    }
    const rollback = await this.rollbackRouteBatch(settings, batch, created)
    if (rollback.clean) {
      throw new RemoteError(
        'modelsDev/credential-failed',
        `credential ${JSON.stringify(failed.ref)} could not be stored: ${failed.message}; the settings write and newly created credentials were rolled back`,
        { ref: failed.ref, message: failed.message },
      )
    }
    const details = {
      failedRef: failed.ref,
      message: failed.message,
      settingsRestored: rollback.settingsRestored,
      ...(rollback.settingsRevision === undefined ? {} : { settingsRevision: rollback.settingsRevision }),
      ...(rollback.settingsError === undefined ? {} : { settingsError: rollback.settingsError }),
      credentials: rollback.credentials,
    }
    throw new RemoteError(
      'modelsDev/rollback-failed',
      `credential ${JSON.stringify(failed.ref)} could not be stored: ${failed.message}; rollback incomplete: ${rollback.summary}`,
      details,
    )
  }

  /** Restore the pre-commit settings and remove only credentials created by this batch while unchanged. */
  private async rollbackRouteBatch(
    settings: SettingsForms,
    batch: PreparedRouteBatch,
    created: readonly { readonly ref: string; readonly value: string }[],
  ): Promise<RouteRollbackState> {
    let settingsRestored = false
    let settingsError: string | undefined
    try {
      const current = this.readLlmPiAi(settings)
      if (current.revision !== batch.revision + 1) {
        settingsError = `settings namespace changed concurrently (revision ${String(current.revision)}, expected ${String(batch.revision + 1)}); rollback was not attempted`
      } else {
        await settings.replace('llm-pi-ai', batch.beforeUser, batch.revision + 1)
        settingsRestored = true
      }
    } catch (error) {
      settingsError = redactSecretValues(messageOf(error), batch.secrets)
    }
    let settingsRevision: number | undefined
    try {
      settingsRevision = this.readLlmPiAi(settings).revision
    } catch (error) {
      const suffix = redactSecretValues(messageOf(error), batch.secrets)
      settingsError = settingsError === undefined ? `settings revision unreadable: ${suffix}` : `${settingsError}; settings revision unreadable: ${suffix}`
    }
    const credentials = this.ctx.get('credentials')
    const reports: CredentialRollbackReport[] = []
    for (const entry of [...created].reverse()) {
      if (credentials === undefined) {
        reports.push({ ref: entry.ref, outcome: 'failed' })
        continue
      }
      try {
        const outcome: ConditionalUnsetResult = await credentials.unsetIfValue(credentialRef(entry.ref), entry.value)
        reports.push({ ref: entry.ref, outcome })
      } catch {
        reports.push({ ref: entry.ref, outcome: 'failed' })
      }
    }
    const clean = settingsRestored && reports.every(report => report.outcome === 'removed' || report.outcome === 'absent')
    const parts = [
      settingsRestored ? 'settings restored' : `settings not restored${settingsError === undefined ? '' : ` (${settingsError})`}`,
      ...reports.map(report => `credential ${report.ref}: ${report.outcome}${report.outcome === 'changed' ? ' (modified by another writer; preserved)' : ''}`),
    ]
    return {
      clean,
      settingsRestored,
      ...(settingsRevision === undefined ? {} : { settingsRevision }),
      ...(settingsError === undefined ? {} : { settingsError }),
      credentials: reports,
      summary: parts.join('; '),
    }
  }

  /**
   * Refetch the dataset, ignoring the cache freshness window. Concurrent calls
   * share one fetch; a failure is logged and keeps the current catalog rather
   * than rejecting to the caller.
   * @returns fulfillment after the fetch, or after its failure is absorbed.
   */
  refresh(): Promise<void> {
    this.refreshing ??= this.fetchAndAdopt()
      .catch((error: unknown) => {
        this.ctx.logger('models-dev').warn('models-dev: refresh failed, keeping current catalog', error)
      })
      .finally(() => {
        this.refreshing = undefined
      })
    return this.refreshing
  }

  /**
   * 原子替换当前服务的目录并广播 `models-dev/updated`。
   * data/origin/fetchedAt 三个字段只在这里一起换，是唯一的提交点。
   */
  private adopt(text: string, origin: CatalogOrigin, fetchedAt: number): void {
    this.data = parseCatalog(text, (entry, reason) => {
      this.ctx.logger('models-dev').warn(`models-dev: dropped ${entry}: ${reason}`)
    })
    this.origin = origin
    this.fetchedAt = fetchedAt
    this.ctx.emit(this, 'models-dev/updated', origin)
  }

  /**
   * 首次加载的完整决策链：缓存新鲜 → 直接用；否则拉取，失败回退陈旧缓存，
   * 无缓存则以空目录服务。
   *
   * 缓存文件存在但解析失败不是"没有缓存"：它在 adoptCache 里被报错，
   * 然后按不可用继续（拉取成功即覆盖坏文件），ready 因此永不 reject——
   * 一份被截断的缓存不能让设置页与模型选择器连带失效。
   */
  private async load(): Promise<void> {
    const cached = await this.readCache()
    if (cached !== undefined && Date.now() - cached.mtimeMs < this.config.cacheTtlMs) {
      if (this.adoptCache(cached)) return
    }
    try {
      await this.fetchAndAdopt()
    } catch (error) {
      if (cached === undefined) {
        this.ctx.logger('models-dev').error('models-dev: fetch failed and no cache exists; catalog is empty', error)
        return
      }
      if (this.adoptCache(cached)) {
        this.ctx.logger('models-dev').warn('models-dev: fetch failed, serving stale cache', error)
      } else {
        this.ctx.logger('models-dev').error('models-dev: fetch failed and no usable cache exists; catalog is empty', error)
      }
    }
  }

  /**
   * 采用缓存文本。解析失败在这里报错并返回 false：坏缓存要被看见，
   * 但不能让 ready reject（那会让设置页的 @Remote 查询连带失败）。
   * @param cached - 缓存文本与其 mtime。
   * @returns 解析并采用成功时为 true。
   */
  private adoptCache(cached: { text: string; mtimeMs: number }): boolean {
    try {
      this.adopt(cached.text, 'cache', cached.mtimeMs)
      return true
    } catch (error: unknown) {
      this.ctx.logger('models-dev').error(
        `models-dev: cache ${this.config.cachePath} is present but unparseable; it will be replaced by the next successful fetch`,
        error,
      )
      return false
    }
  }

  /** 拉取 → 采用 → 写缓存（缓存写失败只告警，不影响目录服务）。 */
  private async fetchAndAdopt(): Promise<void> {
    const text = await this.fetchSource()
    this.adopt(text, 'network', Date.now())
    // file:// 源的"缓存"就是源文件本身，写缓存无意义且可能写坏夹具
    if (!this.config.sourceUrl.startsWith('file://')) {
      try {
        await writeFileAtomic(this.config.cachePath, text, { mode: 0o600 })
      } catch (error) {
        this.ctx.logger('models-dev').warn('models-dev: cache write failed', error)
      }
    }
  }

  /**
   * 从配置的源取原始文本。file:// 走磁盘；http(s) 走 fetch，
   * 超时与服务 dispose 合并为一个 AbortSignal（任一触发即中止）。
   * 响应非 2xx 与超限都在这里变成 throw，由调用方决定回退策略。
   */
  private async fetchSource(): Promise<string> {
    if (this.config.sourceUrl.startsWith('file://')) {
      return readFile(fileURLToPath(this.config.sourceUrl), 'utf8')
    }
    const signal = AbortSignal.any([
      this.lifetime.signal,
      AbortSignal.timeout(this.config.timeoutMs),
    ])
    const response = await fetch(this.config.sourceUrl, { signal })
    if (!response.ok) {
      throw /* plain-error: legacy */ new Error(`models-dev: ${this.config.sourceUrl} responded ${response.status}`)
    }
    const text = await response.text()
    if (text.length > MAX_CATALOG_BYTES) {
      throw /* plain-error: legacy */ new Error(`models-dev: payload exceeds ${MAX_CATALOG_BYTES} bytes`)
    }
    return text
  }

  /**
   * 读缓存文件与 mtime。读取失败（不存在、不可读）返回 undefined；
   * 读得到但解析不了的文本交给 load() 的 adoptCache 报错。
   * file:// 源没有缓存概念，直接 undefined。
   */
  private async readCache(): Promise<{ text: string; mtimeMs: number } | undefined> {
    if (this.config.sourceUrl.startsWith('file://')) return undefined
    try {
      const [text, info] = await Promise.all([
        readFile(this.config.cachePath, 'utf8'),
        stat(this.config.cachePath),
      ])
      return { text, mtimeMs: info.mtimeMs }
    } catch {
      // ENOENT（尚无缓存）与读取失败共用同一路径：回退去拉取源
      return undefined
    }
  }
}
