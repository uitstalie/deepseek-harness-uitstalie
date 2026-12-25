/**
 * `workspace_tasks`: dispatch tasks and their receipts.
 *
 * A task belongs to exactly one workspace. `create` records the brief directly
 * (`goal`, `acceptance`, `boundaries`, `outputForm`) and the state machine
 * accepts `done` only through a receipt citing the state-card version or the
 * task record it worked from.
 * @module @deepseek-ai/dsh-workspace-tools/tasks
 */

import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ObjectValueSchemaSpec } from '@deepseek-ai/dsh-tools'
import type { Workspace, WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { WorkspaceRecordError, WorkspaceTaskError } from './errors.ts'
import { artifactRecordSchema, artifactView } from './artifacts.ts'
import type { ArtifactView } from './artifacts.ts'
import { pageOf } from './paging.ts'
import type { Page } from './paging.ts'
import type {
  ArtifactRecord,
  TaskRecord,
  TaskStatus,
  TaskType,
} from './records.ts'
import { TASK_STATUSES, TASK_TYPES } from './records.ts'
import { resolveWorkspace } from './scope.ts'
import { archivedDecisions, residentDecisions } from './decision-residency.ts'
import { recordDecisionFrom } from './ledger.ts'
import type { DecisionView } from './decision-residency.ts'
import { artifactVersion, listTasks, readArtifact, readTask, writeTask } from './store.ts'
import { isStateStale, readCaseVersion, writeCaseState } from './state.ts'
import { oneLine, requireCallerSession } from './tooling.ts'
import type {} from './reservation.ts'

/** One reported outcome as the tool returns it. */
export interface TaskReceiptView {
  /** Stable receipt id inside the task. */
  readonly receiptId: string
  /** ISO-8601 instant the executor appended the receipt. */
  readonly at: string
  /** Reported or effective state. */
  readonly status: TaskStatus
  /** Optional one-line note. */
  readonly note?: string
  /** Idempotency key of the receipt call. */
  readonly requestId?: string
  /** State-card version the executor reported it worked from. */
  readonly stateVersion?: { readonly version: number; readonly hash: string }
  /** Task-record `updatedAt` a task without a state card reported it worked from. */
  readonly taskUpdatedAt?: string
  /** Whether that version or task record no longer matched the stored one. */
  readonly stale?: boolean
}

/** One dispatch task as the `get` action returns it. */
export interface TaskView {
  /** Stable task id. */
  readonly taskId: string
  /** Workspace that owns the task. */
  readonly workspaceId: string
  /** Short human title. */
  readonly title: string
  /** What the task must achieve. */
  readonly goal: string
  /** Checkable acceptance points of the task brief. */
  readonly acceptance: string[]
  /** Boundaries the executor must respect. */
  readonly boundaries: string[]
  /** Expected deliverable items. */
  readonly outputForm?: string[]
  /** Current state. */
  readonly status: TaskStatus
  /** Assignee identity, when recorded. */
  readonly assignee?: string
  /** Session expected to execute the task. */
  readonly targetSessionId?: string
  /** Session that started the task; a task-bound cross-workspace return targets it. */
  readonly dispatcherSessionId?: string
  /** Six-category task type. */
  readonly taskType?: TaskType
  /** ISO-8601 creation instant. */
  readonly createdAt: string
  /** ISO-8601 instant of the last mutation. */
  readonly updatedAt: string
  /** Idempotency key of the create call. */
  readonly requestId: string
  /** One-line note recorded by the last update. */
  readonly note?: string
  /** Appended receipts in report order. */
  readonly receipts: TaskReceiptView[]
  /** Artifact ids published for this task. */
  readonly artifactIds: string[]
  /** Decision ids the dispatcher linked to this task. */
  readonly decisions?: string[]
  /** Latest state-card version written for this task. */
  readonly stateVersion?: { readonly version: number; readonly hash: string }
  /** Whether the latest state write detected a stale reference. */
  readonly stateStale?: boolean
}

/** One task summary as the list action returns it. */
export interface TaskSummary {
  /** Stable task id. */
  readonly taskId: string
  /** Short human title. */
  readonly title: string
  /** Current state. */
  readonly status: TaskStatus
  /** Assignee identity, when recorded. */
  readonly assignee?: string
  /** Session expected to execute the task. */
  readonly targetSessionId?: string
  /** Session that started the task. */
  readonly dispatcherSessionId?: string
  /** ISO-8601 instant of the last mutation. */
  readonly updatedAt: string
  /** Instant of the newest receipt. */
  readonly latestReceiptAt?: string
}

/** One `workspace_tasks` result value. */
export interface WorkspaceTasksValue {
  /** Workspace the result belongs to. */
  readonly workspace: string
  /** Paged task summaries. */
  readonly items?: TaskSummary[]
  /** Full task returned by `get`. */
  readonly task?: TaskView
  /** Task id returned by `create`, `update`, or `receipt`. */
  readonly taskId?: string
  /** Task state after the call. */
  readonly status?: TaskStatus
  /** Session that started the task, when one was recorded. */
  readonly dispatcherSessionId?: string
  /** ISO-8601 creation instant returned by `create`. */
  readonly createdAt?: string
  /** Receipt appended by `receipt`. */
  readonly receipt?: TaskReceiptView
  /** State-card version the task records after the call, including one this receipt minted. */
  readonly stateVersion?: { readonly version: number; readonly hash: string }
  /** Whether an idempotent retry replayed an earlier result. */
  readonly replayed?: boolean
  /** Target session title, when the task names one. */
  readonly targetSession?: { readonly sessionId: string; readonly title?: string }
  /** Artifact references recorded for the task. */
  readonly artifacts?: ArtifactView[]
  /** Cursor of the next page. */
  readonly nextCursor?: string
  /** Resident ledger rows returned by `decisions` with no query. */
  readonly resident?: DecisionView[]
  /** Archived ledger rows a `decisions` query matched. */
  readonly matches?: DecisionView[]
  /** Ids of closed decisions the resident set left out. */
  readonly archived?: string[]
  /** Ids whose pointer the read withheld because the decision aged out. */
  readonly pointerExpired?: string[]
  /** Residency bounds the read applied. */
  readonly policy?: { readonly residentClosedRows: number; readonly pointerTtlDays: number }
}

/**
 * Build `workspace_tasks`.
 * @param ctx - context carrying the store, session-query, and registry.
 * @returns the tool definition.
 */
export function workspaceTasksTool(ctx: Context): ToolDefinition {
  return defineTool({
    lease: 'exempt',
    name: 'workspace_tasks',
    description:
      'Create, read, and update dispatch tasks and their receipts. `create` needs only `workspace` and `goal`; '
      + '`acceptance`, `boundaries`, `taskType`, and `requestId` are optional — `taskType` defaults to `other`, an '
      + 'omitted `requestId` is generated (so omit it to create a new task per call, supply it to make a retry '
      + 'idempotent). The task brief is recorded directly. `update` moves the task to `in_progress`, '
      + '`waiting_review`, `blocked`, or `cancelled`, never to `done`; `receipt` appends the executor\'s report '
      + 'and is the only path to `done`. `create` also writes the '
      + 'task\'s state card; a `done` receipt cites its `stateVersion` (`workspace_context` reads it), marked '
      + '`stale` when the card moved on without blocking. A pre-card task cites `task.updatedAt` as `taskUpdatedAt` '
      + 'instead and mints version 1. '
      + 'Reads are open to every agent. Mutations are open to an '
      + 'agent in the task\'s workspace; a cross-workspace mutation requires the '
      + 'super agent. `create` records the calling session as `dispatcherSessionId`, and a task-bound '
      + 'cross-workspace return from the target session to that dispatcher is the only cross-workspace message a '
      + 'task authorizes.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['list', 'get', 'create', 'update', 'receipt', 'decisions'],
        description: '`list` returns summaries; `get` returns one task; `decisions` reads the workspace ledger; `create`, `update`, and `receipt` mutate.',
      },
      workspace: {
        type: 'string',
        description: 'Registered workspace id. `create` requires it; reads default to the caller\'s workspace.',
      },
      taskId: {
        type: 'string',
        description: 'Task to read or mutate; required by `get`, `update`, and `receipt`.',
      },
      status: {
        type: 'string',
        enum: [...TASK_STATUSES],
        description: 'Only list tasks in this state, or the state `update`/`receipt` moves the task to.',
      },
      assignee: {
        type: 'string',
        description: 'Only list tasks assigned to this identity, or the assignee `update` records.',
      },
      query: {
        type: 'string',
        description: '`decisions` only: a decision id or a term; omit to read the resident set.',
      },
      dispatcherSessionId: {
        type: 'string',
        description: '`decisions` only: keep the rows that Session decided. Combine with `turn` to read one turn of it, or omit both to read every row it decided.',
      },
      turn: {
        type: 'integer',
        description: '`decisions` only: keep the rows belonging to this turn of `dispatcherSessionId`.',
      },
      kind: {
        type: 'string',
        enum: ['dispatch', 'judgment'],
        description: '`decisions` only: keep the dispatch rows or the judgment rows.',
      },
      title: {
        type: 'string',
        description: 'Short task title; defaults to the goal\'s first line.',
      },
      goal: {
        type: 'string',
        description: 'What the task must achieve; required by `create`.',
      },
      acceptance: {
        type: 'array',
        items: { type: 'string' },
        description: 'Checkable acceptance points; optional, defaults to none.',
      },
      boundaries: {
        type: 'array',
        items: { type: 'string' },
        description: 'Boundaries the executor must respect; optional, defaults to none.',
      },
      outputForm: {
        type: 'array',
        items: { type: 'string' },
        description: 'Expected deliverable items of the task brief.',
      },
      taskType: {
        type: 'string',
        enum: [...TASK_TYPES],
        description: 'Six-category task type; optional, defaults to `other`.',
      },
      targetSessionId: {
        type: 'string',
        description: 'Session expected to execute the task; optional on `create`.',
      },
      note: {
        type: 'string',
        description: 'Optional one-line note.',
      },
      stateVersion: {
        type: 'object',
        additionalProperties: false,
        description: '`receipt`: the state-card version the executor worked from. The receipt records it and marks '
          + 'itself `stale` when the card has moved on; the marker never blocks the receipt.',
        properties: {
          version: { type: 'integer', required: true },
          hash: { type: 'string', required: true },
        },
      },
      taskUpdatedAt: {
        type: 'string',
        description: '`receipt`: a task without a state card\'s `task.updatedAt`; required on `done` for such a task.',
      },
      requestId: {
        type: 'string',
        description: 'Idempotency key; optional for `create`, `update`, and `receipt` (a generated one makes each call a new operation). A repeated key returns the first result.',
      },
      cursor: {
        type: 'string',
        description: 'Cursor a previous page returned; omit for the first page.',
      },
      limit: {
        type: 'integer',
        description: 'Page size, 1 to 100; defaults to 20. `decisions` uses it as the archive match limit.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          workspace: { type: 'string', required: true },
          items: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                taskId: { type: 'string', required: true },
                title: { type: 'string', required: true },
                status: { type: 'string', required: true, enum: [...TASK_STATUSES] },
                assignee: { type: 'string' },
                targetSessionId: { type: 'string' },
                dispatcherSessionId: { type: 'string' },
                updatedAt: { type: 'string', required: true },
                latestReceiptAt: { type: 'string' },
              },
            },
          },
          task: {
            type: 'object',
            additionalProperties: false,
            properties: {
              taskId: { type: 'string', required: true },
              workspaceId: { type: 'string', required: true },
              title: { type: 'string', required: true },
              goal: { type: 'string', required: true },
              acceptance: { type: 'array', required: true, items: { type: 'string' } },
              boundaries: { type: 'array', required: true, items: { type: 'string' } },
              outputForm: { type: 'array', items: { type: 'string' } },
              status: { type: 'string', required: true, enum: [...TASK_STATUSES] },
              assignee: { type: 'string' },
              targetSessionId: { type: 'string' },
              dispatcherSessionId: { type: 'string' },
              taskType: { type: 'string', enum: [...TASK_TYPES] },
              createdAt: { type: 'string', required: true },
              updatedAt: { type: 'string', required: true },
              requestId: { type: 'string', required: true },
              note: { type: 'string' },
              receipts: { type: 'array', required: true, items: receiptSchema },
              artifactIds: { type: 'array', required: true, items: { type: 'string' } },
              decisions: { type: 'array', items: { type: 'string' } },
              stateVersion: stateVersionSchema,
              stateStale: { type: 'boolean' },
            },
          },
          taskId: { type: 'string' },
          status: { type: 'string', enum: [...TASK_STATUSES] },
          dispatcherSessionId: { type: 'string' },
          createdAt: { type: 'string' },
          receipt: receiptSchema,
          stateVersion: stateVersionSchema,
          replayed: { type: 'boolean' },
          targetSession: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sessionId: { type: 'string', required: true },
              title: { type: 'string' },
            },
          },
          artifacts: {
            type: 'array',
            items: artifactRecordSchema,
          },
          resident: { type: 'array', items: decisionViewSchema },
          matches: { type: 'array', items: decisionViewSchema },
          archived: { type: 'array', items: { type: 'string' } },
          pointerExpired: { type: 'array', items: { type: 'string' } },
          policy: {
            type: 'object',
            additionalProperties: false,
            properties: {
              residentClosedRows: { type: 'integer', required: true },
              pointerTtlDays: { type: 'integer', required: true },
            },
          },
          nextCursor: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderTasks(value) }],
    },
    async execute(args, exec) {
      const retired = ['intentId', 'intentVersion', 'coverage', 'nonCoverage', 'alignment']
        .filter(field => Object.hasOwn(args, field))
      if (retired.length > 0) {
        throw new ToolArgsError([
          `workspace_tasks does not accept retired intent-card field${retired.length > 1 ? 's' : ''}: ${retired.join(', ')}. `
          + 'Record the task brief in goal, acceptance, boundaries, and outputForm instead.',
        ])
      }
      const session = requireCallerSession(exec.agent?.session, 'workspace_tasks')
      const scope = await resolveWorkspace(ctx, session, `tasks.${args.action}`, args.workspace)
      switch (args.action) {
        case 'get': {
          const taskId = args.taskId
          if (taskId === undefined) throw new WorkspaceRecordError('workspace_tasks with action "get" requires taskId', 'WORKSPACE_RECORD_NOT_FOUND')
          return await readOneTask(ctx, scope.workspace, taskId, exec.signal)
        }
        case 'list': {
          const page = await listWorkspaceTasks(ctx, scope.workspace, args, exec.signal)
          return {
            workspace: String(scope.workspace.id),
            items: page.items,
            ...page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor },
          }
        }
        case 'decisions':
          return await readDecisions(ctx, scope.workspace, args, exec.signal)
        case 'create':
          return await createTask(ctx, scope.workspace, args, exec.agent, scope.crossWorkspace, exec.signal)
        case 'update':
          return await updateTask(ctx, scope.workspace, args, exec.agent, scope.crossWorkspace, exec.signal)
        case 'receipt':
          return await appendReceipt(ctx, scope.workspace, args, exec.agent, scope.crossWorkspace, exec.signal)
        default:
          throw new WorkspaceRecordError(`unknown workspace_tasks action ${JSON.stringify(String(args.action))}`, 'WORKSPACE_RECORD_NOT_FOUND')
      }
    },
  })
}

/** Output schema of one decision row as a ledger read returns it. */
const decisionViewSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
    at: { type: 'string', required: true },
    request: { type: 'string', required: true },
    judgment: { type: 'string', required: true },
    target: { type: 'string', required: true },
    taskId: { type: 'string' },
    result: { type: 'string', required: true },
    kind: { type: 'string', enum: ['dispatch', 'judgment'] },
    conclusion: { type: 'string' },
    reason: { type: 'string' },
    closedAt: { type: 'string' },
    dispatcherSessionId: { type: 'string' },
    dispatcherTurn: { type: 'integer' },
    pointerExpired: { type: 'boolean' },
    pointer: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sessionId: { type: 'string', required: true },
        seqFrom: { type: 'integer' },
        seqTo: { type: 'integer' },
        taskId: { type: 'string' },
      },
    },
  },
} as const satisfies ObjectValueSchemaSpec

/** Output schema of one receipt. */
/** Output schema of one state-card version. */
const stateVersionSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    version: { type: 'integer', required: true },
    hash: { type: 'string', required: true },
  },
} as const satisfies ObjectValueSchemaSpec

const receiptSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    receiptId: { type: 'string', required: true },
    at: { type: 'string', required: true },
    status: { type: 'string', required: true, enum: [...TASK_STATUSES] },
    note: { type: 'string' },
    requestId: { type: 'string' },
    stateVersion: stateVersionSchema,
    taskUpdatedAt: { type: 'string' },
    stale: { type: 'boolean' },
  },
} as const satisfies ObjectValueSchemaSpec

/** Create fields shared by the tool input and the programmatic dispatch input. */
interface CreateTaskFields {
  /** What the task must achieve; required by `create` but optional here for idempotent replays. */
  readonly goal?: string
  /** Short task title; defaults to the goal's first line. */
  readonly title?: string
  /** Checkable acceptance points; optional, defaults to none. */
  readonly acceptance?: readonly string[]
  /** Boundaries the executor must respect; optional, defaults to none. */
  readonly boundaries?: readonly string[]
  /** Expected deliverable items of the task brief. */
  readonly outputForm?: readonly string[]
  /** Six-category task type; optional, defaults to `other`. */
  readonly taskType?: TaskType
  /** Session expected to execute the task. */
  readonly targetSessionId?: string
  /** One-line note. */
  readonly note?: string
  /** Idempotency key; optional. Omit to create a new task, supply it to make a retry idempotent. */
  readonly requestId?: string
}

/** Caller-supplied create arguments after schema validation. */
interface CreateTaskInput extends CreateTaskFields {
  readonly workspace?: string
  readonly taskId?: string
}

/**
 * One dispatch task to create from its brief.
 *
 * This is the programmatic half of `workspace_tasks.create`: the tool supplies
 * the same fields, and a trusted in-process caller creates the task through the
 * service instead of re-implementing the brief and idempotency rules.
 */
export interface DispatchTaskInput extends CreateTaskFields {
  /** Workspace that owns the task. */
  readonly workspaceId: string
}

/** Identity of the task one dispatch create call produced. */
export interface DispatchTaskIdentity {
  /** Workspace that owns the task. */
  readonly workspace: string
  /** Stable task id. */
  readonly taskId: string
  /** Task state after the call. */
  readonly status: TaskStatus
  /** ISO-8601 creation instant, absent on a replay. */
  readonly createdAt?: string
  /** Whether an idempotent retry replayed an earlier result. */
  readonly replayed?: boolean
}

/** Caller-supplied update arguments after schema validation. */
interface UpdateTaskInput {
  readonly taskId?: string
  readonly status?: TaskStatus
  readonly assignee?: string
  readonly note?: string
  readonly requestId?: string
}

/** Caller-supplied receipt arguments after schema validation. */
interface ReceiptInput {
  readonly taskId?: string
  readonly status?: TaskStatus
  readonly note?: string
  readonly stateVersion?: { readonly version: number; readonly hash: string }
  /** Task-record `updatedAt` a task without a state card cites instead of a state-card version. */
  readonly taskUpdatedAt?: string
  readonly requestId?: string
}

/**
 * Create one task from its brief.
 * @param ctx - context carrying the store and registry.
 * @param workspace - workspace that owns the task.
 * @param args - create arguments.
 * @param agent - calling agent, when the call has one.
 * @param signal - cancellation for the store reads and writes.
 * @returns the created or replayed task identity.
 */
async function createTask(
  ctx: Context,
  workspace: Workspace,
  args: CreateTaskInput,
  agent: Agent | undefined,
  crossWorkspace: boolean,
  signal: AbortSignal | undefined,
): Promise<WorkspaceTasksValue> {
  return await createDispatchTask(ctx, {
    workspaceId: String(workspace.id),
    ...args.goal === undefined ? {} : { goal: args.goal },
    ...args.title === undefined ? {} : { title: args.title },
    ...args.acceptance === undefined ? {} : { acceptance: args.acceptance },
    ...args.boundaries === undefined ? {} : { boundaries: args.boundaries },
    ...args.outputForm === undefined ? {} : { outputForm: args.outputForm },
    ...args.taskType === undefined ? {} : { taskType: args.taskType },
    ...args.targetSessionId === undefined ? {} : { targetSessionId: args.targetSessionId },
    ...args.note === undefined ? {} : { note: args.note },
    ...args.requestId === undefined ? {} : { requestId: args.requestId },
  }, {
    authorized: !crossWorkspace || agent?.role === 'super',
    workspaceNamed: args.workspace !== undefined,
    ...agent?.session === undefined ? {} : { session: agent.session },
    ...signal === undefined ? {} : { signal },
  })
}

/**
 * Create one dispatch task through the same brief and idempotency rules the
 * `workspace_tasks.create` tool applies.
 *
 * Authorization is a parameter rather than an Agent verdict: the tool computes
 * it from the caller's workspace and role, and a trusted in-process caller
 * passes `authorized: true`.
 * @param ctx - context carrying the store and registry.
 * @param input - complete create input; missing required fields refuse with `ToolArgsError`.
 * @param options - the authorization verdict, whether the caller named a workspace, the calling Session, and cancellation.
 * @returns the created or replayed task identity.
 * @throws WorkspaceTaskError `WORKSPACE_TASK_FORBIDDEN` when the caller may not write the task.
 * @throws ToolArgsError when a required field is missing.
 */
export async function createDispatchTask(
  ctx: Context,
  input: DispatchTaskInput,
  options: {
    readonly authorized: boolean
    readonly workspaceNamed?: boolean
    readonly session?: Session
    readonly signal?: AbortSignal
  },
): Promise<DispatchTaskIdentity> {
  if (!options.authorized) {
    throw new WorkspaceTaskError(
      'workspace_tasks.create requires an agent in the task\'s workspace; a cross-workspace create requires the super agent',
      'WORKSPACE_TASK_FORBIDDEN',
    )
  }
  const missing = [
    options.workspaceNamed === false || input.workspaceId === '' ? 'workspace' : undefined,
    input.goal === undefined ? 'goal' : undefined,
  ].filter((field): field is string => field !== undefined)
  if (missing.length > 0) {
    throw new ToolArgsError([`workspace_tasks.create requires ${missing.join(', ')}`])
  }
  const workspaceId = input.workspaceId
  const requestId = input.requestId?.trim() || randomUUID()
  const taskId = taskIdFor(workspaceId, requestId)
  const existing = await readTask(ctx, workspaceId, taskId, options.signal)
  if (existing !== undefined) {
    return {
      workspace: workspaceId,
      taskId: existing.task.taskId,
      status: existing.task.status,
      createdAt: existing.task.createdAt,
      replayed: true,
    }
  }
  const acceptance = [...input.acceptance ?? []]
  const boundaries = [...input.boundaries ?? []]
  const outputForm = [...input.outputForm ?? []]
  // A create that names the Session expected to execute the task hands work to
  // that Session, so it records a decision row before the task exists; a create
  // without a target Session plans work nobody holds yet and dispatches nothing.
  // The row is written first, so a task that fails to persist cannot leave a
  // decision that points at nothing.
  const decisionSignal = options.signal === undefined ? {} : { signal: options.signal }
  const decision = input.targetSessionId === undefined || options.session === undefined
    ? undefined
    : await recordDecisionFrom(ctx, workspaceId, options.session, {
      request: input.goal as string,
      targetSessionId: input.targetSessionId,
      taskId,
    }, decisionSignal)
  const decisions = decision === undefined ? [] : [decision.id]
  const now = new Date().toISOString()
  const task: TaskRecord = {
    taskId,
    workspaceId,
    title: input.title ?? oneLine(input.goal as string, 120),
    goal: input.goal as string,
    acceptance,
    boundaries,
    ...outputForm.length === 0 ? {} : { outputForm },
    status: 'pending',
    ...input.targetSessionId === undefined ? {} : { targetSessionId: input.targetSessionId },
    ...options.session === undefined ? {} : { dispatcherSessionId: String(options.session.id) },
    taskType: input.taskType ?? 'other',
    createdAt: now,
    updatedAt: now,
    requestId,
    ...input.note === undefined ? {} : { note: input.note },
    ...decisions.length === 0 ? {} : { decisions },
    receipts: [],
    artifactIds: [],
  }
  const written = await writeTask(ctx, workspaceId, task, options.session === undefined ? {} : { session: options.session })
  // 记录先落盘，状态卡随后写：状态卡写失败时留下可读任务，收工改引任务记录本身。
  const stateVersion = await writeCaseState(ctx, workspaceId, {
    taskId,
    request: task.goal,
    judgment: 'pending',
    target: task.targetSessionId ?? 'new',
    status: task.status,
    next: '-',
    decisions,
    updatedAt: now,
  }, {
    ...options.session === undefined ? {} : { session: options.session },
    ...options.signal === undefined ? {} : { signal: options.signal },
  })
  await writeTask(ctx, workspaceId, { ...task, stateVersion }, {
    ...written.version === undefined ? {} : { expected: written.version },
    ...options.session === undefined ? {} : { session: options.session },
  })
  return {
    workspace: workspaceId,
    taskId,
    status: 'pending',
    createdAt: now,
  }
}

/**
 * Cancel a dispatch task whose Session never started, leaving a terminal task
 * untouched. This keeps a refused dispatch from leaving a misleading `pending`
 * record: only `pending` moves to `cancelled`.
 * @param ctx - context carrying the store.
 * @param input - the workspace, task, and reason recorded on the task.
 * @param signal - cancellation for the store reads and writes.
 * @returns whether the task moved to `cancelled`.
 */
export async function cancelDispatchTask(
  ctx: Context,
  input: { readonly workspaceId: string; readonly taskId: string; readonly reason: string },
  signal?: AbortSignal,
  session?: Session,
): Promise<boolean> {
  const stored = await readTask(ctx, input.workspaceId, input.taskId, signal)
  if (stored === undefined || stored.task.status !== 'pending') return false
  const task: TaskRecord = {
    ...stored.task,
    status: 'cancelled',
    updatedAt: new Date().toISOString(),
    note: oneLine(`dispatch did not start: ${input.reason}`, 240),
  }
  await writeTask(ctx, input.workspaceId, task, {
    ...stored.version === undefined ? {} : { expected: stored.version },
    ...session === undefined ? {} : { session },
  })
  await releaseTaskReservation(ctx, input.workspaceId, input.taskId, 'task cancelled')
  return true
}

/**
 * Release a task-bound write reservation when the task reaches a terminal state.
 * @param ctx - context carrying the reservation guard and logger.
 * @param workspaceId - workspace that owns the task.
 * @param taskId - task that ended.
 * @param reason - audit label.
 */
async function releaseTaskReservation(
  ctx: Context,
  workspaceId: WorkspaceId | string,
  taskId: string,
  reason: string,
): Promise<void> {
  const guard = ctx.get('workspaceWriteReservations')
  if (guard === undefined) return
  try {
    await guard.releaseForTask(String(workspaceId), taskId, reason)
  } catch (error: unknown) {
    ctx.logger.warn(
      'workspace-tools: releasing the write reservation for task %s failed: %s',
      taskId,
      error instanceof Error ? error.message : String(error),
    )
  }
}

/**
 * Move one task's state, or record its assignee and note.
 * @param ctx - context carrying the store.
 * @param workspace - workspace that owns the task.
 * @param args - update arguments.
 * @param agent - calling agent, when the call has one.
 * @param signal - cancellation for the store reads and writes.
 * @returns the task id and its state after the call.
 */
/** Write one mutated task, pinning the version read before the change and attributing the writer's Session. */
async function writeUpdatedTask(
  ctx: Context,
  workspace: Workspace,
  next: TaskRecord,
  stored: { readonly version?: string },
  agent: Agent | undefined,
): Promise<void> {
  await writeTask(ctx, workspace.id, next, {
    ...stored.version === undefined ? {} : { expected: stored.version },
    ...agent?.session === undefined ? {} : { session: agent.session },
  })
}

async function updateTask(
  ctx: Context,
  workspace: Workspace,
  args: UpdateTaskInput,
  agent: Agent | undefined,
  crossWorkspace: boolean,
  signal: AbortSignal | undefined,
): Promise<WorkspaceTasksValue> {
  const taskId = requireTaskId(args.taskId, 'update')
  const stored = await readTask(ctx, workspace.id, taskId, signal)
  if (stored === undefined) {
    throw new WorkspaceRecordError(
      `workspace ${String(workspace.id)} holds no task ${JSON.stringify(taskId)}`,
      'WORKSPACE_RECORD_NOT_FOUND',
    )
  }
  requireTaskMutator(agent, 'update', crossWorkspace)
  if (args.status === undefined && args.assignee === undefined && args.note === undefined) {
    throw new WorkspaceTaskError('workspace_tasks.update requires status, assignee, or note', 'WORKSPACE_TASK_TRANSITION')
  }
  if (args.requestId !== undefined && args.requestId === stored.task.lastRequestId) {
    return {
      workspace: String(workspace.id),
      taskId,
      status: stored.task.status,
      ...stored.task.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: stored.task.dispatcherSessionId },
      replayed: true,
    }
  }
  if (args.status !== undefined) {
    // uitstalie-deepseek-flash, 2026/12/06, P36, 收工只有一条路径：done 由 receipt 追加，update 不再能置 done
    if (args.status === 'done') {
      throw new WorkspaceTaskError(
        'update cannot move a task to done; append a receipt with status done instead '
        + '(a task with no state card cites taskUpdatedAt there)',
        'WORKSPACE_TASK_TRANSITION',
      )
    }
    assertTransition(stored.task.status, args.status)
  }
  const next: TaskRecord = {
    ...stored.task,
    ...args.status === undefined ? {} : { status: args.status },
    ...args.assignee === undefined ? {} : { assignee: args.assignee },
    ...args.note === undefined ? {} : { note: args.note },
    updatedAt: new Date().toISOString(),
    ...args.requestId === undefined ? {} : { lastRequestId: args.requestId },
  }
  await writeUpdatedTask(ctx, workspace, next, stored, agent)
  if (next.status === 'done' || next.status === 'cancelled') {
    await releaseTaskReservation(ctx, workspace.id, taskId, `task ${next.status}`)
  }
  return {
    workspace: String(workspace.id),
    taskId,
    status: next.status,
    ...next.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: next.dispatcherSessionId },
  }
}

/**
 * Append one receipt and apply the state machine.
 * @param ctx - context carrying the store.
 * @param workspace - workspace that owns the task.
 * @param args - receipt arguments.
 * @param agent - calling agent, when the call has one.
 * @param signal - cancellation for the store reads and writes.
 * @returns the appended receipt and the task's state.
 */
async function appendReceipt(
  ctx: Context,
  workspace: Workspace,
  args: ReceiptInput,
  agent: Agent | undefined,
  crossWorkspace: boolean,
  signal: AbortSignal | undefined,
): Promise<WorkspaceTasksValue> {
  const taskId = requireTaskId(args.taskId, 'receipt')
  const requestId = args.requestId?.trim() || randomUUID()
  const status = args.status
  if (status === undefined) {
    throw new WorkspaceTaskError('workspace_tasks.receipt requires status', 'WORKSPACE_TASK_TRANSITION')
  }
  const stored = await readTask(ctx, workspace.id, taskId, signal)
  if (stored === undefined) {
    throw new WorkspaceRecordError(
      `workspace ${String(workspace.id)} holds no task ${JSON.stringify(taskId)}`,
      'WORKSPACE_RECORD_NOT_FOUND',
    )
  }
  requireTaskMutator(agent, 'receipt', crossWorkspace)
  const replayed = stored.task.receipts.find(receipt => receipt.requestId === requestId)
  if (replayed !== undefined) {
    return {
      workspace: String(workspace.id),
      taskId,
      status: stored.task.status,
      ...stored.task.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: stored.task.dispatcherSessionId },
      receipt: receiptView(replayed),
      replayed: true,
    }
  }
  const effective = status
  assertTransition(stored.task.status, status)
  const now = new Date().toISOString()
  if (args.stateVersion !== undefined && (!Number.isInteger(args.stateVersion.version) || args.stateVersion.version < 1)) {
    throw new ToolArgsError(['stateVersion.version must be a positive integer'])
  }
  const currentState = await readCaseVersion(ctx, String(workspace.id), taskId, signal)
  // uitstalie-deepseek-flash, 2026/12/06, P33, 收工必须引用它读过的状态卡版本
  // uitstalie-deepseek-flash, 2026/12/06, P34, 建卡前创建的任务没有卡：改引用任务记录自己的版本时间戳，收据仍必须带引用
  if (effective === 'done') {
    if (currentState !== undefined && args.stateVersion === undefined) {
      throw new ToolArgsError([
        'a done receipt must cite the state card version it worked from '
        + '(read the card with workspace_context first, then pass stateVersion)',
      ])
    }
    if (currentState === undefined && args.taskUpdatedAt === undefined) {
      throw new ToolArgsError([
        'a done receipt on a task with no state card must cite the task record updatedAt it worked from '
        + '(read it with workspace_tasks get, then pass task.updatedAt as taskUpdatedAt)',
      ])
    }
  }
  const recordStale = currentState === undefined && args.taskUpdatedAt !== undefined
    && args.taskUpdatedAt !== stored.task.updatedAt
  const stale = isStateStale(args.stateVersion, currentState) || recordStale
  const receipt = {
    receiptId: receiptIdFor(taskId, requestId),
    at: now,
    status: effective,
    ...args.note === undefined ? {} : { note: args.note },
    requestId,
    ...args.stateVersion === undefined ? {} : { stateVersion: args.stateVersion },
    ...args.taskUpdatedAt === undefined ? {} : { taskUpdatedAt: args.taskUpdatedAt },
    ...!stale ? {} : { stale: true },
  }
  const stateVersion = await writeCaseState(ctx, String(workspace.id), {
    taskId,
    request: stored.task.goal,
    judgment: 'approved',
    target: stored.task.targetSessionId ?? 'new',
    status: effective,
    next: args.note ?? '-',
    decisions: stored.task.decisions ?? [],
    updatedAt: now,
  }, { ...agent?.session === undefined ? {} : { session: agent.session }, ...signal === undefined ? {} : { signal } })
  const next: TaskRecord = {
    ...stored.task,
    status: effective,
    updatedAt: now,
    receipts: [...stored.task.receipts, receipt],
    stateVersion,
    stateStale: stale,
  }
  await writeUpdatedTask(ctx, workspace, next, stored, agent)
  if (effective === 'done' || effective === 'cancelled') {
    await releaseTaskReservation(ctx, workspace.id, taskId, `task ${effective}`)
  }
  return {
    workspace: String(workspace.id),
    taskId,
    status: effective,
    ...next.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: next.dispatcherSessionId },
    receipt: receiptView(receipt),
    stateVersion,
  }
}

/**
 * Whether one task state may move to another.
 *
 * Any state may return to `in_progress`; completed states are terminal except
 * for that return.
 * @param from - current state.
 * @param to - requested state.
 * @throws WorkspaceTaskError `WORKSPACE_TASK_TRANSITION` for a disallowed move.
 */
export function assertTransition(from: TaskStatus, to: TaskStatus): void {
  if (from === to || to === 'in_progress') return
  const allowed: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
    pending: ['cancelled'],
    in_progress: ['waiting_review', 'done', 'blocked', 'cancelled'],
    waiting_review: ['done', 'blocked', 'cancelled'],
    done: [],
    blocked: [],
    cancelled: [],
  }
  if (!allowed[from].includes(to)) {
    throw new WorkspaceTaskError(
      `task state cannot move from ${from} to ${to}; allowed transitions are pending → in_progress → waiting_review → done | blocked | cancelled, and any state may return to in_progress`,
      'WORKSPACE_TASK_TRANSITION',
    )
  }
}

/**
 * Refuse a mutation only when it crosses workspaces without the super agent.
 * A caller in the task's workspace may mutate it; a cross-workspace mutation
 * still requires the super agent.
 * @param agent - calling agent, when the call has one.
 * @param action - action name for the failure message.
 * @param crossWorkspace - whether the call named another workspace.
 * @throws WorkspaceTaskError `WORKSPACE_TASK_FORBIDDEN` for a cross-workspace caller that is not the super agent.
 */
function requireTaskMutator(agent: Agent | undefined, action: string, crossWorkspace: boolean): void {
  if (!crossWorkspace) return
  if (agent?.role === 'super') return
  throw new WorkspaceTaskError(
    `workspace_tasks.${action} from another workspace requires the super agent`,
    'WORKSPACE_TASK_FORBIDDEN',
  )
}

/**
 * Require one task id argument.
 * @param taskId - caller-supplied task id.
 * @param action - action name for the failure message.
 * @returns the task id.
 */
function requireTaskId(taskId: string | undefined, action: string): string {
  if (taskId === undefined || taskId.length === 0) {
    throw new WorkspaceRecordError(`workspace_tasks.${action} requires taskId`, 'WORKSPACE_RECORD_NOT_FOUND')
  }
  return taskId
}

/**
 * Stable task id from the workspace and the idempotency key.
 * @param workspaceId - workspace that owns the task.
 * @param requestId - create idempotency key.
 * @returns the task id.
 */
export function taskIdFor(workspaceId: string, requestId: string): string {
  const digest = createHash('sha256').update(`${workspaceId}\n${requestId}`).digest('hex')
  return `task-${digest.slice(0, 16)}`
}

/**
 * Stable receipt id from the task and the idempotency key.
 * @param taskId - task that owns the receipt.
 * @param requestId - receipt idempotency key.
 * @returns the receipt id.
 */
function receiptIdFor(taskId: string, requestId: string): string {
  const digest = createHash('sha256').update(`${taskId}\n${requestId}`).digest('hex')
  return `receipt-${digest.slice(0, 16)}`
}

/**
 * Project one durable task into a list summary.
 * @param task - the task record.
 * @returns the summary fields.
 */
function summarizeTask(task: TaskRecord): TaskSummary {
  const latest = task.receipts.at(-1)
  return {
    taskId: task.taskId,
    title: task.title,
    status: task.status,
    ...task.assignee === undefined ? {} : { assignee: task.assignee },
    ...task.targetSessionId === undefined ? {} : { targetSessionId: task.targetSessionId },
    ...task.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: task.dispatcherSessionId },
    updatedAt: task.updatedAt,
    ...latest === undefined ? {} : { latestReceiptAt: latest.at },
  }
}

/**
 * Read one task with its target session and artifact references.
 * @param ctx - context carrying the store and session-query.
 * @param workspace - workspace that owns the task.
 * @param taskId - task identity.
 * @param signal - cancellation for the store and title reads.
 * @returns the full task value.
 * @throws WorkspaceRecordError when the workspace holds no such task.
 */
async function readOneTask(
  ctx: Context,
  workspace: Workspace,
  taskId: string,
  signal: AbortSignal | undefined,
): Promise<WorkspaceTasksValue> {
  const stored = await readTask(ctx, workspace.id, taskId, signal)
  if (stored === undefined) {
    throw new WorkspaceRecordError(
      `workspace ${String(workspace.id)} holds no task ${JSON.stringify(taskId)}`,
      'WORKSPACE_RECORD_NOT_FOUND',
    )
  }
  const targetSession = await targetSessionOf(ctx, stored.task.targetSessionId, signal)
  const artifacts = await artifactReferences(ctx, workspace, stored.task.artifactIds, signal)
  return {
    workspace: String(workspace.id),
    task: taskView(stored.task),
    ...targetSession === undefined ? {} : { targetSession },
    artifacts,
  }
}

/**
 * Project one durable task into the tool's view.
 * @param task - the task record.
 * @returns the task view.
 */
function taskView(task: TaskRecord): TaskView {
  return {
    taskId: task.taskId,
    workspaceId: task.workspaceId,
    title: task.title,
    goal: task.goal,
    acceptance: [...task.acceptance],
    boundaries: [...task.boundaries],
    ...task.outputForm === undefined ? {} : { outputForm: [...task.outputForm] },
    status: task.status,
    ...task.assignee === undefined ? {} : { assignee: task.assignee },
    ...task.targetSessionId === undefined ? {} : { targetSessionId: task.targetSessionId },
    ...task.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: task.dispatcherSessionId },
    ...task.taskType === undefined ? {} : { taskType: task.taskType },
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    requestId: task.requestId,
    ...task.note === undefined ? {} : { note: task.note },
    receipts: task.receipts.map(receiptView),
    artifactIds: [...task.artifactIds],
    ...task.decisions === undefined ? {} : { decisions: [...task.decisions] },
    ...task.stateVersion === undefined ? {} : { stateVersion: { version: task.stateVersion.version, hash: task.stateVersion.hash } },
    ...task.stateStale === undefined ? {} : { stateStale: task.stateStale },
  }
}

/**
 * Project one durable receipt into the tool's view.
 * @param receipt - the receipt record.
 * @returns the receipt view.
 */
function receiptView(receipt: {
  readonly receiptId: string
  readonly at: string
  readonly status: TaskStatus
  readonly note?: string | undefined
  readonly requestId?: string | undefined
  readonly stateVersion?: { readonly version: number; readonly hash: string } | undefined
  readonly taskUpdatedAt?: string | undefined
  readonly stale?: boolean | undefined
}): TaskReceiptView {
  return {
    receiptId: receipt.receiptId,
    at: receipt.at,
    status: receipt.status,
    ...receipt.note === undefined ? {} : { note: receipt.note },
    ...receipt.requestId === undefined ? {} : { requestId: receipt.requestId },
    ...receipt.stateVersion === undefined ? {} : { stateVersion: receipt.stateVersion },
    ...receipt.taskUpdatedAt === undefined ? {} : { taskUpdatedAt: receipt.taskUpdatedAt },
    ...receipt.stale === undefined ? {} : { stale: receipt.stale },
  }
}

/**
 * Target session of a task, resolved through session-query.
 * @param ctx - context carrying session-query.
 * @param sessionId - target session id, when the task names one.
 * @param signal - cancellation for the title read.
 * @returns the session id and its title, or undefined when the task names no session.
 */
async function targetSessionOf(
  ctx: Context,
  sessionId: string | undefined,
  signal: AbortSignal | undefined,
): Promise<{ readonly sessionId: string; readonly title?: string } | undefined> {
  if (sessionId === undefined) return undefined
  const [observation] = await ctx.sessionQuery.readTitleSnapshots([SessionId(sessionId)], signal)
  const title = observation?.status === 'fulfilled' ? observation.value.title?.title : undefined
  return { sessionId, ...title === undefined ? {} : { title } }
}

/**
 * Map recorded artifact ids to their latest published references.
 * @param ctx - context carrying the store.
 * @param workspace - workspace that owns the artifacts.
 * @param artifactIds - artifact ids recorded on the task.
 * @param signal - cancellation for the store reads.
 * @returns references for the ids that still exist, in recorded order.
 */
async function artifactReferences(
  ctx: Context,
  workspace: Workspace,
  artifactIds: readonly string[],
  signal: AbortSignal | undefined,
): Promise<ArtifactView[]> {
  if (artifactIds.length === 0) return []
  const records = await Promise.all(artifactIds.map(async (artifactId) => {
    const stored = await readArtifact(ctx, workspace.id, artifactId, signal)
    return stored?.record
  }))
  return records.flatMap((record: ArtifactRecord | undefined) => {
    if (record === undefined) return []
    const reference = artifactVersion(record)
    return reference === undefined ? [] : [artifactView(reference)]
  })
}

/**
 * Answer one ledger read.
 *
 * No `query` reads the resident set: every open decision plus the most recent
 * closed ones, which is what a reader sees without asking for history. A
 * `query` reads the archive by id or term. Rows past the pointer TTL carry
 * their five elements and no pointer, in both cases: an old decision does not
 * drag its reasoning back into the conversation.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspace - workspace whose ledger is read.
 * @param args - the query and limit the caller passed.
 * @param signal - cancellation for the store reads.
 * @returns the resident set, or the archived matches.
 */
async function readDecisions(
  ctx: Context,
  workspace: Workspace,
  args: {
    readonly query?: string | undefined
    readonly limit?: number | undefined
    readonly dispatcherSessionId?: string | undefined
    readonly turn?: number | undefined
    readonly kind?: 'dispatch' | 'judgment' | undefined
  },
  signal?: AbortSignal,
): Promise<WorkspaceTasksValue> {
  const query = args.query?.trim() ?? ''
  const dispatcherTurn = args.turn === undefined ? {} : { turn: args.turn }
  const dispatcher = {
    ...args.dispatcherSessionId === undefined
      ? {}
      // proxy-exempt: `dispatcher` is the decision record's dispatching-session reference, not an HTTP transport.
      : { dispatcher: { sessionId: args.dispatcherSessionId, ...dispatcherTurn } },
    ...args.kind === undefined ? {} : { kind: args.kind },
  }
  if (query === '') {
    const residency = await residentDecisions(ctx, String(workspace.id), {
      ...dispatcher,
      ...signal === undefined ? {} : { signal },
    })
    return {
      workspace: String(workspace.id),
      resident: [...residency.resident],
      archived: [...residency.archived],
      pointerExpired: [...residency.pointerExpired],
      policy: residency.policy,
    }
  }
  const matches = await archivedDecisions(ctx, String(workspace.id), query, {
    ...dispatcher,
    ...args.limit === undefined ? {} : { limit: args.limit },
    ...signal === undefined ? {} : { signal },
  })
  return { workspace: String(workspace.id), matches: [...matches] }
}

/**
 * List one workspace's tasks, filtered and paged.
 * @param ctx - context carrying the store.
 * @param workspace - workspace whose tasks are listed.
 * @param request - status and assignee filters, cursor, and page size.
 * @param signal - cancellation for the store reads.
 * @returns the page of summaries.
 */
async function listWorkspaceTasks(
  ctx: Context,
  workspace: Workspace,
  request: {
    readonly status?: TaskStatus
    readonly assignee?: string
    readonly cursor?: string
    readonly limit?: number
  },
  signal: AbortSignal | undefined,
): Promise<Page<TaskSummary>> {
  const tasks = await listTasks(ctx, workspace.id, signal)
  const filtered = tasks.filter(task =>
    (request.status === undefined || task.status === request.status)
    && (request.assignee === undefined || task.assignee === request.assignee))
  return pageOf(filtered.map(summarizeTask), request.limit, request.cursor)
}

/**
 * Render one ledger read for the model.
 * @param value - the `decisions` result.
 * @returns one line per row, with the residency bounds stated once.
 */
function renderDecisions(value: WorkspaceTasksValue): string {
  const rows = [...value.resident ?? [], ...value.matches ?? []]
  const header = value.policy === undefined
    ? `${String(rows.length)} archived decision(s)`
    : `${String(value.resident?.length ?? 0)} resident decision(s); ${String(value.archived?.length ?? 0)} archived; `
      + `closed rows kept: ${String(value.policy.residentClosedRows)}; pointer TTL: ${String(value.policy.pointerTtlDays)} day(s)`
  if (rows.length === 0) return `${header}\n-`
  return [
    header,
    ...rows.map(row => `- \`${row.id}\` · ${row.judgment} · ${oneLine(row.request, 160)} → ${row.taskId ?? row.target}`
      + (row.closedAt === undefined ? ' · open' : ` · closed ${row.closedAt}`)
      + (row.pointerExpired === true ? ' · reasoning pointer withheld' : '')),
  ].join('\n')
}

/**
 * Render one tasks value for the model.
 * @param value - the tool result.
 * @returns the model-facing text.
 */
function renderTasks(value: WorkspaceTasksValue): string {
  if (value.resident !== undefined || value.matches !== undefined) return renderDecisions(value)
  const task = value.task
  if (task !== undefined) {
    const lines = [
      `${task.taskId} · ${task.title} · ${task.status}`
      + (task.assignee === undefined ? '' : ` · assignee ${task.assignee}`)
      + (task.targetSessionId === undefined ? '' : ` · session ${task.targetSessionId}`),
      `Goal: ${oneLine(task.goal, 300)}`,
      `Acceptance: ${task.acceptance.length === 0 ? 'none recorded' : task.acceptance.map(point => oneLine(point, 160)).join('; ')}`,
      `Boundaries: ${task.boundaries.length === 0 ? 'none recorded' : task.boundaries.map(point => oneLine(point, 160)).join('; ')}`,
      `Receipts: ${task.receipts.length === 0 ? 'none' : task.receipts.map(renderTaskReceipt).join('; ')}`,
      `Artifacts: ${value.artifacts === undefined || value.artifacts.length === 0 ? 'none recorded'
        : value.artifacts.map(reference => `${reference.artifactId} v${String(reference.version)} ${reference.path}`).join('; ')}`,
    ]
    return lines.join('\n')
  }
  if (value.receipt !== undefined) {
    const receipt = value.receipt
    const lines = [
      `${value.taskId ?? ''} · ${receipt.status} · receipt ${receipt.receiptId}`,
    ]
    return lines.join('\n')
  }
  if (value.taskId !== undefined) {
    return `${value.taskId} · ${value.status ?? 'unknown'}${value.replayed === true ? ' · replayed' : ''}`
  }
  const items = value.items ?? []
  if (items.length === 0) return `No tasks in workspace ${value.workspace}.`
  const lines = items.map(item =>
    `- ${item.taskId} · ${item.title} · ${item.status}`
    + (item.assignee === undefined ? '' : ` · ${item.assignee}`)
    + (item.targetSessionId === undefined ? '' : ` · session ${item.targetSessionId}`)
    + ` · updated ${item.updatedAt}`)
  if (value.nextCursor !== undefined) lines.push(`(more tasks: pass cursor ${value.nextCursor})`)
  return lines.join('\n')
}

/**
 * Render one receipt with its note and stale marker.
 * @param receipt - recorded receipt.
 * @returns the one-line receipt text.
 */
function renderTaskReceipt(receipt: TaskReceiptView): string {
  const note = receipt.note === undefined ? '' : ` (${oneLine(receipt.note, 120)})`
  const stale = receipt.stale === true ? ' [stale state card]' : ''
  return `${receipt.at} ${receipt.status}${note}${stale}`
}
