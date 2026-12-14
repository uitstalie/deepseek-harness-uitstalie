/**
 * The dispatch-budget write path: `noteDispatchBudget` records a dispatch after
 * it happened, and `requireDispatchBudget` refuses one that would exceed a
 * limit. Both read the task record the dispatch serves.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { TaskRecord } from '../src/records.ts'
import { noteDispatchBudget, requireDispatchBudget } from '../src/budget.ts'
import { readTask, writeTask } from '../src/store.ts'
import { createRoot, mountWorkspaceTools, registerWorkspace } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-budget-dispatch-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-budget-dispatch-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  mounted = await mountWorkspaceTools(new Context(), home)
  workspace = await registerWorkspace(mounted.registry, project, 'budget-dispatch')
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** One stored task record; every required field is filled so the store accepts it. */
function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    taskId: 'task-1',
    workspaceId: String(workspace.id),
    title: 'Budget task',
    goal: 'Consume the budget',
    acceptance: [],
    boundaries: [],
    status: 'in_progress',
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    requestId: 'request-1',
    receipts: [],
    artifactIds: [],
    ...overrides,
  }
}

/** Write one task and return it. */
async function store(record: TaskRecord): Promise<TaskRecord> {
  await writeTask(mounted.ctx, workspace.id, record)
  return record
}

test('a dispatch for a task that does not exist records nothing', async () => {
  await expect(noteDispatchBudget(mounted.ctx, String(workspace.id), 'missing-task', 1_000, '2026-12-14T00:00:01.000Z'))
    .resolves.toBeUndefined()
  await expect(requireDispatchBudget(mounted.ctx, String(workspace.id), 'missing-task', 1_000, new Date(), undefined))
    .resolves.toBeUndefined()
  expect(await readTask(mounted.ctx, workspace.id, 'missing-task')).toBeUndefined()
})

test('the first dispatch starts the round count and the wall clock', async () => {
  await store(task())

  await noteDispatchBudget(mounted.ctx, String(workspace.id), 'task-1', 1_200, '2026-12-14T00:10:00.000Z', {
    signal: new AbortController().signal,
  })

  const stored = await readTask(mounted.ctx, workspace.id, 'task-1')
  expect(stored?.task.budgetUsage).toEqual({
    rounds: 1,
    tokens: 1_200,
    wallClockStart: '2026-12-14T00:00:00.000Z',
  })
  expect(stored?.task.updatedAt).toBe('2026-12-14T00:10:00.000Z')
})

test('a later dispatch counts the round but keeps the highest token observation', async () => {
  await store(task())
  const agent = await createRoot(mounted, 'budget-session', project)

  await noteDispatchBudget(mounted.ctx, String(workspace.id), 'task-1', 1_200, '2026-12-14T00:10:00.000Z')
  await noteDispatchBudget(mounted.ctx, String(workspace.id), 'task-1', 800, '2026-12-14T00:20:00.000Z', {
    session: agent.session,
  })

  const stored = await readTask(mounted.ctx, workspace.id, 'task-1')
  expect(stored?.task.budgetUsage).toEqual({
    rounds: 2,
    tokens: 1_200,
    wallClockStart: '2026-12-14T00:00:00.000Z',
  })
})

test('an exhausted round budget refuses the next dispatch', async () => {
  await store(task({
    budget: { maxRounds: 2, maxTokens: 10_000, maxWallClockMs: 60_000 },
    budgetUsage: { rounds: 2, tokens: 100, wallClockStart: '2026-12-14T00:00:00.000Z' },
  }))

  await expect(requireDispatchBudget(
    mounted.ctx, String(workspace.id), 'task-1', 0, new Date('2026-12-14T00:00:10.000Z'), undefined,
  )).rejects.toMatchObject({
    code: 'WORKSPACE_BUDGET_EXCEEDED',
    message: expect.stringContaining('rounds 2/2 dispatches') as string,
  })
})

test('an exhausted token budget refuses the next dispatch', async () => {
  await store(task({
    budget: { maxRounds: 5, maxTokens: 100, maxWallClockMs: 60_000 },
    budgetUsage: { rounds: 1, tokens: 40, wallClockStart: '2026-12-14T00:00:00.000Z' },
  }))

  await expect(requireDispatchBudget(
    mounted.ctx, String(workspace.id), 'task-1', 150, new Date('2026-12-14T00:00:10.000Z'), undefined,
  )).rejects.toMatchObject({
    code: 'WORKSPACE_BUDGET_EXCEEDED',
    message: expect.stringContaining('tokens 150/100 context tokens') as string,
  })
})

test('an exhausted wall clock refuses the next dispatch', async () => {
  await store(task({
    budget: { maxRounds: 5, maxTokens: 10_000, maxWallClockMs: 5_000 },
    budgetUsage: { rounds: 1, tokens: 40, wallClockStart: '2026-12-14T00:00:00.000Z' },
  }))

  await expect(requireDispatchBudget(
    mounted.ctx, String(workspace.id), 'task-1', 0, new Date('2026-12-14T00:00:06.000Z'), undefined,
  )).rejects.toMatchObject({
    code: 'WORKSPACE_BUDGET_EXCEEDED',
    message: expect.stringContaining('wallclock 6000/5000 ms of wall clock') as string,
  })
})

test('a budget inside its limits allows the dispatch', async () => {
  await store(task({
    budget: { maxRounds: 5, maxTokens: 10_000, maxWallClockMs: 60_000 },
    budgetUsage: { rounds: 1, tokens: 40, wallClockStart: '2026-12-14T00:00:00.000Z' },
  }))

  await expect(requireDispatchBudget(
    mounted.ctx, String(workspace.id), 'task-1', 500, new Date('2026-12-14T00:00:10.000Z'), undefined,
  )).resolves.toBeUndefined()
})

test('a task with no budget overrides uses the harness defaults', async () => {
  await store(task({ budget: {} }))

  // Defaults: 3 rounds, 200,000 tokens, and two hours of wall clock.
  await expect(requireDispatchBudget(
    mounted.ctx, String(workspace.id), 'task-1', 199_999, new Date('2026-12-14T01:00:00.000Z'), undefined,
  )).resolves.toBeUndefined()
})

test('an unreadable wall-clock start cannot exhaust the wall clock', async () => {
  await store(task({
    budget: { maxRounds: 5, maxTokens: 10_000, maxWallClockMs: 1 },
    budgetUsage: { rounds: 1, tokens: 40, wallClockStart: 'not a timestamp' },
  }))

  await expect(requireDispatchBudget(
    mounted.ctx, String(workspace.id), 'task-1', 0, new Date('2026-12-14T00:00:10.000Z'), undefined,
  )).resolves.toBeUndefined()
})
