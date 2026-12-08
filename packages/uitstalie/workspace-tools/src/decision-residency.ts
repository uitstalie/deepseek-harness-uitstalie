/**
 * How much of the workspace decision ledger stays resident.
 *
 * The ledger is append-only and never trimmed, so the read side decides what a
 * reader sees: every open decision stays resident, the most recent closed ones
 * stay resident up to a bound, and older closed rows are reachable only by an
 * explicit archive read. A closed row older than the pointer TTL is answered
 * with its five elements and no reasoning pointer, so a stale decision cannot
 * pull the reader back into a Session log it no longer needs.
 *
 * Both bounds are policy, not constants of the data: they are read at the
 * moment of a read and their defaults live here, next to the rule that uses
 * them. No timer or background pass ages anything out — a row's age is
 * computed when someone reads it.
 *
 * @module @deepseek-ai/dsh-workspace-tools/decision-residency
 */

import type { Context } from '@deepseek-ai/cordis'
import type { DecisionRecord, TaskRecord } from './records.ts'
import { listTasks, readDecisionLog } from './store.ts'

/** Closed decisions that stay resident by default. */
export const DEFAULT_RESIDENT_CLOSED_DECISIONS = 7

/** Days after which a closed decision's pointer stops being returned by default. */
export const DEFAULT_DECISION_POINTER_TTL_DAYS = 7

/** Task states that close the decision which dispatched them. */
const CLOSED_TASK_STATUSES: ReadonlySet<string> = new Set(['done', 'cancelled'])

/** Service key of the residency policy the plugin mounts from its config. */
export const DECISION_POLICY_SERVICE = 'workspaceDecisionPolicy'

/** The residency bounds one read applies. */
export interface DecisionPolicy {
  /** Closed rows kept resident; open rows are always resident. */
  readonly residentClosedRows: number
  /** Age in days after which a closed row loses its pointer on read. */
  readonly pointerTtlDays: number
}

/** The default policy: both bounds seven. */
export const DEFAULT_DECISION_POLICY: DecisionPolicy = {
  residentClosedRows: DEFAULT_RESIDENT_CLOSED_DECISIONS,
  pointerTtlDays: DEFAULT_DECISION_POINTER_TTL_DAYS,
}

/**
 * Resolve the policy the surrounding plugin mounted.
 *
 * Called per read rather than captured, so a composition that changes the
 * bounds changes what the next read returns.
 * @param ctx - context that may carry the mounted policy.
 * @returns the mounted policy, or the defaults when none is mounted.
 */
export function decisionPolicyOf(ctx: Context): DecisionPolicy {
  const mounted = ctx.get(DECISION_POLICY_SERVICE) as DecisionPolicy | undefined
  return mounted ?? DEFAULT_DECISION_POLICY
}

/** Pointer as a read returns it: absent fields are omitted, not `undefined`. */
export interface DecisionPointerView {
  /** Session the dispatch reached. */
  readonly sessionId: string
  /** First target-log event seq the row cites. */
  readonly seqFrom?: number
  /** Last target-log event seq the row cites. */
  readonly seqTo?: number
  /** Task the dispatch serves. */
  readonly taskId?: string
}

/** One decision as a reader receives it. */
export interface DecisionView {
  /** Stable decision id. */
  readonly id: string
  /** ISO-8601 instant the dispatcher recorded the decision. */
  readonly at: string
  /** The request the decision answers, bounded to one line. */
  readonly request: string
  /** What the dispatcher decided. */
  readonly judgment: string
  /** Workspace the decision dispatched into. */
  readonly target: string
  /** Task the decision serves, when it named one. */
  readonly taskId?: string
  /** Outcome the row records. */
  readonly result: string
  /** Session that made the decision; absent on rows written before it was recorded. */
  readonly dispatcherSessionId?: string
  /** Turn of that Session the decision belongs to; absent when the row or the log has none. */
  readonly dispatcherTurn?: number
  /** ISO-8601 instant the decision closed, when it is closed. */
  readonly closedAt?: string
  /**
   * Pointer into the target Session log. Absent once the decision is older than
   * the pointer TTL: the row keeps its five elements, the reasoning behind it
   * is not offered by this read.
   */
  readonly pointer?: DecisionPointerView
  /** Whether the pointer was withheld because the decision aged out. */
  readonly pointerExpired?: boolean
}

/** What one ledger read returns. */
export interface DecisionResidency {
  /** Open decisions plus the most recent closed ones, in append order. */
  readonly resident: readonly DecisionView[]
  /** Ids of closed decisions outside the resident bound; read one by `archive`. */
  readonly archived: readonly string[]
  /** Ids whose pointer this read withheld. */
  readonly pointerExpired: readonly string[]
  /** The bounds this read applied. */
  readonly policy: DecisionPolicy
}

/** Options of one residency read. */
export interface DecisionReadOptions {
  /** Policy override; absent reads the mounted one. */
  readonly policy?: DecisionPolicy
  /** Instant to age against; tests pin it, production reads the clock. */
  readonly now?: () => Date
  /** Cancellation for the store reads. */
  readonly signal?: AbortSignal
  /**
   * Keep only the rows one Session decided, and only that turn's rows when a
   * turn is named. This is the reverse lookup the dispatcher fields exist for.
   */
  readonly dispatcher?: { readonly sessionId: string; readonly turn?: number | undefined }
}

/**
 * Decide whether one row closed, and when.
 *
 * A dispatch decision closes with the task it dispatched: the task reaching
 * `done` or `cancelled` is the moment it stops being a live decision, and the
 * task's last mutation is that moment. A row with no task closes on its own
 * failure, because a failed delivery is a finished attempt. Everything else is
 * open — a row whose task is still running has no closure to age against, so
 * it cannot expire.
 * @param record - the ledger row.
 * @param task - the task the row cites, when it cites one and the task is readable.
 * @returns whether the decision is closed, with the instant it closed.
 */
export function closureOf(record: DecisionRecord, task: TaskRecord | undefined): { closed: boolean; closedAt?: string } {
  if (task !== undefined) {
    return CLOSED_TASK_STATUSES.has(task.status)
      ? { closed: true, closedAt: task.updatedAt }
      : { closed: false }
  }
  if (record.pointer.taskId !== undefined) return { closed: false }
  return record.result === 'failed' ? { closed: true, closedAt: record.at } : { closed: false }
}

/**
 * Project one row for a read.
 * @param record - the ledger row.
 * @param closure - the row's closure, from {@link closureOf}.
 * @param now - instant the read ages against.
 * @param policy - bounds the read applies.
 * @returns the view; the pointer is withheld once the row outlives the TTL.
 */
export function viewOf(
  record: DecisionRecord,
  closure: { closed: boolean; closedAt?: string },
  now: Date,
  policy: DecisionPolicy,
): DecisionView {
  const expired = closure.closed
    && closure.closedAt !== undefined
    && now.getTime() - Date.parse(closure.closedAt) > policy.pointerTtlDays * 86_400_000
  return {
    id: record.id,
    at: record.at,
    request: record.request,
    judgment: record.judgment,
    target: record.target,
    ...record.pointer.taskId === undefined ? {} : { taskId: record.pointer.taskId },
    result: record.result,
    ...record.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: record.dispatcherSessionId },
    ...record.dispatcherTurn === undefined ? {} : { dispatcherTurn: record.dispatcherTurn },
    ...closure.closedAt === undefined ? {} : { closedAt: closure.closedAt },
    ...expired
      ? { pointerExpired: true }
      : {
        pointer: {
          sessionId: record.pointer.sessionId,
          ...record.pointer.seqFrom === undefined ? {} : { seqFrom: record.pointer.seqFrom },
          ...record.pointer.seqTo === undefined ? {} : { seqTo: record.pointer.seqTo },
          ...record.pointer.taskId === undefined ? {} : { taskId: record.pointer.taskId },
        },
      },
  }
}

/**
 * Read the resident set and the archive boundary of one workspace ledger.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose ledger is read.
 * @param options - policy override, clock, and cancellation.
 * @returns the resident rows, the archived ids, and the expired ids.
 */
export async function residentDecisions(
  ctx: Context,
  workspaceId: string,
  options: DecisionReadOptions = {},
): Promise<DecisionResidency> {
  const policy = options.policy ?? decisionPolicyOf(ctx)
  const now = (options.now ?? (() => new Date()))()
  const { records, tasks } = await loadLedger(ctx, workspaceId, options)
  const views = records.map(record => ({
    record,
    closure: closureOf(record, tasks.get(record.pointer.taskId ?? '')),
  }))
  const open = views.filter(view => !view.closure.closed)
  const closed = views
    .filter(view => view.closure.closed)
    .sort((left, right) => (right.closure.closedAt ?? right.record.at).localeCompare(left.closure.closedAt ?? left.record.at)
      || right.record.at.localeCompare(left.record.at))
  const residentClosed = closed.slice(0, Math.max(0, policy.residentClosedRows))
  const archived = closed.slice(Math.max(0, policy.residentClosedRows))
  const keep = new Set([...open, ...residentClosed].map(view => view.record.id))
  const resident = views
    .filter(view => keep.has(view.record.id))
    .map(view => viewOf(view.record, view.closure, now, policy))
  const pointerExpired = resident.filter(view => view.pointerExpired === true).map(view => view.id)
  return { resident, archived: archived.map(view => view.record.id), pointerExpired, policy }
}

/**
 * Read archived decisions, by id or by a search term.
 *
 * The archive holds rows the resident set no longer shows. A read here is
 * explicit, so it may return rows the resident set dropped, but it applies the
 * same pointer TTL: an old decision is still answered by its five elements
 * rather than by a pointer at reasoning the caller did not ask for.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose ledger is read.
 * @param query - a decision id, or a term matched against request, judgment, target, and task id.
 * @param options - policy override, clock, limit, and cancellation.
 * @returns matching views, oldest first.
 */
export async function archivedDecisions(
  ctx: Context,
  workspaceId: string,
  query: string,
  options: DecisionReadOptions & { readonly limit?: number } = {},
): Promise<readonly DecisionView[]> {
  const policy = options.policy ?? decisionPolicyOf(ctx)
  const now = (options.now ?? (() => new Date()))()
  const { records, tasks } = await loadLedger(ctx, workspaceId, options)
  const term = query.trim().toLowerCase()
  const matches = records.filter(record => record.id === query
    || (term !== '' && [
      record.id,
      record.request,
      record.judgment,
      record.target,
      record.pointer.taskId ?? '',
    ].some(field => field.toLowerCase().includes(term))))
  return matches
    .slice(0, options.limit ?? 20)
    .map(record => viewOf(record, closureOf(record, tasks.get(record.pointer.taskId ?? '')), now, policy))
}

/**
 * Load the ledger rows and the tasks they cite, filtered to one dispatcher.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose ledger is read.
 * @param options - the dispatcher filter and cancellation for the store reads.
 * @returns the rows and a task lookup by id.
 */
async function loadLedger(
  ctx: Context,
  workspaceId: string,
  options: DecisionReadOptions,
): Promise<{ readonly records: readonly DecisionRecord[]; readonly tasks: ReadonlyMap<string, TaskRecord> }> {
  const log = await readDecisionLog(ctx, workspaceId, options.signal)
  const tasks = new Map((await listTasks(ctx, workspaceId, options.signal)).map(task => [task.taskId, task]))
  const dispatcher = options.dispatcher
  return {
    records: dispatcher === undefined ? log.records : log.records.filter(record =>
      record.dispatcherSessionId === dispatcher.sessionId
      && (dispatcher.turn === undefined || record.dispatcherTurn === dispatcher.turn)),
    tasks,
  }
}
