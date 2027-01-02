/**
 * Retirement of workspace intent cards: tasks use only the brief, retired
 * arguments and tools are refused, legacy task fields stay readable as inert
 * history, and stored card files are never touched by task operations.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TaskRecord } from '../src/records.ts'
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

const AT = '2026-12-14T00:00:00.000Z'
const LEGACY_FIELDS = ['intentId', 'intentVersion', 'coverage', 'nonCoverage', 'alignment']

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let caller: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-task-retirement-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-task-retirement-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'task-retirement')
  caller = await createRoot(mounted, 'task-retirement-caller', project, 'super')
  await workspace.attachSession(caller.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Call the composite tasks tool. */
async function tasks(args: Record<string, unknown>) {
  return await callTool(mounted.ctx, caller, 'workspace_tasks', args)
}

/** Assert a tool result is a refusal that mentions the expected fragment. */
function expectRefused(result: Awaited<ReturnType<typeof tasks>>, fragment: string): void {
  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain(fragment)
}

/** Assert a JSON value has none of the retired task fields at its top level or receipts. */
function expectNoRetiredView(value: Record<string, unknown>): void {
  for (const field of LEGACY_FIELDS) expect(value).not.toHaveProperty(field)
  const task = value['task'] as Record<string, unknown> | undefined
  if (task !== undefined) {
    for (const field of LEGACY_FIELDS) expect(task).not.toHaveProperty(field)
    for (const receipt of task['receipts'] as Record<string, unknown>[]) {
      for (const field of LEGACY_FIELDS) expect(receipt).not.toHaveProperty(field)
    }
  }
  const receipts = value['receipts'] as Record<string, unknown>[] | undefined
  for (const receipt of receipts ?? []) {
    for (const field of LEGACY_FIELDS) expect(receipt).not.toHaveProperty(field)
  }
}

/** Write a raw legacy task record file and one old intent-card directory fixture. */
async function seedLegacyTask(task: Record<string, unknown>, withCards: boolean): Promise<void> {
  const dir = join(home, 'workspaces', String(workspace.id), 'tasks')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${String(task['taskId'])}.json`), `${JSON.stringify(task, undefined, 2)}\n`, 'utf8')
  if (!withCards) return
  const cardDir = join(home, 'workspaces', String(workspace.id), 'intents', 'intent-legacy')
  await mkdir(join(cardDir, 'versions'), { recursive: true })
  await writeFile(join(cardDir, 'index.json'), JSON.stringify({
    intentId: 'intent-legacy',
    workspaceId: String(workspace.id),
    createdAt: AT,
    latestVersion: 1,
    latestActiveVersion: 1,
    versions: [{ version: 1, status: 'active', createdAt: AT, author: 'user', requestId: 'legacy-card' }],
  }, undefined, 2), 'utf8')
  await writeFile(join(cardDir, 'versions', '1.json'), JSON.stringify({
    intentId: 'intent-legacy',
    workspaceId: String(workspace.id),
    version: 1,
    status: 'active',
    rawUserText: 'Legacy request',
    items: {
      goal: [{ text: 'Legacy goal', source: 'user-verbatim' }],
      acceptance: [{ text: 'Legacy acceptance', source: 'user-verbatim' }],
      boundaries: [],
      outputForm: [],
    },
    createdAt: AT,
    author: 'user',
    requestId: 'legacy-card',
  }, undefined, 2), 'utf8')
  await writeFile(join(cardDir, 'corrupt.json'), '{ this is not json', 'utf8')
}

/** A complete legacy task JSON carrying every retired card field. */
function legacyTask(taskId: string): Record<string, unknown> {
  return {
    taskId,
    workspaceId: String(workspace.id),
    title: `Legacy ${taskId}`,
    goal: 'Complete the legacy task',
    acceptance: ['The legacy acceptance is met'],
    boundaries: ['Do not touch the legacy card files'],
    outputForm: ['A patch'],
    status: 'in_progress',
    taskType: 'fix',
    createdAt: AT,
    updatedAt: AT,
    requestId: `request-${taskId}`,
    intentId: 'intent-legacy',
    intentVersion: 1,
    coverage: [{ point: 'goal[0]', brief: 'Complete the legacy task', note: 'historical mapping' }],
    nonCoverage: [{ point: 'outputForm[0]', reason: 'historical waiver' }],
    receipts: [{
      receiptId: 'receipt-legacy',
      at: AT,
      status: 'in_progress',
      note: 'legacy progress',
      requestId: 'request-legacy-progress',
      alignment: {
        intentId: 'intent-legacy',
        intentVersion: 1,
        acceptance: [{ point: 'acceptance[0]', status: 'not_satisfied', evidence: 'legacy denominator' }],
        boundaries: [{ point: 'boundaries[0]', status: 'violated', evidence: 'legacy evidence' }],
        outputForm: [{ point: 'outputForm[0]', status: 'not_matched', evidence: 'legacy evidence' }],
      },
    }],
    artifactIds: [],
  }
}

test('retired card tools are absent from the face and cannot create or read a card', async () => {
  for (const name of ['workspace_intents', ...['create', 'get', 'confirm', 'correct', 'history', 'metrics'].map(action => `workspace_intents_${action}`)]) {
    const result = await callTool(mounted.ctx, caller, name, {
      action: 'create', workspace: String(workspace.id), requestId: `retired-${name}`,
      rawUserText: 'Retired request', items: { goal: [{ text: 'Retired', source: 'user-verbatim' }] },
    })
    expect(result.isError, name).toBe(true)
    expect(textOf(result)).toContain(name)
  }
  expect(existsSync(join(home, 'workspaces', String(workspace.id), 'intents'))).toBe(false)
})

test('retired card arguments are refused and create no carded task', async () => {
  const composite = await tasks({
    action: 'create', workspace: String(workspace.id), requestId: 'retired-composite',
    goal: 'A task with retired arguments',
    intentId: 'intent-legacy', intentVersion: 1,
    coverage: [{ point: 'goal[0]', brief: 'A task with retired arguments' }],
  })
  expectRefused(composite, 'retired intent-card field')

  const projection = await callTool(mounted.ctx, caller, 'workspace_tasks_create', {
    workspace: String(workspace.id), requestId: 'retired-projection',
    goal: 'A projection call with retired arguments',
    intentId: 'intent-legacy', intentVersion: 1,
  })
  expectRefused(projection, 'retired intent-card field')

  const listed = await callTool(mounted.ctx, caller, 'workspace_tasks_list', { workspace: String(workspace.id) })
  expect(valueOf(listed)).toMatchObject({ items: [] })
  expect(existsSync(join(home, 'workspaces', String(workspace.id), 'tasks'))).toBe(false)
})

test('a task can complete create, update, and done through the projections without any card', async () => {
  const created = await callTool(mounted.ctx, caller, 'workspace_tasks_create', {
    workspace: String(workspace.id),
    requestId: 'new-task-request',
    goal: 'Finish the uncarded task',
    acceptance: ['The suite is green'],
    boundaries: ['Do not touch docs'],
    outputForm: ['A patch'],
    taskType: 'fix',
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const updated = await callTool(mounted.ctx, caller, 'workspace_tasks_update', {
    workspace: String(workspace.id), taskId, status: 'in_progress', requestId: 'new-task-update',
  })
  expect(updated.isError, textOf(updated)).toBe(false)
  expect(valueOf(updated)).toMatchObject({ status: 'in_progress' })
  const replayed = await callTool(mounted.ctx, caller, 'workspace_tasks_update', {
    workspace: String(workspace.id), taskId, status: 'in_progress', requestId: 'new-task-update',
  })
  expect(valueOf(replayed)).toMatchObject({ replayed: true, status: 'in_progress' })

  const read = await callTool(mounted.ctx, caller, 'workspace_tasks_get', { workspace: String(workspace.id), taskId })
  expect(read.isError, textOf(read)).toBe(false)
  const task = objectValue<{
    task: { stateVersion?: { version: number; hash: string }; receipts: unknown[] }
  }>(valueOf(read)).task
  expect(task.stateVersion?.version).toBe(1)
  expect(task.receipts).toEqual([])

  const done = await callTool(mounted.ctx, caller, 'workspace_tasks_receipt', {
    workspace: String(workspace.id),
    taskId,
    status: 'done',
    note: 'finished from the projection',
    stateVersion: task.stateVersion,
    requestId: 'new-task-done',
  })
  expect(done.isError, textOf(done)).toBe(false)
  const result = objectValue<{ status: string; receipt: Record<string, unknown> }>(valueOf(done))
  expect(result.status).toBe('done')
  expect(result.receipt.status).toBe('done')
  expectNoRetiredView(result)

  const stored = JSON.parse(await readFile(
    join(home, 'workspaces', String(workspace.id), 'tasks', `${taskId}.json`),
    'utf8',
  )) as Record<string, unknown>
  for (const field of LEGACY_FIELDS) expect(stored).not.toHaveProperty(field)
  expect(existsSync(join(home, 'workspaces', String(workspace.id), 'intents'))).toBe(false)
})

test('a legacy task with retired fields remains readable and advances to done through the projections', async () => {
  const taskId = 'task-legacy-fields'
  await seedLegacyTask(legacyTask(taskId), true)
  const cardDir = join(home, 'workspaces', String(workspace.id), 'intents')
  const before = {
    index: await readFile(join(cardDir, 'intent-legacy', 'index.json'), 'utf8'),
    version: await readFile(join(cardDir, 'intent-legacy', 'versions', '1.json'), 'utf8'),
    corrupt: await readFile(join(cardDir, 'intent-legacy', 'corrupt.json'), 'utf8'),
  }
  const beforeMtime = (await stat(join(cardDir, 'intent-legacy', 'index.json'))).mtimeMs

  const listed = await callTool(mounted.ctx, caller, 'workspace_tasks_list', { workspace: String(workspace.id) })
  expect(listed.isError, textOf(listed)).toBe(false)
  const items = objectValue<{ items: { taskId: string; status: string }[] }>(valueOf(listed)).items
  expect(items).toContainEqual(expect.objectContaining({ taskId, status: 'in_progress' }))

  const read = await callTool(mounted.ctx, caller, 'workspace_tasks_get', { workspace: String(workspace.id), taskId })
  expect(read.isError, textOf(read)).toBe(false)
  const readValue = valueOf(read) as Record<string, unknown>
  expectNoRetiredView(readValue)
  const task = objectValue<{ task: { updatedAt: string; receipts: { receiptId: string }[] } }>(valueOf(read)).task
  expect(task.receipts.map(receipt => receipt.receiptId)).toContain('receipt-legacy')

  const updated = await callTool(mounted.ctx, caller, 'workspace_tasks_update', {
    workspace: String(workspace.id), taskId, note: 'legacy task advanced', requestId: 'legacy-advance',
  })
  expect(updated.isError, textOf(updated)).toBe(false)
  const afterUpdate = objectValue<{ task: { updatedAt: string } }>(
    valueOf(await callTool(mounted.ctx, caller, 'workspace_tasks_get', { workspace: String(workspace.id), taskId })),
  ).task

  const done = await callTool(mounted.ctx, caller, 'workspace_tasks_receipt', {
    workspace: String(workspace.id),
    taskId,
    status: 'done',
    note: 'legacy work finished',
    taskUpdatedAt: afterUpdate.updatedAt,
    requestId: 'legacy-done',
  })
  expect(done.isError, textOf(done)).toBe(false)
  const doneValue = valueOf(done) as Record<string, unknown>
  expect(doneValue['status']).toBe('done')
  expectNoRetiredView(doneValue)

  const stored = JSON.parse(await readFile(
    join(home, 'workspaces', String(workspace.id), 'tasks', `${taskId}.json`),
    'utf8',
  )) as Record<string, unknown>
  expect(stored['status']).toBe('done')
  // The retired fields stay as inert historical storage; they were never validated or used as a gate.
  expect(stored['intentId']).toBe('intent-legacy')
  expect((stored['receipts'] as Record<string, unknown>[]).at(-1)?.['alignment']).toBeUndefined()
  expect((stored['receipts'] as Record<string, unknown>[])[0]?.['alignment']).toBeDefined()

  expect(await readFile(join(cardDir, 'intent-legacy', 'index.json'), 'utf8')).toBe(before.index)
  expect(await readFile(join(cardDir, 'intent-legacy', 'versions', '1.json'), 'utf8')).toBe(before.version)
  expect(await readFile(join(cardDir, 'intent-legacy', 'corrupt.json'), 'utf8')).toBe(before.corrupt)
  expect((await stat(join(cardDir, 'intent-legacy', 'index.json'))).mtimeMs).toBe(beforeMtime)
})

test('a corrupted legacy card directory never blocks a task, and alignment is refused rather than used as a gate', async () => {
  const taskId = 'task-legacy-corrupt-card'
  const task = legacyTask(taskId)
  task['status'] = 'waiting_review'
  task['receipts'] = []
  await seedLegacyTask(task, false)
  const cardDir = join(home, 'workspaces', String(workspace.id), 'intents', 'intent-legacy')
  await mkdir(cardDir, { recursive: true })
  await writeFile(join(cardDir, 'index.json'), '{ broken card index', 'utf8')

  const aligned = await tasks({
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'done',
    alignment: { intentId: 'intent-legacy', intentVersion: 1, acceptance: [], boundaries: [], outputForm: [] },
  })
  expectRefused(aligned, 'retired intent-card field')

  const done = await tasks({
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'done',
    taskUpdatedAt: AT, requestId: 'legacy-corrupt-card-done',
  })
  expect(done.isError, textOf(done)).toBe(false)
  expect(valueOf(done)).toMatchObject({ status: 'done' })
  expect(await readFile(join(cardDir, 'index.json'), 'utf8')).toBe('{ broken card index')
})

test('a new legacy-shaped task can complete done with no intent directory at all', async () => {
  const taskId = 'task-legacy-no-cards'
  const task = legacyTask(taskId)
  task['status'] = 'waiting_review'
  task['receipts'] = []
  await seedLegacyTask(task, false)
  const intentsDir = join(home, 'workspaces', String(workspace.id), 'intents')
  expect(existsSync(intentsDir)).toBe(false)

  const read = await callTool(mounted.ctx, caller, 'workspace_tasks_get', { workspace: String(workspace.id), taskId })
  expect(read.isError, textOf(read)).toBe(false)
  expectNoRetiredView(valueOf(read) as Record<string, unknown>)

  const done = await callTool(mounted.ctx, caller, 'workspace_tasks_receipt', {
    workspace: String(workspace.id), taskId, status: 'done', taskUpdatedAt: AT, requestId: 'no-cards-done',
  })
  expect(done.isError, textOf(done)).toBe(false)
  expect(valueOf(done)).toMatchObject({ status: 'done' })
  expect(existsSync(intentsDir)).toBe(false)
})

test('a pre-card task type compiles without any card fields', () => {
  const record: TaskRecord = {
    taskId: 'typed-task',
    workspaceId: String(workspace.id),
    title: 'Typed task',
    goal: 'Check the task record type',
    acceptance: [],
    boundaries: [],
    status: 'pending',
    createdAt: AT,
    updatedAt: AT,
    requestId: 'typed-request',
    receipts: [],
    artifactIds: [],
  }
  expect(record.taskId).toBe('typed-task')
})
