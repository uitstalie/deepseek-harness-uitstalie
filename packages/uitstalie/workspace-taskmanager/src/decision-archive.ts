/**
 * Monthly physical segments of the decision ledger.
 *
 * The ledger is append-only and never trimmed, but a workspace that runs for
 * years would answer every read from one file that grows without bound. Older
 * *closed* rows therefore move into one file per month (`decisions/<YYYY-MM>
 * .jsonl`) once they leave the resident set, and `decisions/index.json` records
 * the segments it wrote with their row count and time range. The active
 * `decisions/log.jsonl` keeps the rows that are still resident, and every read
 * merges segments and active log in append order.
 *
 * A read that finds the index reads exactly the segments it names and throws
 * when one is missing: a recorded boundary that cannot be served is a defect,
 * not an older layout. A read without an index reads the active ledger alone,
 * which is the layout every workspace has before its first segmentation.
 *
 * Segmentation order is what makes an interrupted run harmless: rows are
 * appended to their segment first, then the index is written, then the active
 * log is rewritten without them. A crash before the last step leaves the rows in
 * both places, which the read merges by id; a crash before the index write
 * leaves the active log untouched, so nothing is hidden.
 *
 * @module @deepseek-ai/dsh-workspace-tools/decision-archive
 */

import type { Context } from '@deepseek-ai/cordis'
import type { DecisionRecord } from './records.ts'
import { WorkspaceRecordError } from './errors.ts'
import { decisionPolicyOf } from './decision-policy.ts'
import { closureOf } from './decision-closure.ts'
import type { DecisionPolicy } from './decision-policy.ts'
import {
  decisionLogPath,
  decisionSegmentPath,
  decisionSegmentsIndexPath,
  listTasks,
  readDecisionFile,
  readDecisionLog,
} from './store.ts'

/** Unit identity of the segment index. */
export const DECISION_SEGMENTS_UNIT = Object.freeze({ name: 'workspace-decision-segments', version: 1 })

/** One recorded segment boundary. */
export interface DecisionSegment {
  /** Month the segment covers, `YYYY-MM`. */
  readonly month: string
  /** Store-relative path of the segment file. */
  readonly path: string
  /** Rows the segment holds at the recorded boundary. */
  readonly rows: number
  /** Earliest row instant in the segment. */
  readonly firstAt: string
  /** Latest row instant in the segment. */
  readonly lastAt: string
}

/** The index one workspace keeps over its segments. */
export interface DecisionSegmentsIndex {
  readonly unit: { readonly name: string; readonly version: number }
  /** Segments in month order. */
  readonly segments: readonly DecisionSegment[]
  /** Rows still in the active ledger at the recorded boundary. */
  readonly activeRows: number
  /** ISO-8601 instant of the run that wrote the index. */
  readonly updatedAt: string
}

/** One merged ledger read. */
export interface DecisionLedgerRead {
  /** Every row, segments first, in append order and without duplicates. */
  readonly records: readonly DecisionRecord[]
  /** Segment boundaries the index records; empty when the ledger was never segmented. */
  readonly segments: readonly DecisionSegment[]
  /** Lines the reader dropped, with their file and 1-based line number. */
  readonly skipped: readonly { readonly line: number; readonly reason: string }[]
}

/**
 * Read and validate the segment index.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose index is read.
 * @param signal - cancellation for the store read.
 * @returns the index, or undefined when the workspace has never segmented.
 * @throws WorkspaceRecordError `WORKSPACE_RECORD_CORRUPT` when the document is not a segment index.
 */
export async function readDecisionSegmentsIndex(
  ctx: Context,
  workspaceId: string,
  signal?: AbortSignal,
): Promise<DecisionSegmentsIndex | undefined> {
  const path = decisionSegmentsIndexPath(workspaceId)
  const read = await ctx.dshStore.readFile(undefined, path, {
    scope: 'global',
    ...signal === undefined ? {} : { signal },
  })
  if (read.text === undefined) return undefined
  let document: unknown
  try {
    document = JSON.parse(read.text)
  } catch (error: unknown) {
    throw new WorkspaceRecordError(
      `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      'WORKSPACE_RECORD_CORRUPT',
    )
  }
  const candidate = document as Partial<DecisionSegmentsIndex>
  if (candidate.unit?.name !== DECISION_SEGMENTS_UNIT.name
    || candidate.unit.version !== DECISION_SEGMENTS_UNIT.version
    || !Array.isArray(candidate.segments)) {
    throw new WorkspaceRecordError(
      `${path} is not a ${DECISION_SEGMENTS_UNIT.name} v${String(DECISION_SEGMENTS_UNIT.version)} index`,
      'WORKSPACE_RECORD_CORRUPT',
    )
  }
  return candidate as DecisionSegmentsIndex
}

/**
 * Read one workspace's whole ledger: segments first, then the active file.
 *
 * Rows are merged by id because an interrupted segmentation leaves a row in both
 * places; the first occurrence wins, which is the segment copy written before
 * the active log was rewritten.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose ledger is read.
 * @param signal - cancellation for the store reads.
 * @returns the merged rows, the recorded boundaries, and the dropped lines.
 * @throws WorkspaceRecordError when the index names a segment that cannot be read.
 */
export async function readDecisionLedger(
  ctx: Context,
  workspaceId: string,
  signal?: AbortSignal,
): Promise<DecisionLedgerRead> {
  const index = await readDecisionSegmentsIndex(ctx, workspaceId, signal)
  const records: DecisionRecord[] = []
  const skipped: { line: number; reason: string }[] = []
  const seen = new Set<string>()
  const keep = (row: DecisionRecord): void => {
    if (seen.has(row.id)) return
    seen.add(row.id)
    records.push(row)
  }
  for (const segment of index?.segments ?? []) {
    const read = await readDecisionFile(ctx, segment.path, signal)
    if (read.absent) {
      throw new WorkspaceRecordError(
        `${segment.path} is recorded in ${decisionSegmentsIndexPath(workspaceId)} but cannot be read; `
        + 'restore the segment from a backup or remove its boundary from the index',
        'WORKSPACE_RECORD_CORRUPT',
      )
    }
    read.records.forEach(keep)
    skipped.push(...read.skipped)
  }
  const active = await readDecisionLog(ctx, workspaceId, signal)
  active.records.forEach(keep)
  skipped.push(...active.skipped)
  return { records, segments: index?.segments ?? [], skipped }
}

/** Result of one segmentation run. */
export interface DecisionSegmentationResult {
  /** Rows moved out of the active ledger by this run. */
  readonly moved: number
  /** Segments the index records after the run. */
  readonly segments: readonly DecisionSegment[]
  /** Rows the active ledger still holds. */
  readonly activeRows: number
}

/**
 * Move the closed rows that left the resident set into their monthly segments.
 *
 * Only rows the residency rule already hides from the resident set move, so
 * segmentation changes where a row is stored, never what a read shows. A row
 * whose task is still open, or whose closure is recent enough to stay resident,
 * is left in the active ledger.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose ledger is segmented.
 * @param options - policy override, clock, and cancellation.
 * @returns the rows moved and the boundaries the index now records.
 */
export async function segmentDecisionLedger(
  ctx: Context,
  workspaceId: string,
  options: { readonly policy?: DecisionPolicy; readonly now?: () => Date; readonly signal?: AbortSignal } = {},
): Promise<DecisionSegmentationResult> {
  const policy = options.policy ?? decisionPolicyOf(ctx)
  const now = (options.now ?? (() => new Date()))()
  const log = await readDecisionLog(ctx, workspaceId, options.signal)
  const tasks = new Map((await listTasks(ctx, workspaceId, options.signal)).map(task => [task.taskId, task]))
  const closed = log.records
    .map(record => ({ record, closure: closureOf(record, tasks.get(record.pointer?.taskId ?? '')) }))
    .filter(entry => entry.closure.closed)
    .sort((left, right) => (right.closure.closedAt ?? right.record.at).localeCompare(left.closure.closedAt ?? left.record.at))
  // Everything the resident set would still show stays in the active ledger.
  const residentIds = new Set(closed.slice(0, Math.max(0, policy.residentClosedRows)).map(entry => entry.record.id))
  const moving = log.records.filter(record => !residentIds.has(record.id)
    && closed.some(entry => entry.record.id === record.id))
  const withoutMoving = log.records.filter(record => !moving.some(entry => entry.id === record.id))
  const index = await readDecisionSegmentsIndex(ctx, workspaceId, options.signal)
  const segments = new Map((index?.segments ?? []).map(segment => [segment.month, segment]))

  for (const record of moving) {
    const month = record.at.slice(0, 7)
    const path = decisionSegmentPath(workspaceId, month)
    const existing = await readDecisionFile(ctx, path, options.signal)
    if (existing.records.some(row => row.id === record.id)) continue
    const separator = existing.text === '' || existing.text.endsWith('\n') ? '' : '\n'
    const text = `${existing.text}${separator}${JSON.stringify(record)}\n`
    await ctx.dshStore.writeObserved(undefined, path, text, {
      scope: 'global',
      ...existing.version === undefined ? {} : { expected: existing.version },
      ...options.signal === undefined ? {} : { signal: options.signal },
    })
  }

  // Recompute each boundary from the file that now holds it, so the index
  // records what a reader will find rather than what this run intended.
  for (const month of new Set(moving.map(record => record.at.slice(0, 7)))) {
    const path = decisionSegmentPath(workspaceId, month)
    const rows = (await readDecisionFile(ctx, path, options.signal)).records
    const ordered = rows.map(row => row.at).sort()
    segments.set(month, {
      month,
      path,
      rows: rows.length,
      firstAt: ordered[0] ?? '',
      lastAt: ordered.at(-1) ?? '',
    })
  }
  const next: DecisionSegmentsIndex = {
    unit: { name: DECISION_SEGMENTS_UNIT.name, version: DECISION_SEGMENTS_UNIT.version },
    segments: [...segments.values()].sort((left, right) => left.month.localeCompare(right.month)),
    activeRows: withoutMoving.length,
    updatedAt: now.toISOString(),
  }
  const indexPath = decisionSegmentsIndexPath(workspaceId)
  const previousIndex = await ctx.dshStore.readFile(undefined, indexPath, {
    scope: 'global',
    ...options.signal === undefined ? {} : { signal: options.signal },
  })
  await ctx.dshStore.writeObserved(undefined, indexPath, `${JSON.stringify(next, undefined, 2)}\n`, {
    scope: 'global',
    ...previousIndex.version === undefined ? {} : { expected: previousIndex.version },
    ...options.signal === undefined ? {} : { signal: options.signal },
  })
  if (moving.length > 0) {
    await ctx.dshStore.writeObserved(undefined, decisionLogPath(workspaceId), renderLedger(withoutMoving), {
      scope: 'global',
      ...log.version === undefined ? {} : { expected: log.version },
      ...options.signal === undefined ? {} : { signal: options.signal },
    })
  }
  return { moved: moving.length, segments: next.segments, activeRows: next.activeRows }
}

/**
 * Render rows as one ledger file, byte-for-byte in append order.
 * @param records - rows to write, in append order.
 * @returns the file text, ending in a newline when it holds any row.
 */
function renderLedger(records: readonly DecisionRecord[]): string {
  return records.length === 0 ? '' : `${records.map(record => JSON.stringify(record)).join('\n')}\n`
}
