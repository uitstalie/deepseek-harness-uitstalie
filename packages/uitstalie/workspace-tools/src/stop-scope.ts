/**
 * Stop scopes and the bound-work registry of `workspace_sessions stop`.
 *
 * `turn` cancels only the running turn; work the Session owns (background jobs
 * and subagent descendants) keeps running as bound work for a bounded window,
 * during which it can be killed or adopted explicitly. `work` cancels the turn
 * and the work it owns. `all` additionally scans for processes whose
 * `DSH_SESSION_TOKEN` names the Session and terminates them.
 * @module @deepseek-ai/dsh-workspace-tools/stop-scope
 */

import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'

/** Which cancellation scope `stop` uses. */
export type SessionStopScope = 'turn' | 'work' | 'all'

/** Every accepted stop scope, in widening order. */
export const SESSION_STOP_SCOPES: readonly SessionStopScope[] = ['turn', 'work', 'all']

/** One piece of work named in a stop disposition table. */
export interface StopWorkItem {
  /** Family: a background job, a subagent descendant, or a token-scanned process. */
  readonly kind: 'job' | 'subagent' | 'process'
  /** Family-specific identity (job id, subagent Session id, or pid as text). */
  readonly id: string
  /** Display label when the family carries one. */
  readonly label?: string
  /** Operating-system process id when known. */
  readonly pid?: number
  /** Current disposition of the item. */
  readonly state: string
}

/** One stopped-turn entry in the bound-work registry. */
export interface BoundWorkEntry {
  /** Session whose stopped turn owned this work. */
  readonly sessionId: string
  /** The bound work item. */
  readonly item: StopWorkItem
  /** Epoch milliseconds after which the registry reaps the entry. */
  readonly expiresAt: number
}

/** The slice of `ctx.jobs` the bound-work registry reads and kills through. */
interface JobsRegistryLike {
  /**
   * List jobs owned by one Session.
   * @param caller - owning Session id.
   * @returns job projections.
   */
  list(caller?: SessionId): readonly {
    readonly id: string
    readonly owner?: SessionId
    readonly kind: string
    readonly label: string
    readonly status: string
  }[]
  /**
   * Request cancellation of one job.
   * @param id - job id.
   * @param caller - owning Session id.
   * @param reason - recorded cancellation reason.
   * @returns whether cancellation was requested.
   */
  kill(id: string, caller?: SessionId, reason?: string): 'requested' | 'already-finished'
}

/** The slice of `ctx.agents` the bound-work registry cancels through. */
interface AgentsRegistryLike {
  /**
   * Resolve one live Agent.
   * @param id - Session id.
   * @returns the Agent when live.
   */
  get(id: SessionId): { cancel(cause: { readonly kind: 'parent' }): void; readonly status?: string } | undefined
}

/** Options for the bound-work registry. */
export interface BoundWorkOptions {
  /** How long bound work stays alive before the registry reaps it, in milliseconds. */
  readonly windowMs: number
}

/**
 * Registry of work left alive by a stopped turn.
 *
 * Entries live in memory for the bounded window; expiry kills the job or
 * cancels the subagent and logs the reaping reason. Disposing the owning
 * context clears timers; it does not kill work that was already registered.
 */
export class BoundWorkRegistry {
  private readonly entries = new Map<string, BoundWorkEntry>()
  private readonly timers = new Map<string, NodeJS.Timeout>()

  /**
   * @param ctx - context carrying the optional jobs and agents registries.
   * @param options - window and cancellation settings.
   */
  constructor(
    private readonly ctx: Context,
    private readonly options: BoundWorkOptions,
  ) {}

  /**
   * Register work that must outlive a stopped turn.
   * @param sessionId - Session whose turn stopped.
   * @param items - work items still running.
   * @returns the items with their bound state.
   */
  register(sessionId: string, items: readonly StopWorkItem[]): StopWorkItem[] {
    const expiresAt = Date.now() + Math.max(this.options.windowMs, 0)
    const bound: StopWorkItem[] = []
    for (const item of items) {
      const key = this.keyOf(sessionId, item.kind, item.id)
      const entry: BoundWorkEntry = {
        sessionId,
        item: { ...item, state: 'owned-by-stopped-turn' },
        expiresAt,
      }
      const existing = this.timers.get(key)
      if (existing !== undefined) clearTimeout(existing)
      this.entries.set(key, entry)
      if (this.options.windowMs > 0) {
        const timer = setTimeout(() => { this.reapKey(key) }, this.options.windowMs)
        timer.unref?.()
        this.timers.set(key, timer)
      }
      bound.push(entry.item)
    }
    return bound
  }

  /**
   * List every unexpired bound item of one Session.
   * @param sessionId - owning Session id.
   * @returns the bound items, in registration order.
   */
  list(sessionId: string): StopWorkItem[] {
    const now = Date.now()
    const items: StopWorkItem[] = []
    for (const [key, entry] of this.entries) {
      if (entry.sessionId !== sessionId) continue
      if (entry.expiresAt <= now) {
        this.reapKey(key)
        continue
      }
      items.push(entry.item)
    }
    return items
  }

  /**
   * Remove one bound item without killing it (used by `job_adopt`).
   * @param sessionId - owning Session id.
   * @param kind - family of the item.
   * @param id - item identity.
   * @returns the removed entry, when one was bound.
   */
  adopt(sessionId: string, kind: StopWorkItem['kind'], id: string): StopWorkItem | undefined {
    const key = this.keyOf(sessionId, kind, id)
    const entry = this.entries.get(key)
    if (entry === undefined) return undefined
    this.drop(key)
    return entry.item
  }

  /**
   * Remove one bound item after its owner killed it through an explicit tool.
   * @param sessionId - owning Session id.
   * @param kind - family of the item.
   * @param id - item identity.
   * @returns the removed entry, when one was bound.
   */
  remove(sessionId: string, kind: StopWorkItem['kind'], id: string): StopWorkItem | undefined {
    return this.adopt(sessionId, kind, id)
  }

  /**
   * Kill one bound item through the owning registry; used by explicit kill and expiry.
   * @param sessionId - owning Session id.
   * @param item - bound item to stop.
   * @param reason - reason logged and forwarded to the registry.
   * @returns whether a stop was requested.
   */
  killItem(sessionId: string, item: Pick<StopWorkItem, 'kind' | 'id'>, reason: string): boolean {
    if (item.kind === 'job') {
      const jobs = this.ctx.get('jobs') as JobsRegistryLike | undefined
      if (jobs === undefined) {
        this.ctx.logger.warn('workspace-tools: cannot reap bound job %s of session %s: no job registry', item.id, sessionId)
        return false
      }
      try {
        jobs.kill(item.id, SessionId(sessionId), reason)
        return true
      } catch (error: unknown) {
        this.ctx.logger.warn(
          'workspace-tools: reaping bound job %s of session %s failed: %s',
          item.id,
          sessionId,
          error instanceof Error ? error.message : String(error),
        )
        return false
      }
    }
    if (item.kind === 'subagent') {
      const agents = this.ctx.get('agents') as AgentsRegistryLike | undefined
      const agent = agents?.get(SessionId(item.id))
      if (agent === undefined) return false
      try {
        agent.cancel({ kind: 'parent' })
        return true
      } catch (error: unknown) {
        this.ctx.logger.warn(
          'workspace-tools: reaping bound subagent %s of session %s failed: %s',
          item.id,
          sessionId,
          error instanceof Error ? error.message : String(error),
        )
        return false
      }
    }
    return false
  }

  /** Clear every pending reap timer. */
  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.entries.clear()
  }

  /** Reap one entry and its timer. */
  private reapKey(key: string): void {
    const entry = this.entries.get(key)
    if (entry === undefined) return
    this.drop(key)
    this.killItem(entry.sessionId, entry.item, 'bound work window expired')
  }

  /** Delete one entry and clear its timer. */
  private drop(key: string): void {
    const timer = this.timers.get(key)
    if (timer !== undefined) clearTimeout(timer)
    this.timers.delete(key)
    this.entries.delete(key)
  }

  /** Stable key of one Session's work item. */
  private keyOf(sessionId: string, kind: string, id: string): string {
    return `${sessionId}\u0000${kind}\u0000${id}`
  }
}
