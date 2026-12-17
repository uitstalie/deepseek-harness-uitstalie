/**
 * Durable storage of the workspace toolset's own records.
 *
 * Records live under `$DSH_HOME/workspaces/<workspace-id>/` through the `.dsh`
 * store's global scope, beside the workspace's other toolset state and outside
 * every workspace directory; the `unified` storage mode reads the migrated
 * `$DSH_HOME/workspace/<workspace-id>/` layout instead. One JSON file per
 * record keeps a single task, message, or artifact version independent: a
 * reader lists a directory and gets bounded identities, then reads only the
 * records it returns.
 * @module @deepseek-ai/dsh-workspace-tools/store
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { StoreEntry } from '@deepseek-ai/dsh-store-atom'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { z } from 'zod'
import type {
  ArtifactAccessRequest,
  ArtifactGrant,
  ArtifactRecord,
  ArtifactReference,
  DecisionRecord,
  DispatchRelation,
  DispatchReplyState,
  MessageRecord,
  SessionRosterEntry,
  StateVersion,
  TaskRecord,
} from './records.ts'
import { MESSAGE_DELIVERY_STATUSES } from './records.ts'
import { WorkspaceRecordError } from './errors.ts'
import { LEGACY_RECORDS_ROOT, WORKSPACE_RECORDS_ROOT } from './workspace-storage.ts'
import { resolveWorkspaceStorageMode } from './workspace-storage-dual.ts'

/**
 * Root the toolset's records live under, for the workspace storage mode in force.
 *
 * `unified` reads the layout the storage migration copies records into
 * (`workspace/<id>/…`); every other mode keeps writing the `workspaces/<id>/…`
 * layout it has always written. The mode is resolved per path build rather than
 * captured at import, so a process cannot answer two callers from two layouts,
 * and an unrecognized value fails loud here exactly as it does at mount.
 * @returns the root directory, relative to the global `.dsh` store scope.
 * @throws WorkspaceStorageError `WORKSPACE_STORAGE_MODE_INVALID` for an unrecognized mode value.
 */
export function recordsRoot(): string {
  return resolveWorkspaceStorageMode() === 'unified' ? WORKSPACE_RECORDS_ROOT : LEGACY_RECORDS_ROOT
}

/**
 * Relative directory of one record kind inside one workspace.
 * @param workspaceId - workspace owning the records.
 * @param leaf - record directory inside it.
 * @returns the store-relative path.
 */
export function workspaceRecordsDirectory(workspaceId: WorkspaceId | string, leaf: string): string {
  return `${recordsRoot()}/${String(workspaceId)}/${leaf}`
}

/** Durable state-card version schema. */
export const stateVersionSchema = z.strictObject({
  version: z.number().int().positive(),
  hash: z.string().min(1),
}) satisfies z.ZodType<StateVersion>

/** Durable decision-ledger row schema. */
const decisionSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(['dispatch', 'judgment']).optional(),
  at: z.string(),
  request: z.string(),
  judgment: z.enum(['approved', 'rejected', 'noted']),
  target: z.string().min(1),
  result: z.string(),
  pointer: z.strictObject({
    sessionId: z.string().min(1),
    seqFrom: z.number().int().nonnegative().optional(),
    seqTo: z.number().int().nonnegative().optional(),
    taskId: z.string().min(1).optional(),
  }).optional(),
  conclusion: z.string().min(1).optional(),
  reason: z.string().min(1).optional(),
  dispatcherSessionId: z.string().min(1).optional(),
  dispatcherTurn: z.number().int().nonnegative().optional(),
}) satisfies z.ZodType<DecisionRecord>

/** Durable task schema. */
const taskSchema = z.strictObject({
  taskId: z.string().min(1),
  workspaceId: z.string().min(1),
  title: z.string(),
  goal: z.string(),
  acceptance: z.array(z.string()),
  boundaries: z.array(z.string()),
  outputForm: z.array(z.string()).optional(),
  status: z.enum(['pending', 'in_progress', 'waiting_review', 'done', 'blocked', 'cancelled']),
  assignee: z.string().optional(),
  targetSessionId: z.string().optional(),
  dispatcherSessionId: z.string().optional(),
  intentId: z.string().optional(),
  intentVersion: z.number().int().positive().optional(),
  coverage: z.array(z.strictObject({
    point: z.string().min(1),
    brief: z.string().min(1),
    note: z.string().optional(),
  })).optional(),
  nonCoverage: z.array(z.strictObject({
    point: z.string().min(1),
    reason: z.string().min(1),
  })).optional(),
  taskType: z.enum([
    'analysis-diagnosis', 'fix', 'test-verification', 'migration-deployment', 'design-document', 'other',
  ]).optional(),
  budget: z.strictObject({
    maxRounds: z.number().int().positive().optional(),
    maxTokens: z.number().int().positive().optional(),
    maxWallClockMs: z.number().int().positive().optional(),
  }).optional(),
  budgetUsage: z.strictObject({
    rounds: z.number().int().nonnegative(),
    tokens: z.number().int().nonnegative(),
    wallClockStart: z.string().optional(),
  }).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  requestId: z.string(),
  lastRequestId: z.string().optional(),
  note: z.string().optional(),
  receipts: z.array(z.strictObject({
    receiptId: z.string().min(1),
    at: z.string(),
    status: z.enum(['pending', 'in_progress', 'waiting_review', 'done', 'blocked', 'cancelled']),
    note: z.string().optional(),
    requestId: z.string().optional(),
    alignment: z.strictObject({
      intentId: z.string().min(1),
      intentVersion: z.number().int().positive(),
      acceptance: z.array(z.strictObject({
        point: z.string().min(1),
        status: z.enum(['satisfied', 'not_satisfied', 'out_of_scope']),
        evidence: z.string().min(1),
      })),
      boundaries: z.array(z.strictObject({
        point: z.string().min(1),
        status: z.enum(['respected', 'violated']),
        evidence: z.string().min(1),
      })),
      outputForm: z.array(z.strictObject({
        point: z.string().min(1),
        status: z.enum(['matched', 'not_matched']),
        evidence: z.string().min(1),
      })),
    }).optional(),
    stateVersion: stateVersionSchema.optional(),
    taskUpdatedAt: z.string().optional(),
    stale: z.boolean().optional(),
  })),
  artifactIds: z.array(z.string()),
  decisions: z.array(z.string()).optional(),
  stateVersion: stateVersionSchema.optional(),
  stateStale: z.boolean().optional(),
}) satisfies z.ZodType<TaskRecord>

/** Durable citation schema. */
const citationSchema = z.strictObject({
  artifactId: z.string().min(1),
  version: z.number().int().positive(),
  sha256: z.string().min(1),
})

/** Durable delivery state of one message. */
const messageDeliveryStatusSchema = z.enum(MESSAGE_DELIVERY_STATUSES)

/** Durable message schema. */
const messageSchema = z.strictObject({
  messageId: z.string().min(1),
  workspaceId: z.string().min(1),
  targetSessionId: z.string().min(1),
  sourceSessionId: z.string().min(1),
  sourceRole: z.enum(['subagent', 'agent', 'super']).optional(),
  text: z.string(),
  kind: z.enum(['message', 'followup']),
  priority: z.enum(['normal', 'urgent']),
  urgentReason: z.enum(['wrong-conclusion', 'stop-order', 'instruction-change']).optional(),
  replyTo: z.string().optional(),
  references: z.array(citationSchema),
  taskId: z.string().optional(),
  // A record written before this field was persisted still names its own delivery; joining it would fail the read.
  requestId: z.string().optional(),
  status: messageDeliveryStatusSchema,
  createdAt: z.string(),
  deliveredAt: z.string().optional(),
  error: z.string().optional(),
  attempts: z.number().int().nonnegative().optional(),
  receipts: z.array(z.strictObject({
    at: z.string(),
    status: messageDeliveryStatusSchema,
  })),
  deliverySeq: z.number().int().nonnegative().optional(),
  mode: z.enum(['queue', 'steer']).optional(),
  used: z.enum(['queue', 'interrupt']).optional(),
  fallback: z.boolean().optional(),
  queuePending: z.boolean().optional(),
  enqueuedTurn: z.number().int().nonnegative().optional(),
  downgraded: z.boolean().optional(),
  suppressed: z.boolean().optional(),
  suppressedReason: z.string().optional(),
  mergedInto: z.string().optional(),
  mergedMessageIds: z.array(z.string()).optional(),
  spillPath: z.string().optional(),
}) satisfies z.ZodType<MessageRecord>

/** Durable dispatch-relation schema. */
const dispatchRelationSchema = z.strictObject({
  workspaceId: z.string().min(1),
  sourceSessionId: z.string().min(1),
  targetSessionId: z.string().min(1),
  sourceWorkspaceId: z.string().min(1).optional(),
  sourceRole: z.enum(['subagent', 'agent', 'super']).optional(),
  lastAction: z.string().min(1),
  firstAt: z.string(),
  lastAt: z.string(),
  deliveries: z.number().int().positive(),
  replyRemindedAt: z.string().optional(),
  pendingReplyAt: z.string().optional(),
  pendingReplyTurn: z.number().int().positive().optional(),
}) satisfies z.ZodType<DispatchRelation>

/** Durable session-roster schema. */
const rosterSchema = z.strictObject({
  sessionId: z.string().min(1),
  workspaceId: z.string().min(1),
  createdBy: z.string().min(1).optional(),
  createdAt: z.string().optional(),
  forkedFrom: z.string().min(1).optional(),
  archivedBy: z.string().min(1).optional(),
  archivedAt: z.string().optional(),
  observedAt: z.string(),
}) satisfies z.ZodType<SessionRosterEntry>

/** Durable artifact reference schema. */
const artifactReferenceSchema = z.strictObject({  artifactId: z.string().min(1),
  workspaceId: z.string().min(1),
  path: z.string().min(1),
  sha256: z.string().min(1),
  size: z.number().int().nonnegative(),
  version: z.number().int().positive(),
  kind: z.string().min(1),
  sessionId: z.string().min(1),
  taskId: z.string().optional(),
  createdAt: z.string(),
  summary: z.string().optional(),
})

/** Durable artifact schema. */
const artifactSchema = z.strictObject({
  artifactId: z.string().min(1),
  workspaceId: z.string().min(1),
  versions: z.array(artifactReferenceSchema).min(1),
}) satisfies z.ZodType<ArtifactRecord>

/** Durable artifact-grant schema. */
const artifactGrantSchema = z.strictObject({
  workspaceId: z.string().min(1),
  artifactId: z.string().min(1),
  version: z.number().int().positive(),
  sha256: z.string().min(1),
  status: z.enum(['granted', 'denied']),
  decidedBy: z.string().min(1),
  decidedAt: z.string(),
  expiresAt: z.string().optional(),
}) satisfies z.ZodType<ArtifactGrant>

/** Durable artifact-access-request schema. */
const artifactAccessRequestSchema = z.strictObject({
  requestId: z.string().min(1),
  workspaceId: z.string().min(1),
  artifactId: z.string().min(1),
  version: z.number().int().positive(),
  sha256: z.string().min(1),
  requesterSessionId: z.string().min(1),
  requesterRole: z.string().optional(),
  requestedAt: z.string(),
  status: z.enum(['pending', 'granted', 'denied']),
  decidedAt: z.string().optional(),
  decidedBy: z.string().optional(),
}) satisfies z.ZodType<ArtifactAccessRequest>

/** Relative directory of one workspace's dispatch tasks. */
export function tasksDirectory(workspaceId: WorkspaceId | string): string {
  return workspaceRecordsDirectory(workspaceId, 'tasks')
}

/** Relative directory of one workspace's messages. */
export function messagesDirectory(workspaceId: WorkspaceId | string): string {
  return workspaceRecordsDirectory(workspaceId, 'messages')
}

/** Relative directory of one workspace's artifact references. */
export function artifactsDirectory(workspaceId: WorkspaceId | string): string {
  return workspaceRecordsDirectory(workspaceId, 'artifacts')
}

/** Relative directory of one workspace's session-roster entries. */
export function rosterDirectory(workspaceId: WorkspaceId | string): string {
  return workspaceRecordsDirectory(workspaceId, 'sessions')
}

/** Relative directory of one workspace's artifact grants. */
export function grantsDirectory(workspaceId: WorkspaceId | string): string {
  return workspaceRecordsDirectory(workspaceId, 'grants')
}

/** Relative directory of one workspace's pending artifact-access requests. */
export function requestsDirectory(workspaceId: WorkspaceId | string): string {
  return workspaceRecordsDirectory(workspaceId, 'requests')
}

/** Relative directory of one workspace's recorded dispatch relations. */
export function dispatchesDirectory(workspaceId: WorkspaceId | string): string {
  return workspaceRecordsDirectory(workspaceId, 'dispatches')
}

/** Relative path of one task record. */
export function taskPath(workspaceId: WorkspaceId | string, taskId: string): string {
  return `${tasksDirectory(workspaceId)}/${safeSegment(taskId)}.json`
}

/** Relative path of one message record. */
export function messagePath(workspaceId: WorkspaceId | string, messageId: string): string {
  return `${messagesDirectory(workspaceId)}/${safeSegment(messageId)}.json`
}

/** Relative path of one artifact record. */
export function artifactPath(workspaceId: WorkspaceId | string, artifactId: string): string {
  return `${artifactsDirectory(workspaceId)}/${safeSegment(artifactId)}.json`
}

/** Relative path of one session-roster entry. */
export function rosterPath(workspaceId: WorkspaceId | string, sessionId: string): string {
  return `${rosterDirectory(workspaceId)}/${safeSegment(sessionId)}.json`
}

/** Relative path of one artifact grant. */
export function grantPath(workspaceId: WorkspaceId | string, artifactId: string, version: number): string {
  return `${grantsDirectory(workspaceId)}/${safeSegment(`${artifactId}-v${String(version)}`)}.json`
}

/** Relative path of one artifact-access request. */
export function requestPath(workspaceId: WorkspaceId | string, requestId: string): string {
  return `${requestsDirectory(workspaceId)}/${safeSegment(requestId)}.json`
}

/** Relative path of one dispatch relation. */
export function dispatchPath(workspaceId: WorkspaceId | string, sourceSessionId: string, targetSessionId: string): string {
  return `${dispatchesDirectory(workspaceId)}/${safeSegment(`${sourceSessionId}~${targetSessionId}`)}.json`
}

/** Relative directory of one workspace's append-only decision ledger. */
export function decisionsDirectory(workspaceId: WorkspaceId | string): string {
  return workspaceRecordsDirectory(workspaceId, 'decisions')
}

/** Relative path of one workspace's decision ledger. */
export function decisionLogPath(workspaceId: WorkspaceId | string): string {
  return `${decisionsDirectory(workspaceId)}/log.jsonl`
}

/** Relative path of one workspace's decision-segment index. */
export function decisionSegmentsIndexPath(workspaceId: WorkspaceId | string): string {
  return `${decisionsDirectory(workspaceId)}/index.json`
}

/**
 * Relative path of one monthly decision segment.
 * @param workspaceId - workspace owning the ledger.
 * @param month - `YYYY-MM`.
 * @returns the store-relative path.
 * @throws WorkspaceRecordError when the month is not `YYYY-MM`, so a value from
 * a record cannot escape the decisions directory.
 */
export function decisionSegmentPath(workspaceId: WorkspaceId | string, month: string): string {
  if (!/^\d{4}-\d{2}$/u.test(month)) {
    throw new WorkspaceRecordError(
      `decision segment ${JSON.stringify(month)} is not a YYYY-MM month`,
      'WORKSPACE_RECORD_CORRUPT',
    )
  }
  return `${decisionsDirectory(workspaceId)}/${month}.jsonl`
}

/** Relative directory of one workspace's two-level state card. */
export function stateDirectory(workspaceId: WorkspaceId | string): string {
  return workspaceRecordsDirectory(workspaceId, 'state')
}

/** Relative path of the workspace-level case index. */
export function workspaceStatePath(workspaceId: WorkspaceId | string): string {
  return `${stateDirectory(workspaceId)}/workspace.md`
}

/** Relative directory of the per-case state cards. */
export function casesDirectory(workspaceId: WorkspaceId | string): string {
  return `${stateDirectory(workspaceId)}/cases`
}

/** Relative path of one case state card. */
export function caseStatePath(workspaceId: WorkspaceId | string, taskId: string): string {
  return `${casesDirectory(workspaceId)}/${safeSegment(taskId)}.md`
}

/**
 * Read one workspace's active decision ledger, in append order.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose ledger is read.
 * @param signal - cancellation for the store read.
 * @returns the parsed rows, the raw text, the store version, and the skipped lines.
 */
export async function readDecisionLog(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  signal?: AbortSignal,
): Promise<DecisionFileRead> {
  return await readDecisionFile(ctx, decisionLogPath(workspaceId), signal)
}

/** One decision file as the reader returns it. */
export interface DecisionFileRead {
  /** Rows the file holds, in append order. */
  readonly records: DecisionRecord[]
  /** Raw text of the file; empty when the file is absent. */
  readonly text: string
  /** Whether no file exists at the path, which a segment boundary must not accept. */
  readonly absent: boolean
  /** Store version of the file, when the medium reports one. */
  readonly version?: string
  /** Lines that were dropped, with their 1-based number and the reason. */
  readonly skipped: readonly { readonly line: number; readonly reason: string }[]
}

/**
 * Read one decision file: the active ledger or one archive segment.
 *
 * A line that is not a valid decision row is skipped so a torn append cannot
 * make every later row unreadable, but it is never skipped silently: each
 * dropped line is logged with its 1-based line number and returned in
 * `skipped`, because a writer emitting rows the reader rejects is the only
 * signal of schema drift between the two sides.
 * @param ctx - context carrying the `.dsh` store.
 * @param path - store-relative path of the decision file.
 * @param signal - cancellation for the store read.
 * @returns the parsed rows, the raw text, the store version, and the skipped lines.
 */
export async function readDecisionFile(
  ctx: Context,
  path: string,
  signal?: AbortSignal,
): Promise<DecisionFileRead> {
  const read = await ctx.dshStore.readFile(undefined, path, {
    scope: 'global',
    ...signal === undefined ? {} : { signal },
  })
  const text = read.text ?? ''
  const records: DecisionRecord[] = []
  const skipped: { line: number; reason: string }[] = []
  for (const [index, line] of text.split('\n').entries()) {
    if (line.trim() === '') continue
    const lineNumber = index + 1
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error)
      ctx.logger.warn('workspace-tools: skipping unreadable decision line %d in %s: %s', lineNumber, path, reason)
      skipped.push({ line: lineNumber, reason })
      continue
    }
    // Same forward rule as a whole record file: a newer build's row keeps its
    // extra fields instead of being skipped as unreadable.
    const { candidate, extras } = splitUnknownKeys(raw, decisionSchema)
    const parsed = decisionSchema.safeParse(candidate)
    if (parsed.success) {
      records.push({ ...extras, ...parsed.data })
      continue
    }
    const reason = parsed.error.issues
      .map(issue => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ')
    ctx.logger.warn(
      'workspace-tools: decision line %d in %s does not match the ledger schema and was skipped: %s',
      lineNumber,
      path,
      reason,
    )
    skipped.push({ line: lineNumber, reason })
  }
  return { records, text, absent: read.text === undefined, skipped, ...read.version === undefined ? {} : { version: read.version } }
}

/** Attempts one ledger append makes when a concurrent writer moved the file. */
const DECISION_APPEND_ATTEMPTS = 3

/**
 * Append one decision row under a version guard.
 *
 * The ledger is append-only: the previous text is kept byte-for-byte and the row
 * is added after it. A concurrent append surfaces as a stale version, so the
 * write is retried against the new tail instead of dropping the row.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose ledger is appended.
 * @param decision - complete row to append.
 * @param options - Session supplying the store mode, and cancellation.
 * @returns the appended row and the store version after the write.
 * @throws Error when the ledger keeps changing or the write itself fails.
 */
export async function appendDecision(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  decision: DecisionRecord,
  options: { readonly session?: Session; readonly signal?: AbortSignal } = {},
): Promise<{ readonly record: DecisionRecord; readonly version?: string }> {
  const path = decisionLogPath(workspaceId)
  for (let attempt = 0; attempt < DECISION_APPEND_ATTEMPTS; attempt += 1) {
    const current = await readDecisionLog(ctx, workspaceId, options.signal)
    const separator = current.text === '' || current.text.endsWith('\n') ? '' : '\n'
    const text = `${current.text}${separator}${JSON.stringify(decision)}\n`
    try {
      const written = await ctx.dshStore.writeFile(options.session, path, text, {
        scope: 'global',
        ...current.version === undefined ? {} : { expected: current.version },
        ...options.signal === undefined ? {} : { signal: options.signal },
      })
      return { record: decision, ...written.version === undefined ? {} : { version: written.version } }
    } catch (error: unknown) {
      if (!isStaleVersion(error) || attempt === DECISION_APPEND_ATTEMPTS - 1) throw error
    }
  }
  throw new WorkspaceRecordError(
    `${path} kept changing while a decision was appended; re-read the ledger and retry`,
    'WORKSPACE_RECORD_CORRUPT',
  )
}

/**
 * Whether one failure is the store's stale-version refusal.
 * @param error - thrown value from a guarded write.
 * @returns whether the write lost the version race.
 */
function isStaleVersion(error: unknown): boolean {
  return error instanceof Error && (error as { code?: unknown }).code === 'FS_STALE_VERSION'
}

/**
 * Read one state card body.
 * @param ctx - context carrying the `.dsh` store.
 * @param path - store-relative path of the markdown card.
 * @param signal - cancellation for the store read.
 * @returns the text and store version, or undefined when the file is absent.
 */
export async function readStateText(
  ctx: Context,
  path: string,
  signal?: AbortSignal,
): Promise<{ readonly text: string; readonly version?: string } | undefined> {
  const read = await ctx.dshStore.readFile(undefined, path, {
    scope: 'global',
    ...signal === undefined ? {} : { signal },
  })
  if (read.text === undefined) return undefined
  const text = read.text
  return read.version === undefined ? { text } : { text, version: read.version }
}

/**
 * Write one state card under an optional version guard.
 * @param ctx - context carrying the `.dsh` store.
 * @param path - store-relative path of the markdown card.
 * @param text - complete card text.
 * @param options - Session supplying the store mode, an expected store version, and cancellation.
 * @returns the store version after the write.
 */
export async function writeStateText(
  ctx: Context,
  path: string,
  text: string,
  options: { readonly session?: Session; readonly expected?: string; readonly signal?: AbortSignal } = {},
): Promise<{ readonly version?: string }> {
  const written = await ctx.dshStore.writeFile(options.session, path, text, {
    scope: 'global',
    ...options.expected === undefined ? {} : { expected: options.expected },
    ...options.signal === undefined ? {} : { signal: options.signal },
  })
  return written.version === undefined ? {} : { version: written.version }
}

/**
 * List the direct entries of one global-store directory.
 * @param ctx - context carrying the `.dsh` store.
 * @param directory - store-relative directory.
 * @param signal - cancellation for the store query.
 * @returns the entries in store order; an absent directory lists as empty.
 * @throws WorkspaceRecordError when the path exists but is not a directory.
 */
export async function listDirectoryEntries(
  ctx: Context,
  directory: string,
  signal: AbortSignal | undefined,
): Promise<StoreEntry[]> {
  const query = await ctx.dshStore.query(undefined, directory, {
    scope: 'global',
    ...signal === undefined ? {} : { signal },
  })
  if (query.kind === 'missing') return []
  if (query.kind !== 'directory') {
    throw new WorkspaceRecordError(`${directory} is not a directory`, 'WORKSPACE_RECORD_CORRUPT')
  }
  return query.entries
}

/**
 * List the case-card paths of one workspace.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose case cards are listed.
 * @param signal - cancellation for the store query.
 * @returns the store-relative paths, in store order.
 */
export async function listCaseStatePaths(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  signal?: AbortSignal,
): Promise<string[]> {
  const directory = casesDirectory(workspaceId)
  const prefix = `${directory}/`
  return (await listDirectoryEntries(ctx, directory, signal))
    .flatMap(entry => entry.kind === 'file' && entry.path.startsWith(prefix) && entry.path.endsWith('.md') ? [entry.path] : [])
}

/**
 * Read one task record.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that owns the task.
 * @param taskId - task identity inside that workspace.
 * @param signal - cancellation for the store read.
 * @returns the record, its store version, or undefined when no such task exists.
 */
export async function readTask(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  taskId: string,
  signal?: AbortSignal,
): Promise<{ readonly task: TaskRecord; readonly version?: string } | undefined> {
  const stored = await readJson(ctx, taskPath(workspaceId, taskId), taskSchema, signal)
  if (stored === undefined) return undefined
  const task = stored.value
  return stored.version === undefined ? { task } : { task, version: stored.version }
}

/**
 * Write one task record with an optional version guard.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that owns the task.
 * @param task - complete record to persist.
 * @param options - expected store version for a guarded update.
 * @returns the store version after the write.
 */
export async function writeTask(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  task: TaskRecord,
  options: { readonly expected?: string; readonly session?: Session } = {},
): Promise<{ readonly version?: string }> {
  const written = await ctx.dshStore.writeFile(options.session, taskPath(workspaceId, task.taskId), `${JSON.stringify(task, undefined, 2)}\n`, {
    scope: 'global',
    ...options.expected === undefined ? {} : { expected: options.expected },
  })
  return written.version === undefined ? {} : { version: written.version }
}

/**
 * List every task record of one workspace, sorted by most recently updated.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose tasks are listed.
 * @param signal - cancellation for the store reads.
 * @returns the records, newest update first.
 */
export async function listTasks(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  signal?: AbortSignal,
): Promise<TaskRecord[]> {
  const tasks = await listJson(ctx, tasksDirectory(workspaceId), taskSchema, signal)
  return tasks.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.taskId.localeCompare(right.taskId))
}

/**
 * Read one message record.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that owns the message.
 * @param messageId - message identity inside that workspace.
 * @param signal - cancellation for the store read.
 * @returns the record, its store version, or undefined when no such message exists.
 */
/**
 * Fill the idempotency key a record written before the field existed never persisted.
 *
 * The key is only a send-time dedupe token, so the record's own identity is a safe stand-in; leaving it absent would
 * push the missing-field decision into every caller.
 * @param message - record read from the store.
 * @returns the record with `requestId` present.
 */
function normalizeMessage(message: MessageRecord): MessageRecord {
  return message.requestId === undefined ? { ...message, requestId: message.messageId } : message
}

export async function readMessage(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  messageId: string,
  signal?: AbortSignal,
): Promise<{ readonly message: MessageRecord; readonly version?: string } | undefined> {
  const stored = await readJson(ctx, messagePath(workspaceId, messageId), messageSchema, signal)
  if (stored === undefined) return undefined
  const message = normalizeMessage(stored.value)
  return stored.version === undefined ? { message } : { message, version: stored.version }
}

/**
 * Write one message record with an optional version guard.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that owns the message.
 * @param message - complete record to persist.
 * @param options - expected store version for a guarded update.
 * @returns the store version after the write.
 */
export async function writeMessage(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  message: MessageRecord,
  options: { readonly expected?: string; readonly session?: Session } = {},
): Promise<{ readonly version?: string }> {
  const written = await ctx.dshStore.writeFile(options.session, messagePath(workspaceId, message.messageId), `${JSON.stringify(message, undefined, 2)}\n`, {
    scope: 'global',
    ...options.expected === undefined ? {} : { expected: options.expected },
  })
  return written.version === undefined ? {} : { version: written.version }
}

/**
 * List every message record of one workspace, newest first.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose messages are listed.
 * @param signal - cancellation for the store reads.
 * @returns the records, newest first.
 */
export async function listMessages(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  signal?: AbortSignal,
): Promise<MessageRecord[]> {
  const messages = (await listJson(ctx, messagesDirectory(workspaceId), messageSchema, signal)).map(normalizeMessage)
  return messages.sort((left, right) => right.createdAt.localeCompare(left.createdAt) || left.messageId.localeCompare(right.messageId))
}

/**
 * Read one dispatch relation the receiving workspace recorded.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that received the delivery.
 * @param sourceSessionId - Session that delivered.
 * @param targetSessionId - Session the delivery reached.
 * @param signal - cancellation for the store read.
 * @returns the relation, or undefined when the delivery was never recorded.
 */
export async function readDispatchRelation(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  sourceSessionId: string,
  targetSessionId: string,
  signal?: AbortSignal,
): Promise<DispatchRelation | undefined> {
  const stored = await readJson(ctx, dispatchPath(workspaceId, sourceSessionId, targetSessionId), dispatchRelationSchema, signal)
  return stored?.value
}

/** One delivery to record, before the relation's own counters are merged. */
export interface DispatchDelivery {
  /** Session that sent the delivery. */
  readonly sourceSessionId: string
  /** Session the delivery reached. */
  readonly targetSessionId: string
  /** Workspace that sent the delivery, when known. */
  readonly sourceWorkspaceId?: string | undefined
  /** Role the sender held. */
  readonly sourceRole?: 'subagent' | 'agent' | 'super' | undefined
  /** Action that recorded the delivery. */
  readonly lastAction: string
  /** ISO-8601 delivery instant; defaults to now. */
  readonly at?: string | undefined
}

/**
 * Record or refresh one dispatch relation in the receiving workspace.
 *
 * The relation is the receiver's reply authority: it survives a host restart
 * and a Session reload because it is one durable file, keyed by the sending and
 * receiving Session ids.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that received the delivery.
 * @param delivery - the delivery to record.
 * @param options - Session for the store write and cancellation for the read.
 * @returns the merged relation.
 */
export async function recordDispatchRelation(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  delivery: DispatchDelivery,
  options: { readonly session?: Session; readonly signal?: AbortSignal } = {},
): Promise<DispatchRelation> {
  const existing = await readDispatchRelation(
    ctx, workspaceId, delivery.sourceSessionId, delivery.targetSessionId, options.signal,
  )
  const at = delivery.at ?? new Date().toISOString()
  const sender = {
    ...delivery.sourceWorkspaceId === undefined ? {} : { sourceWorkspaceId: delivery.sourceWorkspaceId },
    ...delivery.sourceRole === undefined ? {} : { sourceRole: delivery.sourceRole },
  }
  const relation: DispatchRelation = existing === undefined
    ? {
      workspaceId: String(workspaceId),
      sourceSessionId: delivery.sourceSessionId,
      targetSessionId: delivery.targetSessionId,
      ...sender,
      lastAction: delivery.lastAction,
      firstAt: at,
      lastAt: at,
      deliveries: 1,
    }
    : {
      ...existing,
      ...sender,
      lastAction: delivery.lastAction,
      lastAt: at,
      deliveries: existing.deliveries + 1,
    }
  await ctx.dshStore.writeFile(
    options.session,
    dispatchPath(workspaceId, delivery.sourceSessionId, delivery.targetSessionId),
    `${JSON.stringify(relation, undefined, 2)}\n`,
    { scope: 'global' },
  )
  return relation
}

/**
 * Persist reply-gate state on one dispatch relation without counting a delivery.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that received the dispatch.
 * @param sourceSessionId - Session that delivered.
 * @param targetSessionId - Session the delivery reached.
 * @param state - reply fields to merge into the relation.
 * @param signal - cancellation for the store read and write.
 * @returns the updated relation, or undefined when none is recorded.
 */
export async function updateDispatchReplyState(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  sourceSessionId: string,
  targetSessionId: string,
  state: DispatchReplyState,
  signal?: AbortSignal,
): Promise<DispatchRelation | undefined> {
  const existing = await readDispatchRelation(ctx, workspaceId, sourceSessionId, targetSessionId, signal)
  if (existing === undefined) return undefined
  const next: DispatchRelation = { ...existing, ...state }
  await ctx.dshStore.writeFile(
    undefined,
    dispatchPath(workspaceId, sourceSessionId, targetSessionId),
    `${JSON.stringify(next, undefined, 2)}\n`,
    { scope: 'global' },
  )
  return next
}

/**
 * Read one artifact record.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that owns the artifact.
 * @param artifactId - stable artifact id.
 * @param signal - cancellation for the store read.
 * @returns the record, its store version, or undefined when no such artifact exists.
 */
export async function readArtifact(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  artifactId: string,
  signal?: AbortSignal,
): Promise<{ readonly record: ArtifactRecord; readonly version?: string } | undefined> {
  const stored = await readJson(ctx, artifactPath(workspaceId, artifactId), artifactSchema, signal)
  if (stored === undefined) return undefined
  const record = stored.value
  return stored.version === undefined ? { record } : { record, version: stored.version }
}

/**
 * Write one artifact record with an optional version guard.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that owns the artifact.
 * @param record - complete record to persist.
 * @param options - expected store version for a guarded update.
 * @returns the store version after the write.
 */
export async function writeArtifact(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  record: ArtifactRecord,
  options: { readonly expected?: string; readonly session?: Session } = {},
): Promise<{ readonly version?: string }> {
  const written = await ctx.dshStore.writeFile(options.session, artifactPath(workspaceId, record.artifactId), `${JSON.stringify(record, undefined, 2)}\n`, {
    scope: 'global',
    ...options.expected === undefined ? {} : { expected: options.expected },
  })
  return written.version === undefined ? {} : { version: written.version }
}

/**
 * List every artifact record of one workspace.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose artifacts are listed.
 * @param signal - cancellation for the store reads.
 * @returns the records in artifact-id order.
 */
export async function listArtifacts(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  signal?: AbortSignal,
): Promise<ArtifactRecord[]> {
  const artifacts = await listJson(ctx, artifactsDirectory(workspaceId), artifactSchema, signal)
  return artifacts.sort((left, right) => left.artifactId.localeCompare(right.artifactId))
}

/**
 * Read one session-roster entry.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that accounts for the session.
 * @param sessionId - session identity.
 * @param signal - cancellation for the store read.
 * @returns the entry and its store version, or undefined when none exists.
 */
export async function readRoster(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  sessionId: string,
  signal?: AbortSignal,
): Promise<{ readonly entry: SessionRosterEntry; readonly version?: string } | undefined> {
  const stored = await readJson(ctx, rosterPath(workspaceId, sessionId), rosterSchema, signal)
  if (stored === undefined) return undefined
  const entry = stored.value
  return stored.version === undefined ? { entry } : { entry, version: stored.version }
}

/**
 * Write one session-roster entry with an optional version guard.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that accounts for the session.
 * @param entry - complete entry to persist.
 * @param options - expected store version for a guarded update.
 * @returns the store version after the write.
 */
export async function writeRoster(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  entry: SessionRosterEntry,
  options: { readonly expected?: string; readonly session?: Session } = {},
): Promise<{ readonly version?: string }> {
  const written = await ctx.dshStore.writeFile(options.session, rosterPath(workspaceId, entry.sessionId), `${JSON.stringify(entry, undefined, 2)}\n`, {
    scope: 'global',
    ...options.expected === undefined ? {} : { expected: options.expected },
  })
  return written.version === undefined ? {} : { version: written.version }
}

/**
 * List every session-roster entry of one workspace.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose roster is listed.
 * @param signal - cancellation for the store reads.
 * @returns the entries in session-id order.
 */
export async function listRoster(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  signal?: AbortSignal,
): Promise<SessionRosterEntry[]> {
  const entries = await listJson(ctx, rosterDirectory(workspaceId), rosterSchema, signal)
  return entries.sort((left, right) => left.sessionId.localeCompare(right.sessionId))
}

/**
 * Read one artifact grant.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that owns the artifact.
 * @param artifactId - artifact identity.
 * @param version - artifact version the grant is scoped to.
 * @param signal - cancellation for the store read.
 * @returns the grant and its store version, or undefined when none exists.
 */
export async function readGrant(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  artifactId: string,
  version: number,
  signal?: AbortSignal,
): Promise<{ readonly grant: ArtifactGrant; readonly version?: string } | undefined> {
  const stored = await readJson(ctx, grantPath(workspaceId, artifactId, version), artifactGrantSchema, signal)
  if (stored === undefined) return undefined
  const grant = stored.value
  return stored.version === undefined ? { grant } : { grant, version: stored.version }
}

/**
 * Write one artifact grant with an optional version guard.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that owns the artifact.
 * @param grant - complete grant to persist.
 * @param options - expected store version for a guarded update.
 * @returns the store version after the write.
 */
export async function writeGrant(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  grant: ArtifactGrant,
  options: { readonly expected?: string; readonly session?: Session } = {},
): Promise<{ readonly version?: string }> {
  const written = await ctx.dshStore.writeFile(
    options.session,
    grantPath(workspaceId, grant.artifactId, grant.version),
    `${JSON.stringify(grant, undefined, 2)}\n`,
    {
      scope: 'global',
      ...options.expected === undefined ? {} : { expected: options.expected },
    },
  )
  return written.version === undefined ? {} : { version: written.version }
}

/**
 * Read one artifact-access request.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that holds the request.
 * @param requestId - access-request identity.
 * @param signal - cancellation for the store read.
 * @returns the request and its store version, or undefined when none exists.
 */
export async function readAccessRequest(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  requestId: string,
  signal?: AbortSignal,
): Promise<{ readonly request: ArtifactAccessRequest; readonly version?: string } | undefined> {
  const stored = await readJson(ctx, requestPath(workspaceId, requestId), artifactAccessRequestSchema, signal)
  if (stored === undefined) return undefined
  const request = stored.value
  return stored.version === undefined ? { request } : { request, version: stored.version }
}

/**
 * Write one artifact-access request with an optional version guard.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that holds the request.
 * @param request - complete request to persist.
 * @param options - expected store version for a guarded update.
 * @returns the store version after the write.
 */
export async function writeAccessRequest(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  request: ArtifactAccessRequest,
  options: { readonly expected?: string; readonly session?: Session } = {},
): Promise<{ readonly version?: string }> {
  const written = await ctx.dshStore.writeFile(
    options.session,
    requestPath(workspaceId, request.requestId),
    `${JSON.stringify(request, undefined, 2)}\n`,
    {
      scope: 'global',
      ...options.expected === undefined ? {} : { expected: options.expected },
    },
  )
  return written.version === undefined ? {} : { version: written.version }
}

/**
 * List every artifact-access request one workspace holds, newest first.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace whose requests are listed.
 * @param signal - cancellation for the store reads.
 * @returns the requests, most recently requested first.
 */
export async function listAccessRequests(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  signal?: AbortSignal,
): Promise<ArtifactAccessRequest[]> {
  const requests = await listJson(ctx, requestsDirectory(workspaceId), artifactAccessRequestSchema, signal)
  return requests.sort((left, right) => right.requestedAt.localeCompare(left.requestedAt)
    || left.requestId.localeCompare(right.requestId))
}

/**
 * Select one version of an artifact record.
 * @param record - artifact record with its published versions.
 * @param version - requested version, or undefined for the latest.
 * @returns the reference, or undefined when the record has no such version.
 */
export function artifactVersion(record: ArtifactRecord, version?: number): ArtifactReference | undefined {
  return version === undefined
    ? record.versions.at(-1)
    : record.versions.find(candidate => candidate.version === version)
}

/**
 * Read and validate one JSON record below the global store root.
 * @param ctx - context carrying the `.dsh` store.
 * @param path - store-relative path of the record.
 * @param schema - durable-boundary validator for the record.
 * @param signal - cancellation for the store read.
 * @returns the parsed record and its store version, or undefined when absent.
 */
export async function readJson<T>(
  ctx: Context,
  path: string,
  schema: z.ZodType<T>,
  signal: AbortSignal | undefined,
): Promise<{ readonly value: T; readonly version?: string } | undefined> {
  const read = await ctx.dshStore.readFile(undefined, path, {
    scope: 'global',
    ...signal === undefined ? {} : { signal },
  })
  if (read.text === undefined) return undefined
  let raw: unknown
  try {
    raw = JSON.parse(read.text)
  } catch (error: unknown) {
    throw new WorkspaceRecordError(
      `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      'WORKSPACE_RECORD_CORRUPT',
    )
  }
  // A record written by a newer build carries fields this build does not know.
  // Those are not corruption: keep them on the parsed value, so a later spread
  // rewrite writes them back, and let the known fields keep full validation.
  const { candidate, extras } = splitUnknownKeys(raw, schema)
  const unknown = Object.keys(extras)
  if (unknown.length > 0) {
    ctx.logger.warn('workspace-tools: %s carries fields this build does not know (%s); kept as read', path, unknown.join(', '))
  }
  const parsed = schema.safeParse(candidate)
  if (!parsed.success) {
    throw new WorkspaceRecordError(`${path} does not match its record schema: ${parsed.error.message}`, 'WORKSPACE_RECORD_CORRUPT')
  }
  return {
    value: { ...extras, ...parsed.data },
    ...read.version === undefined ? {} : { version: read.version },
  }
}

/**
 * Whether a schema names a set of top-level fields.
 * @param schema - the schema being checked.
 * @returns true when it carries a field map to split against.
 */
function hasShape<T>(schema: z.ZodType<T>): schema is z.ZodType<T> & { readonly shape: Readonly<Record<string, unknown>> } {
  if (!('shape' in schema)) return false
  const shape: unknown = schema.shape
  return typeof shape === 'object' && shape !== null && !Array.isArray(shape)
}

/**
 * Split a raw record into the value its schema validates and the keys it does not name.
 *
 * Only a top-level object schema is split; every other shape is validated as
 * read. The split matters in one direction: a build meeting a newer record must
 * not reject it wholesale, and must not drop the newer fields when it later
 * rewrites the record. Damage keeps failing: the remaining value is still
 * validated by the full schema, so a wrong type, a missing required field, or an
 * out-of-enum value is reported exactly as before.
 * @param raw - the parsed record.
 * @param schema - the schema the record must satisfy.
 * @returns the object to validate, and the keys the schema does not name.
 */
function splitUnknownKeys<T>(
  raw: unknown,
  schema: z.ZodType<T>,
): { readonly candidate: unknown; readonly extras: Readonly<Record<string, unknown>> } {
  if (!hasShape(schema)) return { candidate: raw, extras: {} }
  const shape = schema.shape
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { candidate: raw, extras: {} }
  const known = new Set(Object.keys(shape))
  const extras: Record<string, unknown> = {}
  const candidate: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (known.has(key)) candidate[key] = value
    else extras[key] = value
  }
  return { candidate, extras }
}

/**
 * Read and validate every `.json` record in one global-store directory.
 * @param ctx - context carrying the `.dsh` store.
 * @param directory - store-relative directory of the records.
 * @param schema - durable-boundary validator for each record.
 * @param signal - cancellation for the store reads.
 * @returns the parsed records, in directory order.
 */
async function listJson<T>(
  ctx: Context,
  directory: string,
  schema: z.ZodType<T>,
  signal: AbortSignal | undefined,
): Promise<T[]> {
  const entries = await listDirectoryEntries(ctx, directory, signal)
  const prefix = `${directory}/`
  const records: T[] = []
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.path.startsWith(prefix) || !entry.path.endsWith('.json')) continue
    const stored = await readJson(ctx, entry.path, schema, signal)
    if (stored !== undefined) records.push(stored.value)
  }
  return records
}

/** Keep one id usable as a single path segment. */
export function safeRecordSegment(value: string): string {
  const safe = value.replace(/[^A-Za-z0-9._-]/gu, '_')
  if (safe.length === 0 || safe === '.' || safe === '..') {
    throw new WorkspaceRecordError(`invalid record id ${JSON.stringify(value)}`, 'WORKSPACE_RECORD_CORRUPT')
  }
  return safe
}

/** Keep one id usable as a single path segment. */
function safeSegment(value: string): string {
  return safeRecordSegment(value)
}
