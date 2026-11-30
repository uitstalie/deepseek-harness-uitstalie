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

test('a 31% idle target is refused before admission with a compact remedy', async () => {
  await targetAgent('gate-idle', false)
  installMeter(mounted, 310, 1000)

  // The roster reports the same measurement the gate enforces.
  const listed = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'list', workspace: String(workspaceA.id),
  })
  expect(listed.isError, textOf(listed)).toBe(false)
  const row = (valueOf(listed) as { items: { sessionId: string; contextUsage?: unknown }[] })
    .items.find(item => item.sessionId === 'gate-idle')
  expect(row?.contextUsage).toEqual({ tokens: 310, window: 1000, percent: 31 })

  const attempts: Record<string, Record<string, unknown>> = {
    run: { action: 'run', workspace: String(workspaceA.id), sessionId: 'gate-idle', text: 'do the task' },
    append: { action: 'append', workspace: String(workspaceA.id), sessionId: 'gate-idle', text: 'do the task' },
    prompt: { action: 'prompt', workspace: String(workspaceA.id), sessionId: 'gate-idle', text: 'do the task' },
  }
  for (const [action, args] of Object.entries(attempts)) {
    const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', args)
    expect(refused.isError, `${action} must be refused at 31%`).toBe(true)
    expect(refused).toMatchObject({ error: { info: { code: 'WORKSPACE_SESSION_CONTEXT_GATE' } } })
    const body = textOf(refused)
    expect(body).toContain('sessionId=gate-idle')
    expect(body).toContain('percent=31')
    expect(body).toContain('tokens=310')
    expect(body).toContain('window=1000')
    expect(body).toContain('threshold=30')
    expect(body).toContain('{"action":"compact","sessionId":"gate-idle"}')
    expect(body).not.toContain('"action":"stop"')
    expect(body).toContain('Nothing was delivered')
  }
  expect(controller.prompts).toHaveLength(0)
})

test('a 29% target is delivered', async () => {
  await targetAgent('gate-just-under', false)
  installMeter(mounted, 290, 1000)

  const delivered = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspaceA.id), sessionId: 'gate-just-under', text: 'do the task',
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
    action: 'run', workspace: String(workspaceA.id), sessionId: 'gate-unmeasured', text: 'do the task',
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
    action: 'run', workspace: String(workspaceA.id), sessionId: 'gate-running', text: 'do the task',
  })
  expect(refused.isError).toBe(true)
  const body = textOf(refused)
  const stop = body.indexOf('{"action":"stop","sessionId":"gate-running"}')
  const compact = body.indexOf('{"action":"compact","sessionId":"gate-running"}')
  expect(stop).toBeGreaterThanOrEqual(0)
  expect(compact).toBeGreaterThan(stop)
  expect(body).toContain('then retry this call')

  // abort would cancel the running turn first; the gate must refuse before that.
  const aborted = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'abort', workspace: String(workspaceA.id), sessionId: 'gate-running', text: 'change direction',
  })
  expect(aborted.isError).toBe(true)
  expect(textOf(aborted)).toContain('{"action":"stop","sessionId":"gate-running"}')
  expect(controller.cancelled).toHaveLength(0)
  expect(controller.prompts).toHaveLength(0)
})

test('workspace_message.send is exempt from the gate', async () => {
  const sender = await createRoot(mounted, 'gate-sender', projectA)
  await workspaceA.attachSession(sender.session.id)
  await targetAgent('gate-message-target', true)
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

  const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspaceA.id), sessionId: 'gate-no-shrink', text: 'do the task',
  })
  expect(refused.isError).toBe(true)
  const body = textOf(refused)
  expect(body).toContain('WORKSPACE_SESSION_COMPACT_NO_REDUCTION')
  expect(body).toContain('"new_session":true')
  expect(body).toContain('replace with: what was done; current state; key file paths; next step')
  expect(controller.prompts).toHaveLength(0)
})

test('the gate exempts start, new_session, fork, and a workspace with no Session to continue', async () => {
  await targetAgent('gate-busy', true)
  installMeter(mounted, 310, 1000)

  // `run` opens a Session when the workspace holds none; that path delivers no
  // text into an existing target, so the gate does not apply.
  const first = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspaceB.id), text: 'the first dispatch',
  })
  expect(first.isError, textOf(first)).toBe(false)
  expect((valueOf(first) as { started?: unknown }).started).toBeDefined()

  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', workspace: String(workspaceB.id), task: 'fresh work', title: 'fresh work',
  })
  expect(started.isError, textOf(started)).toBe(false)

  const fresh = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', workspace: String(workspaceB.id), text: 'isolated work', new_session: true,
  })
  expect(fresh.isError, textOf(fresh)).toBe(false)

  const forked = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'fork', workspace: String(workspaceA.id), sessionId: 'gate-busy',
  })
  expect(forked.isError, textOf(forked)).toBe(false)
  expect(controller.created).toHaveLength(4)
})
