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
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import type { DecisionJudgment, DecisionRecord } from './records.ts'
import { oneLine } from './tooling.ts'
import { appendDecision, listTasks, readDecisionLog } from './store.ts'

/** Longest request excerpt one decision row keeps. */
export const DECISION_REQUEST_LIMIT = 200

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
}

/**
 * Build the row a dispatch records.
 * @param workspace - workspace the dispatch went into.
 * @param input - the request, target, judgment, and optional task pointer.
 * @returns a complete decision row; nothing is written.
 */
export function dispatchDecisionOf(workspace: Workspace, input: DispatchDecisionInput): DecisionRecord {
  return {
    id: `decision-${randomUUID()}`,
    at: new Date().toISOString(),
    request: oneLine(input.request, DECISION_REQUEST_LIMIT),
    judgment: input.judgment ?? 'approved',
    target: String(workspace.id),
    result: input.result ?? 'pending',
    pointer: {
      sessionId: input.targetSessionId,
      ...input.seqFrom === undefined ? {} : { seqFrom: input.seqFrom },
      ...input.seqTo === undefined ? {} : { seqTo: input.seqTo },
      ...input.taskId === undefined ? {} : { taskId: input.taskId },
    },
  }
}

/**
 * Append one dispatch decision.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspace - workspace whose ledger is appended.
 * @param input - the request, target, judgment, and optional task pointer.
 * @param options - Session supplying the store mode, and cancellation.
 * @returns the appended row.
 */
export async function recordDispatchDecision(
  ctx: Context,
  workspace: Workspace,
  input: DispatchDecisionInput,
  options: { readonly session?: Session; readonly signal?: AbortSignal } = {},
): Promise<DecisionRecord> {
  const record = dispatchDecisionOf(workspace, input)
  await appendDecision(ctx, workspace.id, record, options)
  return record
}

/**
 * Append the outcome row of a dispatch whose text was not delivered.
 *
 * The row is a second line rather than an edit: the ledger is append-only, so the
 * pending row written before the attempt stays exactly as written.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspace - workspace whose ledger is appended.
 * @param input - the request, target, judgment, and optional task pointer.
 * @param options - Session supplying the store mode, and cancellation.
 * @returns the appended row.
 */
export async function recordFailedDispatch(
  ctx: Context,
  workspace: Workspace,
  input: DispatchDecisionInput,
  options: { readonly session?: Session; readonly signal?: AbortSignal } = {},
): Promise<DecisionRecord> {
  const record = dispatchDecisionOf(workspace, { ...input, result: 'failed' })
  await appendDecision(ctx, workspace.id, record, options)
  return record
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
  const log = await readDecisionLog(ctx, workspaceId, signal)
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
    if (record.pointer.taskId !== undefined) add(record.pointer.taskId, record.id)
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
