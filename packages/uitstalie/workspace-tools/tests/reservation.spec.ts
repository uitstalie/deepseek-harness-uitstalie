/**
 * Dispatch write reservations and access bindings: explicit access, conflict
 * refusal before delivery, read-only bindings, task and turn lifecycle,
 * handover, stale reclaim, old-generation fencing, unbound Sessions, exempt
 * control-plane tools, and storage outside the checkout.
 */
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  objectValue,
  registerWorkspace,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, TestWorkspaceRegistry, WorkspaceToolsHarness } from './harness.ts'
import { WORKSPACE_DISPATCH_READ_ONLY, WORKSPACE_WRITE_RESERVED, WORKSPACE_WRITE_RESERVATION_STALE } from '../src/reservation.ts'

interface Prompt {
  readonly requestId: string
  readonly sessionId: string
  readonly mode: 'queue' | 'steer'
  readonly text: string
}

interface ListedSession {
  sessionId: string
  running: boolean
  cwd: string
  updatedAt: number
}

/** Minimal recording Session controller for dispatch lifecycle tests. */
class RecordingController {
  readonly created: { readonly workspaceId?: string }[] = []
  readonly prompts: Prompt[] = []
  readonly deleted: string[] = []
  private readonly rows = new Map<string, ListedSession>()
  private counter = 0

  constructor(private readonly registry: TestWorkspaceRegistry) {}

  addSession(sessionId: string, cwd: string, running = false): void {
    this.rows.set(sessionId, { sessionId, running, cwd, updatedAt: Date.now() })
  }

  setRunning(sessionId: string, running: boolean): void {
    const row = this.rows.get(sessionId)
    if (row !== undefined) row.running = running
  }

  async create(request: { readonly workspaceId?: string }): Promise<{ readonly sessionId: string }> {
    this.created.push(request)
    this.counter += 1
    const sessionId = `created-session-${String(this.counter)}`
    const workspace = this.registry.list().find(candidate => String(candidate.id) === request.workspaceId)
    if (workspace !== undefined) await workspace.attachSession(SessionId(sessionId))
    this.rows.set(sessionId, { sessionId, running: true, cwd: (workspace as TestWorkspace | undefined)?.path ?? '', updatedAt: Date.now() })
    return { sessionId }
  }

  async prompt(request: {
    readonly requestId: string
    readonly sessionId: string
    readonly mode: 'queue' | 'steer'
    readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  }): Promise<{ readonly accepted: boolean }> {
    this.prompts.push({
      requestId: request.requestId,
      sessionId: request.sessionId,
      mode: request.mode,
      text: request.content.map(block => block.text).join('\n'),
    })
    return { accepted: true }
  }

  async list(): Promise<{ readonly items: readonly ListedSession[] }> {
    return { items: [...this.rows.values()].map(row => ({ ...row })) }
  }

  async cancel(request: { readonly sessionId: string }): Promise<{ readonly accepted: boolean }> {
    this.setRunning(request.sessionId, false)
    return { accepted: true }
  }

  async rename(request: { readonly sessionId: string; readonly title: string }): Promise<{ readonly title: string }> {
    return { title: request.title }
  }

  async delete(sessionId: string): Promise<void> {
    this.deleted.push(sessionId)
    this.rows.delete(sessionId)
    const workspace = this.registry.list().find(candidate => candidate.sessionIds.some(id => String(id) === sessionId))
    if (workspace !== undefined) await workspace.detachSession(SessionId(sessionId))
  }
}

let project: string
let home: string
let contexts: Context[]
let mounted: WorkspaceToolsHarness
let workspace: TestWorkspace
let controller: RecordingController
let supervisor: Agent
let agentA: Agent
let agentB: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-reservation-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-reservation-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'reservation')
  supervisor = await createRoot(mounted, 'reservation-supervisor', project, 'super')
  agentA = await createRoot(mounted, 'reservation-a', project)
  agentB = await createRoot(mounted, 'reservation-b', project)
  await workspace.attachSession(supervisor.session.id)
  await workspace.attachSession(agentA.session.id)
  await workspace.attachSession(agentB.session.id)
  controller = new RecordingController(mounted.registry)
  controller.addSession(String(agentA.session.id), project)
  controller.addSession(String(agentB.session.id), project)
  mounted.ctx.provide('sessionController' as never, controller as never)
  mounted.ctx.tools.register(defineContentToolFixture({
    lease: 'write',
    name: 'probe_write',
    description: 'records one write',
    parameters: {},
    execute() { return Promise.resolve([{ type: 'text', text: 'wrote' }]) },
  }))
  mounted.ctx.tools.register(defineContentToolFixture({
    lease: 'read',
    name: 'probe_read',
    description: 'records one read',
    parameters: {},
    execute() { return Promise.resolve([{ type: 'text', text: 'read' }]) },
  }))
  mounted.ctx.tools.register(defineContentToolFixture({
    lease: 'exempt',
    name: 'probe_exempt',
    description: 'records one control-plane write',
    parameters: {},
    execute() { return Promise.resolve([{ type: 'text', text: 'exempt' }]) },
  }))
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** The reservation record path for the fixture workspace. */
function reservationPath(workspaceId = String(workspace.id)): string {
  return join(home, 'workspaces', workspaceId, 'write-reservation.json')
}

/** Read the reservation record, or undefined when none exists. */
async function reservationRecord(
  workspaceId = String(workspace.id),
): Promise<{ holder?: Record<string, unknown>; conflicts?: unknown[]; bindings?: unknown[] } | undefined> {
  try {
    return JSON.parse(await readFile(reservationPath(workspaceId), 'utf8')) as {
      holder?: Record<string, unknown>
      conflicts?: unknown[]
      bindings?: unknown[]
    }
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/** Error code of a failed tool result. */
function errorCode(result: { readonly error?: { readonly info?: { readonly code?: string } } }): string | undefined {
  return result.error?.info?.code
}

/** Dispatch through the composite tool as the supervisor. */
async function dispatch(args: Record<string, unknown>) {
  return await callTool(mounted.ctx, supervisor, 'workspace_sessions', args)
}

/** Create one task and return its id. */
async function createTask(goal = 'finish the reserved work', title?: string): Promise<string> {
  const result = await callTool(mounted.ctx, supervisor, 'workspace_tasks', {
    action: 'create',
    workspace: String(workspace.id),
    goal,
    ...title === undefined ? {} : { title },
  })
  expect(result.isError, textOf(result)).toBe(false)
  return objectValue<{ taskId: string }>(valueOf(result)).taskId
}

/** Move a task to done through its state card version. */
async function finishTask(taskId: string): Promise<void> {
  const card = await callTool(mounted.ctx, supervisor, 'workspace_context', {
    action: 'read',
    workspace: String(workspace.id),
    taskId,
  })
  expect(card.isError, textOf(card)).toBe(false)
  const value = objectValue<{ version: number; hash: string }>(valueOf(card))
  const closed = await callTool(mounted.ctx, supervisor, 'workspace_tasks', {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId,
    status: 'done',
    stateVersion: { version: value.version, hash: value.hash },
  })
  expect(closed.isError, textOf(closed)).toBe(false)
}

/** Emit one turn start and end for an executor Session. */
function emitTurn(session: Agent['session'], turn: number): void {
  const start: SessionEvent<'turn/start'> = { type: 'turn/start', seq: SessionSeq(0), time: 1_000, data: { turn } }
  const end: SessionEvent<'turn/end'> = {
    type: 'turn/end',
    seq: SessionSeq(0),
    time: 1_001,
    data: { turn, reason: { kind: 'completed' } },
  }
  mounted.ctx.emit('session/event', session, start)
  mounted.ctx.emit('session/event', session, end)
}

/** A process id whose process has exited. */
async function exitedPid(): Promise<number> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', () => { resolve() })
    })
    const pid = child.pid
    if (pid === undefined) continue
    try {
      process.kill(pid, 0)
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return pid
    }
  }
  throw new Error('could not obtain an exited process id')
}

test('run, start, append, and prompt require an explicit access with no default', async () => {
  const sessionId = String(agentA.session.id)
  const cases: Record<string, Record<string, unknown>> = {
    run: { action: 'run', workspace: String(workspace.id), sessionId, text: 'do it' },
    start: { action: 'start', workspace: String(workspace.id), task: 'do it' },
    append: { action: 'append', workspace: String(workspace.id), sessionId, text: 'do it' },
    prompt: { action: 'prompt', workspace: String(workspace.id), sessionId, text: 'do it' },
  }
  for (const [action, args] of Object.entries(cases)) {
    const missing = await dispatch(args)
    expect(missing.isError, action).toBe(true)
    expect(textOf(missing)).toContain(`workspace_sessions with action "${action}" requires access: "read" or "write"`)
  }
  const otherAction = await dispatch({ action: 'list', workspace: String(workspace.id), access: 'read' })
  expect(otherAction.isError).toBe(true)
  expect(textOf(otherAction)).toContain('access is accepted only by run, start, append, and prompt')
  expect(controller.prompts).toHaveLength(0)
  expect(controller.created).toHaveLength(0)

  const read = await dispatch({ action: 'prompt', workspace: String(workspace.id), sessionId, text: 'read it', access: 'read' })
  expect(read.isError, textOf(read)).toBe(false)
  expect(controller.prompts).toHaveLength(1)
})

test('a second write dispatch fails before delivery with holder facts and changes nothing', async () => {
  const taskId = await createTask('holder task', 'Holder task')
  const first = await dispatch({
    action: 'run',
    workspace: String(workspace.id),
    sessionId: String(agentA.session.id),
    taskId,
    text: 'do the holder work',
    access: 'write',
  })
  expect(first.isError, textOf(first)).toBe(false)
  expect(controller.prompts).toHaveLength(1)
  const holderBefore = await reservationRecord()
  expect(holderBefore?.holder).toMatchObject({
    workspaceId: String(workspace.id),
    sessionId: String(agentA.session.id),
    taskId,
  })
  const taskBefore = await callTool(mounted.ctx, supervisor, 'workspace_tasks', {
    action: 'get', workspace: String(workspace.id), taskId,
  })
  const taskUpdatedAt = objectValue<{ task: { updatedAt: string } }>(valueOf(taskBefore)).task.updatedAt

  const conflict = await dispatch({
    action: 'start',
    workspace: String(workspace.id),
    task: 'start a second writer',
    title: 'Second writer',
    access: 'write',
  })
  expect(conflict.isError).toBe(true)
  expect(errorCode(conflict)).toBe(WORKSPACE_WRITE_RESERVED)
  const message = textOf(conflict)
  expect(message).toContain(String(workspace.id))
  expect(message).toContain(String(agentA.session.id))
  expect(message).toContain(taskId)
  expect(message).toContain('do the holder work')
  expect(message).toMatch(/holder acquired: \d{4}-\d{2}-\d{2}T/u)
  expect(controller.created).toHaveLength(0)
  expect(controller.prompts).toHaveLength(1)
  const taskAfter = await callTool(mounted.ctx, supervisor, 'workspace_tasks', {
    action: 'get', workspace: String(workspace.id), taskId,
  })
  expect(objectValue<{ task: { updatedAt: string } }>(valueOf(taskAfter)).task.updatedAt).toBe(taskUpdatedAt)
  const record = await reservationRecord()
  expect(record?.conflicts).toHaveLength(1)
  expect(record?.holder).toMatchObject({ sessionId: String(agentA.session.id), taskId })

  // Storage is outside the checkout.
  await expect(readFile(join(project, 'write-reservation.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})

test('a read dispatch runs beside a write holder and is bound read-only', async () => {
  const write = await dispatch({
    action: 'prompt',
    workspace: String(workspace.id),
    sessionId: String(agentA.session.id),
    text: 'write work',
    access: 'write',
  })
  expect(write.isError, textOf(write)).toBe(false)
  const read = await dispatch({
    action: 'prompt',
    workspace: String(workspace.id),
    sessionId: String(agentB.session.id),
    text: 'read work',
    access: 'read',
  })
  expect(read.isError, textOf(read)).toBe(false)
  expect(controller.prompts).toHaveLength(2)

  const refused = await callTool(mounted.ctx, agentB, 'probe_write', {})
  expect(refused.isError).toBe(true)
  expect(errorCode(refused)).toBe(WORKSPACE_DISPATCH_READ_ONLY)
  expect(textOf(refused)).toContain('read-only')
  const readTool = await callTool(mounted.ctx, agentB, 'probe_read', {})
  expect(readTool.isError).toBe(false)
  const holderWrite = await callTool(mounted.ctx, agentA, 'probe_write', {})
  expect(holderWrite.isError, textOf(holderWrite)).toBe(false)

  // A later explicit write dispatch replaces the read binding once it holds the root.
  const stopped = await dispatch({ action: 'stop', workspace: String(workspace.id), sessionId: String(agentA.session.id) })
  expect(stopped.isError, textOf(stopped)).toBe(false)
  const rewrite = await dispatch({
    action: 'prompt',
    workspace: String(workspace.id),
    sessionId: String(agentB.session.id),
    text: 'now write',
    access: 'write',
  })
  expect(rewrite.isError, textOf(rewrite)).toBe(false)
  const rewrittenWrite = await callTool(mounted.ctx, agentB, 'probe_write', {})
  expect(rewrittenWrite.isError, textOf(rewrittenWrite)).toBe(false)
})

test('task reservations live through open states and release on done; old generations are refused', async () => {
  const taskId = await createTask()
  const sessionId = String(agentA.session.id)
  const first = await dispatch({
    action: 'run', workspace: String(workspace.id), sessionId, taskId, text: 'work', access: 'write',
  })
  expect(first.isError, textOf(first)).toBe(false)
  const generation = (await reservationRecord())?.holder?.generation as number

  for (const status of ['in_progress', 'waiting_review', 'blocked'] as const) {
    const updated = await callTool(mounted.ctx, supervisor, 'workspace_tasks', {
      action: 'update', workspace: String(workspace.id), taskId, status,
    })
    expect(updated.isError, textOf(updated)).toBe(false)
    expect((await reservationRecord())?.holder).toMatchObject({ sessionId, taskId })
  }
  emitTurn(agentA.session, 1)
  await new Promise(resolve => setTimeout(resolve, 50))
  expect((await reservationRecord())?.holder).toMatchObject({ sessionId, taskId })

  await callTool(mounted.ctx, supervisor, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId, status: 'in_progress',
  })
  await finishTask(taskId)
  expect((await reservationRecord())?.holder).toBeUndefined()
  const stale = await callTool(mounted.ctx, agentA, 'probe_write', {})
  expect(stale.isError).toBe(true)
  expect(errorCode(stale)).toBe(WORKSPACE_WRITE_RESERVATION_STALE)

  await callTool(mounted.ctx, supervisor, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId, status: 'in_progress',
  })
  const second = await dispatch({
    action: 'run', workspace: String(workspace.id), sessionId, taskId, text: 'work again', access: 'write',
  })
  expect(second.isError, textOf(second)).toBe(false)
  const nextGeneration = (await reservationRecord())?.holder?.generation as number
  expect(nextGeneration).toBeGreaterThan(generation)
  const allowed = await callTool(mounted.ctx, agentA, 'probe_write', {})
  expect(allowed.isError, textOf(allowed)).toBe(false)
})

test('cancelled tasks, stop, abort, archive, and delete release the reservation', async () => {
  const sessionId = String(agentA.session.id)
  const cancelledTask = await createTask('cancel me')
  const first = await dispatch({
    action: 'run', workspace: String(workspace.id), sessionId, taskId: cancelledTask, text: 'work', access: 'write',
  })
  expect(first.isError, textOf(first)).toBe(false)
  await callTool(mounted.ctx, supervisor, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId: cancelledTask, status: 'cancelled',
  })
  expect((await reservationRecord())?.holder).toBeUndefined()

  const reacquire = async (): Promise<void> => {
    const result = await dispatch({
      action: 'prompt', workspace: String(workspace.id), sessionId, text: 'hold', access: 'write',
    })
    expect(result.isError, textOf(result)).toBe(false)
    expect((await reservationRecord())?.holder?.sessionId).toBe(sessionId)
  }
  await reacquire()
  const stopped = await dispatch({ action: 'stop', workspace: String(workspace.id), sessionId })
  expect(stopped.isError, textOf(stopped)).toBe(false)
  expect((await reservationRecord())?.holder).toBeUndefined()

  await reacquire()
  controller.setRunning(sessionId, true)
  const aborted = await dispatch({
    action: 'abort', workspace: String(workspace.id), sessionId, text: 'change direction',
  })
  expect(aborted.isError, textOf(aborted)).toBe(false)
  expect((await reservationRecord())?.holder).toBeUndefined()

  await reacquire()
  const archived = await dispatch({ action: 'archive', workspace: String(workspace.id), sessionId })
  expect(archived.isError, textOf(archived)).toBe(false)
  expect((await reservationRecord())?.holder).toBeUndefined()
  expect((await reservationRecord())?.bindings?.some(binding => (binding as { sessionId?: string }).sessionId === sessionId)).toBe(false)

  // Archive made A stale as a target; use B for the delete case.
  const bId = String(agentB.session.id)
  const bWrite = await dispatch({
    action: 'prompt', workspace: String(workspace.id), sessionId: bId, text: 'hold', access: 'write',
  })
  expect(bWrite.isError, textOf(bWrite)).toBe(false)
  const deleted = await dispatch({
    action: 'delete', workspace: String(workspace.id), sessionId: bId, confirm: bId,
  })
  expect(deleted.isError, textOf(deleted)).toBe(false)
  expect((await reservationRecord())?.holder).toBeUndefined()
})

test('a taskless write binding releases at the consuming turn end', async () => {
  const sessionId = String(agentA.session.id)
  const result = await dispatch({
    action: 'prompt', workspace: String(workspace.id), sessionId, text: 'short work', access: 'write',
  })
  expect(result.isError, textOf(result)).toBe(false)
  const generation = (await reservationRecord())?.holder?.generation
  expect(generation).toEqual(expect.any(Number))
  emitTurn(agentA.session, 1)
  await expect.poll(async () => (await reservationRecord())?.holder, { timeout: 2_000 }).toBeUndefined()
  const binding = await callTool(mounted.ctx, agentA, 'probe_write', {})
  expect(binding.isError, textOf(binding)).toBe(false)
})

test('a queued taskless write binding stays held across the running turn and releases at the consuming turn', async () => {
  const sessionId = String(agentA.session.id)
  controller.setRunning(sessionId, true)
  const result = await dispatch({
    action: 'prompt', workspace: String(workspace.id), sessionId, text: 'queued work', access: 'write',
  })
  expect(result.isError, textOf(result)).toBe(false)
  emitTurn(agentA.session, 1)
  await new Promise(resolve => setTimeout(resolve, 50))
  expect((await reservationRecord())?.holder?.sessionId).toBe(sessionId)
  emitTurn(agentA.session, 2)
  await expect.poll(async () => (await reservationRecord())?.holder, { timeout: 2_000 }).toBeUndefined()
})

test('handover cannot acquire the task reservation before the old holder releases or is stopped', async () => {
  const taskId = await createTask('handover task')
  const oldSession = String(agentA.session.id)
  const first = await dispatch({
    action: 'run', workspace: String(workspace.id), sessionId: oldSession, taskId, text: 'work', access: 'write',
  })
  expect(first.isError, textOf(first)).toBe(false)
  const oldGeneration = (await reservationRecord())?.holder?.generation as number
  const handover = {
    oldSessionId: oldSession,
    whatToCheck: 'the remaining work',
    completed: 'first half',
    state: 'clean tree',
    keyPaths: ['README.md'],
    nextStep: 'finish the task',
  }
  const blocked = await dispatch({
    action: 'run',
    workspace: String(workspace.id),
    task: 'finish the task',
    taskId,
    handover,
    access: 'write',
  })
  expect(blocked.isError).toBe(true)
  expect(errorCode(blocked)).toBe(WORKSPACE_WRITE_RESERVED)
  expect(controller.created).toHaveLength(0)

  await dispatch({ action: 'stop', workspace: String(workspace.id), sessionId: oldSession })
  const next = await dispatch({
    action: 'run',
    workspace: String(workspace.id),
    task: 'finish the task',
    taskId,
    handover,
    access: 'write',
  })
  expect(next.isError, textOf(next)).toBe(false)
  expect(controller.created).toHaveLength(1)
  const record = await reservationRecord()
  expect(record?.holder?.sessionId).toBe('created-session-1')
  expect(record?.holder?.generation).toBeGreaterThan(oldGeneration)
  const oldWrite = await callTool(mounted.ctx, agentA, 'probe_write', {})
  expect(oldWrite.isError).toBe(true)
  expect(errorCode(oldWrite)).toBe(WORKSPACE_WRITE_RESERVATION_STALE)
})

test('stale holders are reclaimed at acquisition and startup, fencing the old generation', async () => {
  const sessionId = String(agentA.session.id)
  const first = await dispatch({
    action: 'prompt', workspace: String(workspace.id), sessionId, text: 'hold', access: 'write',
  })
  expect(first.isError, textOf(first)).toBe(false)
  const record = await reservationRecord()
  const oldGeneration = record?.holder?.generation as number
  const deadPid = await exitedPid()
  const seeded = {
    ...record,
    holder: {
      ...record?.holder,
      hostId: 'dead-host',
      pid: deadPid,
    },
  }
  await writeFile(reservationPath(), `${JSON.stringify(seeded, undefined, 2)}\n`, 'utf8')

  const bId = String(agentB.session.id)
  const reclaimed = await dispatch({
    action: 'prompt', workspace: String(workspace.id), sessionId: bId, text: 'take over', access: 'write',
  })
  expect(reclaimed.isError, textOf(reclaimed)).toBe(false)
  const after = await reservationRecord()
  expect(after?.holder?.sessionId).toBe(bId)
  expect(after?.holder?.generation).toBeGreaterThan(oldGeneration)
  const oldWrite = await callTool(mounted.ctx, agentA, 'probe_write', {})
  expect(oldWrite.isError).toBe(true)
  expect(errorCode(oldWrite)).toBe(WORKSPACE_WRITE_RESERVATION_STALE)

  const startup = {
    ...after,
    holder: { ...after?.holder, hostId: 'dead-host', pid: deadPid },
  }
  await writeFile(reservationPath(), `${JSON.stringify(startup, undefined, 2)}\n`, 'utf8')
  const secondCtx = new Context()
  contexts.push(secondCtx)
  await mountWorkspaceTools(secondCtx, home, { config: { completionNotice: 'off' } })
  await expect.poll(async () => (await reservationRecord())?.holder, { timeout: 2_000 }).toBeUndefined()
})

test('an unbound Session is refused without evicting the holder; exempt tools still run', async () => {
  const sessionId = String(agentA.session.id)
  const first = await dispatch({
    action: 'prompt', workspace: String(workspace.id), sessionId, text: 'hold', access: 'write',
  })
  expect(first.isError, textOf(first)).toBe(false)
  const unbound = await callTool(mounted.ctx, agentB, 'probe_write', {})
  expect(unbound.isError).toBe(true)
  expect(errorCode(unbound)).toBe(WORKSPACE_WRITE_RESERVED)
  expect(textOf(unbound)).toContain(sessionId)
  expect((await reservationRecord())?.holder?.sessionId).toBe(sessionId)

  const exempt = await callTool(mounted.ctx, agentB, 'probe_exempt', {})
  expect(exempt.isError, textOf(exempt)).toBe(false)
  const control = await callTool(mounted.ctx, agentB, 'workspace_tasks', {
    action: 'list', workspace: String(workspace.id),
  })
  expect(control.isError, textOf(control)).toBe(false)

  await dispatch({ action: 'stop', workspace: String(workspace.id), sessionId })
  const free = await callTool(mounted.ctx, agentB, 'probe_write', {})
  expect(free.isError, textOf(free)).toBe(false)
})
