/**
 * Decision residency: which ledger rows a read keeps, and when a row loses its
 * reasoning pointer.
 *
 * The specs seed the ledger the toolset reads, so "resident" and "archived" are
 * assertions about what a reader actually receives rather than about an
 * intermediate model.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  registerWorkspace,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import {
  DEFAULT_DECISION_POLICY,
} from '../src/decision-policy.ts'
import type { DecisionPolicy } from '../src/decision-policy.ts'
import { archivedDecisions, residentDecisions, viewOf } from '../src/decision-residency.ts'
import { closureOf } from '../src/decision-closure.ts'
import type { DecisionRecord, TaskRecord } from '../src/records.ts'

const DAY = 86_400_000

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let superAgent: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-decision-residency-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-decision-residency-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'decision-residency')
  superAgent = await createRoot(mounted, 'residency-super', project, 'super')
  await workspace.attachSession(superAgent.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** The five-element row fields a caller always supplies. */
interface RowSpec {
  readonly id: string
  readonly at: string
  readonly result?: string
  readonly request?: string
  readonly judgment?: DecisionRecord['judgment']
  readonly taskId?: string
}

/**
 * Build one decision row.
 * @param spec - id, instant, and the fields the case varies.
 * @returns a complete row.
 */
function rowOf(spec: RowSpec): DecisionRecord {
  return {
    id: spec.id,
    at: spec.at,
    request: spec.request ?? `request ${spec.id}`,
    judgment: spec.judgment ?? 'approved',
    target: String(workspace.id),
    result: spec.result ?? 'pending',
    pointer: {
      sessionId: `target-${spec.id}`,
      ...spec.taskId === undefined ? {} : { taskId: spec.taskId },
    },
  }
}

/**
 * Write rows as the append-only ledger holds them.
 * @param rows - rows to write, in append order.
 */
async function seedLedger(rows: readonly DecisionRecord[]): Promise<void> {
  const text = rows.map(row => JSON.stringify(row)).join('\n') + '\n'
  const path = `workspaces/${String(workspace.id)}/decisions/log.jsonl`
  const read = await mounted.ctx.dshStore.readFile(undefined, path, { scope: 'global' })
  await mounted.ctx.dshStore.writeObserved(undefined, `workspaces/${String(workspace.id)}/decisions/log.jsonl`, text, {
    scope: 'global',
    ...read.version === undefined ? {} : { expected: read.version },
  })
}

/**
 * Build one task record.
 * @param taskId - task id.
 * @param status - state the task is in.
 * @param updatedAt - instant the task last changed.
 * @returns a complete task record.
 */
function taskOf(taskId: string, status: TaskRecord['status'], updatedAt: string): TaskRecord {
  return {
    taskId,
    workspaceId: String(workspace.id),
    title: taskId,
    goal: `goal ${taskId}`,
    acceptance: [],
    boundaries: [],
    outputForm: [],
    status,
    createdAt: updatedAt,
    updatedAt,
    requestId: `request-${taskId}`,
    receipts: [],
    artifactIds: [],
  }
}

/**
 * Write one task record so rows can close against it.
 * @param taskId - task id.
 * @param status - state the task is in.
 * @param updatedAt - instant the task last changed.
 */
async function seedTask(taskId: string, status: TaskRecord['status'], updatedAt: string): Promise<void> {
  await mounted.ctx.dshStore.writeObserved(
    undefined,
    `workspaces/${String(workspace.id)}/tasks/${taskId}.json`,
    JSON.stringify(taskOf(taskId, status, updatedAt), undefined, 2),
    { scope: 'global' },
  )
}

/** An instant `days` before the fixed read clock. */
const NOW = new Date('2026-12-06T00:00:00.000Z')
function ago(days: number): string {
  return new Date(NOW.getTime() - days * DAY).toISOString()
}

/** A read policy with both bounds set. */
function policyWith(residentClosedRows: number, pointerTtlDays = 7): DecisionPolicy {
  return { residentClosedRows, pointerTtlDays }
}

test('a decision closes with its task and never before', () => {
  const record = rowOf({ id: 'decision-a', at: ago(30), taskId: 'task-a' })
  // An unreadable task is not a closed one: the row stays resident.
  expect(closureOf(record, undefined)).toEqual({ closed: false })
  expect(closureOf(record, taskOf('task-a', 'in_progress', ago(1)))).toEqual({ closed: false })
  expect(closureOf(record, taskOf('task-a', 'done', ago(3)))).toEqual({ closed: true, closedAt: ago(3) })
  expect(closureOf(record, taskOf('task-a', 'cancelled', ago(4)))).toEqual({ closed: true, closedAt: ago(4) })
})

test('a row with no task closes only on a failed delivery', () => {
  expect(closureOf(rowOf({ id: 'decision-b', at: ago(9), result: 'failed' }), undefined))
    .toEqual({ closed: true, closedAt: ago(9) })
  expect(closureOf(rowOf({ id: 'decision-c', at: ago(9) }), undefined)).toEqual({ closed: false })
  // A row that names a task stays open while that task is unreadable: a missing
  // task must not read as a closed one.
  expect(closureOf(rowOf({ id: 'decision-d', at: ago(9), taskId: 'task-gone' }), undefined)).toEqual({ closed: false })
})

test('the pointer expires just past the TTL and not at it', () => {
  const policy = policyWith(7, 7)
  const atTtl = rowOf({ id: 'decision-e', at: ago(20) })
  const closed = { closed: true, closedAt: ago(7) }
  expect(viewOf(atTtl, closed, NOW, policy).pointer).toBeDefined()
  expect(viewOf(atTtl, closed, NOW, policy).pointerExpired).toBeUndefined()

  const pastTtl = { closed: true, closedAt: new Date(NOW.getTime() - 7 * DAY - 1000).toISOString() }
  const view = viewOf(atTtl, pastTtl, NOW, policy)
  expect(view.pointer).toBeUndefined()
  expect(view.pointerExpired).toBe(true)
  expect(view).toMatchObject({ id: 'decision-e', judgment: 'approved', result: 'pending' })
})

test('an open decision keeps its pointer however old it is', () => {
  const view = viewOf(rowOf({ id: 'decision-f', at: ago(400) }), { closed: false }, NOW, policyWith(7, 7))
  expect(view.pointer).toBeDefined()
  expect(view.pointerExpired).toBeUndefined()
})

test('the resident set holds every open row and the most recent closed rows', async () => {
  await seedTask('task-open', 'in_progress', ago(40))
  await seedTask('task-closed', 'done', ago(2))
  await seedLedger([
    rowOf({ id: 'decision-open', at: ago(60), taskId: 'task-open' }),
    ...Array.from({ length: 9 }, (_, index) => rowOf({
      id: `decision-closed-${String(index)}`,
      at: ago(30 - index),
      taskId: 'task-closed',
    })),
  ])

  const residency = await residentDecisions(mounted.ctx, String(workspace.id), {
    policy: policyWith(3),
    now: () => NOW,
  })

  // Every closed row shares one closure instant here, so the tie breaks on the
  // row instant: the three most recent stay resident, and the resident list
  // itself keeps append order.
  expect(residency.resident.map(view => view.id)).toEqual([
    'decision-open',
    'decision-closed-6',
    'decision-closed-7',
    'decision-closed-8',
  ])
  expect(residency.archived).toEqual([
    'decision-closed-5', 'decision-closed-4', 'decision-closed-3',
    'decision-closed-2', 'decision-closed-1', 'decision-closed-0',
  ])
})

test('the resident bound is exact at the boundary', async () => {
  await seedTask('task-closed', 'done', ago(2))
  const rows = (count: number): DecisionRecord[] => Array.from({ length: count }, (_, index) => rowOf({
    id: `decision-${String(index)}`,
    at: ago(10 - index),
    taskId: 'task-closed',
  }))

  await seedLedger(rows(7))
  const atBound = await residentDecisions(mounted.ctx, String(workspace.id), {
    policy: policyWith(7), now: () => NOW,
  })
  expect(atBound.resident).toHaveLength(7)
  expect(atBound.archived).toEqual([])

  await seedLedger(rows(8))
  const pastBound = await residentDecisions(mounted.ctx, String(workspace.id), {
    policy: policyWith(7), now: () => NOW,
  })
  expect(pastBound.resident).toHaveLength(7)
  expect(pastBound.archived).toEqual(['decision-0'])
})

test('an old closed decision is resident without its pointer', async () => {
  await seedTask('task-closed', 'done', ago(30))
  await seedLedger([rowOf({ id: 'decision-old', at: ago(40), taskId: 'task-closed' })])

  const residency = await residentDecisions(mounted.ctx, String(workspace.id), { now: () => NOW })

  expect(residency.resident.map(view => view.id)).toEqual(['decision-old'])
  expect(residency.resident[0]?.pointer).toBeUndefined()
  expect(residency.pointerExpired).toEqual(['decision-old'])
})

test('the archive answers by id and by term, with the same pointer rule', async () => {
  await seedTask('task-closed', 'done', ago(1))
  await seedTask('task-old', 'done', ago(60))
  await seedLedger([
    rowOf({ id: 'decision-new', at: ago(1), taskId: 'task-closed', request: 'ship the route' }),
    rowOf({ id: 'decision-ancient', at: ago(90), taskId: 'task-old', request: 'drop the v2 unit' }),
  ])
  const policy = policyWith(1)

  const byId = await archivedDecisions(mounted.ctx, String(workspace.id), 'decision-ancient', { policy, now: () => NOW })
  expect(byId.map(view => view.id)).toEqual(['decision-ancient'])
  expect(byId[0]?.pointer).toBeUndefined()

  const byTerm = await archivedDecisions(mounted.ctx, String(workspace.id), 'v2', { policy, now: () => NOW })
  expect(byTerm.map(view => view.id)).toEqual(['decision-ancient'])

  const recent = await archivedDecisions(mounted.ctx, String(workspace.id), 'route', { policy, now: () => NOW })
  expect(recent.map(view => view.id)).toEqual(['decision-new'])
  expect(recent[0]?.pointer).toBeDefined()
})

test('the mounted config sets the bounds a read applies', async () => {
  await seedTask('task-closed', 'done', ago(1))
  await seedLedger(Array.from({ length: 3 }, (_, index) => rowOf({
    id: `decision-${String(index)}`, at: ago(3 - index), taskId: 'task-closed',
  })))
  const defaulted = await residentDecisions(mounted.ctx, String(workspace.id), { now: () => NOW })
  expect(defaulted.policy).toEqual(DEFAULT_DECISION_POLICY)

  const tunedHome = await mkdtemp(join(tmpdir(), 'dsh-residency-tuned-'))
  const ctx = new Context()
  contexts.push(ctx)
  const tuned = await mountWorkspaceTools(ctx, tunedHome, { config: { decisionResidentClosedRows: 1 } })
  const tunedWorkspace = await registerWorkspace(tuned.registry, project, 'decision-residency-tuned')
  const logText = (await mounted.ctx.dshStore.readFile(undefined, `workspaces/${String(workspace.id)}/decisions/log.jsonl`, {
    scope: 'global',
  })).text ?? ''
  await tuned.ctx.dshStore.writeObserved(undefined, `workspaces/${String(tunedWorkspace.id)}/decisions/log.jsonl`, logText, {
    scope: 'global',
  })
  await tuned.ctx.dshStore.writeObserved(undefined, `workspaces/${String(tunedWorkspace.id)}/tasks/task-closed.json`, JSON.stringify(taskOf('task-closed', 'done', ago(1))), {
    scope: 'global',
  })

  const residency = await residentDecisions(tuned.ctx, String(tunedWorkspace.id), { now: () => NOW })
  expect(residency.policy).toEqual({ residentClosedRows: 1, pointerTtlDays: 7 })
  expect(residency.resident).toHaveLength(1)
  expect(residency.archived).toHaveLength(2)
  await rm(tunedHome, { recursive: true, force: true })
})

test('the decisions action reads the resident set and the archive', async () => {
  await seedTask('task-closed', 'done', ago(1))
  await seedLedger([
    rowOf({ id: 'decision-live', at: ago(2), taskId: 'task-closed', request: 'ship it' }),
    rowOf({ id: 'decision-lost', at: ago(2), request: 'nothing dispatched', result: 'failed' }),
  ])

  const resident = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'decisions', workspace: String(workspace.id),
  })
  expect(resident.isError, textOf(resident)).toBe(false)
  expect(textOf(resident)).toContain('decision-live')
  expect(textOf(resident)).toContain('decision-lost')

  const searched = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'decisions', workspace: String(workspace.id), query: 'ship',
  })
  expect(textOf(searched)).toContain('decision-live')
  expect(textOf(searched)).not.toContain('decision-lost')
  const value = valueOf(searched) as { readonly matches?: readonly { readonly id: string }[] }
  expect(value.matches?.map(view => view.id)).toEqual(['decision-live'])
})

test('a view keeps every optional element the row holds, and a bare row carries no pointer', () => {
  const full: DecisionRecord = {
    id: 'decision-full',
    kind: 'judgment',
    at: ago(1),
    request: 'ship it',
    judgment: 'approved',
    target: String(workspace.id),
    result: 'recorded',
    pointer: { sessionId: 'target-full', seqFrom: 10, seqTo: 12, taskId: 'task-full' },
    conclusion: 'ship after the fix',
    reason: 'the regression test is green',
    dispatcherSessionId: 'session-dispatcher',
    dispatcherTurn: 4,
  }
  const bare: DecisionRecord = {
    id: 'decision-bare',
    at: ago(2),
    request: 'nothing to point at',
    judgment: 'noted',
    target: String(workspace.id),
    result: 'recorded',
  }

  expect(viewOf(full, { closed: false }, NOW, policyWith(7))).toEqual({
    id: 'decision-full',
    kind: 'judgment',
    at: ago(1),
    request: 'ship it',
    judgment: 'approved',
    target: String(workspace.id),
    taskId: 'task-full',
    result: 'recorded',
    conclusion: 'ship after the fix',
    reason: 'the regression test is green',
    dispatcherSessionId: 'session-dispatcher',
    dispatcherTurn: 4,
    pointer: { sessionId: 'target-full', seqFrom: 10, seqTo: 12, taskId: 'task-full' },
  })
  expect(viewOf(bare, { closed: false }, NOW, policyWith(7))).toEqual({
    id: 'decision-bare',
    at: ago(2),
    request: 'nothing to point at',
    judgment: 'noted',
    target: String(workspace.id),
    result: 'recorded',
  })
})

test('a read filters by kind and by the dispatcher turn that recorded it', async () => {
  await seedLedger([
    { ...rowOf({ id: 'decision-dispatch-1', at: ago(3) }), dispatcherSessionId: 'session-mine', dispatcherTurn: 1 },
    { ...rowOf({ id: 'decision-dispatch-2', at: ago(2) }), dispatcherSessionId: 'session-mine', dispatcherTurn: 2 },
    { ...rowOf({ id: 'decision-other', at: ago(1) }), dispatcherSessionId: 'session-other', dispatcherTurn: 2 },
    {
      id: 'decision-judged',
      kind: 'judgment',
      at: ago(1),
      request: 'no dispatch after all',
      judgment: 'noted',
      target: String(workspace.id),
      result: 'recorded',
      conclusion: 'handled it myself',
      reason: 'the change was small enough',
    },
  ])

  const onlyJudgments = await residentDecisions(mounted.ctx, String(workspace.id), {
    kind: 'judgment', now: () => NOW,
  })
  expect(onlyJudgments.resident.map(view => view.id)).toEqual(['decision-judged'])

  const turnTwo = await residentDecisions(mounted.ctx, String(workspace.id), {
    kind: 'dispatch', dispatcher: { sessionId: 'session-mine', turn: 2 }, now: () => NOW,
  })
  expect(turnTwo.resident.map(view => view.id)).toEqual(['decision-dispatch-2'])

  // Without a turn the same filter keeps every row that Session decided.
  const wholeSession = await residentDecisions(mounted.ctx, String(workspace.id), {
    dispatcher: { sessionId: 'session-mine' }, now: () => NOW,
  })
  expect(wholeSession.resident.map(view => view.id)).toEqual(['decision-dispatch-1', 'decision-dispatch-2'])
})

test('the archive read bounds its answer to the requested limit', async () => {
  // These rows point at a Session but no task, so the archive's closure lookup
  // reads the empty task id.
  await seedLedger(Array.from({ length: 3 }, (_, index) => rowOf({
    id: `decision-${String(index)}`, at: ago(3 - index), request: 'ship the route',
  })))

  const bounded = await archivedDecisions(mounted.ctx, String(workspace.id), 'route', {
    policy: policyWith(0), now: () => NOW, limit: 1,
  })

  expect(bounded.map(view => view.id)).toEqual(['decision-0'])
})
