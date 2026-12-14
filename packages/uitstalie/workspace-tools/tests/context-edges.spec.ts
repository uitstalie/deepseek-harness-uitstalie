/**
 * `workspace_context` edges: reading a card, the section bounds, the task this
 * Session runs, and the fallbacks a milestone write fills in when the caller
 * names no value.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TaskRecord } from '../src/records.ts'
import { readCaseCard } from '../src/state.ts'
import { writeTask } from '../src/store.ts'
import { workspaceContextTool } from '../src/context.ts'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  objectValue,
  registerWorkspace,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let supervisor: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-context-edges-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-context-edges-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  mounted = await mountWorkspaceTools(new Context(), home)
  workspace = await registerWorkspace(mounted.registry, project, 'context-edges')
  supervisor = await createRoot(mounted, 'context-edges-super', project, 'super')
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Create one task through the tool and return its id. */
async function createTask(extra: Record<string, unknown> = {}): Promise<string> {
  const created = await callTool(mounted.ctx, supervisor, 'workspace_tasks', {
    action: 'create', workspace: String(workspace.id), goal: 'Write the milestone card', ...extra,
  })
  expect(created.isError, textOf(created)).toBe(false)
  return objectValue<{ readonly taskId: string }>(valueOf(created)).taskId
}

/** One stored task record without a state card. */
function bareTask(taskId: string, targetSessionId?: string, decisions?: string[]): TaskRecord {
  return {
    taskId,
    workspaceId: String(workspace.id),
    title: 'Bare task',
    goal: 'Read a card nobody wrote',
    acceptance: [],
    boundaries: [],
    status: 'in_progress',
    ...targetSessionId === undefined ? {} : { targetSessionId },
    ...decisions === undefined ? {} : { decisions },
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    requestId: 'request-bare',
    receipts: [],
    artifactIds: [],
  }
}

test('reading a card reports its version, hash, and text', async () => {
  const taskId = await createTask()
  const read = await callTool(mounted.ctx, supervisor, 'workspace_context', {
    action: 'read', workspace: String(workspace.id), taskId,
  })

  expect(read.isError, textOf(read)).toBe(false)
  const value = objectValue<{ version: number; hash: string; card: string }>(valueOf(read))
  expect(value.version).toBe(1)
  expect(value.hash).toMatch(/^[0-9a-f]{12}$/)
  expect(value.card).toContain(taskId)
})

test('reading a task with no card reports an empty baseline', async () => {
  await writeTask(mounted.ctx, workspace.id, bareTask('bare-task', String(supervisor.session.id)))

  const read = await callTool(mounted.ctx, supervisor, 'workspace_context', {
    action: 'read', workspace: String(workspace.id), taskId: 'bare-task',
  })

  expect(read.isError, textOf(read)).toBe(false)
  expect(valueOf(read)).toMatchObject({ version: 0, hash: '', card: '' })
})

test('a milestone item longer than the section limit is refused', async () => {
  const taskId = await createTask()

  const refused = await callTool(mounted.ctx, supervisor, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), taskId, open: ['x'.repeat(241)],
  })

  expect(refused.isError).toBe(true)
  expect(textOf(refused)).toContain('each milestone item is at most 240 characters')
})

test('a milestone section drops blanks and keeps at most eight items', async () => {
  const taskId = await createTask()
  const items = Array.from({ length: 10 }, (_unused, index) => ` item ${String(index)} `)

  const written = await callTool(mounted.ctx, supervisor, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), taskId, open: ['  ', ...items],
  })

  expect(written.isError, textOf(written)).toBe(false)
  const card = await readCaseCard(mounted.ctx, String(workspace.id), taskId)
  expect(card?.parsed.card.open).toEqual(items.slice(0, 8).map(item => item.trim()))
})

test('a milestone write for a task that does not exist is refused', async () => {
  const refused = await callTool(mounted.ctx, supervisor, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), taskId: 'missing-task', next: 'go',
  })

  expect(refused.isError).toBe(true)
  expect(textOf(refused)).toContain('task missing-task does not exist in this workspace')
})

test('a write that names no values fills them from the task', async () => {
  const taskId = await createTask()

  await callTool(mounted.ctx, supervisor, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), taskId,
  })

  const card = await readCaseCard(mounted.ctx, String(workspace.id), taskId)
  expect(card?.parsed.card).toMatchObject({
    request: 'Write the milestone card',
    // The card create wrote already carried a judgment; an unset section keeps it.
    judgment: 'pending',
    target: 'new',
    status: 'pending',
    next: '-',
    decisions: [],
  })
  expect(card?.parsed.card.open).toBeUndefined()
  expect(card?.parsed.card.failed).toBeUndefined()
  expect(card?.parsed.card.files).toBeUndefined()
})

test('a milestone for a task with no card starts from the documented defaults', async () => {
  await writeTask(mounted.ctx, workspace.id, bareTask('bare-task', 'other-session'))

  const written = await callTool(mounted.ctx, supervisor, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), taskId: 'bare-task', next: 'start',
  })

  expect(written.isError, textOf(written)).toBe(false)
  const card = await readCaseCard(mounted.ctx, String(workspace.id), 'bare-task')
  expect(card?.parsed.version).toBe(1)
  expect(card?.parsed.card).toMatchObject({
    request: 'Read a card nobody wrote',
    judgment: 'approved',
    target: 'other-session',
    next: 'start',
    decisions: [],
  })
})

test('a write that names no task uses the open task this Session runs', async () => {
  const executor = await createRoot(mounted, 'context-edges-executor', project)
  const taskId = await createTask({ targetSessionId: String(executor.session.id) })

  const written = await callTool(mounted.ctx, executor, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), next: 'continue',
  })

  expect(written.isError, textOf(written)).toBe(false)
  expect(objectValue<{ taskId: string }>(valueOf(written)).taskId).toBe(taskId)
  const card = await readCaseCard(mounted.ctx, String(workspace.id), taskId)
  expect(card?.parsed.card.next).toBe('continue')
  expect(card?.parsed.card.target).toBe(String(executor.session.id))
})

test('a card with no task target falls back to a new target and keeps recorded decisions', async () => {
  await writeTask(mounted.ctx, workspace.id, bareTask('bare-task', undefined, ['decision-1']))

  const written = await callTool(mounted.ctx, supervisor, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), taskId: 'bare-task',
  })

  expect(written.isError, textOf(written)).toBe(false)
  const card = await readCaseCard(mounted.ctx, String(workspace.id), 'bare-task')
  expect(card?.parsed.card).toMatchObject({ target: 'new', next: '-', decisions: ['decision-1'] })
})

test('the tool itself refuses a call with no owning Session', async () => {
  const tool = workspaceContextTool(mounted.ctx)

  await expect(tool.execute({ action: 'read' }, { signal: new AbortController().signal } as never))
    .rejects.toMatchObject({ code: 'WORKSPACE_UNKNOWN' })
})

test('a write naming no task from a Session that runs none is refused', async () => {
  const idle = await createRoot(mounted, 'context-edges-idle', project)

  const refused = await callTool(mounted.ctx, idle, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), next: 'go',
  })

  expect(refused.isError).toBe(true)
  expect(textOf(refused)).toContain('name `taskId`: this session runs no open task')
})
