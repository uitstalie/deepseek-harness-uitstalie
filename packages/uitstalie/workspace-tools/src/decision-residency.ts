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
import type { DecisionKind, DecisionPointer, DecisionRecord, TaskRecord } from './records.ts'
import { readDecisionLedger } from './decision-archive.ts'
import { closureOf } from './decision-closure.ts'
import { decisionPolicyOf } from './decision-policy.ts'
import type { DecisionPolicy } from './decision-policy.ts'
import { listTasks } from './store.ts'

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
  /** What the row records; absent reads as `dispatch`. */
  readonly kind?: DecisionKind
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
  /** What a `judgment` row settled. */
  readonly conclusion?: string
  /** Why the judgment was made. */
  readonly reason?: string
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
  /** Keep only the rows of one kind; absent keeps both. */
  readonly kind?: DecisionKind
}

/**
 * Project the pointer fields of one decision view.
 * @param pointer - the row's pointer, when it has one.
 * @param expired - whether the pointer outlived the policy's TTL.
 * @returns the pointer fields; empty when the row has no pointer or its pointer expired.
 */
function pointerViewOf(
  pointer: DecisionPointer | undefined,
  expired: boolean,
): Pick<DecisionView, 'pointer' | 'pointerExpired'> {
  if (pointer === undefined) return {}
  if (expired) return { pointerExpired: true }
  const view: DecisionPointerView = {
    sessionId: pointer.sessionId,
    ...pointer.seqFrom === undefined ? {} : { seqFrom: pointer.seqFrom },
    ...pointer.seqTo === undefined ? {} : { seqTo: pointer.seqTo },
    ...pointer.taskId === undefined ? {} : { taskId: pointer.taskId },
  }
  return { pointer: view }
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
  const pointer = record.pointer
  const expired = pointer !== undefined
    && closure.closed
    && closure.closedAt !== undefined
    && now.getTime() - Date.parse(closure.closedAt) > policy.pointerTtlDays * 86_400_000
  return {
    id: record.id,
    ...record.kind === undefined ? {} : { kind: record.kind },
    at: record.at,
    request: record.request,
    judgment: record.judgment,
    target: record.target,
    ...pointer?.taskId === undefined ? {} : { taskId: pointer.taskId },
    result: record.result,
    ...record.conclusion === undefined ? {} : { conclusion: record.conclusion },
    ...record.reason === undefined ? {} : { reason: record.reason },
    ...record.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: record.dispatcherSessionId },
    ...record.dispatcherTurn === undefined ? {} : { dispatcherTurn: record.dispatcherTurn },
    ...closure.closedAt === undefined ? {} : { closedAt: closure.closedAt },
    ...pointerViewOf(pointer, expired),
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
    closure: closureOf(record, tasks.get(record.pointer?.taskId ?? '')),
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
      record.pointer?.taskId ?? '',
    ].some(field => field.toLowerCase().includes(term))))
  return matches
    .slice(0, options.limit ?? 20)
    .map(record => viewOf(record, closureOf(record, tasks.get(record.pointer?.taskId ?? '')), now, policy))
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
  const log = await readDecisionLedger(ctx, workspaceId, options.signal)
  const tasks = new Map((await listTasks(ctx, workspaceId, options.signal)).map(task => [task.taskId, task]))
  const dispatcher = options.dispatcher
  return {
    records: log.records.filter(record =>
      (options.kind === undefined || (record.kind ?? 'dispatch') === options.kind)
      && (dispatcher === undefined
        || (record.dispatcherSessionId === dispatcher.sessionId
          && (dispatcher.turn === undefined || record.dispatcherTurn === dispatcher.turn)))),
    tasks,
  }
}
