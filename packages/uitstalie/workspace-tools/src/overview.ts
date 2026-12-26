/**
 * `workspace_overview`: one read-only, on-demand projection of active runtime
 * state across registered workspaces.
 *
 * It aggregates the workspace registry, the Session store, open tasks,
 * messages, write reservations, deterministic attention items, and optional
 * read-only delivery facts. It writes no store, calls no model, writes no
 * memory, and neither reads nor redraws `.dsh` workspace indexes or records.
 * Results use stable ordering, bounded per-section pages with a cursor, and an
 * optional `since` token that returns only changed items or a full snapshot
 * with a reset marker when a reliable difference cannot be computed.
 * @module @deepseek-ai/dsh-workspace-tools/overview
 */

import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { workspaceMainDirectory } from './workspace-root.ts'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import { resolveDeliveryFacts } from './delivery-facts.ts'
import type { DeliveryFacts } from './delivery-facts.ts'
import { WorkspaceRecordError, WorkspaceSessionError } from './errors.ts'
import { pageSize } from './paging.ts'
import { resolveWorkspace, workspaceDirectory } from './scope.ts'
import { readSessionFacts, sessionContextUsageOf, sessionTitles } from './sessions.ts'
import type { SessionFacts, WorkspaceSessionStatus } from './sessions.ts'
import { listMessages, listTasks } from './store.ts'
import type { TaskRecord, TaskStatus } from './records.ts'
import { oneLine, requireCallerSession } from './tooling.ts'
import type { ReservationConflict, ReservationHolder, ReservationSnapshot } from './reservation.ts'

/** Task statuses the overview treats as open. */
const OPEN_TASK_STATUSES: ReadonlySet<TaskStatus> = new Set([
  'pending', 'in_progress', 'waiting_review', 'blocked',
])

/** Task statuses that create an attention item. */
const ATTENTION_TASK_STATUSES: ReadonlySet<TaskStatus> = new Set(['blocked', 'waiting_review'])

/** One workspace summary row of the overview. */
interface OverviewWorkspaceRow {
  readonly id: string
  readonly title: string
  readonly role: 'agent' | 'super'
  readonly root: string
  readonly sessionCount: number
  readonly openTaskCount: number
  readonly deliveryFacts: DeliveryFacts
}

/** One active Session row of the overview. */
interface OverviewSessionRow {
  readonly workspaceId: string
  readonly sessionId: string
  readonly title?: string
  readonly role?: string
  readonly status: WorkspaceSessionStatus
  readonly currentTurn: number
  readonly currentActivity?: string
  readonly latestProgress?: string
  readonly latestProgressAt?: string
  readonly taskId?: string
  readonly pendingInbox: number
  readonly contextUsage?: { readonly tokens: number; readonly window: number; readonly percent: number }
}

/** One open task row of the overview. */
interface OverviewTaskRow {
  readonly workspaceId: string
  readonly taskId: string
  readonly title: string
  readonly status: TaskStatus
  readonly targetSessionId?: string
  readonly dispatcherSessionId?: string
  readonly updatedAt: string
  readonly latestReceipt?: { readonly at: string; readonly status: TaskStatus; readonly note?: string }
}

/** One write reservation row of the overview. */
interface OverviewReservationRow {
  readonly workspaceId: string
  readonly scope: string
  readonly root: string
  readonly sessionId: string
  readonly sessionTitle?: string
  readonly taskId?: string
  readonly title?: string
  readonly acquiredAt: string
  readonly generation: number
}

/** One deterministic attention row of the overview. */
type OverviewAttentionRow =
  | {
    readonly kind: 'task'
    readonly workspaceId: string
    readonly taskId: string
    readonly title: string
    readonly status: 'blocked' | 'waiting_review'
  }
  | {
    readonly kind: 'message'
    readonly workspaceId: string
    readonly messageId: string
    readonly targetSessionId: string
    readonly status: 'failed' | 'queued'
    readonly createdAt: string
    readonly error?: string
  }
  | {
    readonly kind: 'reservation'
    readonly workspaceId: string
    readonly root: string
    readonly sessionId: string
    readonly acquiredAt: string
    readonly generation: number
    readonly reason: string
    readonly taskId?: string
    readonly title?: string
  }
  | {
    readonly kind: 'write-conflict'
    readonly workspaceId: string
    readonly root: string
    readonly at: string
    readonly sessionId?: string
    readonly taskId?: string
    readonly title?: string
    readonly holderSessionId?: string
    readonly holderTaskId?: string
    readonly holderTitle?: string
    readonly holderAcquiredAt?: string
  }

/** One fingerprinted overview entry. */
interface Entry<Item> {
  readonly key: string
  readonly item: Item
  fingerprint: string
}

/** Fingerprints of the previous snapshot carried by a `since` token. */
interface SincePayload {
  readonly v: 1
  readonly scope: string
  readonly fp: {
    readonly workspaces: Record<string, string>
    readonly sessions: Record<string, string>
    readonly tasks: Record<string, string>
    readonly reservations: Record<string, string>
    readonly attention: Record<string, string>
  }
}

/** Offsets of the bounded page in each section. */
interface SectionOffsets {
  readonly w: number
  readonly s: number
  readonly t: number
  readonly r: number
  readonly a: number
}

/** Canonical JSON with sorted object keys, so fingerprints are deterministic. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const keys = Object.keys(record).sort()
    return `{${keys.map(key => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** Short deterministic content digest. */
function digest(value: unknown): string {
  return createHash('sha256').update(stableJson(value)).digest('hex').slice(0, 24)
}

/** Encode a section-offset cursor. */
function encodeOffsets(offsets: SectionOffsets): string {
  return Buffer.from(JSON.stringify(offsets), 'utf8').toString('base64url')
}

/** Parse a section-offset cursor. */
function parseOffsets(cursor: string | undefined): SectionOffsets {
  if (cursor === undefined) return { w: 0, s: 0, t: 0, r: 0, a: 0 }
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch (_badCursor: unknown) {
    throw new WorkspaceRecordError(`invalid cursor ${JSON.stringify(cursor)}; pass the cursor a previous page returned`, 'WORKSPACE_CURSOR_INVALID')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new WorkspaceRecordError(`invalid cursor ${JSON.stringify(cursor)}; pass the cursor a previous page returned`, 'WORKSPACE_CURSOR_INVALID')
  }
  const record = parsed as Partial<SectionOffsets>
  const fields = [record.w, record.s, record.t, record.r, record.a]
  if (!fields.every(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)) {
    throw new WorkspaceRecordError(`invalid cursor ${JSON.stringify(cursor)}; pass the cursor a previous page returned`, 'WORKSPACE_CURSOR_INVALID')
  }
  return { w: record.w as number, s: record.s as number, t: record.t as number, r: record.r as number, a: record.a as number }
}

/** Encode the previous snapshot fingerprint token. */
function encodeSince(payload: SincePayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

/** Parse a `since` token, or undefined when it cannot be trusted. */
function parseSince(token: string): SincePayload | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'))
  } catch (_badSince: unknown) {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const candidate = parsed as Partial<SincePayload>
  if (candidate.v !== 1 || typeof candidate.scope !== 'string' || candidate.fp === undefined || typeof candidate.fp !== 'object') {
    return undefined
  }
  const fp = candidate.fp as Partial<SincePayload['fp']>
  for (const section of ['workspaces', 'sessions', 'tasks', 'reservations', 'attention'] as const) {
    const map = fp[section]
    if (map === null || typeof map !== 'object' || Array.isArray(map)) return undefined
    if (!Object.values(map).every(value => typeof value === 'string')) return undefined
  }
  return candidate as SincePayload
}

/** Fingerprint maps of the current snapshot. */
function fingerprintsOf(entries: {
  readonly workspaces: readonly Entry<OverviewWorkspaceRow>[]
  readonly sessions: readonly Entry<OverviewSessionRow>[]
  readonly tasks: readonly Entry<OverviewTaskRow>[]
  readonly reservations: readonly Entry<OverviewReservationRow>[]
  readonly attention: readonly Entry<OverviewAttentionRow>[]
}): SincePayload['fp'] {
  const map = <Item>(list: readonly Entry<Item>[]): Record<string, string> =>
    Object.fromEntries(list.map(entry => [entry.key, entry.fingerprint]))
  return {
    workspaces: map(entries.workspaces),
    sessions: map(entries.sessions),
    tasks: map(entries.tasks),
    reservations: map(entries.reservations),
    attention: map(entries.attention),
  }
}

/** Stable key of one attention row. */
function attentionKey(row: OverviewAttentionRow): string {
  switch (row.kind) {
    case 'task':
      return `task|${row.workspaceId}|${row.taskId}`
    case 'message':
      return `message|${row.workspaceId}|${row.messageId}`
    case 'reservation':
      return `reservation|${row.workspaceId}|${row.root}|${row.sessionId}|${String(row.generation)}`
    case 'write-conflict':
      return `conflict|${row.workspaceId}|${row.at}|${row.sessionId ?? ''}|${row.holderSessionId ?? ''}|${row.holderAcquiredAt ?? ''}`
  }
}

/** Map one reservation holder into its attention row. */
function orphanedReservationRow(
  workspaceId: string,
  root: string,
  holder: ReservationHolder,
  reason: string,
): OverviewAttentionRow {
  return {
    kind: 'reservation',
    workspaceId,
    root,
    sessionId: holder.sessionId,
    acquiredAt: holder.acquiredAt,
    generation: holder.generation,
    reason,
    ...holder.taskId === undefined ? {} : { taskId: holder.taskId },
    ...holder.title === undefined ? {} : { title: holder.title },
  }
}

/** Map one conflict audit row into its attention row. */
function conflictAttentionRow(conflict: ReservationConflict): OverviewAttentionRow {
  return {
    kind: 'write-conflict',
    workspaceId: conflict.workspaceId,
    root: conflict.root,
    at: conflict.at,
    ...conflict.sessionId === '' ? {} : { sessionId: conflict.sessionId },
    ...conflict.taskId === undefined ? {} : { taskId: conflict.taskId },
    ...conflict.title === undefined ? {} : { title: conflict.title },
    ...conflict.holder?.sessionId === undefined ? {} : { holderSessionId: conflict.holder.sessionId },
    ...conflict.holder?.taskId === undefined ? {} : { holderTaskId: conflict.holder.taskId },
    ...conflict.holder?.title === undefined ? {} : { holderTitle: conflict.holder.title },
    ...conflict.holder?.acquiredAt === undefined ? {} : { holderAcquiredAt: conflict.holder.acquiredAt },
  }
}

/**
 * Read one Session's facts for the overview without writing anything.
 * @param ctx - context carrying session-query.
 * @param sessionId - Session id.
 * @param signal - cancellation.
 * @returns facts, or a minimal idle fallback when the log cannot be read.
 */
async function overviewFactsOf(
  ctx: Context,
  sessionId: string,
  signal: AbortSignal | undefined,
): Promise<SessionFacts> {
  try {
    return await readSessionFacts(ctx, sessionId, false, signal)
  } catch (error: unknown) {
    ctx.logger.debug(
      'workspace-tools: overview could not read session %s: %s',
      sessionId,
      error instanceof Error ? error.message : String(error),
    )
    return { status: 'idle', currentTurn: 0, recentProgress: [] }
  }
}

/**
 * Build `workspace_overview`.
 * @param ctx - context carrying the store, session-query, workspace registry, and reservation guard.
 * @returns the tool definition.
 */
export function workspaceOverviewTool(ctx: Context): ToolDefinition {
  return defineTool({
    lease: 'read',
    name: 'workspace_overview',
    description:
      'Read-only operating overview aggregated on demand from active stores: registered workspaces, active '
      + 'sessions, open tasks, write reservations, deterministic attention items, and optional read-only '
      + 'delivery facts. The super agent sees every registered workspace by default; any other agent sees only '
      + 'its own workspace. It writes nothing, calls no model, writes no memory, and neither reads nor redraws '
      + '`.dsh` workspace indexes or records. Missing or unknown delivery facts read `unknown`, never `clean`; the '
      + 'overview never commits or pushes. Results use stable ordering and bounded per-section pages; pass '
      + '`since` from a previous result to receive only changed items, or a full snapshot with `reset: true` when '
      + 'a reliable difference cannot be computed.',
    parameters: {
      workspace: {
        type: 'string',
        description: 'Registered workspace id to limit the overview to. Only the super agent may name another workspace.',
      },
      cursor: {
        type: 'string',
        description: 'Cursor a previous page returned; omit for the first page.',
      },
      limit: {
        type: 'integer',
        description: 'Page size per section, 1 to 100; defaults to 20.',
      },
      since: {
        type: 'string',
        description: 'A previous result\'s `sinceToken`; returns only changed items, or a full snapshot with `reset: true` when reliable diffing is impossible.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          scope: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: {
              kind: { type: 'string', required: true, enum: ['all', 'workspace'] },
              workspaces: { type: 'array', required: true, items: { type: 'string' } },
            },
          },
          workspaces: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                title: { type: 'string', required: true },
                role: { type: 'string', required: true, enum: ['agent', 'super'] },
                root: { type: 'string', required: true },
                sessionCount: { type: 'integer', required: true },
                openTaskCount: { type: 'integer', required: true },
                deliveryFacts: {
                  type: 'object',
                  required: true,
                  additionalProperties: false,
                  properties: {
                    status: { type: 'string', required: true, enum: ['known', 'unknown'] },
                    provider: { type: 'string', required: true },
                    branch: { type: 'string', required: true },
                    head: { type: 'string', required: true },
                    ahead: { required: true, oneOf: [{ type: 'integer' }, { type: 'string', const: 'unknown' }] },
                    behind: { required: true, oneOf: [{ type: 'integer' }, { type: 'string', const: 'unknown' }] },
                    dirty: { required: true, oneOf: [{ type: 'integer' }, { type: 'string', const: 'unknown' }] },
                    untracked: { required: true, oneOf: [{ type: 'integer' }, { type: 'string', const: 'unknown' }] },
                    reason: { type: 'string' },
                  },
                },
              },
            },
          },
          sessions: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                workspaceId: { type: 'string', required: true },
                sessionId: { type: 'string', required: true },
                title: { type: 'string' },
                role: { type: 'string' },
                status: { type: 'string', required: true, enum: ['running', 'idle', 'blocked', 'done'] },
                currentTurn: { type: 'integer', required: true },
                currentActivity: { type: 'string' },
                latestProgress: { type: 'string' },
                latestProgressAt: { type: 'string' },
                taskId: { type: 'string' },
                pendingInbox: { type: 'integer', required: true },
                contextUsage: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    tokens: { type: 'integer', required: true },
                    window: { type: 'integer', required: true },
                    percent: { type: 'integer', required: true },
                  },
                },
              },
            },
          },
          tasks: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                workspaceId: { type: 'string', required: true },
                taskId: { type: 'string', required: true },
                title: { type: 'string', required: true },
                status: { type: 'string', required: true, enum: ['pending', 'in_progress', 'waiting_review', 'done', 'blocked', 'cancelled'] },
                targetSessionId: { type: 'string' },
                dispatcherSessionId: { type: 'string' },
                updatedAt: { type: 'string', required: true },
                latestReceipt: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    at: { type: 'string', required: true },
                    status: { type: 'string', required: true, enum: ['pending', 'in_progress', 'waiting_review', 'done', 'blocked', 'cancelled'] },
                    note: { type: 'string' },
                  },
                },
              },
            },
          },
          reservations: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                workspaceId: { type: 'string', required: true },
                scope: { type: 'string', required: true },
                root: { type: 'string', required: true },
                sessionId: { type: 'string', required: true },
                sessionTitle: { type: 'string' },
                taskId: { type: 'string' },
                title: { type: 'string' },
                acquiredAt: { type: 'string', required: true },
                generation: { type: 'integer', required: true },
              },
            },
          },
          attention: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                kind: { type: 'string', required: true, enum: ['task', 'message', 'reservation', 'write-conflict'] },
                workspaceId: { type: 'string', required: true },
                taskId: { type: 'string' },
                title: { type: 'string' },
                status: { type: 'string' },
                messageId: { type: 'string' },
                targetSessionId: { type: 'string' },
                createdAt: { type: 'string' },
                error: { type: 'string' },
                root: { type: 'string' },
                sessionId: { type: 'string' },
                acquiredAt: { type: 'string' },
                generation: { type: 'integer' },
                reason: { type: 'string' },
                at: { type: 'string' },
                holderSessionId: { type: 'string' },
                holderTaskId: { type: 'string' },
                holderTitle: { type: 'string' },
                holderAcquiredAt: { type: 'string' },
              },
            },
          },
          totals: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: {
              workspaces: { type: 'integer', required: true },
              sessions: { type: 'integer', required: true },
              tasks: { type: 'integer', required: true },
              reservations: { type: 'integer', required: true },
              attention: { type: 'integer', required: true },
            },
          },
          truncated: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: {
              workspaces: { type: 'boolean', required: true },
              sessions: { type: 'boolean', required: true },
              tasks: { type: 'boolean', required: true },
              reservations: { type: 'boolean', required: true },
              attention: { type: 'boolean', required: true },
            },
          },
          revision: { type: 'string', required: true },
          sinceToken: { type: 'string', required: true },
          nextCursor: { type: 'string' },
          reset: { type: 'boolean' },
          since: {
            type: 'object',
            additionalProperties: false,
            properties: {
              applied: { type: 'boolean', required: true },
              reset: { type: 'boolean', required: true },
              changed: { type: 'boolean', required: true },
              removed: {
                type: 'object',
                required: true,
                additionalProperties: false,
                properties: {
                  workspaces: { type: 'array', required: true, items: { type: 'string' } },
                  sessions: { type: 'array', required: true, items: { type: 'string' } },
                  tasks: { type: 'array', required: true, items: { type: 'string' } },
                  reservations: { type: 'array', required: true, items: { type: 'string' } },
                  attention: { type: 'array', required: true, items: { type: 'string' } },
                },
              },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderOverview(value) }],
    },
    async execute(args, exec) {
      const caller = requireCallerSession(exec.agent?.session, 'workspace_overview')
      const signal = exec.signal
      const directory = workspaceDirectory(ctx)
      const all = [...directory.list()].sort((left, right) => String(left.id).localeCompare(String(right.id)))
      const requested = args.workspace?.trim() ?? ''
      let selected: Workspace[]
      let scopeKind: 'all' | 'workspace'
      if (exec.agent?.role === 'super') {
        if (requested === '') {
          selected = all
          scopeKind = 'all'
        } else {
          const match = all.find(workspace => String(workspace.id) === requested)
          if (match === undefined) {
            throw new WorkspaceRecordError(
              `workspace ${JSON.stringify(requested)} is not registered`,
              'WORKSPACE_RECORD_NOT_FOUND',
            )
          }
          selected = [match]
          scopeKind = 'workspace'
        }
      } else {
        const scope = await resolveWorkspace(ctx, caller, 'overview', requested === '' ? undefined : requested)
        if (scope.crossWorkspace) {
          throw new WorkspaceSessionError(
            'workspace_overview for another workspace requires the super agent; an agent sees its own workspace',
            'WORKSPACE_SESSION_FORBIDDEN',
          )
        }
        selected = [scope.workspace]
        scopeKind = 'workspace'
      }
      const scopeKey = scopeKind === 'all' ? 'all' : `workspace:${selected.map(workspace => String(workspace.id)).join(',')}`
      const workspaceEntries: Entry<OverviewWorkspaceRow>[] = []
      const sessionEntries: Entry<OverviewSessionRow>[] = []
      const taskEntries: Entry<OverviewTaskRow>[] = []
      const reservationEntries: Entry<OverviewReservationRow>[] = []
      const attentionEntries: Entry<OverviewAttentionRow>[] = []
      const archived = new Set((directory.archivedSessionIds ?? []).map(id => String(id)))
      const reservationGuard = ctx.get('workspaceWriteReservations')

      for (const workspace of selected) {
        const workspaceId = String(workspace.id)
        const tasks = await listTasks(ctx, workspace.id, signal)
        const openTasks = tasks
          .filter(task => OPEN_TASK_STATUSES.has(task.status))
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.taskId.localeCompare(right.taskId))
        const messages = await listMessages(ctx, workspace.id, signal)
        const facts = await resolveDeliveryFacts(ctx, workspaceMainDirectory(ctx, workspace), signal)
        workspaceEntries.push({
          key: workspaceId,
          item: {
            id: workspaceId,
            title: workspace.title,
            role: workspace.role,
            root: workspaceMainDirectory(ctx, workspace),
            sessionCount: workspace.sessionIds.length,
            openTaskCount: openTasks.length,
            deliveryFacts: facts,
          },
          fingerprint: '',
        })
        const taskOfSession = new Map<string, string>()
        for (const task of openTasks) {
          if (task.targetSessionId !== undefined && !taskOfSession.has(task.targetSessionId)) {
            taskOfSession.set(task.targetSessionId, task.taskId)
          }
        }
        for (const task of openTasks) {
          taskEntries.push({
            key: `${workspaceId}|${task.taskId}`,
            item: taskRow(workspaceId, task),
            fingerprint: '',
          })
          if (ATTENTION_TASK_STATUSES.has(task.status)) {
            const attention: OverviewAttentionRow = {
              kind: 'task',
              workspaceId,
              taskId: task.taskId,
              title: task.title,
              status: task.status as 'blocked' | 'waiting_review',
            }
            attentionEntries.push({ key: attentionKey(attention), item: attention, fingerprint: '' })
          }
        }
        for (const message of messages) {
          if (message.status !== 'failed' && message.status !== 'queued') continue
          const attention: OverviewAttentionRow = {
            kind: 'message',
            workspaceId,
            messageId: message.messageId,
            targetSessionId: message.targetSessionId,
            status: message.status,
            createdAt: message.createdAt,
            ...message.error === undefined ? {} : { error: message.error },
          }
          attentionEntries.push({ key: attentionKey(attention), item: attention, fingerprint: '' })
        }
        const sessionIds = workspace.sessionIds.filter(id => !archived.has(String(id))).map(id => String(id))
        const records = sessionIds.length === 0
          ? []
          : await ctx.sessionQuery.filterSessions([{ kind: 'id', values: workspace.sessionIds }], signal)
        const titles = await sessionTitles(ctx, sessionIds, signal)
        const queuedBySession = new Map<string, number>()
        for (const message of messages) {
          if (message.status !== 'queued') continue
          queuedBySession.set(message.targetSessionId, (queuedBySession.get(message.targetSessionId) ?? 0) + 1)
        }
        for (const record of records) {
          const sessionId = String(record.header.id)
          if (archived.has(sessionId)) continue
          const sessionFacts = await overviewFactsOf(ctx, sessionId, signal)
          const title = titles.get(sessionId)
          const taskId = taskOfSession.get(sessionId)
          let usage: { readonly tokens: number; readonly window: number; readonly percent: number } | undefined
          try {
            usage = sessionContextUsageOf(ctx, sessionId, undefined)
          } catch (error: unknown) {
            ctx.logger.debug(
              'workspace-tools: overview could not measure context of %s: %s',
              sessionId,
              error instanceof Error ? error.message : String(error),
            )
          }
          const row: OverviewSessionRow = {
            workspaceId,
            sessionId,
            ...title === undefined ? {} : { title },
            role: sessionFacts.role ?? workspace.role,
            status: sessionFacts.status,
            currentTurn: sessionFacts.currentTurn,
            ...sessionFacts.currentActivity === undefined ? {} : { currentActivity: sessionFacts.currentActivity },
            ...sessionFacts.latestProgress === undefined ? {} : { latestProgress: sessionFacts.latestProgress },
            ...sessionFacts.lastProgressAt === undefined ? {} : { latestProgressAt: sessionFacts.lastProgressAt },
            ...taskId === undefined ? {} : { taskId },
            pendingInbox: queuedBySession.get(sessionId) ?? 0,
            ...usage === undefined ? {} : { contextUsage: usage },
          }
          sessionEntries.push({
            key: `${workspaceId}|${sessionId}`,
            item: row,
            fingerprint: '',
          })
        }
        if (reservationGuard !== undefined) {
          try {
            const snapshot: ReservationSnapshot = await reservationGuard.inspect(workspaceId)
            const holder = snapshot.holder
            if (holder !== undefined) {
              if (snapshot.stale) {
                const attention = orphanedReservationRow(
                  workspaceId,
                  snapshot.root ?? workspaceMainDirectory(ctx, workspace),
                  holder,
                  snapshot.staleReason ?? 'stale',
                )
                attentionEntries.push({ key: attentionKey(attention), item: attention, fingerprint: '' })
              } else {
                const row: OverviewReservationRow = {
                  workspaceId,
                  scope: holder.root,
                  root: holder.root,
                  sessionId: holder.sessionId,
                  ...holder.sessionTitle === undefined ? {} : { sessionTitle: holder.sessionTitle },
                  ...holder.taskId === undefined ? {} : { taskId: holder.taskId },
                  ...holder.title === undefined ? {} : { title: holder.title },
                  acquiredAt: holder.acquiredAt,
                  generation: holder.generation,
                }
                reservationEntries.push({
                  key: `${workspaceId}|${row.root}`,
                  item: row,
                  fingerprint: '',
                })
              }
            }
            for (const conflict of snapshot.conflicts) {
              const attention = conflictAttentionRow(conflict)
              attentionEntries.push({ key: attentionKey(attention), item: attention, fingerprint: '' })
            }
          } catch (error: unknown) {
            const attention: OverviewAttentionRow = {
              kind: 'reservation',
              workspaceId,
              root: workspaceMainDirectory(ctx, workspace),
              sessionId: '',
              acquiredAt: '',
              generation: 0,
              reason: `record_unreadable: ${error instanceof Error ? error.message : String(error)}`,
            }
            attentionEntries.push({ key: attentionKey(attention), item: attention, fingerprint: '' })
          }
        }
      }
      const sorted = {
        workspaces: workspaceEntries.sort((left, right) => left.item.id.localeCompare(right.item.id)),
        sessions: sessionEntries.sort((left, right) => left.item.workspaceId.localeCompare(right.item.workspaceId)
          || left.item.sessionId.localeCompare(right.item.sessionId)),
        tasks: taskEntries.sort((left, right) => left.item.workspaceId.localeCompare(right.item.workspaceId)
          || right.item.updatedAt.localeCompare(left.item.updatedAt)
          || left.item.taskId.localeCompare(right.item.taskId)),
        reservations: reservationEntries.sort((left, right) => left.item.workspaceId.localeCompare(right.item.workspaceId)
          || left.item.root.localeCompare(right.item.root)
          || left.item.sessionId.localeCompare(right.item.sessionId)),
        attention: attentionEntries.sort((left, right) => left.item.workspaceId.localeCompare(right.item.workspaceId)
          || left.item.kind.localeCompare(right.item.kind)
          || left.key.localeCompare(right.key)),
      }
      const fingerprint = (entries: readonly Entry<unknown>[]): void => {
        for (const entry of entries) entry.fingerprint = digest(entry.item)
      }
      fingerprint(sorted.workspaces)
      fingerprint(sorted.sessions)
      fingerprint(sorted.tasks)
      fingerprint(sorted.reservations)
      fingerprint(sorted.attention)
      const fp = fingerprintsOf(sorted)
      const revision = digest({
        scope: scopeKey,
        entries: {
          workspaces: sorted.workspaces.map(entry => [entry.key, entry.fingerprint]),
          sessions: sorted.sessions.map(entry => [entry.key, entry.fingerprint]),
          tasks: sorted.tasks.map(entry => [entry.key, entry.fingerprint]),
          reservations: sorted.reservations.map(entry => [entry.key, entry.fingerprint]),
          attention: sorted.attention.map(entry => [entry.key, entry.fingerprint]),
        },
      })
      const previous = args.since === undefined ? undefined : parseSince(args.since)
      const reset = args.since !== undefined && (previous === undefined || previous.scope !== scopeKey)
      const changedSection = <Item>(entries: readonly Entry<Item>[], prev?: Record<string, string>): {
        readonly items: readonly Entry<Item>[]
        readonly removed: readonly string[]
      } => {
        if (previous === undefined || reset || prev === undefined) return { items: entries, removed: [] }
        return {
          items: entries.filter(entry => prev[entry.key] !== entry.fingerprint),
          removed: Object.keys(prev).filter(key => !entries.some(entry => entry.key === key)),
        }
      }
      const changed = {
        workspaces: changedSection(sorted.workspaces, previous?.fp.workspaces),
        sessions: changedSection(sorted.sessions, previous?.fp.sessions),
        tasks: changedSection(sorted.tasks, previous?.fp.tasks),
        reservations: changedSection(sorted.reservations, previous?.fp.reservations),
        attention: changedSection(sorted.attention, previous?.fp.attention),
      }
      const offsets = parseOffsets(args.cursor)
      const limit = pageSize(args.limit)
      const slice = <Item>(entries: readonly Entry<Item>[], offset: number, section: string): {
        readonly items: readonly Item[]
        readonly next: number
        readonly truncated: boolean
      } => {
        if (offset > entries.length) {
          throw new WorkspaceRecordError(
            `invalid cursor ${JSON.stringify(args.cursor ?? '')} for ${section}; pass the cursor a previous page returned`,
            'WORKSPACE_CURSOR_INVALID',
          )
        }
        const page = entries.slice(offset, offset + limit).map(entry => entry.item)
        const next = offset + page.length
        return { items: page, next, truncated: next < entries.length }
      }
      const w = slice(changed.workspaces.items, offsets.w, 'workspaces')
      const s = slice(changed.sessions.items, offsets.s, 'sessions')
      const t = slice(changed.tasks.items, offsets.t, 'tasks')
      const r = slice(changed.reservations.items, offsets.r, 'reservations')
      const a = slice(changed.attention.items, offsets.a, 'attention')
      const truncated = {
        workspaces: w.truncated,
        sessions: s.truncated,
        tasks: t.truncated,
        reservations: r.truncated,
        attention: a.truncated,
      }
      const totals = {
        workspaces: sorted.workspaces.length,
        sessions: sorted.sessions.length,
        tasks: sorted.tasks.length,
        reservations: sorted.reservations.length,
        attention: sorted.attention.length,
      }
      const nextCursor = w.truncated || s.truncated || t.truncated || r.truncated || a.truncated
        ? encodeOffsets({ w: w.next, s: s.next, t: t.next, r: r.next, a: a.next })
        : undefined
      const sinceToken = encodeSince({ v: 1, scope: scopeKey, fp })
      const since = args.since === undefined
        ? undefined
        : {
          applied: !reset,
          reset,
          changed: reset
            || changed.workspaces.items.length > 0
            || changed.sessions.items.length > 0
            || changed.tasks.items.length > 0
            || changed.reservations.items.length > 0
            || changed.attention.items.length > 0
            || changed.workspaces.removed.length > 0
            || changed.sessions.removed.length > 0
            || changed.tasks.removed.length > 0
            || changed.reservations.removed.length > 0
            || changed.attention.removed.length > 0,
          removed: {
            workspaces: [...changed.workspaces.removed],
            sessions: [...changed.sessions.removed],
            tasks: [...changed.tasks.removed],
            reservations: [...changed.reservations.removed],
            attention: [...changed.attention.removed],
          },
        }
      return {
        scope: {
          kind: scopeKind,
          workspaces: selected.map(workspace => String(workspace.id)),
        },
        workspaces: [...w.items],
        sessions: [...s.items],
        tasks: [...t.items],
        reservations: [...r.items],
        attention: [...a.items],
        totals,
        truncated,
        revision,
        sinceToken,
        ...nextCursor === undefined ? {} : { nextCursor },
        ...reset ? { reset: true } : {},
        ...since === undefined ? {} : { since },
      }
    },
  })
}

/**
 * Project one open task into the overview row.
 * @param workspaceId - workspace that owns the task.
 * @param task - task record.
 * @returns the overview task row.
 */
function taskRow(workspaceId: string, task: TaskRecord): OverviewTaskRow {
  const last = task.receipts.at(-1)
  return {
    workspaceId,
    taskId: task.taskId,
    title: task.title,
    status: task.status,
    ...task.targetSessionId === undefined ? {} : { targetSessionId: task.targetSessionId },
    ...task.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: task.dispatcherSessionId },
    updatedAt: task.updatedAt,
    ...last === undefined ? {} : {
      latestReceipt: {
        at: last.at,
        status: last.status,
        ...last.note === undefined ? {} : { note: last.note },
      },
    },
  }
}

/**
 * Render one overview value for the model.
 * @param value - overview result value.
 * @returns bounded text.
 */
interface OverviewRenderValue {
  readonly scope: { readonly kind: 'all' | 'workspace'; readonly workspaces: readonly string[] }
  readonly workspaces: readonly {
    readonly id: string
    readonly title: string
    readonly role: 'agent' | 'super'
    readonly root: string
    readonly sessionCount: number
    readonly openTaskCount: number
    readonly deliveryFacts: {
      readonly status: 'known' | 'unknown'
      readonly provider: string
      readonly branch: string
      readonly head: string
      readonly ahead: number | 'unknown'
      readonly behind: number | 'unknown'
      readonly dirty: number | 'unknown'
      readonly untracked: number | 'unknown'
      readonly reason?: string
    }
  }[]
  readonly sessions: readonly {
    readonly workspaceId: string
    readonly sessionId: string
    readonly title?: string
    readonly role?: string
    readonly status: 'running' | 'idle' | 'blocked' | 'done'
    readonly currentTurn: number
    readonly currentActivity?: string
    readonly latestProgress?: string
    readonly latestProgressAt?: string
    readonly taskId?: string
    readonly pendingInbox: number
    readonly contextUsage?: { readonly tokens: number; readonly window: number; readonly percent: number }
  }[]
  readonly tasks: readonly {
    readonly workspaceId: string
    readonly taskId: string
    readonly title: string
    readonly status: TaskStatus
    readonly targetSessionId?: string
    readonly dispatcherSessionId?: string
    readonly updatedAt: string
    readonly latestReceipt?: { readonly at: string; readonly status: TaskStatus; readonly note?: string }
  }[]
  readonly reservations: readonly {
    readonly workspaceId: string
    readonly scope: string
    readonly root: string
    readonly sessionId: string
    readonly sessionTitle?: string
    readonly taskId?: string
    readonly title?: string
    readonly acquiredAt: string
    readonly generation: number
  }[]
  readonly attention: readonly {
    readonly kind: 'task' | 'message' | 'reservation' | 'write-conflict'
    readonly workspaceId: string
    readonly taskId?: string
    readonly title?: string
    readonly status?: string
    readonly messageId?: string
    readonly targetSessionId?: string
    readonly createdAt?: string
    readonly error?: string
    readonly root?: string
    readonly sessionId?: string
    readonly acquiredAt?: string
    readonly generation?: number
    readonly reason?: string
    readonly at?: string
    readonly holderSessionId?: string
    readonly holderTaskId?: string
    readonly holderTitle?: string
    readonly holderAcquiredAt?: string
  }[]
  readonly totals: {
    readonly workspaces: number
    readonly sessions: number
    readonly tasks: number
    readonly reservations: number
    readonly attention: number
  }
  readonly truncated: {
    readonly workspaces: boolean
    readonly sessions: boolean
    readonly tasks: boolean
    readonly reservations: boolean
    readonly attention: boolean
  }
  readonly nextCursor?: string
  readonly reset?: boolean
  readonly since?: { readonly applied: boolean; readonly reset: boolean; readonly changed: boolean }
}

function renderOverview(value: OverviewRenderValue): string {
  const lines: string[] = [
    `workspace_overview (${value.scope.kind}; ${String(value.totals.workspaces)} workspaces, `
    + `${String(value.totals.sessions)} sessions, ${String(value.totals.tasks)} open tasks, `
    + `${String(value.totals.reservations)} write reservations, ${String(value.totals.attention)} attention)`,
  ]
  if (value.since !== undefined) {
    lines.push(value.since.reset
      ? 'Since: full snapshot with reset=true (previous cursor could not be compared reliably)'
      : `Since: ${value.since.changed ? 'changed items only' : 'no changes'}`)
  } else if (value.reset === true) {
    lines.push('Reset: full snapshot')
  }
  if (value.workspaces.length > 0) {
    lines.push('Workspaces:')
    for (const workspace of value.workspaces) {
      const facts = workspace.deliveryFacts
      lines.push(
        `- ${workspace.id} · ${workspace.title} · ${workspace.role} · root ${workspace.root} · `
        + `${String(workspace.sessionCount)} sessions · ${String(workspace.openTaskCount)} open tasks · `
        + `delivery[${facts.status}/${facts.provider}] branch=${String(facts.branch)} head=${String(facts.head)} `
        + `ahead=${String(facts.ahead)} behind=${String(facts.behind)} dirty=${String(facts.dirty)} untracked=${String(facts.untracked)}`
        + (facts.reason === undefined ? '' : ` (${oneLine(facts.reason, 120)})`),
      )
    }
  }
  if (value.sessions.length > 0) {
    lines.push('Sessions:')
    for (const session of value.sessions) {
      lines.push(
        `- ${session.workspaceId}/${session.sessionId}`
        + (session.title === undefined ? '' : ` · ${session.title}`)
        + ` · ${session.status} · turn ${String(session.currentTurn)}`
        + (session.role === undefined ? '' : ` · ${session.role}`)
        + (session.taskId === undefined ? '' : ` · task ${session.taskId}`)
        + ` · inbox ${String(session.pendingInbox)}`
        + (session.contextUsage === undefined ? '' : ` · ctx ${String(session.contextUsage.percent)}%`)
        + (session.currentActivity === undefined ? '' : ` · ${session.currentActivity}`)
        + (session.latestProgress === undefined ? '' : ` · latest ${session.latestProgress}`)
        + (session.latestProgressAt === undefined ? '' : ` (${session.latestProgressAt})`),
      )
    }
  }
  if (value.tasks.length > 0) {
    lines.push('Open tasks:')
    for (const task of value.tasks) {
      lines.push(
        `- ${task.workspaceId}/${task.taskId} · ${task.title} · ${task.status}`
        + (task.targetSessionId === undefined ? '' : ` · target ${task.targetSessionId}`)
        + (task.dispatcherSessionId === undefined ? '' : ` · dispatcher ${task.dispatcherSessionId}`)
        + ` · updated ${task.updatedAt}`
        + (task.latestReceipt === undefined
          ? ''
          : ` · receipt ${task.latestReceipt.at} ${task.latestReceipt.status}${task.latestReceipt.note === undefined ? '' : ` (${oneLine(task.latestReceipt.note, 100)})`}`),
      )
    }
  }
  if (value.reservations.length > 0) {
    lines.push('Write reservations:')
    for (const reservation of value.reservations) {
      lines.push(
        `- ${reservation.workspaceId} · scope ${reservation.scope} · session ${reservation.sessionId}`
        + (reservation.taskId === undefined ? '' : ` · task ${reservation.taskId}`)
        + (reservation.title === undefined ? '' : ` · ${reservation.title}`)
        + ` · acquired ${reservation.acquiredAt} · generation ${String(reservation.generation)}`,
      )
    }
  }
  if (value.attention.length > 0) {
    lines.push('Attention:')
    for (const item of value.attention) {
      switch (item.kind) {
        case 'task':
          lines.push(`- [task] ${item.workspaceId}/${item.taskId} · ${item.title} · ${item.status}`)
          break
        case 'message':
          lines.push(`- [message] ${item.workspaceId}/${item.messageId} → ${item.targetSessionId} · ${item.status}`
            + (item.error === undefined ? '' : ` · ${oneLine(item.error, 100)}`))
          break
        case 'reservation':
          lines.push(`- [reservation] ${item.workspaceId} · root ${item.root} · session ${item.sessionId}`
            + (item.taskId === undefined ? '' : ` · task ${item.taskId}`)
            + ` · ${item.reason} · acquired ${item.acquiredAt}`)
          break
        case 'write-conflict':
          lines.push(`- [write-conflict] ${item.workspaceId} · ${item.at} · requester ${item.sessionId ?? '(unknown)'}`
            + ` ← holder ${item.holderSessionId ?? '(unknown)'}`
            + (item.holderTaskId === undefined ? '' : ` · task ${item.holderTaskId}`)
            + (item.holderAcquiredAt === undefined ? '' : ` · acquired ${item.holderAcquiredAt}`))
          break
      }
    }
  }
  if (value.nextCursor !== undefined) lines.push(`(more: pass cursor ${value.nextCursor})`)
  if (value.truncated.workspaces || value.truncated.sessions || value.truncated.tasks
    || value.truncated.reservations || value.truncated.attention) {
    lines.push(`(truncated: ${Object.entries(value.truncated).filter(([, truncated]) => truncated).map(([name]) => name).join(', ')})`)
  }
  return lines.join('\n')
}
