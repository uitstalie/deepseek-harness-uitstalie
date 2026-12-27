/**
 * Concrete session-query service with SQLite FTS5 over the live-preferred corpus.
 *
 * @module @deepseek-ai/dsh-session-query-sqlite
 */

import { createHash, randomUUID } from 'node:crypto'
import { resolve } from 'node:path' // uitstalie-deepseek-flash, 2026/12/05, P24, 建库状态需要报告绝对索引路径
import { SESSION_FORMAT_VERSION, SessionSeq } from '@deepseek-ai/dsh-session'
import type { DatabaseSync } from 'node:sqlite'
import { Context, Service, type Fiber } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-feature'
import { FEATURE_SERVICE } from '@deepseek-ai/dsh-feature/constant'
import { brandString } from '@deepseek-ai/dsh-brand'
import z from '@deepseek-ai/schemastery'
import type { Session, SessionEvent, SessionHeader, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type SessionPersistence from '@deepseek-ai/dsh-session-persistence'
import type {
  SessionPersistenceRevision,
  SessionPersistenceSnapshot,
} from '@deepseek-ai/dsh-session-persistence'
import SessionQueryEngine, {
  SESSION_QUERY_DEFAULT_PERSISTED_INSPECT_CONCURRENCY,
  SESSION_QUERY_DEFAULT_PREPARED_SESSION_CACHE_BYTES,
  SESSION_QUERY_DEFAULT_PREPARED_SESSION_CACHE_SIZE,
  SESSION_QUERY_READ_WINDOW_MAX,
  SessionQueryError,
  assertSessionHeadersCompatible,
  buildSessionEventSearchDocuments,
  readColdSessionLog,
} from '@deepseek-ai/dsh-session-query'
import type {
  Config as SessionQueryConfig,
  SessionEventSearchDocument,
  SessionEventSearchHit,
  SessionEventSearchPage,
  SessionEventSearchRequest,
  SessionSearchExecContext,
  SessionSearchHit,
  SessionSearchAvailability,
  // BEGIN uitstalie-deepseek-flash, 2026/12/05, P24, 索引构建状态与进度类型
  SessionSearchIndexPhase,
  SessionSearchIndexStatus,
  // END uitstalie-deepseek-flash
  SessionSearchCursor as SessionSearchCursorValue,
  SessionSearchPage,
  SessionSearchRequest,
  SessionSearchWarning,
} from '@deepseek-ai/dsh-session-query'
import {
  type JournalMode,
  openSearchDatabase,
} from './schema.ts'
import {
  type NormalizedEventRequest,
  type NormalizedSessionRequest,
  FTS_HIGHLIGHT_END,
  FTS_HIGHLIGHT_START,
  assertFts5OuterPredicateCount,
  assertPortableBindingCount,
  buildEventWhere,
  buildSessionWhere,
  makeSnippet,
  normalizeEventRequest,
  normalizeSessionRequest,
  quoteFtsData,
  requestFingerprint,
  sanitizeFtsText,
  SQLITE_MAX_PAGE_LIMIT,
} from './query.ts'

export {
  SESSION_QUERY_SQLITE_APPLICATION_ID,
  SESSION_QUERY_SQLITE_SCHEMA_VERSION,
  type JournalMode,
} from './schema.ts'

/** Boot-context slot for a launcher-owned absolute path to this process's derived query index. */
export const SESSION_QUERY_SQLITE_PATH_KEY = 'launcherSessionQueryPath'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Launcher-owned absolute path to this process's disposable derived query index. */
    launcherSessionQueryPath?: string
  }
}

/** Default result page size. */
export const SESSION_QUERY_SQLITE_DEFAULT_LIMIT = 20
/** Maximum accepted result page size. */
export const SESSION_QUERY_SQLITE_MAX_LIMIT = 100
/** Default maximum snippet length in Unicode code points. */
export const SESSION_QUERY_SQLITE_SNIPPET_CHARS = 240

// One transient source change gets a retry; repeated churn fails rather than monopolizing the queue.
const STABLE_OBSERVATION_ATTEMPTS = 2

// BEGIN uitstalie-deepseek-flash, 2026/12/05, P24, 分批建库参数与启动建库时机
/**
 * Sessions one reconciliation transaction indexes. One session per transaction
 * streams the corpus: peak memory is bounded by the largest stored log instead
 * of the whole corpus, the source-stability window stays a single read, and a
 * build interrupted by shutdown resumes from the last committed session.
 */
const SESSION_INDEX_BATCH_SESSIONS = 1

/**
 * Reconciliation passes allowed while a writer this process does not own keeps
 * moving the stored corpus. Sessions this process owns are excluded from the
 * stability comparison, so only foreign writes consume a pass.
 */
const INDEX_STABILITY_ATTEMPTS = 4

/** SQLite module/handle opening phase; `never` disables full-text search entirely. */
export type OpenAt = 'startup' | 'first-search' | 'never'

/** When the first full reconciliation of the derived index runs. */
export type IndexAt = 'startup' | 'first-search'
// END uitstalie-deepseek-flash

/** Combined session-query configuration backed by SQLite full-text search. */
export interface Config extends SessionQueryConfig {
  /**
   * Dedicated derived-index path; `:memory:` is supported for ephemeral
   * indexes. Missing directories and database files are created owner-only on
   * POSIX filesystems; existing modes are preserved.
   */
  path: string
  /**
   * Open the SQLite module and handle at service activation or the first
   * search, or `never` to disable full-text search: the inherited exact
   * reads, filters, and traces stay available, while `searchSessions` and
   * `searchEvents` fail with `SESSION_QUERY_SEARCH_DISABLED` and SQLite is
   * never imported or opened. Defaults to `startup`.
   */
  openAt?: OpenAt
  /**
   * When the first full reconciliation runs. `startup` builds the index in the
   * background without any caller's cancellation signal; full-text calls report
   * `SESSION_QUERY_INDEX_NOT_READY` with progress until it completes.
   * `first-search` keeps the build inside the first search call and tied to
   * that caller's signal. Defaults to `first-search`.
   */
  indexAt?: IndexAt // uitstalie-deepseek-flash, 2026/12/05, P24, 首次对账时机：startup 后台建库
  /** SQLite journal mode. Defaults to `wal`. */
  journalMode?: JournalMode
  /** Page size when a request omits `limit`. At most `Number.MAX_SAFE_INTEGER - 1`; defaults to 20. */
  defaultLimit?: number
  /** Largest accepted page size. At most `Number.MAX_SAFE_INTEGER - 1`; defaults to 100. */
  maxLimit?: number
  /** Maximum snippet length in Unicode code points. Defaults to 240. */
  snippetChars?: number
  /** Maximum concurrent persisted-log reads in one inherited batch read. Defaults to 4. */
  persistedReadConcurrency?: number
  /** Maximum cold prepared-Session observations the inherited reader retains for reuse. Defaults to 5. */
  preparedSessionCacheSize?: number
  /** Maximum estimated retained bytes of unpinned cold prepared-Session observations. Defaults to 32 MiB. */
  preparedSessionCacheBytes?: number
}

interface ResolvedConfig {
  path: string
  openAt: OpenAt
  indexAt: IndexAt // uitstalie-deepseek-flash, 2026/12/05, P24, 首次对账时机：startup 后台建库
  journalMode: JournalMode
  defaultLimit: number
  maxLimit: number
  snippetChars: number
  readWindowMax: number
  persistedReadConcurrency: number
  preparedSessionCacheSize: number
  preparedSessionCacheBytes: number
}

interface ObservedSession {
  header: SessionHeader
  inheritedEventCount: SessionLogOffset
  documents: SessionEventSearchDocument[]
  fingerprint: string
}

interface ListedPersistenceSession { // uitstalie-deepseek-flash, 2026/12/05, P24, 列出结果只带修订，分批读取替代整库载入
  header: SessionHeader
  revision: SessionPersistenceRevision
  /** Header-only format classification of the selected artifact. */
  formatStatus?: 'current' | 'migration-required'
  /** Byte size of the selected artifact, when the backend reports one. */
  sizeBytes?: number
}

interface PersistenceBinding {
  readonly identity: symbol
  readonly service?: SessionPersistence
}

/** Binding plus the sources this reconciliation skipped. */
interface Reconciliation {
  /** Persistence generation the index was reconciled against. */
  readonly binding: PersistenceBinding
  /** Sessions whose stored log could not be observed. */
  readonly warnings: readonly SessionSearchWarning[]
}

interface IndexedPersistedRow {
  id: string
  revision: string
  generation: number
}

interface IndexedLiveRow {
  id: string
  fingerprint: string
  persisted: number
  generation: number
}

interface SessionHeaderRow {
  session_id: string
  version: number
  created_at: number
  cwd: string | null
  parent_session: string | null
  seed_length: number | null
  delegation_depth: number | null
  agent_preset: string | null
}

interface SearchRow extends SessionHeaderRow {
  live: number
  persisted: number
  seq: number
  type: string
  time: number
  surface: string
  marked_text: string
  match_count: number
  document_length: number
}

interface CursorPayload {
  version: 1
  instance: string
  scope: 'sessions' | 'events'
  fingerprint: string
  generation: string
  offset: number
}

/** Concrete SQLite owner of the combined `ctx.sessionQuery` service. */
export class SqliteSessionQueryEngine extends SessionQueryEngine {
  static override inject = ['sessions', 'sessionProjections']

  static Config: z<Config> = z.object({
    path: z.string().required(),
    openAt: z.union(['startup', 'first-search', 'never'] as const).default('startup'),
    indexAt: z.union(['first-search', 'startup'] as const).default('first-search'), // uitstalie-deepseek-flash, 2026/12/05, P24, 首次对账时机
    journalMode: z.union(['wal', 'delete', 'truncate', 'persist'] as const).default('wal'),
    defaultLimit: z.number().step(1).min(1).max(SQLITE_MAX_PAGE_LIMIT).default(SESSION_QUERY_SQLITE_DEFAULT_LIMIT),
    maxLimit: z.number().step(1).min(1).max(SQLITE_MAX_PAGE_LIMIT).default(SESSION_QUERY_SQLITE_MAX_LIMIT),
    snippetChars: z.number().step(1).min(1).default(SESSION_QUERY_SQLITE_SNIPPET_CHARS),
    readWindowMax: z.number().step(1).min(0).default(SESSION_QUERY_READ_WINDOW_MAX),
    persistedReadConcurrency: z.number()
      .step(1)
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .default(SESSION_QUERY_DEFAULT_PERSISTED_INSPECT_CONCURRENCY),
    preparedSessionCacheSize: z.number()
      .step(1)
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .default(SESSION_QUERY_DEFAULT_PREPARED_SESSION_CACHE_SIZE),
    preparedSessionCacheBytes: z.number()
      .step(1)
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .default(SESSION_QUERY_DEFAULT_PREPARED_SESSION_CACHE_BYTES),
  })

  /** Validated and defaulted backend configuration. */
  readonly config: ResolvedConfig

  private readonly _instance = randomUUID()
  private _ready: Promise<void> | undefined
  private _db: DatabaseSync | undefined
  private _persistenceBinding: PersistenceBinding = { identity: Symbol() }
  private _lastPersistenceIdentity: symbol | undefined
  private _persistenceEpoch = 0
  private _globalGeneration = 0
  private _localGeneration = 0
  private _tail: Promise<void> = Promise.resolve()
  private _closed = false
  private _closePromise: Promise<void> | undefined
  // BEGIN uitstalie-deepseek-flash, 2026/12/05, P24, 后台建库状态、进度与中止控制
  private _indexState: 'idle' | 'building' | 'ready' | 'failed' = 'idle'
  private _backgroundBuilding = false
  private _indexFailure: string | undefined
  private _indexProgress: {
    phase: SessionSearchIndexPhase
    indexedSessions: number
    totalSessions: number
  } = { phase: 'reading', indexedSessions: 0, totalSessions: 0 }
  private _indexedSessions = 0
  private _buildAbort: AbortController | undefined
  // END uitstalie-deepseek-flash
  private readonly _optionalPersistenceFiber: Fiber

  constructor(ctx: Context, config: Config) {
    // The assignment expression resolves before the base constructor can
    // register `ctx.sessionQuery`; keep that same validated value afterward.
    super(ctx, config = resolveConfig(config))
    this.config = config as ResolvedConfig
    this._optionalPersistenceFiber = ctx.inject(['sessionPersistence'], (childCtx: Context) => {
      const service = childCtx.sessionPersistence
      const binding = { identity: Symbol(), service }
      this._persistenceBinding = binding
      childCtx.effect(() => () => {
        /* v8 ignore next -- a stale optional-service disposer cannot clear a replacement */
        if (this._persistenceBinding !== binding) return
        this._persistenceBinding = { identity: Symbol() }
      }, 'sessionQuerySqlite.persistenceBinding')
    })
    ctx.effect(() => {
      return () => this._optionalPersistenceFiber.dispose()
    }, 'sessionQuerySqlite.optionalPersistence')
    ctx.effect(() => async () => this.close(), 'sessionQuerySqlite.close')
  }

  // BEGIN uitstalie-deepseek-flash, 2026/12/05, P24, startup 时在后台开始首次建库
  /**
   * Open eagerly only when activation owns the configured readiness boundary,
   * and start the background build when the deployment indexes at startup.
   */
  protected override async [Service.init](): Promise<void> {
    await super[Service.init]()
    if (this.config.openAt !== 'startup') return
    await this._ensureReady(undefined)
    if (this._indexStatusEnabled() && this.config.indexAt === 'startup') this._startBackgroundBuild()
  }
  // END uitstalie-deepseek-flash

  override async searchSessions(
    request: SessionSearchRequest,
    exec?: SessionSearchExecContext,
  ): Promise<SessionSearchPage<SessionSearchHit>> {
    this._assertSearchEnabled()
    this._assertIndexReady() // uitstalie-deepseek-flash, 2026/12/05, P24, 建库期间快速返回未就绪
    const normalized = normalizeSessionRequest(request, this.config)
    const signal = exec?.signal
    return this._serialized(signal, async () => {
      await this._ensureReady(signal)
      const reconciliation = await this._reconcileForSearch(signal) // uitstalie-deepseek-flash, 2026/12/05, P24, 首次建库归属与进度
      const persistenceBinding = reconciliation.binding
      assertNotAborted(signal)
      const generation = String(this._globalGeneration)
      const fingerprint = requestFingerprint(normalized)
      const offset = normalized.cursor === undefined
        ? 0
        : decodeCursor(normalized.cursor, this._instance, 'sessions', fingerprint, generation)
      const rows = this._querySessions(normalized, offset, persistenceBinding)
      return page(rows, normalized.limit, row => this._sessionHit(row), cursorOffset => encodeCursor({
        version: 1,
        instance: this._instance,
        scope: 'sessions',
        fingerprint,
        generation,
        offset: cursorOffset,
      }), offset, reconciliation.warnings)
    })
  }

  /**
   * Report whether this deployment opened full-text search.
   * @returns availability and, under `openAt: "never"`, the configured reason.
   */
  override searchAvailability(): SessionSearchAvailability {
    return this.config.openAt === 'never'
      ? {
        available: false,
        reason: 'session search is disabled: this deployment configures the session-query index with openAt "never"',
      }
      : { available: true }
  }

  // BEGIN uitstalie-deepseek-flash, 2026/12/05, P24, 对外报告索引构建状态与进度
  /**
   * Report the derived index build state so consumers can tell "no matches"
   * apart from "not searchable yet" or "index build failed".
   * @returns ready, building with progress and store path, failed with cause, or disabled.
   */
  override searchIndexStatus(): SessionSearchIndexStatus {
    if (!this._indexStatusEnabled()) return super.searchIndexStatus()
    if (this.config.openAt === 'never') {
      return {
        state: 'disabled',
        reason: 'session search is disabled: this deployment configures the session-query index with openAt "never"',
      }
    }
    if (this._indexState === 'building') {
      return {
        state: 'building',
        path: this._storePath(),
        phase: this._indexProgress.phase,
        indexedSessions: this._indexProgress.indexedSessions,
        totalSessions: this._indexProgress.totalSessions,
      }
    }
    if (this._indexState === 'failed') {
      return {
        state: 'failed',
        path: this._storePath(),
        reason: this._indexFailure ?? 'unknown index build failure',
      }
    }
    return {
      state: 'ready',
      path: this._storePath(),
      ...this._indexState === 'ready' ? { sessions: this._indexedSessions } : {},
    }
  }
  // END uitstalie-deepseek-flash

  override async searchEvents(
    request: SessionEventSearchRequest,
    exec?: SessionSearchExecContext,
  ): Promise<SessionEventSearchPage> {
    this._assertSearchEnabled()
    this._assertIndexReady() // uitstalie-deepseek-flash, 2026/12/05, P24, 建库期间快速返回未就绪
    const normalized = normalizeEventRequest(request, this.config)
    const signal = exec?.signal
    return this._serialized(signal, async () => {
      await this._ensureReady(signal)
      const reconciliation = await this._reconcileForSearch(signal) // uitstalie-deepseek-flash, 2026/12/05, P24, 首次建库归属与进度
      const persistenceBinding = reconciliation.binding
      assertNotAborted(signal)
      const target = this._targetObservation(normalized.sessionId, persistenceBinding)
      const fingerprint = requestFingerprint(normalized)
      const offset = normalized.cursor === undefined
        ? 0
        : decodeCursor(normalized.cursor, this._instance, 'events', fingerprint, target.generation)
      const rows = this._queryEvents(normalized, offset, persistenceBinding)
      return {
        session: target.header,
        ...page(rows, normalized.limit, row => this._eventHit(row), cursorOffset => encodeCursor({
          version: 1,
          instance: this._instance,
          scope: 'events',
          fingerprint,
          generation: target.generation,
          offset: cursorOffset,
        }), offset, reconciliation.warnings),
      }
    })
  }

  /** Close the database after every accepted operation reaches quiescence. */
  close(): Promise<void> {
    this._closePromise ??= this._close()
    return this._closePromise
  }

  /**
   * Refuse full-text calls under `openAt: 'never'` before any request
   * normalization or SQLite work, so a disabled deployment never imports
   * node:sqlite, opens the index, or observes sources.
   */
  private _assertSearchEnabled(): void {
    if (this.config.openAt !== 'never') return
    throw new SessionQueryError(
      'session search is disabled: this deployment configures the session-query index with openAt "never"',
      'SESSION_QUERY_SEARCH_DISABLED',
    )
  }

  /** Refuse a full-text call while the first build runs or after it failed. */
  private _assertIndexReady(): void {
    if (!this._indexStatusEnabled()) return
    if (this._indexState === 'building' && this._backgroundBuilding) {
      throw new SessionQueryError(
        `session search index is not ready: ${this._indexProgress.indexedSessions} of `
        + `${this._indexProgress.totalSessions} sessions indexed (${this._indexProgress.phase}); `
        + `index at ${this._storePath()}`,
        'SESSION_QUERY_INDEX_NOT_READY',
      )
    }
    if (this._indexState === 'failed') {
      throw new SessionQueryError(
        `session search index build failed at ${this._storePath()}: ${this._indexFailure ?? 'unknown index build failure'}`,
        'SESSION_QUERY_INDEX_FAILED',
      )
    }
  }

  private async _close(): Promise<void> {
    this._closed = true
    this._buildAbort?.abort() // uitstalie-deepseek-flash, 2026/12/05, P24, 关闭时中止后台建库，按批保留已提交进度
    await this._tail
    if (this._ready !== undefined) {
      try {
        await this._ready
      } catch (_openFailed) {
        // Opening already closed a partially-created handle; disposal only waits.
      }
    }
    this._db?.close()
    this._db = undefined
  }

  private async _open(): Promise<void> {
    this._db = await openSearchDatabase(this.config.path, this.config.journalMode)
    const state = this._db.prepare(
      'SELECT global_generation FROM search_state WHERE singleton = 1',
    ).get() as { global_generation: number }
    this._globalGeneration = state.global_generation
    this._localGeneration = state.global_generation
  }

  private async _ensureReady(signal: AbortSignal | undefined): Promise<void> {
    this._ready ??= this._open()
    try {
      await waitWithAbort(this._ready, signal)
    } catch (error: unknown) {
      if (isAbort(error)) throw error
      throw new SessionQueryError(
        `session-search SQLite index failed to open: ${errorMessage(error)}`,
        'SESSION_QUERY_INDEX_FAILED',
        { cause: error },
      )
    }
  }

  private async _serialized<T>(signal: AbortSignal | undefined, operation: () => Promise<T>): Promise<T> {
    if (this._isClosed()) throw indexClosed()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const prior = this._tail
    this._tail = prior.then(() => gate)
    try {
      await waitWithAbort(prior, signal)
    } catch (error: unknown) {
      release()
      throw error
    }
    if (this._isClosed()) {
      release()
      throw indexClosed()
    }
    try {
      assertNotAborted(signal)
      return await operation()
    } finally {
      release()
    }
  }

  // BEGIN uitstalie-deepseek-flash, 2026/12/05, P24, 后台建库、分批提交、按批续建与状态查询
  /** Whether the background build and index-status reporting are active. */
  private _indexStatusEnabled(): boolean {
    return this.ctx.get(FEATURE_SERVICE)?.isEnabled('sessionIndexStatus') === true
  }

  /**
   * Start the first full reconciliation in the background. It owns no
   * caller's cancellation signal, so a tool timeout cannot cancel it;
   * disposal aborts it after the last committed batch.
   */
  private _startBackgroundBuild(): void {
    if (!this._indexStatusEnabled()) return
    if (this._indexState !== 'idle' || this._closed) return
    const abort = new AbortController()
    this._buildAbort = abort
    this._indexState = 'building'
    this._backgroundBuilding = true
    this._indexProgress = { phase: 'reading', indexedSessions: 0, totalSessions: 0 }
    const startedAt = performance.now()
    this.ctx.logger.info('session-search: building full-text index at %s', this._storePath())
    void (async () => {
      try {
        await this._serialized(abort.signal, async () => {
          await this._ensureReady(abort.signal)
          await this._reconcile(abort.signal)
        })
      } catch (error: unknown) {
        this._backgroundBuilding = false
        if (abort.signal.aborted || this._closed) return
        this._indexFailure = errorMessage(error)
        this._indexState = 'failed'
        this.ctx.logger.error(
          'session-search: full-text index build failed at %s: %s',
          this._storePath(),
          this._indexFailure,
        )
        return
      }
      this._backgroundBuilding = false
      this._indexState = 'ready'
      this.ctx.logger.info(
        'session-search: full-text index ready at %s (%d sessions, %d ms)',
        this._storePath(),
        this._indexedSessions,
        Math.round(performance.now() - startedAt),
      )
    })()
  }

  /**
   * Reconcile for a search call, owning the first build when `indexAt` is
   * `first-search`. That build keeps reporting progress for concurrent callers.
   * @param signal - caller cancellation for this search.
   * @returns the persistence binding and skipped sources for the indexed generation.
   */
  private async _reconcileForSearch(signal: AbortSignal | undefined): Promise<Reconciliation> {
    const initialBuild = this._indexStatusEnabled()
      && this._indexState === 'idle' && this.config.indexAt === 'first-search'
    if (initialBuild) {
      this._indexState = 'building'
      this._indexProgress = { phase: 'reading', indexedSessions: 0, totalSessions: 0 }
      this.ctx.logger.info('session-search: building full-text index at %s', this._storePath())
    }
    try {
      const reconciliation = await this._reconcile(signal)
      if (initialBuild && this._indexState === 'building') {
        this._indexState = 'ready'
        this.ctx.logger.info(
          'session-search: full-text index ready at %s (%d sessions)',
          this._storePath(),
          this._indexedSessions,
        )
      }
      return reconciliation
    } catch (error: unknown) {
      if (!initialBuild || this._indexState !== 'building') throw error
      if (isAbort(error) || signal?.aborted) {
        this._indexState = 'idle'
        throw error
      }
      // `first-search` keeps the upstream contract: the failing call reports the
      // cause and the next search retries. Only the startup build publishes a
      // sticky failure because no caller is waiting on it.
      this._indexState = 'idle'
      throw error
    }
  }

  /** Absolute index path reported to operators; the ephemeral store keeps its SQLite spelling. */
  private _storePath(): string {
    return this.config.path === ':memory:' ? ':memory:' : resolve(this.config.path)
  }

  /**
   * Reconcile the index against the live-preferred corpus in committed batches.
   *
   * Each attempt lists stored sessions, reads the changed ones in batches of
   * `SESSION_INDEX_BATCH_SESSIONS`, commits every batch with its own
   * generation, then lists again to prove the corpus did not change while it
   * was read. A committed batch survives shutdown, so an interrupted first
   * build resumes from the last batch and another attempt reconciles only the
   * drift.
   *
   * Sessions this process owns (`ctx.sessions`) are excluded from the stored
   * comparison: their log grows with every append this process makes, so their
   * revision can never hold still during a multi-minute build. The live
   * transaction indexes them from the in-memory projection instead, and
   * `live_docs` suppresses their stored copies at query time.
   * @param signal - cancellation for the reads and each transaction boundary.
   * @returns the persistence binding and skipped sources for this generation.
   */
  private async _reconcile(signal: AbortSignal | undefined): Promise<Reconciliation> {
    for (let attempt = 0; attempt < INDEX_STABILITY_ATTEMPTS; attempt += 1) {
      assertNotAborted(signal)
      const db = this._requireDb()
      const persistedRows = db.prepare(
        'SELECT id, revision, generation FROM persisted_sessions',
      ).all() as unknown as IndexedPersistedRow[]
      const liveRows = db.prepare(
        'SELECT id, fingerprint, persisted, generation FROM temp.live_sessions',
      ).all() as unknown as IndexedLiveRow[]
      const persistedById = new Map(persistedRows.map(row => [row.id as SessionId, row]))
      const liveById = new Map(liveRows.map(row => [row.id as SessionId, row]))
      const owned = new Set(this.ctx.sessions.list().map(session => session.id))
      const persistenceBinding = this._persistenceBinding
      const persistence = persistenceBinding.service
      const warnings: SessionSearchWarning[] = []
      let nextMainGeneration = this._mainGeneration()
      let nextLocalGeneration = this._localGeneration
      let persistedWrote = false
      let listed: Map<SessionId, ListedPersistenceSession> | undefined

      if (persistence !== undefined) {
        try {
          listed = await this._listSnapshots(persistence, signal)
        } catch (error: unknown) {
          if (isAbort(error) || signal?.aborted) throw abortError(error)
          if (this._persistenceBinding !== persistenceBinding) continue
          throw error
        }
        if (this._persistenceBinding !== persistenceBinding) continue
        const canReuseIndexed = this._lastPersistenceIdentity === undefined
          || this._lastPersistenceIdentity === persistenceBinding.identity
        const deleted = persistedRows.filter(row =>
          !owned.has(row.id as SessionId) && !listed?.has(row.id as SessionId))
        const changed = [...listed.values()].filter(entry =>
          !owned.has(entry.header.id)
          && !(canReuseIndexed && persistedById.get(entry.header.id)?.revision === indexContentToken(entry)))
        const batches = chunk(changed, SESSION_INDEX_BATCH_SESSIONS)
        if (this._indexState === 'building') {
          this._indexProgress.totalSessions = listed.size
          this._indexProgress.indexedSessions = listed.size - changed.length
        }
        let processed = 0
        for (const [batchIndex, batch] of batches.entries()) {
          assertNotAborted(signal)
          const loaded = await this._readPersistedSessions(batch, persistence, signal, warnings)
          assertNotAborted(signal)
          nextMainGeneration += 1
          this._commitPersistedBatch(batchIndex === 0 ? deleted : [], loaded, nextMainGeneration)
          persistedWrote = true
          this._lastPersistenceIdentity = persistenceBinding.identity
          processed += batch.length
          if (this._indexState === 'building' && (processed === changed.length || processed % 50 === 0)) {
            this._indexProgress.indexedSessions = listed.size - changed.length + processed
            this._indexProgress.phase = 'writing'
            this.ctx.logger.info(
              'session-search: indexed %d of %d sessions (store %s)',
              this._indexProgress.indexedSessions,
              listed.size,
              this._storePath(),
            )
          }
          await yieldToEventLoop()
        }
        if (deleted.length > 0 && batches.length === 0) {
          nextMainGeneration += 1
          this._commitPersistedBatch(deleted, [], nextMainGeneration)
          persistedWrote = true
          this._lastPersistenceIdentity = persistenceBinding.identity
        }
        let after: Map<SessionId, ListedPersistenceSession>
        try {
          after = await this._listSnapshots(persistence, signal)
        } catch (error: unknown) {
          if (isAbort(error) || signal?.aborted) throw abortError(error)
          if (this._persistenceBinding !== persistenceBinding) continue
          throw error
        }
        if (this._persistenceBinding !== persistenceBinding) continue
        if (!sameStoredCorpus(listed, after, owned)) continue
      }

      assertNotAborted(signal)
      let live!: Map<SessionId, ObservedSession>
      try {
        live = this._observeLive(listed)
      } catch (error: unknown) {
        if (isAbort(error) || signal?.aborted) throw abortError(error)
        if (this._persistenceBinding !== persistenceBinding) continue
        throw error
      }
      if (this._persistenceBinding !== persistenceBinding) continue
      const liveChanges = [...live.values()].filter((entry) => {
        const indexed = liveById.get(entry.header.id)
        const stored = listed?.has(entry.header.id) === true ? 1 : 0
        return indexed?.fingerprint !== entry.fingerprint || indexed.persisted !== stored
      })
      const liveDeletes = liveRows.filter(row => !live.has(row.id as SessionId))
      if (liveChanges.length > 0 || liveDeletes.length > 0) {
        let began = false
        try {
          db.exec('BEGIN IMMEDIATE')
          began = true
          for (const row of liveDeletes) this._deleteSession('live', row.id as SessionId)
          for (const entry of liveChanges) {
            nextLocalGeneration = Math.max(nextLocalGeneration, nextMainGeneration) + 1
            this._replaceLiveSession(entry, nextLocalGeneration, listed?.has(entry.header.id) === true)
          }
          db.exec('COMMIT')
        } catch (error: unknown) {
          if (began) rollback(db)
          throw new SessionQueryError(
            `session-search reconciliation failed: ${errorMessage(error)}`,
            'SESSION_QUERY_INDEX_FAILED',
            { cause: error },
          )
        }
      }

      const pointerChanged = this._lastPersistenceIdentity !== undefined
        && this._lastPersistenceIdentity !== persistenceBinding.identity
      const liveWrote = liveChanges.length > 0 || liveDeletes.length > 0
      if (persistedWrote) this._globalGeneration = nextMainGeneration
      else if (liveWrote || pointerChanged) this._globalGeneration += 1
      if (pointerChanged) this._persistenceEpoch += 1
      this._localGeneration = nextLocalGeneration
      this._lastPersistenceIdentity = persistenceBinding.identity
      this._indexedSessions = this._countIndexedSessions()
      return { binding: persistenceBinding, warnings }
    }
    throw new SessionQueryError(
      `session-search did not observe a stable stored corpus after ${INDEX_STABILITY_ATTEMPTS} attempts`,
      'SESSION_QUERY_PERSISTENCE_FAILED',
    )
  }

  /**
   * Commit one batch: deletes and replaced sessions, then the new generation.
   * @param deletes - indexed sessions the corpus no longer lists.
   * @param loaded - read sessions with the revision each was read from.
   * @param generation - generation this batch publishes.
   */
  private _commitPersistedBatch(
    deletes: readonly IndexedPersistedRow[],
    loaded: ReadonlyArray<{ entry: ObservedSession; revision: SessionPersistenceRevision }>,
    generation: number,
  ): void {
    const db = this._requireDb()
    let began = false
    try {
      db.exec('BEGIN IMMEDIATE')
      began = true
      for (const row of deletes) this._deleteSession('persisted', row.id as SessionId)
      for (const { entry, revision } of loaded) {
        this._replacePersistedSession(entry, revision, generation)
      }
      db.prepare('UPDATE search_state SET global_generation = ? WHERE singleton = 1').run(generation)
      db.exec('COMMIT')
    } catch (error: unknown) {
      if (began) rollback(db)
      throw new SessionQueryError(
        `session-search reconciliation failed: ${errorMessage(error)}`,
        'SESSION_QUERY_INDEX_FAILED',
        { cause: error },
      )
    }
  }

  /**
   * Read one batch of changed stored sessions.
   * One damaged stored log is skipped with a warning; cancellation propagates
   * before the batch is committed.
   * @param entries - listed sessions this batch reads.
   * @param persistence - mounted persistence service.
   * @param signal - cancellation for each read.
   * @param warnings - collector for skipped sources.
   * @returns loaded observations paired with the revision they were read from.
   */
  private async _readPersistedSessions(
    entries: readonly ListedPersistenceSession[],
    persistence: SessionPersistence,
    signal: AbortSignal | undefined,
    warnings: SessionSearchWarning[],
  ): Promise<Array<{ entry: ObservedSession; revision: SessionPersistenceRevision }>> {
    const loaded: Array<{ entry: ObservedSession; revision: SessionPersistenceRevision }> = []
    for (const candidate of entries) {
      assertNotAborted(signal)
      // Skip work already shadowed by a live owner; the live overlay wins at
      // query time and an owner attaching later re-reconciles its session.
      if (this.ctx.sessions.get(candidate.header.id) !== undefined) continue
      try {
        const log = await readColdSessionLog(persistence, candidate.header.id, signal)
        assertNotAborted(signal)
        assertSessionHeadersCompatible(candidate.header, log.header)
        loaded.push({
          entry: observeSession(log.header, log.inheritedEventCount, log.events),
          revision: indexContentToken(candidate),
        })
      } catch (error: unknown) {
        // One damaged stored log must not make the workspace unsearchable. Keep any index
        // entry the session already has, skip this source, and report it beside the results.
        if (isAbort(error) || signal?.aborted) throw abortError(error)
        const code = error instanceof SessionQueryError ? error.code : 'SESSION_QUERY_SESSION_SKIPPED'
        const message = errorMessage(error)
        warnings.push({
          sessionId: candidate.header.id,
          code,
          message: `session ${candidate.header.id} was skipped: ${message}`,
        })
        this.ctx.logger.warn('session-search: skipping session %s: %s', candidate.header.id, message)
      }
    }
    return loaded
  }

  /**
   * Observe live sessions and confirm the membership stayed stable.
   * @param persisted - listed stored sessions for header compatibility checks.
   * @returns one observation per live session.
   */
  private _observeLive(
    persisted: ReadonlyMap<SessionId, ListedPersistenceSession> | undefined,
  ): Map<SessionId, ObservedSession> {
    for (let attempt = 0; attempt < STABLE_OBSERVATION_ATTEMPTS; attempt += 1) {
      const before = new Set(this.ctx.sessions.list().map(session => session.id))
      const live = new Map<SessionId, ObservedSession>()
      for (const session of this.ctx.sessions.list()) {
        const observed = observeLive(session)
        const durable = persisted?.get(session.id)
        if (durable !== undefined) assertSessionHeadersCompatible(observed.header, durable.header)
        live.set(session.id, observed)
      }
      if (sameSessionIds(before, live)) return live
    }
    throw new SessionQueryError(
      'session-search live observation did not stabilize after one retry',
      'SESSION_QUERY_PERSISTENCE_FAILED',
    )
  }

  /**
   * List the stored corpus and materialize its session headers.
   * @param persistence - mounted persistence service.
   * @param signal - cancellation for the listing.
   * @returns one entry per listed stored session.
   */
  private async _listSnapshots(
    persistence: SessionPersistence,
    signal: AbortSignal | undefined,
  ): Promise<Map<SessionId, ListedPersistenceSession>> {
    try {
      const snapshots = await persistence.list(signal === undefined ? undefined : { signal })
      return materializePersistenceSnapshots(snapshots)
    } catch (error: unknown) {
      if (isAbort(error) || signal?.aborted) {
        throw abortError(error)
      }
      if (error instanceof SessionQueryError) throw error
      throw new SessionQueryError(
        `session-search persistence observation failed: ${errorMessage(error)}`,
        'SESSION_QUERY_PERSISTENCE_FAILED',
        { cause: error },
      )
    }
  }

  private _countIndexedSessions(): number {
    const db = this._requireDb()
    const persisted = db.prepare('SELECT count(*) AS n FROM persisted_sessions').get() as { n: number }
    const live = db.prepare('SELECT count(*) AS n FROM temp.live_sessions').get() as { n: number }
    return persisted.n + live.n
  }
  // END uitstalie-deepseek-flash

  private _mainGeneration(): number {
    const row = this._requireDb().prepare(
      'SELECT global_generation FROM search_state WHERE singleton = 1',
    ).get() as { global_generation: number }
    return row.global_generation
  }

  private _deleteSession(source: 'persisted' | 'live', id: SessionId): void {
    const db = this._requireDb()
    if (source === 'persisted') {
      db.prepare('DELETE FROM persisted_docs WHERE session_id = ?').run(id)
      db.prepare('DELETE FROM persisted_sessions WHERE id = ?').run(id)
    } else {
      db.prepare('DELETE FROM temp.live_docs WHERE session_id = ?').run(id)
      db.prepare('DELETE FROM temp.live_sessions WHERE id = ?').run(id)
    }
  }

  private _replacePersistedSession(
    entry: ObservedSession,
    revision: SessionPersistenceRevision,
    generation: number,
  ): void {
    this._deleteSession('persisted', entry.header.id)
    const db = this._requireDb()
    db.prepare(`
      INSERT INTO persisted_sessions
        (id, version, created_at, cwd, parent_session, seed_length, delegation_depth, agent_preset, revision, generation)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      ...headerBindings(entry.header, entry.inheritedEventCount),
      revision,
      generation,
    )
    const insert = db.prepare(`
      INSERT INTO persisted_docs (text, session_id, seq, type, time, surface, codepoint_length)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    for (const document of entry.documents) {
      const text = sanitizeFtsText(document.text)
      insert.run(
        text,
        document.sessionId,
        document.seq,
        document.type,
        document.time,
        document.surface,
        Array.from(text).length,
      )
    }
  }

  private _replaceLiveSession(entry: ObservedSession, generation: number, persisted: boolean): void {
    this._deleteSession('live', entry.header.id)
    const db = this._requireDb()
    db.prepare(`
      INSERT INTO temp.live_sessions
        (id, version, created_at, cwd, parent_session, seed_length, delegation_depth, agent_preset, fingerprint, persisted, generation)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      ...headerBindings(entry.header, entry.inheritedEventCount),
      entry.fingerprint,
      persisted ? 1 : 0,
      generation,
    )
    const insert = db.prepare(`
      INSERT INTO temp.live_docs (text, session_id, seq, type, time, surface, codepoint_length)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    for (const document of entry.documents) {
      const text = sanitizeFtsText(document.text)
      insert.run(
        text,
        document.sessionId,
        document.seq,
        document.type,
        document.time,
        document.surface,
        Array.from(text).length,
      )
    }
  }

  private _querySessions(
    request: NormalizedSessionRequest,
    offset: number,
    persistenceBinding: PersistenceBinding,
  ): SearchRow[] {
    const selected = selectedDocumentsSql()
    const sessionWhere = buildSessionWhere(request.sessionFilters)
    const eventWhere = buildEventWhere(request.eventFilters)
    assertFts5OuterPredicateCount(sessionWhere.predicateCount + eventWhere.predicateCount)
    const where = [sessionWhere.sql, eventWhere.sql].filter(Boolean).join(' AND ')
    const bindings = [
      ...selectedDocumentsParams(request.query, persistenceBinding.service !== undefined),
      ...sessionWhere.params,
      ...eventWhere.params,
      request.limit + 1,
      offset,
    ]
    assertPortableBindingCount(bindings.length)
    return this._requireDb().prepare(`
      ${selected.sql},
      filtered AS (
        SELECT * FROM matched ${where.length === 0 ? '' : `WHERE ${where}`}
      ),
      ranked AS (
        SELECT *, ROW_NUMBER() OVER (
          PARTITION BY session_id
          ORDER BY match_count DESC, document_length ASC, time DESC, seq DESC
        ) AS event_rank
        FROM filtered
      )
      SELECT * FROM ranked
      WHERE event_rank = 1
      ORDER BY match_count DESC, document_length ASC, time DESC, session_id ASC, seq DESC
      LIMIT ? OFFSET ?
    `).all(...bindings) as unknown as SearchRow[]
  }

  private _queryEvents(
    request: NormalizedEventRequest,
    offset: number,
    persistenceBinding: PersistenceBinding,
  ): SearchRow[] {
    const selected = selectedDocumentsSql()
    const eventWhere = buildEventWhere(request.filters)
    assertFts5OuterPredicateCount(1 + eventWhere.predicateCount)
    const where = ['session_id = ?', eventWhere.sql].filter(Boolean).join(' AND ')
    const bindings = [
      ...selectedDocumentsParams(request.query, persistenceBinding.service !== undefined),
      request.sessionId,
      ...eventWhere.params,
      request.limit + 1,
      offset,
    ]
    assertPortableBindingCount(bindings.length)
    return this._requireDb().prepare(`
      ${selected.sql}
      SELECT * FROM matched
      WHERE ${where}
      ORDER BY match_count DESC, document_length ASC, time DESC, seq DESC
      LIMIT ? OFFSET ?
    `).all(...bindings) as unknown as SearchRow[]
  }

  private _targetObservation(
    sessionId: SessionId,
    persistenceBinding: PersistenceBinding,
  ): { header: SessionHeader; generation: string } {
    const db = this._requireDb()
    const live = db.prepare(
      `SELECT
        id AS session_id, version, created_at, cwd, parent_session, seed_length, delegation_depth, agent_preset, generation
      FROM temp.live_sessions
      WHERE id = ?`,
    ).get(sessionId) as (SessionHeaderRow & { generation: number }) | undefined
    if (live !== undefined) {
      return { header: rowHeader(live), generation: `live:${live.generation}` }
    }
    if (persistenceBinding.service !== undefined) {
      const persisted = db.prepare(
        `SELECT
          id AS session_id, version, created_at, cwd, parent_session, seed_length, delegation_depth, agent_preset, generation
        FROM persisted_sessions
        WHERE id = ?`,
      ).get(sessionId) as (SessionHeaderRow & { generation: number }) | undefined
      if (persisted !== undefined) {
        return {
          header: rowHeader(persisted),
          generation: `persisted:${this._persistenceEpoch}:${persisted.generation}`,
        }
      }
    }
    throw new SessionQueryError(
      `session "${sessionId}" not found`,
      'SESSION_QUERY_SESSION_NOT_FOUND',
    )
  }

  private _sessionHit(row: SearchRow): SessionSearchHit {
    return {
      header: rowHeader(row),
      live: row.live === 1,
      persisted: row.persisted === 1,
      bestMatch: this._eventHit(row),
    }
  }

  private _eventHit(row: SearchRow): SessionEventSearchHit {
    return {
      sessionId: row.session_id as SessionId,
      seq: SessionSeq(row.seq),
      type: row.type as SessionEventSearchHit['type'],
      time: row.time,
      surface: row.surface as SessionEventSearchHit['surface'],
      snippet: makeSnippet(row.marked_text, this.config.snippetChars),
    }
  }

  private _requireDb(): DatabaseSync {
    /* v8 ignore next -- callers await `_ready`; this guards lifecycle misuse */
    if (this._db === undefined) throw indexClosed()
    return this._db
  }

  private _isClosed(): boolean {
    return this._closed
  }
}

/**
 * The header columns both session upserts bind, in the order their INSERT
 * lists them. The two statements differ only in what they append after these.
 * @param header - the session header being written.
 * @returns one bound value per header column.
 */
function headerBindings(
  header: SessionHeader,
  inheritedEventCount: SessionLogOffset,
): (string | number | null)[] {
  return [
    header.id,
    header.version,
    header.createdAt,
    header.cwd ?? null,
    header.parentSession ?? null,
    header.isSeeded ? inheritedEventCount : null,
    header.delegationDepth ?? null,
    header.agentPreset ?? null,
  ]
}

function selectedDocumentsSql(): { sql: string } {
  return {
    sql: `WITH candidates AS (
      SELECT
        pd.session_id AS session_id,
        ps.version AS version,
        ps.created_at AS created_at,
        ps.cwd AS cwd,
        ps.parent_session AS parent_session,
        ps.seed_length AS seed_length,
        ps.delegation_depth AS delegation_depth,
        ps.agent_preset AS agent_preset,
        0 AS live,
        1 AS persisted,
        CAST(pd.seq AS INTEGER) AS seq,
        pd.type AS type,
        CAST(pd.time AS INTEGER) AS time,
        pd.surface AS surface,
        highlight(persisted_docs, 0, ?, ?) AS marked_text,
        CAST(pd.codepoint_length AS INTEGER) AS document_length
      FROM persisted_docs AS pd
      JOIN persisted_sessions AS ps ON ps.id = pd.session_id
      WHERE persisted_docs MATCH ?
        AND ? = 1
        AND NOT EXISTS (SELECT 1 FROM temp.live_sessions AS ls WHERE ls.id = pd.session_id)
      UNION ALL
      SELECT
        ld.session_id AS session_id,
        ls.version AS version,
        ls.created_at AS created_at,
        ls.cwd AS cwd,
        ls.parent_session AS parent_session,
        ls.seed_length AS seed_length,
        ls.delegation_depth AS delegation_depth,
        ls.agent_preset AS agent_preset,
        1 AS live,
        CASE WHEN ? = 1 THEN ls.persisted ELSE 0 END AS persisted,
        CAST(ld.seq AS INTEGER) AS seq,
        ld.type AS type,
        CAST(ld.time AS INTEGER) AS time,
        ld.surface AS surface,
        highlight(live_docs, 0, ?, ?) AS marked_text,
        CAST(ld.codepoint_length AS INTEGER) AS document_length
      FROM temp.live_docs AS ld
      JOIN temp.live_sessions AS ls ON ls.id = ld.session_id
      WHERE live_docs MATCH ?
    ), matched AS (
      SELECT *,
        (
          length(CAST(marked_text AS BLOB))
          - length(CAST(replace(marked_text, ?, '') AS BLOB))
        ) / ? AS match_count
      FROM candidates
    )`,
  }
}

function selectedDocumentsParams(query: string, persistenceVisible: boolean): Array<string | number> {
  const expression = quoteFtsData(query)
  const visible = persistenceVisible ? 1 : 0
  return [
    FTS_HIGHLIGHT_START,
    FTS_HIGHLIGHT_END,
    expression,
    visible,
    visible,
    FTS_HIGHLIGHT_START,
    FTS_HIGHLIGHT_END,
    expression,
    FTS_HIGHLIGHT_START,
    Buffer.byteLength(FTS_HIGHLIGHT_START, 'utf8'),
  ]
}

function observeLive(session: Session): ObservedSession {
  // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
  return observeSession(session.header, session.inheritedEventCount, session.snapshotEvents())
}

function observeSession(
  header: SessionHeader,
  inheritedEventCount: SessionLogOffset,
  events: readonly SessionEvent[],
): ObservedSession {
  const detachedHeader = structuredClone(header)
  const detachedEvents = events.map(event => structuredClone(event))
  return {
    header: detachedHeader,
    inheritedEventCount,
    documents: buildSessionEventSearchDocuments(detachedHeader.id, detachedEvents),
    fingerprint: createHash('sha256')
      .update(JSON.stringify({ header: detachedHeader, inheritedEventCount, events: detachedEvents }))
      .digest('base64url'),
  }
}

function materializePersistenceSnapshots(
  snapshots: readonly SessionPersistenceSnapshot[],
): Map<SessionId, ListedPersistenceSession> {
  if (!isRuntimeArray(snapshots)) throw new Error('persistence snapshots must be an array')
  const result = new Map<SessionId, ListedPersistenceSession>()
  for (const snapshot of snapshots) {
    if (typeof snapshot.revision !== 'string') {
      throw new Error('persistence snapshot revision must be a string')
    }
    const header = structuredClone(snapshot.header)
    if (result.has(header.id)) {
      throw new Error(`persistence listed duplicate session "${header.id}"`)
    }
    result.set(header.id, {
      header,
      revision: snapshot.revision,
      ...(snapshot.formatStatus === undefined ? {} : { formatStatus: snapshot.formatStatus }),
      ...(snapshot.sizeBytes === undefined ? {} : { sizeBytes: snapshot.sizeBytes }),
    })
  }
  return result
}

function sameSessionIds(
  before: ReadonlySet<SessionId>,
  after: ReadonlyMap<SessionId, ObservedSession>,
): boolean {
  if (before.size !== after.size) return false
  for (const id of before) {
    if (!after.has(id)) return false
  }
  return true
}

// BEGIN uitstalie-deepseek-flash, 2026/12/05, P24, 分批对账辅助（修订比较、取消归一、回滚、分批与让出事件循环）
/**
 * Whether two listings carry the same sessions at the same revisions.
 * @param before - listing the reconciliation read from.
 * @param after - listing taken after the reads.
 * @returns true when no session appeared, vanished, or changed revision.
 */
/**
 * Change token the index records for one listed stored session.
 *
 * A historical artifact's revision also fingerprints the whole stored corpus,
 * so any append anywhere moves it even though this artifact did not change.
 * The index only needs the artifact's own content, which moves with its byte
 * size; every other source keeps the revision the backend reports.
 * @param entry - one listed stored session.
 * @returns the token stored beside the indexed documents.
 */
function indexContentToken(entry: ListedPersistenceSession): SessionPersistenceRevision {
  return entry.formatStatus === 'migration-required' && entry.sizeBytes !== undefined
    ? brandString<SessionPersistenceRevision>(`size:${entry.sizeBytes}`)
    : entry.revision
}

/**
 * Compare two listings while ignoring sessions this process writes itself.
 * @param before - listing read before the batch reads.
 * @param after - listing read after the batch reads.
 * @param owned - sessions this process writes itself; their revisions move with every append.
 * @returns whether every stored session this process does not own kept its content token.
 */
function sameStoredCorpus(
  before: ReadonlyMap<SessionId, ListedPersistenceSession>,
  after: ReadonlyMap<SessionId, ListedPersistenceSession>,
  owned: ReadonlySet<SessionId>,
): boolean {
  const count = (listing: ReadonlyMap<SessionId, ListedPersistenceSession>): number => {
    let total = 0
    for (const id of listing.keys()) if (!owned.has(id)) total += 1
    return total
  }
  if (count(before) !== count(after)) return false
  for (const [id, first] of before) {
    if (owned.has(id)) continue
    const second = after.get(id)
    if (second === undefined) return false
    if (indexContentToken(first) !== indexContentToken(second)) return false
  }
  return true
}

/**
 * Normalize any cancellation cause to the typed aborted failure.
 * @param cause - error the cancelled operation surfaced.
 * @returns the typed `SESSION_QUERY_ABORTED` failure.
 */
function abortError(cause: unknown): SessionQueryError {
  return isAbort(cause)
    ? cause as SessionQueryError
    : new SessionQueryError('session-search aborted', 'SESSION_QUERY_ABORTED', { cause })
}

/**
 * Roll back a failed transaction; the original failure stays the actionable cause.
 * @param db - database whose transaction failed.
 */
function rollback(db: DatabaseSync): void {
  /* v8 ignore next 4 -- ROLLBACK failure requires a SQLite double fault; the original failure remains actionable. */
  try {
    db.exec('ROLLBACK')
  } catch (_rollbackFailed) {
    // The original SQLite failure remains the actionable cause.
  }
}

/**
 * Split a list into fixed-size batches.
 * @param items - complete list.
 * @param size - maximum items per batch.
 * @returns contiguous batches in input order.
 */
function chunk<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    batches.push(items.slice(index, index + size))
  }
  return batches
}

/** Yield one event-loop turn so a background build cannot starve live work. */
function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve))
}
// END uitstalie-deepseek-flash

function rowHeader(row: SessionHeaderRow): SessionHeader {
  return {
    version: SESSION_FORMAT_VERSION,
    id: row.session_id as SessionId,
    createdAt: row.created_at,
    ...row.cwd === null ? {} : { cwd: row.cwd },
    ...row.parent_session === null ? {} : { parentSession: row.parent_session as SessionId },
    isSeeded: row.seed_length !== null,
    ...row.delegation_depth === null ? {} : { delegationDepth: row.delegation_depth },
    ...row.agent_preset === null ? {} : { agentPreset: row.agent_preset },
  }
}

function page<Row, Item>(
  rows: readonly Row[],
  limit: number,
  convert: (row: Row) => Item,
  nextCursor: (offset: number) => SessionSearchCursorValue,
  offset: number,
  warnings: readonly SessionSearchWarning[] = [],
): SessionSearchPage<Item> {
  const hasMore = rows.length > limit
  return {
    items: rows.slice(0, limit).map(convert),
    ...hasMore ? { nextCursor: nextCursor(offset + limit) } : {},
    ...warnings.length === 0 ? {} : { warnings },
  }
}

function encodeCursor(payload: CursorPayload): SessionSearchCursorValue {
  return brandString<SessionSearchCursorValue>(Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url'))
}

function decodeCursor(
  cursor: SessionSearchCursorValue,
  instance: string,
  scope: CursorPayload['scope'],
  fingerprint: string,
  generation: string,
): number {
  let decoded: Partial<CursorPayload>
  try {
    decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<CursorPayload>
  } catch (error: unknown) {
    throw invalidCursor(error)
  }
  if (
    decoded.version !== 1
    || decoded.instance !== instance
    || decoded.scope !== scope
    || decoded.fingerprint !== fingerprint
    || !Number.isSafeInteger(decoded.offset)
    || decoded.offset === undefined
    || decoded.offset < 0
  ) {
    throw invalidCursor(new Error('cursor does not belong to this normalized request'))
  }
  if (decoded.generation !== generation) {
    throw new SessionQueryError(
      'session-search cursor is stale because its relevant corpus changed',
      'SESSION_QUERY_STALE_CURSOR',
    )
  }
  return decoded.offset
}

function invalidCursor(cause: unknown): SessionQueryError {
  return new SessionQueryError(
    'session-search cursor is invalid',
    'SESSION_QUERY_INVALID_CURSOR',
    { cause },
  )
}

function resolveConfig(config: Config): ResolvedConfig {
  const resolved: ResolvedConfig = {
    path: config.path,
    openAt: config.openAt ?? 'startup',
    indexAt: config.indexAt ?? 'first-search', // uitstalie-deepseek-flash, 2026/12/05, P24, 首次对账时机默认保持 first-search
    journalMode: config.journalMode ?? 'wal',
    defaultLimit: config.defaultLimit ?? SESSION_QUERY_SQLITE_DEFAULT_LIMIT,
    maxLimit: config.maxLimit ?? SESSION_QUERY_SQLITE_MAX_LIMIT,
    snippetChars: config.snippetChars ?? SESSION_QUERY_SQLITE_SNIPPET_CHARS,
    readWindowMax: config.readWindowMax ?? SESSION_QUERY_READ_WINDOW_MAX,
    persistedReadConcurrency: config.persistedReadConcurrency
      ?? SESSION_QUERY_DEFAULT_PERSISTED_INSPECT_CONCURRENCY,
    preparedSessionCacheSize: config.preparedSessionCacheSize
      ?? SESSION_QUERY_DEFAULT_PREPARED_SESSION_CACHE_SIZE,
    preparedSessionCacheBytes: config.preparedSessionCacheBytes
      ?? SESSION_QUERY_DEFAULT_PREPARED_SESSION_CACHE_BYTES,
  }
  if (typeof resolved.path !== 'string' || resolved.path.trim().length === 0) {
    throw invalidConfig('path must not be blank')
  }
  const openPhases: readonly string[] = ['startup', 'first-search', 'never']
  if (!openPhases.includes(resolved.openAt)) throw invalidConfig('openAt is not supported')
  const indexPhases: readonly string[] = ['first-search', 'startup']
  // uitstalie-deepseek-flash, 2026/12/05, P24, 首次对账时机的闭集校验
  if (!indexPhases.includes(resolved.indexAt)) throw invalidConfig('indexAt is not supported')
  assertPageLimit('defaultLimit', resolved.defaultLimit)
  assertPageLimit('maxLimit', resolved.maxLimit)
  assertPositiveInteger('snippetChars', resolved.snippetChars)
  if (!Number.isInteger(resolved.readWindowMax) || resolved.readWindowMax < 0) {
    throw invalidConfig('readWindowMax must be a non-negative integer')
  }
  if (
    !Number.isSafeInteger(resolved.persistedReadConcurrency)
    || resolved.persistedReadConcurrency < 1
  ) {
    throw invalidConfig('persistedReadConcurrency must be a positive safe integer')
  }
  if (
    !Number.isSafeInteger(resolved.preparedSessionCacheSize)
    || resolved.preparedSessionCacheSize < 1
  ) {
    throw invalidConfig('preparedSessionCacheSize must be a positive safe integer')
  }
  if (
    !Number.isSafeInteger(resolved.preparedSessionCacheBytes)
    || resolved.preparedSessionCacheBytes < 0
  ) {
    throw invalidConfig('preparedSessionCacheBytes must be a non-negative safe integer')
  }
  if (resolved.defaultLimit > resolved.maxLimit) {
    throw invalidConfig('defaultLimit must be less than or equal to maxLimit')
  }
  const journalModes: readonly string[] = ['wal', 'delete', 'truncate', 'persist']
  if (!journalModes.includes(resolved.journalMode)) throw invalidConfig('journalMode is not supported')
  return resolved
}

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) throw invalidConfig(`${name} must be a positive integer`)
}

function assertPageLimit(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 1 || value > SQLITE_MAX_PAGE_LIMIT) {
    throw invalidConfig(`${name} must be an integer between 1 and ${SQLITE_MAX_PAGE_LIMIT}`)
  }
}

function invalidConfig(detail: string): SessionQueryError {
  return new SessionQueryError(
    `session-search SQLite config: ${detail}`,
    'SESSION_QUERY_INVALID_CONFIG',
  )
}

function indexClosed(): SessionQueryError {
  return new SessionQueryError('session-search SQLite index is closed', 'SESSION_QUERY_INDEX_FAILED')
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new SessionQueryError('session-search aborted', 'SESSION_QUERY_ABORTED')
  }
}

function waitWithAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return promise
  if (signal.aborted) return Promise.reject(new SessionQueryError('session-search aborted', 'SESSION_QUERY_ABORTED'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new SessionQueryError('session-search aborted', 'SESSION_QUERY_ABORTED'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(asError(error))
      },
    )
  })
}

function isAbort(error: unknown): boolean {
  return error instanceof SessionQueryError && error.code === 'SESSION_QUERY_ABORTED'
}

function asError(error: unknown): Error {
  return error instanceof Error
    ? error
    : new Error('session-search dependency rejected with a non-Error value', { cause: error })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error'
}

function isRuntimeArray(value: unknown): boolean {
  return Array.isArray(value)
}

export default SqliteSessionQueryEngine
