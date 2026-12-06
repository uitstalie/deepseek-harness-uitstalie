/**
 * The state card a `done` receipt cites.
 *
 * `create` writes the card, so every task this build creates has one to cite.
 * A task record written before cards existed has none: its `done` receipt is
 * accepted, the receipt mints version 1, and it records no version of its own
 * rather than a version it never read.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TaskRecord } from '../src/records.ts'
import { callTool, createRoot, mountWorkspaceTools, registerWorkspace, textOf, valueOf } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { readCaseCard } from '../src/state.ts'
import { readTask, writeTask } from '../src/store.ts'

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let superAgent: Agent
let taskId: string

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-card-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-card-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'card')
  superAgent = await createRoot(mounted, 'card-super', project, 'super')
  const created = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'create', workspace: String(workspace.id), goal: 'Close a task against its card',
  })
  expect(created.isError, textOf(created)).toBe(false)
  taskId = (valueOf(created) as { readonly taskId: string }).taskId
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Write one task record as the build before state cards left it. */
async function seedTaskWithoutCard(identity: string, status: TaskRecord['status']): Promise<void> {
  const now = new Date().toISOString()
  const task: TaskRecord = {
    taskId: identity,
    workspaceId: String(workspace.id),
    title: identity,
    goal: 'A task created before its workspace wrote state cards',
    acceptance: [],
    boundaries: [],
    status,
    taskType: 'other',
    createdAt: now,
    updatedAt: now,
    requestId: `request-${identity}`,
    receipts: status === 'waiting_review'
      ? [{ receiptId: 'receipt-legacy', at: now, status: 'waiting_review', requestId: 'request-receipt' }]
      : [],
    artifactIds: [],
  }
  await writeTask(mounted.ctx, String(workspace.id), task)
}

test('create writes the card a done receipt must cite', async () => {
  const card = await readCaseCard(mounted.ctx, String(workspace.id), taskId)
  expect(card?.parsed.version).toBe(1)
  expect(card?.parsed.card.request).toBe('Close a task against its card')

  for (const status of ['in_progress', 'waiting_review'] as const) {
    const step = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
      action: 'receipt', workspace: String(workspace.id), taskId, status,
    })
    expect(step.isError, textOf(step)).toBe(false)
  }

  const uncited = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'done',
  })
  expect(uncited.isError).toBe(true)
  expect(textOf(uncited)).toContain('state card version')

  const current = await readCaseCard(mounted.ctx, String(workspace.id), taskId)
  const cited = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'done',
    stateVersion: { version: current?.parsed.version, hash: current?.parsed.bodyHash },
  })
  expect(cited.isError, textOf(cited)).toBe(false)
  expect((valueOf(cited) as { readonly status: string }).status).toBe('done')
})

test('a done receipt on a cardless task must cite the task record it worked from', async () => {
  await seedTaskWithoutCard('task-legacy', 'waiting_review')
  expect(await readCaseCard(mounted.ctx, String(workspace.id), 'task-legacy')).toBeUndefined()

  const uncited = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId: 'task-legacy', status: 'done',
  })
  expect(uncited.isError).toBe(true)
  expect(textOf(uncited)).toContain('task record updatedAt')

  const seeded = await readTask(mounted.ctx, String(workspace.id), 'task-legacy')
  const closed = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId: 'task-legacy', status: 'done',
    note: 'the work finished before the card existed',
    taskUpdatedAt: seeded?.task.updatedAt,
  })
  expect(closed.isError, textOf(closed)).toBe(false)
  const value = valueOf(closed) as {
    readonly status: string
    readonly stateVersion?: { readonly version: number }
    readonly receipt: { readonly stateVersion?: unknown; readonly taskUpdatedAt?: string; readonly stale?: boolean }
  }
  expect(value.status).toBe('done')
  expect(value.receipt.stateVersion).toBeUndefined()
  expect(value.receipt.taskUpdatedAt).toBe(seeded?.task.updatedAt)
  expect(value.receipt.stale).toBeUndefined()
  expect(value.stateVersion?.version).toBe(1)

  const card = await readCaseCard(mounted.ctx, String(workspace.id), 'task-legacy')
  expect(card?.parsed.version).toBe(1)
  const stored = await readTask(mounted.ctx, String(workspace.id), 'task-legacy')
  expect(stored?.task.stateVersion?.version).toBe(1)
  expect(stored?.task.receipts).toHaveLength(2)
})

test('a citation that no longer matches the task record is stale and still recorded', async () => {
  await seedTaskWithoutCard('task-legacy', 'waiting_review')
  const closed = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId: 'task-legacy', status: 'done',
    taskUpdatedAt: '2000-01-01T00:00:00.000Z',
  })
  expect(closed.isError, textOf(closed)).toBe(false)
  const value = valueOf(closed) as {
    readonly status: string
    readonly receipt: { readonly taskUpdatedAt?: string; readonly stale?: boolean }
  }
  expect(value.status).toBe('done')
  expect(value.receipt.taskUpdatedAt).toBe('2000-01-01T00:00:00.000Z')
  expect(value.receipt.stale).toBe(true)
  const stored = await readTask(mounted.ctx, String(workspace.id), 'task-legacy')
  expect(stored?.task.stateStale).toBe(true)
})

test('update never closes a task, with or without a card', async () => {
  const carded = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId, status: 'done',
  })
  expect(carded.isError).toBe(true)
  expect(textOf(carded)).toContain('append a receipt with status done')

  await seedTaskWithoutCard('task-legacy', 'waiting_review')
  const cardless = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId: 'task-legacy', status: 'done',
  })
  expect(cardless.isError).toBe(true)
  expect(textOf(cardless)).toContain('append a receipt with status done')

  const stored = await readTask(mounted.ctx, String(workspace.id), 'task-legacy')
  expect(stored?.task.status).toBe('waiting_review')
})

test('update still moves a task to the other statuses', async () => {
  const moved = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId, status: 'in_progress',
  })
  expect(moved.isError, textOf(moved)).toBe(false)
  expect((valueOf(moved) as { readonly status: string }).status).toBe('in_progress')
  const cancelled = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId, status: 'cancelled',
  })
  expect(cancelled.isError, textOf(cancelled)).toBe(false)
  expect((valueOf(cancelled) as { readonly status: string }).status).toBe('cancelled')
})
