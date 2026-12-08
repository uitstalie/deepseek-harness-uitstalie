/**
 * When one decision closed, and the task states that close it.
 *
 * A dispatch decision closes with the task it dispatched, so the rule lives
 * beside the ledger rather than in one reader: the residency read and the
 * segmenter must agree on which rows are archived, or a row could be moved out
 * of the active ledger while a read still counts it as resident.
 *
 * @module @deepseek-ai/dsh-workspace-tools/decision-closure
 */

import type { DecisionRecord, TaskRecord } from './records.ts'

/** Task states that close the decision which dispatched them. */
const CLOSED_TASK_STATUSES: ReadonlySet<string> = new Set(['done', 'cancelled'])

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
  // A judgment is a finished act the moment it is written: nothing waits on it,
  // so it ages like a closed row instead of holding a resident slot forever.
  if (record.kind === 'judgment') return { closed: true, closedAt: record.at }
  if (task !== undefined) {
    return CLOSED_TASK_STATUSES.has(task.status)
      ? { closed: true, closedAt: task.updatedAt }
      : { closed: false }
  }
  if (record.pointer?.taskId !== undefined) return { closed: false }
  return record.result === 'failed' ? { closed: true, closedAt: record.at } : { closed: false }
}
