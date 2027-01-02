/**
 * Records written by a different build.
 *
 * A task record is read back by builds that may know fewer fields than the one
 * that wrote it. Those extra fields are data, not damage: the read keeps them
 * and the next rewrite writes them back. Damage stays damage — a known field
 * with the wrong type, a missing required field, or an unknown enum value is
 * still refused.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { callTool, createRoot, mountWorkspaceTools, registerWorkspace, textOf, valueOf } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { readTask, writeTask } from '../src/store.ts'

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let superAgent: Agent
let taskId: string

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-skew-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-skew-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'skew')
  superAgent = await createRoot(mounted, 'skew-super', project, 'super')
  const created = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'create', workspace: String(workspace.id), goal: 'Read a record another build wrote',
  })
  expect(created.isError, textOf(created)).toBe(false)
  taskId = (valueOf(created) as { readonly taskId: string }).taskId
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Read the raw JSON of the task record. */
async function rawTask(): Promise<Record<string, unknown>> {
  const read = await mounted.ctx.dshStore.readFile(undefined, `workspaces/${String(workspace.id)}/tasks/${taskId}.json`, {
    scope: 'global',
  })
  if (read.text === undefined) throw new Error('the task record is gone')
  return JSON.parse(read.text) as Record<string, unknown>
}

/** Overwrite the task record with the given JSON. */
async function putRawTask(value: Record<string, unknown>): Promise<void> {
  const path = `workspaces/${String(workspace.id)}/tasks/${taskId}.json`
  const read = await mounted.ctx.dshStore.readFile(undefined, path, { scope: 'global' })
  await mounted.ctx.dshStore.writeObserved(
    undefined,
    path,
    `${JSON.stringify(value, undefined, 2)}\n`,
    {
      scope: 'global',
      ...read.version === undefined ? {} : { expected: read.version },
    },
  )
}

test('a record carrying fields this build does not know is read, not refused', async () => {
  await putRawTask({
    ...await rawTask(),
    stateVersion: { version: 2, hash: 'abc123' },
    stateStale: false,
    // A field no build has shipped yet: the forward case.
    futureField: { kept: true },
  })

  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  expect(stored?.task.goal).toBe('Read a record another build wrote')
  const withExtras: Record<string, unknown> = { ...stored?.task }
  expect(withExtras.futureField).toEqual({ kept: true })
})

test('the unknown field survives the next rewrite of that record', async () => {
  await putRawTask({ ...await rawTask(), futureField: 'keep me' })
  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  if (stored === undefined) throw new Error('the record did not read')

  await writeTask(mounted.ctx, String(workspace.id), { ...stored.task, status: 'in_progress' })

  const raw = await rawTask()
  expect(raw.status).toBe('in_progress')
  expect(raw.futureField).toBe('keep me')
})

test('the tool update path also keeps the unknown field', async () => {
  await putRawTask({ ...await rawTask(), futureField: 'keep me too' })

  const updated = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId, status: 'in_progress',
  })
  expect(updated.isError, textOf(updated)).toBe(false)
  expect((await rawTask()).futureField).toBe('keep me too')
})

test('damage is still refused: a known field with the wrong type', async () => {
  await putRawTask({ ...await rawTask(), status: 'not-a-status', futureField: 'x' })
  await expect(readTask(mounted.ctx, String(workspace.id), taskId))
    .rejects.toMatchObject({ code: 'WORKSPACE_RECORD_CORRUPT' })
})

test('damage is still refused: a missing required field', async () => {
  const raw = await rawTask()
  delete raw.requestId
  await putRawTask(raw)
  await expect(readTask(mounted.ctx, String(workspace.id), taskId))
    .rejects.toMatchObject({ code: 'WORKSPACE_RECORD_CORRUPT' })
})

test('damage is still refused: an unparseable record', async () => {
  const damagedPath = `workspaces/${String(workspace.id)}/tasks/${taskId}.json`
  const damagedRead = await mounted.ctx.dshStore.readFile(undefined, damagedPath, { scope: 'global' })
  await mounted.ctx.dshStore.writeObserved(
    undefined,
    damagedPath,
    '{not json',
    {
      scope: 'global',
      ...damagedRead.version === undefined ? {} : { expected: damagedRead.version },
    },
  )
  await expect(readTask(mounted.ctx, String(workspace.id), taskId))
    .rejects.toMatchObject({ code: 'WORKSPACE_RECORD_CORRUPT' })
})
