/**
 * Decision ledger and two-level state card: append-only rows, version stamps,
 * stale references, and the rebuild of the task-to-decision index.
 *
 * The specs drive the real toolset against the fixture `$DSH_HOME`, so the
 * assertions read the files the tools wrote instead of an in-memory model.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  registerWorkspace,
  seedRecord,
  stateVersionOf,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { rebuildDecisionIndex } from '../src/ledger.ts'
import { readTask, writeTask } from '../src/store.ts'

/** A stand-in for the host Session controller used by `run` and `start`. */
class DispatchController {
  /** Every create request, in call order. */
  readonly created: { readonly workspaceId?: string }[] = []
  /** Every admitted prompt, in call order. */
  readonly prompted: { readonly sessionId: string; readonly text: string }[] = []
  /** Error the next admission throws instead of accepting, when set. */
  promptError: Error | undefined

  private counter = 0

  /** Create one Session row. */
  async create(request: { readonly workspaceId?: string }): Promise<{ readonly sessionId: string }> {
    this.created.push(request)
    this.counter += 1
    return { sessionId: `dispatch-session-${String(this.counter)}` }
  }

  /** Admit one prompt and record its text. */
  async prompt(request: {
    readonly sessionId: string
    readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  }): Promise<{ readonly accepted: boolean }> {
    if (this.promptError !== undefined) throw this.promptError
    this.prompted.push({
      sessionId: request.sessionId,
      text: request.content.map(part => part.type === 'text' ? part.text : '').join(''),
    })
    return { accepted: true }
  }

  /** Report no stored Session rows; dispatch never reads the list here. */
  async list(): Promise<{ readonly items: readonly never[] }> {
    return { items: [] }
  }
}

/** Mount the controller into the composition. */
function installController(mounted: WorkspaceToolsHarness): DispatchController {
  const controller = new DispatchController()
  mounted.ctx.provide('sessionController' as never, {
    create: controller.create.bind(controller),
    prompt: controller.prompt.bind(controller),
    list: controller.list.bind(controller),
  } as never)
  return controller
}

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let superAgent: Agent
let controller: DispatchController

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-decision-state-a-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-decision-state-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'decision-state')
  superAgent = await createRoot(mounted, 'decision-super', project, 'super')
  await workspace.attachSession(superAgent.session.id)
  controller = installController(mounted)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Path of one workspace's decision ledger. */
function ledgerPath(): string {
  return join(home, 'workspaces', String(workspace.id), 'decisions', 'log.jsonl')
}

/** Path of one case card. */
function casePath(taskId: string): string {
  return join(home, 'workspaces', String(workspace.id), 'state', 'cases', `${taskId}.md`)
}

/** Path of the workspace case index. */
function indexPath(): string {
  return join(home, 'workspaces', String(workspace.id), 'state', 'workspace.md')
}

/** Parse every JSON line of the ledger. */
async function ledgerRows(): Promise<{
  readonly id: string
  readonly result: string
  readonly pointer: { readonly sessionId: string; readonly taskId?: string }
}[]> {
  const text = await readFile(ledgerPath(), 'utf8')
  return text
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line) as {
      readonly id: string
      readonly result: string
      readonly pointer: { readonly sessionId: string; readonly taskId?: string }
    })
}

/** Create one dispatch task and return its id. */
async function createTask(goal: string): Promise<string> {
  const created = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'create', workspace: String(workspace.id), goal, title: goal,
  })
  expect(created.isError, textOf(created)).toBe(false)
  return (valueOf(created) as { taskId: string }).taskId
}

/** Dispatch one task with `run`, recording the decision and the case card. */
async function dispatch(text: string, taskId?: string): Promise<Record<string, unknown>> {
  const result = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspace.id), text,
    ...taskId === undefined ? {} : { taskId },
  })
  expect(result.isError, textOf(result)).toBe(false)
  return valueOf(result) as Record<string, unknown>
}

test('the ledger appends a row per dispatch and keeps earlier rows byte-for-byte', async () => {
  const first = await dispatch('first dispatch')
  const firstId = (first['decision'] as { id: string }).id
  expect(firstId).toMatch(/^decision-/u)
  const afterFirst = await readFile(ledgerPath(), 'utf8')

  const second = await dispatch('second dispatch')
  const secondId = (second['decision'] as { id: string }).id
  expect(secondId).not.toBe(firstId)
  const afterSecond = await readFile(ledgerPath(), 'utf8')
  expect(afterSecond.startsWith(afterFirst)).toBe(true)
  const rows = await ledgerRows()
  expect(rows).toHaveLength(2)
  expect(rows[1]?.id).toBe(secondId)
})

test('the task-to-decision index rebuilds from the ledger and the task records', async () => {
  const taskId = await createTask('rebuild the index')
  const dispatched = await dispatch('do the work', taskId)
  const decisionId = (dispatched['decision'] as { id: string }).id

  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  expect(stored?.task.decisions).toEqual([decisionId])

  const index = await rebuildDecisionIndex(mounted.ctx, String(workspace.id))
  expect(index.byTask.get(taskId)).toEqual([decisionId])
  expect(index.missing).toEqual([])
  expect(index.unlinked).toEqual([])
})

test('a decision id cited by a task but absent from the ledger is reported missing', async () => {
  const taskId = await createTask('missing decision')
  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  const task = stored?.task
  if (task === undefined) throw new Error('the created task must be readable')
  await seedRecord(mounted, `workspaces/${String(workspace.id)}/tasks/${taskId}.json`, {
    ...task,
    decisions: ['decision-missing'],
  })

  const index = await rebuildDecisionIndex(mounted.ctx, String(workspace.id))
  expect(index.missing).toEqual(['decision-missing'])
})

test('a ledger line that fails the schema is reported with its line number instead of vanishing', async () => {
  await dispatch('seed a decision')
  const validRows = (await ledgerRows()).length
  const before = await readFile(ledgerPath(), 'utf8')
  await writeFile(ledgerPath(), `${before}{"id":"decision-broken"}\n`, 'utf8')

  const index = await rebuildDecisionIndex(mounted.ctx, String(workspace.id))

  expect(index.decisions.size).toBe(validRows)
  expect(index.invalid).toHaveLength(1)
  expect(index.invalid[0]?.line).toBe(validRows + 1)
  expect(index.invalid[0]?.reason).toContain('judgment')
})

test('each state write mints the next version and a new content hash', async () => {
  const taskId = await createTask('version the case')
  await dispatch('do the versioned work', taskId)

  const firstCard = await readFile(casePath(taskId), 'utf8')
  const firstHeader = /^<!-- state version: (\d+) hash: ([0-9a-f]{12}) -->$/mu.exec(firstCard)
  expect(firstHeader?.[1]).toBe('2')
  const firstHash = firstHeader?.[2]

  await dispatch('do the versioned work again', taskId)
  const secondCard = await readFile(casePath(taskId), 'utf8')
  const secondHeader = /^<!-- state version: (\d+) hash: ([0-9a-f]{12}) -->$/mu.exec(secondCard)
  expect(secondHeader?.[1]).toBe('3')
  expect(secondHeader?.[2]).not.toBe(firstHash)
  expect(secondCard).not.toBe(firstCard)

  const index = await readFile(indexPath(), 'utf8')
  expect(index).toContain(taskId)
  expect(index).toContain('dispatch-session-')
})

test('a receipt reporting an old state version is marked stale without blocking the transition', async () => {
  const taskId = await createTask('receipt stale check')
  await dispatch('first dispatch', taskId)
  await dispatch('second dispatch', taskId)
  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  const beforeReceipt = stored?.task.stateVersion
  expect(beforeReceipt?.version).toBe(3)

  const receipt = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId,
    status: 'in_progress',
    note: 'started from an outdated card',
    stateVersion: { version: 1, hash: 'stale' },
  })
  expect(receipt.isError, textOf(receipt)).toBe(false)
  const value = valueOf(receipt) as {
    readonly status: string
    readonly receipt: { readonly stale?: boolean; readonly stateVersion?: { readonly version: number } }
  }
  expect(value.status).toBe('in_progress')
  expect(value.receipt.stale).toBe(true)
  expect(value.receipt.stateVersion).toEqual({ version: 1, hash: 'stale' })

  const invalid = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId,
    status: 'in_progress',
    stateVersion: { version: 0, hash: 'invalid' },
  })
  expect(invalid.isError).toBe(true)
  const afterReceipt = await readTask(mounted.ctx, String(workspace.id), taskId)
  expect(afterReceipt?.task.stateStale).toBe(true)
  expect(afterReceipt?.task.stateVersion?.version).toBe(4)

  const current = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId,
    status: 'in_progress',
    stateVersion: afterReceipt?.task.stateVersion,
  })
  expect(current.isError, textOf(current)).toBe(false)
  const currentValue = valueOf(current) as { readonly receipt: { readonly stale?: boolean } }
  expect(currentValue.receipt.stale).toBeUndefined()
  const final = await readTask(mounted.ctx, String(workspace.id), taskId)
  expect(final?.task.stateStale).toBe(false)
})

test('a card body edited without its header makes the next dispatch stale', async () => {
  const taskId = await createTask('tampered card')
  const first = await dispatch('first dispatch', taskId)
  expect(first['stale']).toBeUndefined()

  const card = await readFile(casePath(taskId), 'utf8')
  await writeFile(casePath(taskId), card.replace('- next: ', '- next: edited by hand, '), 'utf8')

  const second = await dispatch('second dispatch', taskId)
  expect(second['stale']).toBe(true)
  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  expect(stored?.task.stateStale).toBe(true)
  const rewritten = await readFile(casePath(taskId), 'utf8')
  expect(rewritten).toMatch(/^<!-- state version: 3 hash: [0-9a-f]{12} -->$/mu)
})

test('a receipt reporting a version whose body changed is stale', async () => {
  const taskId = await createTask('receipt body change')
  await dispatch('first dispatch', taskId)
  const read = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'get', workspace: String(workspace.id), taskId,
  })
  const reported = (valueOf(read) as {
    readonly task: { readonly stateVersion: { readonly version: number; readonly hash: string } }
  }).task.stateVersion
  expect(reported.version).toBe(2)

  const card = await readFile(casePath(taskId), 'utf8')
  await writeFile(casePath(taskId), card.replace('- status: ', '- status: noted, '), 'utf8')

  const receipt = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId,
    status: 'in_progress',
    stateVersion: reported,
  })
  expect(receipt.isError, textOf(receipt)).toBe(false)
  const value = valueOf(receipt) as { readonly receipt: { readonly stale?: boolean } }
  expect(value.receipt.stale).toBe(true)
  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  expect(stored?.task.stateStale).toBe(true)

  const current = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId,
    status: 'in_progress',
    stateVersion: stored?.task.stateVersion,
  })
  expect(current.isError, textOf(current)).toBe(false)
  const currentValue = valueOf(current) as { readonly receipt: { readonly stale?: boolean } }
  expect(currentValue.receipt.stale).toBeUndefined()
})

test('a task written before the ledger existed still reads and receives a state card', async () => {
  const taskId = 'task-legacy'
  const now = new Date().toISOString()
  await seedRecord(mounted, `workspaces/${String(workspace.id)}/tasks/${taskId}.json`, {
    taskId,
    workspaceId: String(workspace.id),
    title: 'legacy task',
    goal: 'read a legacy task',
    acceptance: [],
    boundaries: [],
    status: 'pending',
    createdAt: now,
    updatedAt: now,
    requestId: 'legacy-request',
    receipts: [],
    artifactIds: [],
  })

  const read = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'get', workspace: String(workspace.id), taskId,
  })
  expect(read.isError, textOf(read)).toBe(false)
  const task = (valueOf(read) as { task: { decisions?: string[]; stateVersion?: unknown } }).task
  expect(task.decisions).toBeUndefined()
  expect(task.stateVersion).toBeUndefined()

  const receipt = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'in_progress',
  })
  expect(receipt.isError, textOf(receipt)).toBe(false)
  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  expect(stored?.task.stateVersion?.version).toBe(1)
  expect(await readFile(casePath(taskId), 'utf8')).toContain('# Case task-legacy')
})

test('a ledger write failure refuses the dispatch before anything is delivered', async () => {
  const blocked = join(home, 'workspaces', String(workspace.id), 'decisions', 'log.jsonl')
  await mkdir(blocked, { recursive: true })

  const result = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspace.id), text: 'dispatch despite the broken ledger',
  })
  expect(result).toMatchObject({ isError: true, error: { info: { code: 'WORKSPACE_SESSION_DECISION_UNRECORDED' } } })
  expect(textOf(result)).toContain(blocked)
  expect(controller.prompted).toHaveLength(0)
  expect((await stat(blocked)).isDirectory()).toBe(true)
})

test('a failed delivery appends a failed row and keeps the pending row', async () => {
  controller.promptError = new Error('the host refused the admission')
  const result = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspace.id), text: 'a dispatch the host refuses',
  })
  expect(result.isError).toBe(true)

  const rows = await ledgerRows()
  expect(rows).toHaveLength(2)
  expect(rows[0]?.result).toBe('pending')
  expect(rows[1]?.result).toBe('failed')
  expect(rows[1]?.id).not.toBe(rows[0]?.id)
  expect(rows[1]?.pointer.sessionId).toBe(rows[0]?.pointer.sessionId)

  controller.promptError = undefined
  const retried = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspace.id), text: 'the retried dispatch',
  })
  expect(retried.isError, textOf(retried)).toBe(false)
  expect(await ledgerRows()).toHaveLength(3)
})

test('update never closes a task; only a done receipt does', async () => {
  const taskId = await createTask('done gate')
  const started = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId, status: 'in_progress',
  })
  expect(started.isError, textOf(started)).toBe(false)
  const refused = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId, status: 'done',
  })
  expect(refused).toMatchObject({ isError: true, error: { info: { code: 'WORKSPACE_TASK_TRANSITION' } } })

  const receipt = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'in_progress', note: 'work recorded',
  })
  expect(receipt.isError, textOf(receipt)).toBe(false)
  const cited = await callTool(mounted.ctx, superAgent, 'workspace_context', {
    action: 'read', workspace: String(workspace.id), taskId,
  })
  expect(cited.isError, textOf(cited)).toBe(false)
  const done = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'done', stateVersion: stateVersionOf(cited),
  })
  expect(done.isError, textOf(done)).toBe(false)
  expect((valueOf(done) as { readonly status: string }).status).toBe('done')

  // A receipt can also carry the closing status itself; the gate admits it
  // because that call is the receipt.
  const receiptTask = await createTask('closing receipt')
  const open = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId: receiptTask, status: 'in_progress',
  })
  expect(open.isError, textOf(open)).toBe(false)
  // A closing receipt cites the card version it worked from, so the worker
  // records a milestone first (the dispatch path would normally have written one).
  const card = await callTool(mounted.ctx, superAgent, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), taskId: receiptTask, next: 'finish',
  })
  expect(card.isError, textOf(card)).toBe(false)
  const closing = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId: receiptTask, status: 'done', note: 'finished',
    stateVersion: stateVersionOf(card),
  })
  expect(closing.isError, textOf(closing)).toBe(false)
  expect((valueOf(closing) as { readonly status: string }).status).toBe('done')
})

test('run with an unknown sessionId starts nothing and writes no decision', async () => {
  const result = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspace.id), sessionId: 'ghost-session', text: 'reuse a ghost',
  })
  expect(result).toMatchObject({ isError: true, error: { info: { code: 'WORKSPACE_RECORD_NOT_FOUND' } } })
  expect(controller.created).toHaveLength(0)
  expect(controller.prompted).toHaveLength(0)
  await expect(stat(ledgerPath())).rejects.toThrow()
})

test('a task carries the default budget and keeps a create override', async () => {
  const taskId = await createTask('default budget')
  const read = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'get', workspace: String(workspace.id), taskId,
  })
  expect(read.isError, textOf(read)).toBe(false)
  const task = (valueOf(read) as {
    readonly task: { readonly budget: Record<string, number>; readonly budgetUsage?: unknown }
  }).task
  expect(task.budget).toEqual({ maxRounds: 3, maxTokens: 200_000, maxWallClockMs: 7_200_000 })
  expect(task.budgetUsage).toBeUndefined()

  const created = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'create',
    workspace: String(workspace.id),
    goal: 'overridden budget',
    budget: { maxRounds: 1, maxTokens: 1_000 },
  })
  expect(created.isError, textOf(created)).toBe(false)
  const overridden = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'get', workspace: String(workspace.id), taskId: (valueOf(created) as { taskId: string }).taskId,
  })
  expect((valueOf(overridden) as { task: { budget: Record<string, number> } }).task.budget)
    .toEqual({ maxRounds: 1, maxTokens: 1_000, maxWallClockMs: 7_200_000 })

  const invalid = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'create',
    workspace: String(workspace.id),
    goal: 'invalid budget',
    budget: { maxRounds: 0 },
  })
  expect(invalid.isError).toBe(true)
})

test('a dispatch past the round budget is refused without a ledger row', async () => {
  const created = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'create', workspace: String(workspace.id), goal: 'one round', budget: { maxRounds: 1 },
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = (valueOf(created) as { readonly taskId: string }).taskId

  await dispatch('the only round', taskId)
  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  expect(stored?.task.budgetUsage).toMatchObject({ rounds: 1, tokens: 0 })
  expect(typeof stored?.task.budgetUsage?.wallClockStart).toBe('string')

  const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspace.id), text: 'a second round', taskId,
  })
  expect(refused).toMatchObject({ isError: true, error: { info: { code: 'WORKSPACE_BUDGET_EXCEEDED' } } })
  expect(textOf(refused)).toContain('dispatch budget')
  expect(textOf(refused)).toContain('nothing was delivered')
  expect(await ledgerRows()).toHaveLength(1)
  expect(controller.prompted).toHaveLength(1)
})

test('a dispatch past the token budget is refused', async () => {
  const taskId = await createTask('token budget')
  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  expect(stored).toBeDefined()
  await writeTask(mounted.ctx, String(workspace.id), {
    ...stored!.task,
    budgetUsage: { rounds: 1, tokens: 250_000, wallClockStart: stored!.task.createdAt },
  })

  const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspace.id), text: 'a token-heavy round', taskId,
  })
  expect(refused).toMatchObject({ isError: true, error: { info: { code: 'WORKSPACE_BUDGET_EXCEEDED' } } })
  expect(textOf(refused)).toContain('context tokens')
  await expect(stat(ledgerPath())).rejects.toThrow()
})

test('a dispatch past the wall clock is refused', async () => {
  const taskId = await createTask('wall clock budget')
  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  expect(stored).toBeDefined()
  await writeTask(mounted.ctx, String(workspace.id), {
    ...stored!.task,
    createdAt: new Date(Date.now() - 3 * 60 * 60 * 1_000).toISOString(),
  })

  const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspace.id), text: 'a late round', taskId,
  })
  expect(refused).toMatchObject({ isError: true, error: { info: { code: 'WORKSPACE_BUDGET_EXCEEDED' } } })
  expect(textOf(refused)).toContain('wall clock')
  await expect(stat(ledgerPath())).rejects.toThrow()
})
