/**
 * Decision rows of the dispatches that are not a `workspace_sessions` call:
 * the dispatcher fields every row carries, the reverse lookup by Session and
 * turn, and the three derived dispatch paths (`workspace_message`,
 * `workspace_tasks`, and the seam another package calls for a delegation).
 *
 * Every assertion reads the ledger file the tools wrote, so a row that only
 * looks right in a returned value does not pass.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { WORKSPACE_DECISIONS_SERVICE } from '@deepseek-ai/dsh-feature/constant'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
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
import { readTask } from '../src/store.ts'

/** One ledger row as the file carries it. */
interface StoredRow {
  readonly id: string
  readonly request: string
  readonly result: string
  readonly dispatcherSessionId?: string
  readonly dispatcherTurn?: number
  readonly pointer: { readonly sessionId: string; readonly taskId?: string }
}

/** A row one delegation seam call records. */
interface DecisionsSeam {
  recordDispatch(
    input: {
      readonly request: string
      readonly targetSessionId: string
      readonly dispatcher: Agent['session']
    },
    signal?: AbortSignal,
  ): Promise<{ readonly decisionId: string; readonly workspaceId: string }>
}

/** Stand-in host controller: Session creation for `run` and delivery for messages. */
class DispatchController {
  /** Sessions created by `run`. */
  created = 0
  /** Targets that accepted a delivery, in call order. */
  readonly delivered: string[] = []

  /**
   * Create one Session row.
   * @param request - the workspace the new Session belongs to.
   * @returns the new Session id.
   */
  async create(request: { readonly workspaceId?: string }): Promise<{ readonly sessionId: string }> {
    this.created += 1
    return { sessionId: `controller-session-${String(this.created)}-${request.workspaceId ?? 'none'}` }
  }

  /**
   * Accept one delivered prompt.
   * @param request - the target Session and the delivered content.
   * @returns the acceptance.
   */
  async prompt(request: {
    readonly sessionId: string
    readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  }): Promise<{ readonly accepted: boolean }> {
    this.delivered.push(request.sessionId)
    return { accepted: true }
  }

  /**
   * Report no stored Session rows.
   * @returns an empty listing.
   */
  async list(): Promise<{ readonly items: readonly never[] }> {
    return { items: [] }
  }
}

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let caller: Agent
let controller: DispatchController

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-decision-dispatcher-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-decision-dispatcher-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'decision-dispatcher')
  caller = await createRoot(mounted, 'dispatcher-root', project, 'super')
  await workspace.attachSession(caller.session.id)
  controller = new DispatchController()
  mounted.ctx.provide('sessionController' as never, {
    create: controller.create.bind(controller),
    prompt: controller.prompt.bind(controller),
    list: controller.list.bind(controller),
  } as never)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/**
 * Path of the fixture workspace's decision ledger.
 * @returns the absolute ledger path.
 */
function ledgerPath(): string {
  return join(home, 'workspaces', String(workspace.id), 'decisions', 'log.jsonl')
}

/**
 * Read every row the ledger file holds.
 * @returns the parsed rows in append order.
 */
async function ledgerRows(): Promise<StoredRow[]> {
  const text = await readFile(ledgerPath(), 'utf8')
  return text
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line) as StoredRow)
}

/**
 * Open one turn on a Session log, as the agent loop would.
 * @param turn - the turn number to open.
 */
function openTurn(turn: number): void {
  caller.session.append([['turn/start', { turn }]])
}

/**
 * Read the resident decision set through the tool.
 * @param args - the filter the caller passes besides the action.
 * @returns the resident rows the tool returned.
 */
async function resident(args: Record<string, unknown>): Promise<readonly { readonly id: string; readonly dispatcherSessionId?: string }[]> {
  const result = await callTool(mounted.ctx, caller, 'workspace_tasks', {
    action: 'decisions', workspace: String(workspace.id), ...args,
  })
  expect(result.isError, textOf(result)).toBe(false)
  return objectValue<{ resident: readonly { readonly id: string; readonly dispatcherSessionId?: string }[] }>(
    valueOf(result),
  ).resident
}

test('a run dispatch records the dispatcher Session and its turn, and can be read back by both', async () => {
  openTurn(3)
  const dispatched = await callTool(mounted.ctx, caller, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspace.id), text: 'do the thing',
  })
  expect(dispatched.isError, textOf(dispatched)).toBe(false)
  const decisionId = (valueOf(dispatched) as { decision: { id: string } }).decision.id

  const rows = await ledgerRows()
  expect(rows).toHaveLength(1)
  expect(rows[0]?.id).toBe(decisionId)
  expect(rows[0]?.dispatcherSessionId).toBe(String(caller.session.id))
  expect(rows[0]?.dispatcherTurn).toBe(3)

  const found = await resident({ dispatcherSessionId: String(caller.session.id), turn: 3 })
  expect(found.map(row => row.id)).toEqual([decisionId])
  expect(found[0]?.dispatcherSessionId).toBe(String(caller.session.id))
  expect(await resident({ dispatcherSessionId: String(caller.session.id), turn: 4 })).toEqual([])
  expect(await resident({ dispatcherSessionId: 'another-session', turn: 3 })).toEqual([])
})

test('a message delivery records a decision row before it is admitted', async () => {
  const target = await createRoot(mounted, 'message-target', project)
  await workspace.attachSession(target.session.id)
  openTurn(5)

  const sent = await callTool(mounted.ctx, caller, 'workspace_message', {
    action: 'send', workspace: String(workspace.id), targetSessionId: String(target.session.id), text: 'read this',
  })
  expect(sent.isError, textOf(sent)).toBe(false)

  const rows = await ledgerRows()
  expect(rows).toHaveLength(1)
  expect(rows[0]?.dispatcherSessionId).toBe(String(caller.session.id))
  expect(rows[0]?.dispatcherTurn).toBe(5)
  expect(rows[0]?.pointer.sessionId).toBe(String(target.session.id))
  expect(rows[0]?.result).toBe('pending')

  const found = await resident({ dispatcherSessionId: String(caller.session.id), turn: 5 })
  expect(found).toHaveLength(1)
})

test('a task created for a target Session records a row and cites it; a task with no target records none', async () => {
  const target = await createRoot(mounted, 'task-target', project)
  await workspace.attachSession(target.session.id)
  openTurn(2)

  const created = await callTool(mounted.ctx, caller, 'workspace_tasks', {
    action: 'create', workspace: String(workspace.id), goal: 'hand this over', targetSessionId: String(target.session.id),
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = (valueOf(created) as { taskId: string }).taskId

  const rows = await ledgerRows()
  expect(rows).toHaveLength(1)
  expect(rows[0]?.pointer.taskId).toBe(taskId)
  expect(rows[0]?.dispatcherSessionId).toBe(String(caller.session.id))
  expect(rows[0]?.dispatcherTurn).toBe(2)

  const stored = await readTask(mounted.ctx, String(workspace.id), taskId)
  expect(stored?.task.decisions).toEqual([rows[0]?.id])

  const pooled = await callTool(mounted.ctx, caller, 'workspace_tasks', {
    action: 'create', workspace: String(workspace.id), goal: 'nobody holds this yet',
  })
  expect(pooled.isError, textOf(pooled)).toBe(false)
  expect(await ledgerRows()).toHaveLength(1)
})

test('the decision seam records a delegation the subagent runtime dispatches', async () => {
  const seam = mounted.ctx.get(WORKSPACE_DECISIONS_SERVICE) as DecisionsSeam | undefined
  if (seam === undefined) throw new Error('the toolset must publish the decision seam')
  openTurn(7)

  const child = SessionId('delegated-child')
  const recorded = await seam.recordDispatch({
    request: 'summarize the migration',
    targetSessionId: String(child),
    dispatcher: caller.session,
  }, new AbortController().signal)

  expect(recorded.workspaceId).toBe(String(workspace.id))
  const rows = await ledgerRows()
  expect(rows).toHaveLength(1)
  expect(rows[0]?.id).toBe(recorded.decisionId)
  expect(rows[0]?.pointer.sessionId).toBe(String(child))
  expect(rows[0]?.dispatcherSessionId).toBe(String(caller.session.id))
  expect(rows[0]?.dispatcherTurn).toBe(7)
})

test('a row written before the dispatcher fields existed stays readable and carries no dispatcher', async () => {
  // The line is exactly what a pre-dispatcher build wrote: no dispatcher keys.
  const legacyLine = JSON.stringify({
    id: 'decision-legacy',
    at: '2026-11-01T00:00:00.000Z',
    request: 'an older dispatch',
    judgment: 'approved',
    target: String(workspace.id),
    result: 'pending',
    pointer: { sessionId: 'older-target' },
  })
  await mounted.ctx.dshStore.writeObserved(
    undefined,
    `workspaces/${String(workspace.id)}/decisions/log.jsonl`,
    `${legacyLine}\n`,
    { scope: 'global' },
  )

  const rows = await ledgerRows()
  expect(rows).toHaveLength(1)
  expect(rows[0]?.dispatcherSessionId).toBeUndefined()

  const found = await resident({})
  expect(found.map(row => row.id)).toEqual(['decision-legacy'])
  expect(found[0]?.dispatcherSessionId).toBeUndefined()
})
