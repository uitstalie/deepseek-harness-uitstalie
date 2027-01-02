/**
 * Workspace decision ledger: an append-only row per dispatch decision, plus one
 * outcome row when the delivery fails.
 *
 * The dispatching Session writes the row before it delivers anything, so the
 * ledger never depends on the executor remembering what it was asked to do.
 * The workspace task stores only decision ids; `rebuildDecisionIndex`
 * reconstructs the task-to-decision mapping from the ledger and the task
 * records, which keeps the index derivative rather than a second source of truth.
 * @module @deepseek-ai/dsh-workspace-tools/ledger
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { DecisionJudgment, DecisionRecord } from './records.ts'
import { currentTurnOf, oneLine } from './tooling.ts'
import { appendDecision, listTasks } from './store.ts'
import { readDecisionLedger } from './decision-archive.ts'
import { WorkspaceRecordError } from './errors.ts'

/** Longest request excerpt one decision row keeps. */
export const DECISION_REQUEST_LIMIT = 200

/** Longest reason a judgment row keeps. */
const DECISION_REASON_LIMIT = 600

/** What a judgment row records, before it is written. */
export interface JudgmentDecisionInput {
  /** The question the judgment answers, bounded to one line. */
  readonly question: string
  /** What was settled. */
  readonly conclusion: string
  /** Why it was settled that way. */
  readonly reason: string
  /** Session that made the judgment, when the caller knows it. */
  readonly dispatcherSessionId?: string | undefined
  /** Turn of that Session, when one was observed. */
  readonly dispatcherTurn?: number | undefined
}

/** One dispatch whose decision the dispatching Session records. */
export interface DispatchDecisionInput {
  /** The dispatched request text; bounded to one line before it is stored. */
  readonly request: string
  /** Session the dispatch reached; the pointer's anchor. */
  readonly targetSessionId: string
  /** Task the dispatch fulfills, when the caller names one. */
  readonly taskId?: string | undefined
  /** What the dispatcher decided; a dispatch records `approved`. */
  readonly judgment?: DecisionJudgment | undefined
  /** First target-log event seq the row cites, when one was observed. */
  readonly seqFrom?: number | undefined
  /** Last target-log event seq the row cites, when one was observed. */
  readonly seqTo?: number | undefined
  /** Outcome the row records; `pending` until a delivery outcome is appended. */
  readonly result?: string | undefined
  /** Session that made the decision, when the caller knows it. */
  readonly dispatcherSessionId?: string | undefined
  /** Turn of the dispatching Session, when one was observed. */
  readonly dispatcherTurn?: number | undefined
}

/**
 * Build the row a dispatch records.
 * @param workspaceId - workspace the dispatch went into.
 * @param input - the request, target, judgment, optional task pointer, and dispatcher.
 * @returns a complete decision row; nothing is written.
 */
export function dispatchDecisionOf(workspaceId: string, input: DispatchDecisionInput): DecisionRecord {
  return {
    id: `decision-${randomUUID()}`,
    // New rows state their kind; a row written before the field existed reads
    // as a dispatch, so the default lives in the reader, not the writer.
    kind: 'dispatch',
    at: new Date().toISOString(),
    request: oneLine(input.request, DECISION_REQUEST_LIMIT),
    judgment: input.judgment ?? 'approved',
    target: workspaceId,
    result: input.result ?? 'pending',
    pointer: {
      sessionId: input.targetSessionId,
      ...input.seqFrom === undefined ? {} : { seqFrom: input.seqFrom },
      ...input.seqTo === undefined ? {} : { seqTo: input.seqTo },
      ...input.taskId === undefined ? {} : { taskId: input.taskId },
    },
    ...input.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: input.dispatcherSessionId },
    ...input.dispatcherTurn === undefined ? {} : { dispatcherTurn: input.dispatcherTurn },
  }
}

/**
 * Append one dispatch decision.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose ledger is appended.
 * @param input - the request, target, judgment, and optional task pointer.
 * @param options - Session supplying the store mode, and cancellation.
 * @returns the appended row.
 */
export async function recordDispatchDecision(
  ctx: Context,
  workspaceId: string,
  input: DispatchDecisionInput,
  options: { readonly session?: Session; readonly signal?: AbortSignal } = {},
): Promise<DecisionRecord> {
  const record = dispatchDecisionOf(workspaceId, input)
  await appendDecision(ctx, workspaceId, record, options)
  return record
}

/**
 * Append the outcome row of a dispatch whose text was not delivered.
 *
 * The row is a second line rather than an edit: the ledger is append-only, so the
 * pending row written before the attempt stays exactly as written.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose ledger is appended.
 * @param input - the request, target, judgment, and optional task pointer.
 * @param options - Session supplying the store mode, and cancellation.
 * @returns the appended row.
 */
export async function recordFailedDispatch(
  ctx: Context,
  workspaceId: string,
  input: DispatchDecisionInput,
  options: { readonly session?: Session; readonly signal?: AbortSignal } = {},
): Promise<DecisionRecord> {
  const record = dispatchDecisionOf(workspaceId, { ...input, result: 'failed' })
  await appendDecision(ctx, workspaceId, record, options)
  return record
}

/**
 * Build the row a judgment records: something an agent settled without
 * dispatching — starting on its own, or deciding not to dispatch at all.
 *
 * The row has no pointer because a judgment handed work to no target, and it is
 * closed the moment it is written ({@link closureOf}), so it ages into the
 * archive like any other finished decision instead of occupying a resident slot
 * for good.
 * @param workspaceId - workspace the judgment belongs to.
 * @param input - the question, the conclusion, the reason, and the dispatcher.
 * @returns a complete judgment row; nothing is written.
 */
export function judgmentDecisionOf(workspaceId: string, input: JudgmentDecisionInput): DecisionRecord {
  return {
    id: `decision-${randomUUID()}`,
    kind: 'judgment',
    at: new Date().toISOString(),
    request: oneLine(input.question, DECISION_REQUEST_LIMIT),
    judgment: 'noted',
    target: workspaceId,
    result: 'recorded',
    conclusion: oneLine(input.conclusion, DECISION_REQUEST_LIMIT),
    reason: oneLine(input.reason, DECISION_REASON_LIMIT),
    ...input.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: input.dispatcherSessionId },
    ...input.dispatcherTurn === undefined ? {} : { dispatcherTurn: input.dispatcherTurn },
  }
}

/**
 * Append the row of a judgment one Session made.
 *
 * The agent writes this explicitly: nothing records a judgment automatically,
 * because a ledger filled with every passing consideration would bury the ones
 * that mattered. The turn is read from the dispatcher's own log so the row can
 * be found by "this Session, this turn" beside the dispatch rows.
 * @param ctx - context carrying the store and session-query.
 * @param workspaceId - workspace the judgment belongs to.
 * @param dispatcher - Session that made the judgment.
 * @param input - the question, the conclusion, and the reason.
 * @param options - cancellation for the reads and the write.
 * @returns the appended row.
 * @throws WorkspaceRecordError `WORKSPACE_DECISION_UNRECORDED` when the row cannot be appended.
 */
export async function recordJudgment(
  ctx: Context,
  workspaceId: string,
  dispatcher: Session,
  input: { readonly question: string; readonly conclusion: string; readonly reason: string },
  options: { readonly signal?: AbortSignal } = {},
): Promise<DecisionRecord> {
  let turn: number | undefined
  try {
    turn = await currentTurnOf(ctx, dispatcher, options.signal)
  } catch (error: unknown) {
    ctx.logger.debug(
      'workspace-tools: could not read the dispatcher turn of %s for the judgment row: %s',
      String(dispatcher.id),
      error instanceof Error ? error.message : String(error),
    )
  }
  const record = judgmentDecisionOf(workspaceId, {
    question: input.question,
    conclusion: input.conclusion,
    reason: input.reason,
    dispatcherSessionId: String(dispatcher.id),
    ...turn === undefined ? {} : { dispatcherTurn: turn },
  })
  try {
    await appendDecision(ctx, workspaceId, record, {
      session: dispatcher,
      ...options.signal === undefined ? {} : { signal: options.signal },
    })
    return record
  } catch (error: unknown) {
    throw new WorkspaceRecordError(
      `the judgment ${record.id} could not be appended to the workspace ${workspaceId} ledger `
      + `(${error instanceof Error ? error.message : String(error)}); it was not recorded, and nothing pretends it was`,
      'WORKSPACE_DECISION_UNRECORDED',
    )
  }
}

/**
 * Append the decision row of a dispatch one Session makes without dispatching
 * Session text: a message delivery, a task that hands work to a target
 * Session, or a delegation to a child agent.
 *
 * The dispatcher's turn is read from its own log rather than supplied by the
 * caller, so every such row can be found again by "this Session, this turn"
 * without the call sites inventing the number.
 * @param ctx - context carrying the store, session-query, and logger.
 * @param workspaceId - workspace the dispatch goes into.
 * @param dispatcher - Session that made the decision.
 * @param input - the bounded request, the target Session, and the task it serves.
 * @param options - cancellation for the reads and the write.
 * @returns the appended row.
 * @throws WorkspaceRecordError when the row cannot be appended; the caller must
 * not dispatch in that case.
 */
export async function recordDecisionFrom(
  ctx: Context,
  workspaceId: string,
  dispatcher: Session,
  input: {
    readonly request: string
    readonly targetSessionId: string
    readonly taskId?: string | undefined
  },
  options: { readonly signal?: AbortSignal } = {},
): Promise<DecisionRecord> {
  let turn: number | undefined
  try {
    turn = await currentTurnOf(ctx, dispatcher, options.signal)
    return await recordDispatchDecision(ctx, workspaceId, {
      request: input.request,
      targetSessionId: input.targetSessionId,
      dispatcherSessionId: String(dispatcher.id),
      ...input.taskId === undefined ? {} : { taskId: input.taskId },
      ...turn === undefined ? {} : { dispatcherTurn: turn },
    }, { session: dispatcher, ...options.signal === undefined ? {} : { signal: options.signal } })
  } catch (error: unknown) {
    throw new WorkspaceRecordError(
      `the decision row for the dispatch from ${String(dispatcher.id)} into ${input.targetSessionId} could not be `
      + `appended to the workspace ${workspaceId} ledger (${error instanceof Error ? error.message : String(error)}); `
      + 'nothing was dispatched, because a dispatch with no recorded decision is not made',
      'WORKSPACE_DECISION_UNRECORDED',
    )
  }
}

/** Reconstructed task-to-decision mapping of one workspace. */
export interface DecisionIndex {
  /** Every readable ledger row, by id. */
  readonly decisions: ReadonlyMap<string, DecisionRecord>
  /** Decision ids cited by each task, from the ledger pointer and the task record. */
  readonly byTask: ReadonlyMap<string, readonly string[]>
  /** Task-referenced decision ids with no readable ledger row. */
  readonly missing: readonly string[]
  /** Ledger rows no task cites. */
  readonly unlinked: readonly string[]
  /** Ledger lines the reader rejected, with their 1-based number and the reason. */
  readonly invalid: readonly { readonly line: number; readonly reason: string }[]
}

/**
 * Rebuild the task-to-decision index from the ledger and the task records.
 *
 * The task record is the citation and the ledger is the truth: a task id that
 * points at a row which no longer parses lands in `missing`, and a row no task
 * cites lands in `unlinked`, instead of being dropped silently.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose index is rebuilt.
 * @param signal - cancellation for the store reads.
 * @returns the rebuilt index.
 */
export async function rebuildDecisionIndex(
  ctx: Context,
  workspaceId: string,
  signal?: AbortSignal,
): Promise<DecisionIndex> {
  const log = await readDecisionLedger(ctx, workspaceId, signal)
  const tasks = await listTasks(ctx, workspaceId, signal)
  const decisions = new Map(log.records.map(record => [record.id, record]))
  const byTask = new Map<string, string[]>()
  const cited = new Set<string>()
  const add = (taskId: string, id: string): void => {
    const ids = byTask.get(taskId) ?? []
    if (!ids.includes(id)) ids.push(id)
    byTask.set(taskId, ids)
  }
  for (const record of log.records) {
    if (record.pointer?.taskId !== undefined) add(record.pointer.taskId, record.id)
  }
  const missing: string[] = []
  for (const task of tasks) {
    for (const id of task.decisions ?? []) {
      cited.add(id)
      if (decisions.has(id)) add(task.taskId, id)
      else missing.push(id)
    }
  }
  const unlinked = log.records.filter(record => !cited.has(record.id)).map(record => record.id)
  return { decisions, byTask, missing, unlinked, invalid: log.skipped }
}
