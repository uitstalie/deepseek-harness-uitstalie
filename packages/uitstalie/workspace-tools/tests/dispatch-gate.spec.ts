/**
 * Pre-delivery context gate of `workspace_sessions`: a `run`, `append`,
 * `prompt`, or `abort` into a target at or above the gate percentage is refused
 * before anything is admitted, and the refusal carries copyable remedy calls.
 *
 * The composition is the real toolset, agent loop, session store, and workspace
 * registry; the Session controller and token meter are recording stubs, because
 * the gate reads exactly those two seams. A target is measured only while its
 * Agent is live, which these specs create through the real loop.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  registerWorkspace,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, TestWorkspaceRegistry, WorkspaceToolsHarness } from './harness.ts'

/** One Session row the gate spec's controller reports. */
interface GateRow {
  readonly sessionId: string
  running: boolean
}

/** One prompt the recording controller received. */
interface GatePrompt {
  readonly requestId: string
  readonly sessionId: string
  readonly mode: 'queue' | 'steer'
  readonly text: string
}

/** Recording stand-in for the host Session controller used by the gate specs. */
class GateController {
  /** Rows the controller lists. */
  readonly rows: GateRow[] = []
  /** Every admitted prompt. */
  readonly prompts: GatePrompt[] = []
  /** Every cancelled Session. */
  readonly cancelled: string[] = []
  /** Every created Session. */
  readonly created: string[] = []
  /** Every fork request. */
  readonly forked: { readonly sessionId: string; readonly atSeq?: number }[] = []
  private counter = 0

  /**
   * @param registry - workspace registry a created Session is attached to.
   */
  constructor(private readonly registry: TestWorkspaceRegistry) {}

  /**
   * Report one existing target Session.
   * @param sessionId - target Session id.
   * @param running - whether its turn is running.
   */
  add(sessionId: string, running: boolean): void {
    this.rows.push({ sessionId, running })
  }

  /** Create one Session in the requested workspace. */
  async create(request: { readonly workspaceId?: string }): Promise<{ readonly sessionId: string }> {
    this.counter += 1
    const sessionId = `gate-created-${String(this.counter)}`
    this.created.push(sessionId)
    const workspace = this.registry.list().find(candidate => String(candidate.id) === request.workspaceId)
    if (workspace !== undefined) await workspace.attachSession(SessionId(sessionId))
    this.add(sessionId, true)
    return { sessionId }
  }

  /** Record one admitted prompt. */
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
      text: request.content.flatMap(part => part.type === 'text' ? [part.text] : []).join(''),
    })
    return { accepted: true }
  }

  /** List every reported row. */
  async list(): Promise<{ readonly items: readonly GateRow[] }> {
    return {
      items: this.rows.map(row => ({ sessionId: row.sessionId, running: row.running })),
    }
  }

  /** Cancel one running turn. */
  async cancel(request: { readonly sessionId: string }): Promise<{ readonly accepted: boolean }> {
    this.cancelled.push(request.sessionId)
    const row = this.rows.find(candidate => candidate.sessionId === request.sessionId)
    if (row !== undefined) row.running = false
    return { accepted: true }
  }

  /** Resolve a structural Agent so a compaction attempt reaches its seam. */
  async resolveAgent(sessionId: string): Promise<{ readonly agent: unknown }> {
    return { agent: { session: { id: SessionId(sessionId) }, ctx: {} } }
  }

  /** Branch one Session into a new row. */
  async fork(request: { readonly sessionId: string; readonly atSeq?: number }): Promise<{ readonly sessionId: string }> {
    this.forked.push(request)
    this.counter += 1
    const sessionId = `gate-created-${String(this.counter)}`
    this.created.push(sessionId)
    this.add(sessionId, false)
    const workspace = this.registry.list().find(candidate => candidate.sessionIds.some(id => String(id) === request.sessionId))
    if (workspace !== undefined) await workspace.attachSession(SessionId(sessionId))
    return { sessionId }
  }
}

/** Provide the recording controller as the duck-typed host Session controller. */
function installController(mounted: WorkspaceToolsHarness): GateController {
  const controller = new GateController(mounted.registry)
  mounted.ctx.provide('sessionController' as never, {
    create: controller.create.bind(controller),
    prompt: controller.prompt.bind(controller),
    list: controller.list.bind(controller),
    cancel: controller.cancel.bind(controller),
    fork: controller.fork.bind(controller),
    resolveAgent: controller.resolveAgent.bind(controller),
  } as never)
  return controller
}

/**
 * Provide a token meter reporting one fixed occupancy for every live Session.
 * @param mounted - mounted composition.
 * @param tokens - projected occupancy in tokens.
 * @param window - routed context window in tokens.
 */
function installMeter(mounted: WorkspaceToolsHarness, tokens: number, window: number): void {
  mounted.ctx.provide('tokenMeter' as never, {
    contextPressure: () => ({ pressureTokens: tokens, contextWindow: window }),
  } as never)
}

/**
 * Append `turns` recorded turns to one Session log.
 * @param agent - Session owner.
 * @param turns - number of turn/start events to append.
 */
function appendTurns(agent: Agent, turns: number): void {
  for (let turn = 1; turn <= turns; turn += 1) {
    agent.session.append([['turn/start', { turn }] as never])
  }
}

/**
 * Install a recording manual-compaction engine for the reuse gate.
 * @param mounted - mounted composition.
 * @param options - optional failure or no-op behavior.
 * @returns the recorded call count.
 */
function installCompaction(
  mounted: WorkspaceToolsHarness,
  options: { readonly error?: unknown; readonly noReduction?: boolean } = {},
): { calls: number } {
  const state = { calls: 0 }
  mounted.ctx.provide('compaction' as never, {
    compactNow: async () => {
      state.calls += 1
      if (options.error !== undefined) throw options.error
      return options.noReduction === true ? null : { shadowedTokenCount: 5 }
    },
  } as never)
  return state
}

/** The parsed body of one successful lifecycle result. */
type DeliveryView = {
  delivery: {
    sessionId: string
    requested: string
    used: string
    accepted: boolean
    wasRunning: boolean
    fallback?: boolean
    unmeasured?: boolean
  }
}

let projectA: string
let projectB: string
let home: string
let contexts: Context[]
let mounted: WorkspaceToolsHarness
let workspaceA: TestWorkspace
let workspaceB: TestWorkspace
let superAgent: Agent
let controller: GateController

/** Attach one live target Agent to workspace A and report it as a Session row. */
async function targetAgent(id: string, running: boolean): Promise<Agent> {
  const agent = await createRoot(mounted, id, projectA)
  await workspaceA.attachSession(agent.session.id)
  controller.add(id, running)
  return agent
}

beforeEach(async () => {
  projectA = await mkdtemp(join(tmpdir(), 'dsh-dispatch-gate-a-'))
  projectB = await mkdtemp(join(tmpdir(), 'dsh-dispatch-gate-b-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-dispatch-gate-home-'))
  await mkdir(join(projectA, '.git'), { recursive: true })
  await mkdir(join(projectB, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspaceA = await registerWorkspace(mounted.registry, projectA, 'gate-a')
  workspaceB = await registerWorkspace(mounted.registry, projectB, 'gate-b')
  superAgent = await createRoot(mounted, 'gate-super', projectA, 'super')
  await workspaceA.attachSession(superAgent.session.id)
  controller = installController(mounted)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(projectA, { recursive: true, force: true })
  await rm(projectB, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

test('a 31% idle target is compacted before reuse and then delivered', async () => {
  await targetAgent('gate-idle', false)
  installMeter(mounted, 310, 1000)
  const compaction = installCompaction(mounted)

  // The roster reports the same measurement the gate enforces.
  const listed = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'list', workspace: String(workspaceA.id),
  })
  expect(listed.isError, textOf(listed)).toBe(false)
  const row = (valueOf(listed) as { items: { sessionId: string; contextUsage?: unknown }[] })
    .items.find(item => item.sessionId === 'gate-idle')
  expect(row?.contextUsage).toEqual({ tokens: 310, window: 1000, percent: 31 })

  const attempts: Record<string, Record<string, unknown>> = {
    run: { action: 'run', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-idle', text: 'do the task' },
    append: { action: 'append', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-idle', text: 'do the task' },
    prompt: { action: 'prompt', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-idle', text: 'do the task' },
  }
  let expectedCalls = 0
  for (const [action, args] of Object.entries(attempts)) {
    const delivered = await callTool(mounted.ctx, superAgent, 'workspace_sessions', args)
    expectedCalls += 1
    expect(delivered.isError, `${action} must compact and deliver: ${textOf(delivered)}`).toBe(false)
    expect((valueOf(delivered) as DeliveryView).delivery).toMatchObject({
      sessionId: 'gate-idle',
      accepted: true,
    })
    expect(compaction.calls).toBe(expectedCalls)
  }
  expect(controller.prompts).toHaveLength(3)
})

test('a 29% target is delivered', async () => {
  await targetAgent('gate-just-under', false)
  installMeter(mounted, 290, 1000)

  const delivered = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-just-under', text: 'do the task',
  })
  expect(delivered.isError, textOf(delivered)).toBe(false)
  expect((valueOf(delivered) as DeliveryView).delivery).toEqual({
    sessionId: 'gate-just-under',
    requested: 'queue',
    used: 'queue',
    accepted: true,
    wasRunning: false,
  })
  expect(controller.prompts).toHaveLength(1)
  expect(controller.prompts[0]?.text).toContain('do the task')
})

test('a target the host cannot measure is delivered and marked unmeasured', async () => {
  await targetAgent('gate-unmeasured', false)

  const delivered = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-unmeasured', text: 'do the task',
  })
  expect(delivered.isError, textOf(delivered)).toBe(false)
  expect((valueOf(delivered) as DeliveryView).delivery).toMatchObject({ unmeasured: true, accepted: true })
  expect(controller.prompts).toHaveLength(1)
  expect(textOf(delivered)).toContain('occupancy unmeasured')
})

test('a running target is told to stop before compacting, and abort cancels nothing', async () => {
  await targetAgent('gate-running', true)
  installMeter(mounted, 310, 1000)

  const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-running', text: 'do the task',
  })
  expect(refused.isError).toBe(true)
  const body = textOf(refused)
  const stop = body.indexOf('{"action":"stop","sessionId":"gate-running"}')
  expect(stop).toBeGreaterThanOrEqual(0)
  expect(body).toContain('then retry this call')
  expect(body).toContain('compacted before reuse')

  // abort would cancel the running turn first; the gate must refuse before that.
  const aborted = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'abort', workspace: String(workspaceA.id), sessionId: 'gate-running', text: 'change direction',
  })
  expect(aborted.isError).toBe(true)
  expect(textOf(aborted)).toContain('{"action":"stop","sessionId":"gate-running"}')
  expect(textOf(aborted)).toContain('deliver the text with `append`')
  expect(controller.cancelled).toHaveLength(0)
  expect(controller.prompts).toHaveLength(0)
})

test('workspace_message.send is exempt from the gate', async () => {
  const sender = await createRoot(mounted, 'gate-sender', projectA)
  await workspaceA.attachSession(sender.session.id)
  await targetAgent('gate-message-target', false)
  installMeter(mounted, 310, 1000)

  const sent = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send',
    targetSessionId: 'gate-message-target',
    text: 'conclusion: done\nnext: review',
    requestId: 'gate-send-1',
  })
  expect(sent.isError, textOf(sent)).toBe(false)
  expect((valueOf(sent) as { sent: { status: string } }).sent.status).toBe('delivered')
  expect(controller.prompts).toHaveLength(1)
  expect(controller.prompts[0]?.sessionId).toBe('gate-message-target')
})

test('a compaction that cannot shrink the history points at a new Session with a handover', async () => {
  await targetAgent('gate-no-shrink', false)
  installMeter(mounted, 310, 1000)
  let failure: unknown = Object.assign(new Error('manual compaction could not produce a smaller summary'), {
    name: 'ManualCompactionError',
    code: 'summary',
  })
  mounted.ctx.provide('compaction' as never, {
    compactNow: async () => {
      throw failure
    },
  } as never)

  const compacted = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'compact', workspace: String(workspaceA.id), sessionId: 'gate-no-shrink',
  })
  expect(compacted).toMatchObject({
    isError: true,
    error: { info: { code: 'WORKSPACE_SESSION_COMPACT_NO_REDUCTION' } },
  })
  expect(textOf(compacted)).toContain('code=summary')
  expect(textOf(compacted)).toContain('could not produce a smaller summary')

  // A running-turn refusal keeps the plain invalid code: only the
  // no-smaller-summary refusal is what the new-Session remedy follows.
  failure = Object.assign(new Error('manual compaction: the session already has an open turn'), {
    name: 'ManualCompactionError',
    code: 'busy',
  })
  const busy = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'compact', workspace: String(workspaceA.id), sessionId: 'gate-no-shrink',
  })
  expect(busy).toMatchObject({ isError: true, error: { info: { code: 'WORKSPACE_SESSION_INVALID' } } })
  expect(textOf(busy)).toContain('code=busy')

  failure = Object.assign(new Error('manual compaction could not produce a smaller summary'), {
    name: 'ManualCompactionError',
    code: 'summary',
  })
  const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-no-shrink', text: 'do the task',
  })
  expect(refused.isError).toBe(true)
  const body = textOf(refused)
  expect(body).toContain('WORKSPACE_SESSION_COMPACT_NO_REDUCTION')
  expect(body).toContain('"new_session":true')
  expect(body).toContain('"oldSessionId":"gate-no-shrink"')
  expect(body).toContain('what to check')
  expect(controller.prompts).toHaveLength(0)
})

test('a compaction that reports compacted=false does not deliver and points at a new Session', async () => {
  await targetAgent('gate-no-compact', false)
  installMeter(mounted, 310, 1000)
  installCompaction(mounted, { noReduction: true })

  const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-no-compact', text: 'do the task',
  })
  expect(refused).toMatchObject({
    isError: true,
    error: { info: { code: 'WORKSPACE_SESSION_COMPACT_NO_REDUCTION' } },
  })
  const body = textOf(refused)
  expect(body).toContain('compacted to a smaller history')
  expect(body).toContain('"new_session":true')
  expect(body).toContain('"oldSessionId":"gate-no-compact"')
  expect(body).toContain('what to check')
  expect(controller.prompts).toHaveLength(0)
})

test('a target with more than 30 turns is refused before reuse with a handover naming old sessionId', async () => {
  const target = await targetAgent('gate-turn-limit', false)
  appendTurns(target, 31)
  installMeter(mounted, 100, 1000)

  for (const args of [
    { action: 'run', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-turn-limit', text: 'do the task' },
    { action: 'append', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-turn-limit', text: 'do the task' },
    { action: 'prompt', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-turn-limit', text: 'do the task' },
  ]) {
    const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', args)
    expect(refused).toMatchObject({
      isError: true,
      error: { info: { code: 'WORKSPACE_SESSION_TURN_LIMIT' } },
    })
    const body = textOf(refused)
    expect(body).toContain('sessionId=gate-turn-limit')
    expect(body).toContain('turns=31')
    expect(body).toContain('limit=30')
    expect(body).toContain('"new_session":true')
    expect(body).toContain('"oldSessionId":"gate-turn-limit"')
    expect(body).toContain('what to check')
    expect(body).toContain('Nothing was delivered')
  }
  expect(controller.prompts).toHaveLength(0)
})

test('a target with 30 turns is still reused', async () => {
  const target = await targetAgent('gate-turn-boundary', false)
  appendTurns(target, 30)
  installMeter(mounted, 100, 1000)

  const delivered = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceA.id), sessionId: 'gate-turn-boundary', text: 'do the task',
  })
  expect(delivered.isError, textOf(delivered)).toBe(false)
  expect(controller.prompts).toHaveLength(1)
})

test('the gate exempts start, a run that starts a new Session, and fork', async () => {
  await targetAgent('gate-busy', true)
  installMeter(mounted, 310, 1000)

  // `run` without `sessionId` starts a Session; that path delivers no text into
  // an existing reused target, so the gate does not apply.
  const first = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceB.id), text: 'the first dispatch',
  })
  expect(first.isError, textOf(first)).toBe(false)
  expect((valueOf(first) as { started?: unknown }).started).toBeDefined()

  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'fresh work', title: 'fresh work',
  })
  expect(started.isError, textOf(started)).toBe(false)

  const fresh = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceB.id), text: 'isolated work', new_session: true,
  })
  expect(fresh.isError, textOf(fresh)).toBe(false)

  const forked = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'fork', workspace: String(workspaceA.id), sessionId: 'gate-busy',
  })
  expect(forked.isError, textOf(forked)).toBe(false)
  expect(controller.created).toHaveLength(4)
})
