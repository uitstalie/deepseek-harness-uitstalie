/**
 * Edge cases of `workspace_tasks`: the refusals a create, an update, and a
 * receipt answer, the `done` citation guard, cross-workspace authorization,
 * the projections `get` and `list` return, and the ledger read.
 *
 * The composition specs cover the ordinary lifecycle; these cases pin the
 * branches a refusal, a replayed request, a seeded record, or a projection
 * reaches.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TaskRecord } from '../src/records.ts'
import { cancelDispatchTask } from '../src/tasks.ts'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  objectValue,
  registerWorkspace,
  seedRecord,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

const AT = '2026-12-14T00:00:00.000Z'

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let other: string
let workspace: TestWorkspace
let elsewhere: TestWorkspace
let caller: Agent
let superAgent: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-tasks-edges-'))
  other = await mkdtemp(join(tmpdir(), 'dsh-tasks-edges-other-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-tasks-edges-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  await mkdir(join(other, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'tasks-edges')
  elsewhere = await registerWorkspace(mounted.registry, other, 'tasks-edges-other')
  caller = await createRoot(mounted, 'tasks-edges-caller', project)
  superAgent = await createRoot(mounted, 'tasks-edges-super', project, 'super')
  await workspace.attachSession(caller.session.id)
  await workspace.attachSession(superAgent.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(other, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/**
 * Call the tasks tool as one agent.
 * @param agent - calling agent.
 * @param args - tool arguments.
 * @returns the tool result.
 */
async function tasks(agent: Agent, args: Record<string, unknown>) {
  return await callTool(mounted.ctx, agent, 'workspace_tasks', args)
}

/**
 * Build one durable task record.
 * @param taskId - task identity.
 * @param overrides - fields the case varies.
 * @returns a complete record.
 */
function taskRecord(taskId: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    taskId,
    workspaceId: String(workspace.id),
    title: taskId,
    goal: `goal of ${taskId}`,
    acceptance: [],
    boundaries: [],
    status: 'in_progress',
    createdAt: AT,
    updatedAt: AT,
    requestId: `request-${taskId}`,
    receipts: [],
    artifactIds: [],
    ...overrides,
  }
}

/**
 * Write one task record as the workspace store holds it.
 * @param taskId - task identity.
 * @param overrides - fields the case varies.
 * @returns the written record.
 */
async function seedTask(taskId: string, overrides: Partial<TaskRecord> = {}): Promise<TaskRecord> {
  const record = taskRecord(taskId, overrides)
  await seedRecord(mounted, `workspaces/${String(workspace.id)}/tasks/${taskId}.json`, record)
  return record
}

test('create names the field it lacks, records a note, and replays a repeated request', async () => {
  const noGoal = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'create-no-goal',
  })
  expect(noGoal.isError).toBe(true)
  expect(textOf(noGoal)).toContain('requires goal')

  // Without a named workspace the call keeps the caller's, so the refusal names the field rather than the scope.
  const noWorkspace = await tasks(caller, {
    action: 'create', requestId: 'create-no-workspace', goal: 'A goal without a workspace',
  })
  expect(noWorkspace.isError).toBe(true)
  expect(textOf(noWorkspace)).toContain('requires workspace')

  const created = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'create-replay',
    goal: 'Replay one create',
    note: 'the first note',
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId
  const read = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId })
  expect(objectValue<{ task: { note?: string } }>(valueOf(read)).task.note).toBe('the first note')

  const replay = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'create-replay', goal: 'Replay one create',
  })
  expect(replay.isError, textOf(replay)).toBe(false)
  expect(valueOf(replay)).toMatchObject({ taskId, replayed: true })
  expect(textOf(replay)).toContain('replayed')

  const noId = await tasks(caller, { action: 'get', workspace: String(workspace.id) })
  expect(noId.isError).toBe(true)
  expect(textOf(noId)).toContain('requires taskId')
})

test('a cross-workspace create is refused without the super agent', async () => {
  const denied = await tasks(caller, {
    action: 'create', workspace: String(elsewhere.id), goal: 'Work in another workspace', requestId: 'cross-create',
  })
  expect(denied.isError).toBe(true)
  expect(textOf(denied)).toContain('requires an agent in the task\'s workspace')

  // The same call succeeds for the super agent, which is authorized to cross.
  const allowed = await tasks(superAgent, {
    action: 'create', workspace: String(elsewhere.id), goal: 'Work in another workspace', requestId: 'cross-create',
  })
  expect(allowed.isError, textOf(allowed)).toBe(false)
  expect(valueOf(allowed)).toMatchObject({ workspace: String(elsewhere.id) })
})

test('create and cancel write a readable task without a state-card version claim', async () => {
  const created = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'cancel-me', goal: 'A task nobody starts',
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const cancelled = await cancelDispatchTask(
    mounted.ctx,
    { workspaceId: String(workspace.id), taskId, reason: 'no runner claimed it' },
    new AbortController().signal,
    caller.session,
  )
  expect(cancelled).toBe(true)
  const read = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId })
  expect(objectValue<{ task: { status: string; note?: string } }>(valueOf(read)).task)
    .toMatchObject({ status: 'cancelled', note: 'dispatch did not start: no runner claimed it' })
})

test('update refuses an empty change or a forbidden transition and replays a request', async () => {
  const created = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'update-me', goal: 'Update this task',
  })
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const empty = await tasks(caller, { action: 'update', workspace: String(workspace.id), taskId })
  expect(empty.isError).toBe(true)
  expect(textOf(empty)).toContain('requires status, assignee, or note')

  const missing = await tasks(caller, {
    action: 'update', workspace: String(workspace.id), taskId: 'task-missing', status: 'in_progress',
  })
  expect(missing.isError).toBe(true)
  expect(textOf(missing)).toContain('holds no task')

  const skip = await tasks(caller, {
    action: 'update', workspace: String(workspace.id), taskId, status: 'waiting_review',
  })
  expect(skip.isError).toBe(true)
  expect(textOf(skip)).toContain('cannot move from pending to waiting_review')

  // An assignee and a note move no state, and a repeated request replays its first answer.
  const assigned = await tasks(caller, {
    action: 'update',
    workspace: String(workspace.id),
    taskId,
    assignee: 'agent:reader',
    note: 'picked up',
    requestId: 'update-request',
  })
  expect(assigned.isError, textOf(assigned)).toBe(false)
  expect(valueOf(assigned)).toMatchObject({ status: 'pending' })

  const replayed = await tasks(caller, {
    action: 'update',
    workspace: String(workspace.id),
    taskId,
    assignee: 'agent:reader',
    note: 'picked up',
    requestId: 'update-request',
  })
  expect(replayed.isError, textOf(replayed)).toBe(false)
  expect(valueOf(replayed)).toMatchObject({ replayed: true, status: 'pending' })

  // A task written without a dispatching Session replays without inventing one.
  await seedTask('task-unowned', { status: 'in_progress' })
  const first = await tasks(caller, {
    action: 'update', workspace: String(workspace.id), taskId: 'task-unowned', note: 'a note', requestId: 'update-unowned',
  })
  expect(first.isError, textOf(first)).toBe(false)
  expect(objectValue<{ dispatcherSessionId?: string }>(valueOf(first)).dispatcherSessionId).toBeUndefined()
  const second = await tasks(caller, {
    action: 'update', workspace: String(workspace.id), taskId: 'task-unowned', note: 'a note', requestId: 'update-unowned',
  })
  expect(valueOf(second)).toMatchObject({ replayed: true, status: 'in_progress' })
})

test('receipt requires a status and a task, and replays a repeated request', async () => {
  const created = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'receipt-me', goal: 'Receipt this task',
  })
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const noId = await tasks(caller, { action: 'receipt', workspace: String(workspace.id), status: 'in_progress' })
  expect(noId.isError).toBe(true)
  expect(textOf(noId)).toContain('requires taskId')

  const noStatus = await tasks(caller, { action: 'receipt', workspace: String(workspace.id), taskId })
  expect(noStatus.isError).toBe(true)
  expect(textOf(noStatus)).toContain('requires status')

  const missing = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId: 'task-missing', status: 'in_progress',
  })
  expect(missing.isError).toBe(true)
  expect(textOf(missing)).toContain('holds no task')

  const first = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'in_progress', requestId: 'receipt-request',
  })
  expect(first.isError, textOf(first)).toBe(false)
  const replayed = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'in_progress', requestId: 'receipt-request',
  })
  expect(replayed.isError, textOf(replayed)).toBe(false)
  expect(valueOf(replayed)).toMatchObject({ replayed: true, status: 'in_progress' })

  // A receipt on a task written without a dispatching Session replays without inventing one.
  await seedTask('task-unowned', { status: 'in_progress' })
  const seededFirst = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId: 'task-unowned', status: 'in_progress', requestId: 'receipt-unowned',
  })
  expect(seededFirst.isError, textOf(seededFirst)).toBe(false)
  const seededReplay = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId: 'task-unowned', status: 'in_progress', requestId: 'receipt-unowned',
  })
  expect(valueOf(seededReplay)).toMatchObject({ replayed: true, status: 'in_progress' })
  expect(objectValue<{ dispatcherSessionId?: string }>(valueOf(seededReplay)).dispatcherSessionId).toBeUndefined()
})

test('a cross-workspace mutation and a missing task id are refused', async () => {
  const created = await tasks(superAgent, {
    action: 'create', workspace: String(elsewhere.id), goal: 'Another workspace task', requestId: 'cross-mutation',
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const deniedUpdate = await tasks(caller, {
    action: 'update', workspace: String(elsewhere.id), taskId, note: 'not mine',
  })
  expect(deniedUpdate.isError).toBe(true)
  expect(textOf(deniedUpdate)).toContain('from another workspace requires the super agent')

  const deniedReceipt = await tasks(caller, {
    action: 'receipt', workspace: String(elsewhere.id), taskId, status: 'in_progress',
  })
  expect(deniedReceipt.isError).toBe(true)
  expect(textOf(deniedReceipt)).toContain('from another workspace requires the super agent')

  const noId = await tasks(caller, { action: 'update', workspace: String(workspace.id), status: 'in_progress' })
  expect(noId.isError).toBe(true)
  expect(textOf(noId)).toContain('requires taskId')
})

test('list applies both filters, projects the optional fields, and pages with a cursor', async () => {
  await seedTask('task-full', {
    assignee: 'agent:reader',
    targetSessionId: String(caller.session.id),
    receipts: [{ receiptId: 'receipt-full', at: AT, status: 'in_progress' }],
  })
  for (const requestId of ['list-one', 'list-two']) {
    const created = await tasks(caller, {
      action: 'create', workspace: String(workspace.id), requestId, goal: `Task ${requestId}`,
    })
    expect(created.isError, textOf(created)).toBe(false)
  }

  const filtered = await tasks(caller, {
    action: 'list', workspace: String(workspace.id), status: 'in_progress', assignee: 'agent:reader',
  })
  expect(filtered.isError, textOf(filtered)).toBe(false)
  const items = objectValue<{
    items: { taskId: string; assignee?: string; targetSessionId?: string; dispatcherSessionId?: string; latestReceiptAt?: string }[]
  }>(valueOf(filtered)).items
  expect(items).toEqual([{
    taskId: 'task-full',
    title: 'task-full',
    status: 'in_progress',
    assignee: 'agent:reader',
    targetSessionId: String(caller.session.id),
    updatedAt: AT,
    latestReceiptAt: AT,
  }])
  expect(textOf(filtered)).toContain('agent:reader')
  expect(textOf(filtered)).toContain(`session ${String(caller.session.id)}`)

  const firstPage = await tasks(caller, { action: 'list', workspace: String(workspace.id), limit: 1 })
  expect(firstPage.isError, textOf(firstPage)).toBe(false)
  const page = valueOf(firstPage) as { items?: unknown[]; nextCursor?: string }
  expect(page.items).toHaveLength(1)
  expect(page.nextCursor).toBe('1')
  expect(textOf(firstPage)).toContain('more tasks: pass cursor 1')
})

test('get resolves the target session title and survives an unreadable one', async () => {
  const titled = await createRoot(mounted, 'tasks-edges-titled', project)
  await workspace.attachSession(titled.session.id)
  titled.session.append('session/title', { title: 'Titled target', messageSeqs: [], source: { kind: 'user' } })

  const created = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-titled',
    goal: 'Hand work to the titled session',
    targetSessionId: String(titled.session.id),
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId
  const read = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId })
  expect(valueOf(read)).toMatchObject({
    targetSession: { sessionId: String(titled.session.id), title: 'Titled target' },
  })

  // A target session that cannot be read keeps its id and reports no title.
  await seedTask('task-gone-session', { targetSessionId: 'session-gone' })
  const gone = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId: 'task-gone-session' })
  expect(gone.isError, textOf(gone)).toBe(false)
  expect(valueOf(gone)).toMatchObject({ targetSession: { sessionId: 'session-gone' } })
  expect(objectValue<{ targetSession: { title?: string } }>(valueOf(gone)).targetSession.title).toBeUndefined()
})

test('get reports the artifacts a task still holds and drops the ids that are gone', async () => {
  const reference = {
    artifactId: 'artifact-1',
    workspaceId: String(workspace.id),
    path: 'reports/report.md',
    sha256: 'a'.repeat(64),
    size: 9,
    version: 1,
    kind: 'report',
    sessionId: String(caller.session.id),
    createdAt: AT,
  }
  await seedRecord(mounted, `workspaces/${String(workspace.id)}/artifacts/artifact-1.json`, {
    artifactId: 'artifact-1',
    workspaceId: String(workspace.id),
    versions: [reference],
  })
  await seedTask('task-artifacts', { artifactIds: ['artifact-1', 'artifact-missing'] })

  const read = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId: 'task-artifacts' })
  expect(read.isError, textOf(read)).toBe(false)
  expect(objectValue<{ artifacts: { artifactId: string; path: string }[] }>(valueOf(read)).artifacts)
    .toEqual([expect.objectContaining({ artifactId: 'artifact-1', path: 'reports/report.md' })])
  expect(textOf(read)).toContain('artifact-1 v1 reports/report.md')
})

test('decisions read the resident set and honour the dispatcher, kind, and limit filters', async () => {
  await seedTask('task-closed', { status: 'done' })
  const rows = [
    {
      id: 'decision-live',
      at: AT,
      request: 'ship it',
      judgment: 'approved',
      target: String(workspace.id),
      result: 'pending',
      pointer: { sessionId: 'session-target', taskId: 'task-closed' },
      dispatcherSessionId: 'session-dispatcher',
      dispatcherTurn: 4,
    },
    {
      id: 'decision-plain',
      at: AT,
      request: 'record a judgment',
      judgment: 'noted',
      target: String(workspace.id),
      result: 'recorded',
    },
  ]
  await mounted.ctx.dshStore.writeObserved(
    undefined,
    `workspaces/${String(workspace.id)}/decisions/log.jsonl`,
    rows.map(row => JSON.stringify(row)).join('\n') + '\n',
    { scope: 'global' },
  )

  const resident = await tasks(caller, { action: 'decisions', workspace: String(workspace.id) })
  expect(resident.isError, textOf(resident)).toBe(false)
  const residentValue = objectValue<{ resident: { id: string }[]; policy?: { residentClosedRows: number } }>(valueOf(resident))
  expect(residentValue.resident.map(row => row.id)).toContain('decision-live')
  expect(residentValue.policy?.residentClosedRows).toBeGreaterThan(0)
  expect(textOf(resident)).toContain('closed rows kept:')

  const filtered = await tasks(caller, {
    action: 'decisions',
    workspace: String(workspace.id),
    dispatcherSessionId: 'session-dispatcher',
    turn: 4,
    kind: 'dispatch',
  })
  expect(filtered.isError, textOf(filtered)).toBe(false)

  const searched = await tasks(caller, {
    action: 'decisions', workspace: String(workspace.id), query: 'ship', limit: 1,
  })
  expect(searched.isError, textOf(searched)).toBe(false)
  expect(objectValue<{ matches: { id: string }[] }>(valueOf(searched)).matches.map(row => row.id))
    .toEqual(['decision-live'])
  expect(textOf(searched)).toContain('archived decision(s)')
})
