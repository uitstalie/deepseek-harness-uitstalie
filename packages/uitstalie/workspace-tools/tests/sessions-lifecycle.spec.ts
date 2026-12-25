/**
 * Session lifecycle of the workspace toolset: every action of `workspace_sessions`
 * beyond `list`/`get` runs through a real tool call against a recording Session
 * controller stub and the real workspace registry.
 *
 * The stub covers the host verbs the toolset duck-types (`create`, `prompt`,
 * `list`, `cancel`, `selectModel`, `rename`, `resolveAgent`, `fork`, `delete`);
 * the toolset itself owns the target selection, role refusal, and delivery
 * fallback rules asserted here.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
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
import { createLiveSession } from '@deepseek-ai/dsh-agent-loop-testkit'

/** One prompt the recording controller received. */
interface RecordedPrompt {
  readonly requestId: string
  readonly sessionId: string
  readonly mode: 'queue' | 'steer'
  readonly text: string
}

/** One Session row the stub reports. */
interface RecordedSession {
  readonly sessionId: string
  running: boolean
  readonly cwd: string
  readonly parentSessionId?: unknown
  readonly origin?: string
  readonly blank?: boolean
  readonly updatedAt: number
}

/** Which host verbs the recording controller exposes. */
interface ControllerOptions {
  /** Expose the optional hard cancel. */
  readonly cancel?: boolean
  /** Expose the optional model selection. */
  readonly selectModel?: boolean
  /** Expose the optional title rename. */
  readonly rename?: boolean
  /** Expose the optional Agent resolution. */
  readonly resolveAgent?: boolean
  /** Expose the optional fork. */
  readonly fork?: boolean
  /** Expose the optional hard delete; omitted mirrors current hosts. */
  readonly deleteApi?: boolean
}

/** A recording stand-in for the host Session controller. */
class RecordingController {
  /** Every create request, in call order. */
  readonly created: { readonly workspaceId?: string; readonly agentPreset?: string }[] = []
  /** Every admitted prompt, in call order. */
  readonly prompts: RecordedPrompt[] = []
  /** Every cancelled Session, in call order. */
  readonly cancelled: string[] = []
  /** Every model selection, in call order. */
  readonly selected: {
    readonly sessionId: string
    readonly provider: string
    readonly model: string
    readonly reasoningEffort?: string
  }[] = []
  /** Every renamed Session, in call order. */
  readonly renamed: { readonly sessionId: string; readonly title: string }[] = []
  /** Every fork request, in call order. */
  readonly forked: { readonly sessionId: string; readonly atSeq?: number }[] = []
  /** Every deleted Session, in call order. */
  readonly deleted: string[] = []

  private readonly sessions: RecordedSession[] = []
  private counter = 0

  /**
   * @param registry - the mounted workspace registry, so a created Session is attached.
   * @param options - which optional verbs this deployment exposes.
   */
  constructor(
    private readonly registry: TestWorkspaceRegistry,
  ) {}

  /** Create one Session attached to the requested workspace. */
  async create(request: {
    readonly workspaceId?: string
    readonly agentPreset?: string
  }): Promise<{ readonly sessionId: string }> {
    this.created.push(request)
    this.counter += 1
    const sessionId = `session-${String(this.counter)}`
    const workspace = this.workspaceOf(request.workspaceId)
    if (workspace !== undefined) await workspace.attachSession(SessionId(sessionId))
    this.sessions.push({
      sessionId,
      running: true,
      cwd: workspace?.path ?? '',
      updatedAt: Date.now() + this.counter,
    })
    return { sessionId }
  }

  /** Admit one prompt and record its exact text and mode. */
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
      text: request.content.map(part => part.type === 'text' ? part.text : '').join(''),
    })
    return { accepted: true }
  }

  /** Report every Session row. */
  async list(): Promise<{ readonly items: readonly RecordedSession[] }> {
    return {
      items: this.sessions.map(session => ({ ...session })),
    }
  }

  /** Stop one Session's running turn. */
  async cancel(request: { readonly sessionId: string }): Promise<{ readonly accepted: boolean }> {
    this.cancelled.push(request.sessionId)
    this.rowOf(request.sessionId).running = false
    return { accepted: true }
  }

  /** Record one model selection. */
  async selectModel(request: {
    readonly sessionId: string
    readonly provider: string
    readonly model: string
    readonly reasoningEffort?: string
  }): Promise<{ readonly selected: { readonly provider: string; readonly model: string; readonly reasoningEffort?: string } }> {
    this.selected.push(request)
    return {
      selected: {
        provider: request.provider,
        model: request.model,
        ...request.reasoningEffort === undefined ? {} : { reasoningEffort: request.reasoningEffort },
      },
    }
  }

  /** Record one durable title. */
  async rename(request: { readonly sessionId: string; readonly title: string }): Promise<{ readonly title: string }> {
    this.renamed.push(request)
    return { title: request.title }
  }

  /** Resolve a fake Agent so compaction can reach its seam. */
  async resolveAgent(sessionId: string): Promise<{ readonly agent: unknown }> {
    return { agent: { session: { sessionId }, ctx: {} } }
  }

  /** Branch one Session into a new row in the same directory. */
  async fork(request: { readonly sessionId: string; readonly atSeq?: number }): Promise<{ readonly sessionId: string }> {
    this.forked.push(request)
    this.counter += 1
    const source = this.rowOf(request.sessionId)
    const sessionId = `session-${String(this.counter)}`
    this.sessions.push({
      sessionId,
      running: false,
      cwd: source.cwd,
      updatedAt: Date.now() + this.counter,
    })
    const workspace = this.registry.list().find(candidate => candidate.sessionIds.some(id => String(id) === request.sessionId))
    if (workspace !== undefined) await workspace.attachSession(SessionId(sessionId))
    return { sessionId }
  }

  /** Delete one stored Session row. */
  async delete(sessionId: string): Promise<void> {
    this.deleted.push(sessionId)
    const index = this.sessions.findIndex(session => session.sessionId === sessionId)
    if (index >= 0) this.sessions.splice(index, 1)
  }

  /** The Session row for one id; the specs only name Sessions they created. */
  private rowOf(sessionId: string): RecordedSession {
    const row = this.sessions.find(session => session.sessionId === sessionId)
    if (row === undefined) throw new Error(`the spec named unknown session ${sessionId}`)
    return row
  }

  /** Resolve a workspace id against the mounted registry. */
  private workspaceOf(workspaceId: string | undefined): TestWorkspace | undefined {
    return this.registry.list().find(candidate => String(candidate.id) === workspaceId) as TestWorkspace | undefined
  }
}

/** Expose the stub as the duck-typed `sessionController` service. */
function installController(
  mounted: WorkspaceToolsHarness,
  options: ControllerOptions = {},
): RecordingController {
  const resolved: Required<ControllerOptions> = {
    cancel: options.cancel ?? true,
    selectModel: options.selectModel ?? true,
    rename: options.rename ?? true,
    resolveAgent: options.resolveAgent ?? true,
    fork: options.fork ?? true,
    deleteApi: options.deleteApi ?? false,
  }
  const controller = new RecordingController(mounted.registry)
  const service: Record<string, unknown> = {
    create: controller.create.bind(controller),
    prompt: controller.prompt.bind(controller),
    list: controller.list.bind(controller),
  }
  if (resolved.cancel) service['cancel'] = controller.cancel.bind(controller)
  if (resolved.selectModel) service['selectModel'] = controller.selectModel.bind(controller)
  if (resolved.rename) service['rename'] = controller.rename.bind(controller)
  if (resolved.resolveAgent) service['resolveAgent'] = controller.resolveAgent.bind(controller)
  if (resolved.fork) service['fork'] = controller.fork.bind(controller)
  if (resolved.deleteApi) service['delete'] = controller.delete.bind(controller)
  mounted.ctx.provide('sessionController' as never, service as never)
  return controller
}

/**
 * Expose a manual compaction engine whose shadow price drops the projected
 * occupancy while the provider sample stays put, as a real compaction does:
 * it reports no usage of its own.
 */
function installCompaction(mounted: WorkspaceToolsHarness, projected: { value: number }): void {
  mounted.ctx.provide('tokenMeter' as never, {
    contextPressure: () => ({ pressureTokens: 700, projectedTokens: projected.value, contextWindow: 1000 }),
  } as never)
  mounted.ctx.provide('compaction' as never, {
    compactNow: async () => {
      projected.value = 100
      return { shadowedTokenCount: 12 }
    },
  } as never)
}

let projectA: string
let projectB: string
let home: string
let contexts: Context[]
let mounted: WorkspaceToolsHarness
let workspaceA: TestWorkspace
let workspaceB: TestWorkspace
let superAgent: Awaited<ReturnType<typeof createRoot>>
let ordinaryAgent: Awaited<ReturnType<typeof createRoot>>

beforeEach(async () => {
  projectA = await mkdtemp(join(tmpdir(), 'dsh-session-lifecycle-a-'))
  projectB = await mkdtemp(join(tmpdir(), 'dsh-session-lifecycle-b-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-session-lifecycle-home-'))
  await mkdir(join(projectA, '.git'), { recursive: true })
  await mkdir(join(projectB, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspaceA = await registerWorkspace(mounted.registry, projectA, 'lifecycle-a')
  workspaceB = await registerWorkspace(mounted.registry, projectB, 'lifecycle-b')
  superAgent = await createRoot(mounted, 'lifecycle-super', projectA, 'super')
  ordinaryAgent = await createRoot(mounted, 'lifecycle-ordinary', projectA)
  await workspaceA.attachSession(superAgent.session.id)
  await workspaceA.attachSession(ordinaryAgent.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(projectA, { recursive: true, force: true })
  await rm(projectB, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

test('start and run pass agentPreset to a new Session', async () => {
  const controller = installController(mounted)

  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read',
    workspace: String(workspaceB.id),
    task: 'review the branch',
    agentPreset: 'reviewer',
  })
  expect(started.isError).toBe(false)
  expect(controller.created).toEqual([{ workspaceId: String(workspaceB.id), agentPreset: 'reviewer' }])

  const ran = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read',
    workspace: String(workspaceB.id),
    task: 'write the report',
    agentPreset: 'actor',
  })
  expect(ran.isError).toBe(false)
  expect(controller.created[1]).toEqual({ workspaceId: String(workspaceB.id), agentPreset: 'actor' })
})

test('run refuses agentPreset when it reuses a named Session', async () => {
  installController(mounted)
  const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read',
    workspace: String(workspaceB.id),
    sessionId: 'session-1',
    text: 'continue',
    agentPreset: 'reviewer',
  })
  expect(refused.isError).toBe(true)
  expect(textOf(refused)).toContain('agentPreset')
})

test('start opens a Session in another workspace and append/prompt deliver into it', async () => {
  const controller = installController(mounted)

  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read',
    workspace: String(workspaceB.id),
    task: 'review the branch',
    title: 'code review',
    provider: 'stub',
    model: 'stub-1',
    reasoning_effort: 'high',
  })
  expect(started.isError).toBe(false)
  type StartView = {
    started: { sessionId: string; workspace: string; cwd: string; title: string; titleRecorded: boolean; admitted: boolean }
  }
  const start = (valueOf(started) as StartView).started
  expect(start.workspace).toBe(String(workspaceB.id))
  expect(start.cwd).toBe(workspaceB.path)
  expect(start.title).toBe('code review')
  expect(start.titleRecorded).toBe(true)
  expect(start.admitted).toBe(true)
  expect(controller.created).toEqual([{ workspaceId: String(workspaceB.id) }])
  expect(controller.renamed).toEqual([{ sessionId: start.sessionId, title: 'code review' }])
  expect(controller.selected).toEqual([{
    sessionId: start.sessionId,
    provider: 'stub',
    model: 'stub-1',
    reasoningEffort: 'high',
  }])
  expect(controller.prompts).toHaveLength(1)
  expect(controller.prompts[0]).toMatchObject({ sessionId: start.sessionId, mode: 'queue' })
  expect(controller.prompts[0]?.text).toMatch(/^\[workspace_session\] from super lifecycle-super in lifecycle-b/)
  expect(controller.prompts[0]?.text).toContain('review the branch')
  expect(String(workspaceB.sessionIds.at(-1))).toBe(start.sessionId)

  const appended = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'append', access: 'read',
    workspace: String(workspaceB.id),
    sessionId: start.sessionId,
    text: 'also check the tests',
    delivery: 'interrupt',
  })
  expect(appended.isError).toBe(false)
  type DeliveryView = {
    delivery: { sessionId: string; requested: string; used: string; accepted: boolean; wasRunning: boolean }
  }
  expect((valueOf(appended) as DeliveryView).delivery).toEqual({
    sessionId: start.sessionId,
    requested: 'interrupt',
    used: 'interrupt',
    accepted: true,
    wasRunning: true,
    // The stub controller's Sessions have no live Agent, so the gate cannot measure them.
    unmeasured: true,
  })
  expect(controller.prompts[1]).toMatchObject({ sessionId: start.sessionId, mode: 'steer' })
  expect(controller.prompts[1]?.text).toContain('also check the tests')

  const prompted = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'prompt', access: 'read',
    workspace: String(workspaceB.id),
    sessionId: start.sessionId,
    text: 'one clarification',
  })
  expect(prompted.isError).toBe(false)
  expect((valueOf(prompted) as DeliveryView).delivery).toMatchObject({
    sessionId: start.sessionId,
    requested: 'queue',
    used: 'queue',
    accepted: true,
  })

  const latest = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'append', access: 'read',
    workspace: String(workspaceB.id),
    sessionId: 'latest',
    text: 'continue from the latest Session',
  })
  expect(latest.isError).toBe(false)
  expect((valueOf(latest) as DeliveryView).delivery.sessionId).toBe(start.sessionId)
  expect(controller.prompts).toHaveLength(4)
})

test('a dispatched Session inherits the dispatcher permission policy', async () => {
  mounted.ctx.provide('permissionPresets' as never, { current: () => 'danger-full-access' } as never)
  mounted.ctx.provide('sandboxPolicy' as never, {
    resolve: () => ({ mode: 'danger-full-access' }),
    overrideOf: () => 'danger-full-access',
  } as never)
  mounted.ctx.provide('approval' as never, {} as never)
  let created = 0
  mounted.ctx.provide('sessionController' as never, {
    async create(): Promise<{ readonly sessionId: string }> {
      created += 1
      const sessionId = SessionId('inherited')
      await createLiveSession(mounted.ctx, { id: sessionId, meta: { cwd: workspaceB.path } })
      await workspaceB.attachSession(sessionId)
      return { sessionId }
    },
    async prompt(): Promise<{ readonly accepted: boolean }> {
      return { accepted: true }
    },
    async list(): Promise<{ readonly items: readonly never[] }> {
      return { items: [] }
    },
    async rename(request: { readonly title: string }): Promise<{ readonly title: string }> {
      return { title: request.title }
    },
  } as never)

  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read',
    workspace: String(workspaceB.id),
    task: 'run under the inherited policy',
  })
  expect(started.isError, textOf(started)).toBe(false)
  expect((valueOf(started) as { started: { sessionId: string } }).started.sessionId).toBe('inherited')
  expect(created).toBe(1)

  const inherited = mounted.ctx.sessions.get(SessionId('inherited'))
  expect(inherited).toBeDefined()
  const delegationEvents = inherited!.snapshotEvents().filter(event =>
    event.type === 'permission/preset' || event.type === 'sandbox/mode' || event.type === 'approval/policy')
  expect(delegationEvents).toMatchObject([
    { type: 'sandbox/mode', data: { mode: 'danger-full-access', source: 'delegation' } },
    { type: 'approval/policy', data: { policy: 'never', source: 'delegation' } },
    { type: 'permission/preset', data: { preset: 'danger-full-access' } },
  ])
})

test('a dispatched Session inherits the effective sandbox mode, not only an explicit override', async () => {
  mounted.ctx.provide('sandboxPolicy' as never, {
    resolve: () => ({ mode: 'workspace-write' }),
    overrideOf: () => undefined,
  } as never)
  mounted.ctx.provide('sessionController' as never, {
    async create(): Promise<{ readonly sessionId: string }> {
      const sessionId = SessionId('inherited-effective')
      await createLiveSession(mounted.ctx, { id: sessionId, meta: { cwd: workspaceB.path } })
      await workspaceB.attachSession(sessionId)
      return { sessionId }
    },
    async prompt(): Promise<{ readonly accepted: boolean }> {
      return { accepted: true }
    },
    async list(): Promise<{ readonly items: readonly never[] }> {
      return { items: [] }
    },
  } as never)

  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read',
    workspace: String(workspaceB.id),
    text: 'run under the effective mode',
    new_session: true,
  })
  expect(started.isError, textOf(started)).toBe(false)

  const inherited = mounted.ctx.sessions.get(SessionId('inherited-effective'))
  expect(inherited).toBeDefined()
  const events = inherited!.snapshotEvents()
  expect(events.filter(event => event.type === 'sandbox/mode')).toMatchObject([
    { type: 'sandbox/mode', data: { mode: 'workspace-write', source: 'delegation' } },
  ])
  // Absent services contribute no event; the dispatch still succeeds.
  expect(events.some(event => event.type === 'approval/policy')).toBe(false)
  expect(events.some(event => event.type === 'permission/preset')).toBe(false)
})

test('append without sessionId continues the latest Session', async () => {
  installController(mounted)
  const first = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'first task', title: 'first',
  })
  const second = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'second task', title: 'second',
  })
  expect(first.isError).toBe(false)
  expect(second.isError).toBe(false)
  const latestId = (valueOf(second) as { started: { sessionId: string } }).started.sessionId

  const appended = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'append', access: 'read', workspace: String(workspaceB.id), text: 'continue the latest',
  })
  expect(appended.isError, textOf(appended)).toBe(false)
  expect((valueOf(appended) as { delivery: { sessionId: string } }).delivery.sessionId).toBe(latestId)
})

test('stop cancels a running turn and admits no text', async () => {
  const controller = installController(mounted)
  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'long task', title: 'long task',
  })
  const sessionId = (valueOf(started) as { started: { sessionId: string } }).started.sessionId
  expect(controller.prompts).toHaveLength(1)

  const stopped = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'stop', workspace: String(workspaceB.id), sessionId,
  })
  expect(stopped.isError).toBe(false)
  type StopView = { stopped: { sessionId: string; accepted: boolean; wasRunning: boolean; alreadyIdle?: boolean; cancelledVia?: string } }
  expect((valueOf(stopped) as StopView).stopped).toEqual({
    sessionId,
    scope: 'turn',
    accepted: true,
    wasRunning: true,
    cancelledVia: 'controller',
    boundWork: [],
    reaped: [],
    escaped: [],
  })
  expect(controller.cancelled).toEqual([sessionId])
  expect(controller.prompts).toHaveLength(1)

  const idle = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'stop', workspace: String(workspaceB.id), sessionId,
  })
  expect(idle.isError).toBe(false)
  expect((valueOf(idle) as StopView).stopped).toMatchObject({ accepted: false, wasRunning: false, alreadyIdle: true })
  expect(controller.cancelled).toEqual([sessionId])
})

test('stop cancels work the Session owns after its own turn ended', async () => {
  const controller = installController(mounted)
  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'background work', title: 'background work',
  })
  const sessionId = (valueOf(started) as { started: { sessionId: string } }).started.sessionId
  // End the turn first: the Session is idle but still owns running work.
  await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'stop', workspace: String(workspaceB.id), sessionId,
  })
  expect(controller.cancelled).toEqual([sessionId])
  const activity = mounted.ctx.on('workspace/session-activity', async (_request, next) => [
    { kind: 'turn' as const },
    ...await next(),
  ])
  try {
    const stopped = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
      action: 'stop', workspace: String(workspaceB.id), sessionId,
    })
    expect(stopped.isError, textOf(stopped)).toBe(false)
    expect((valueOf(stopped) as {
      stopped: {
        sessionId: string
        accepted: boolean
        wasRunning: boolean
        alreadyIdle?: boolean
        cancelledVia?: string
      }
    }).stopped).toEqual({
      sessionId,
      scope: 'turn',
      accepted: true,
      wasRunning: false,
      cancelledVia: 'controller',
      boundWork: [],
      reaped: [],
      escaped: [],
    })
    expect(controller.cancelled).toEqual([sessionId, sessionId])
  } finally {
    activity()
  }
})

test('abort cancels the running turn and then delivers the follow-up text', async () => {
  const controller = installController(mounted)
  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'start the work', title: 'abort target',
  })
  const sessionId = (valueOf(started) as { started: { sessionId: string } }).started.sessionId

  const aborted = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'abort', workspace: String(workspaceB.id), sessionId, text: 'change direction',
  })
  expect(aborted.isError).toBe(false)
  type AbortView = {
    aborted: { sessionId: string; accepted: boolean; resumed: boolean }
    delivery: { sessionId: string; requested: string; used: string; accepted: boolean; wasRunning: boolean }
  }
  const value = valueOf(aborted) as AbortView
  expect(value.aborted).toEqual({ sessionId, accepted: true, resumed: true })
  expect(value.delivery).toEqual({
    sessionId,
    requested: 'queue',
    used: 'queue',
    accepted: true,
    wasRunning: false,
    // The stub controller's Sessions have no live Agent, so the gate cannot measure them.
    unmeasured: true,
  })
  expect(controller.cancelled).toEqual([sessionId])
  expect(controller.prompts).toHaveLength(2)
  expect(controller.prompts[1]).toMatchObject({ sessionId, mode: 'queue' })
  expect(controller.prompts[1]?.text).toContain('change direction')

  const idle = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'abort', workspace: String(workspaceB.id), sessionId, text: 'too late',
  })
  expect(idle.isError).toBe(true)
  expect(textOf(idle)).toContain('idle')
  expect(controller.prompts).toHaveLength(2)
})

test('fork, archive, compact, and delete each run through the host', async () => {
  const controller = installController(mounted, { deleteApi: true })
  const projected = { value: 300 }
  installCompaction(mounted, projected)
  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'branch me', title: 'branch source',
  })
  const sessionId = (valueOf(started) as { started: { sessionId: string } }).started.sessionId

  const forked = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'fork', workspace: String(workspaceB.id), sessionId, atSeq: 4,
  })
  expect(forked.isError).toBe(false)
  type ForkView = { forked: { sessionId: string; forkedFrom: string; atSeq?: number } }
  const fork = (valueOf(forked) as ForkView).forked
  expect(fork.forkedFrom).toBe(sessionId)
  expect(fork.sessionId).not.toBe(sessionId)
  expect(fork.atSeq).toBe(4)
  expect(controller.forked).toEqual([{ sessionId, atSeq: 4 }])

  const archived = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'archive', workspace: String(workspaceB.id), sessionId,
  })
  expect(archived.isError).toBe(false)
  expect((valueOf(archived) as { archived: { sessionId: string; archived: boolean } }).archived).toEqual({
    sessionId,
    archived: true,
  })
  expect(mounted.registry.archivedSessionIds.map(id => String(id))).toContain(sessionId)

  const compacted = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'compact', workspace: String(workspaceB.id), sessionId,
  })
  expect(compacted.isError).toBe(false)
  type CompactView = {
    compacted: {
      sessionId: string
      compacted: boolean
      shadowedTokens?: number
      before?: { tokens?: number; percent?: number }
      after?: { tokens?: number; percent?: number }
    }
  }
  // The provider sample stays at 700 of 1000 tokens (70%) across the
  // compaction; reading it would report no change at all.
  expect((valueOf(compacted) as CompactView).compacted).toMatchObject({
    sessionId,
    compacted: true,
    shadowedTokens: 12,
    before: { tokens: 300, percent: 30 },
    after: { tokens: 100, percent: 10 },
  })

  const deleted = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'delete', workspace: String(workspaceB.id), sessionId, confirm: sessionId,
  })
  expect(deleted.isError).toBe(false)
  expect((valueOf(deleted) as { deleted: { sessionId: string; deleted: boolean } }).deleted).toEqual({
    sessionId,
    deleted: true,
  })
  expect(controller.deleted).toEqual([sessionId])
})

test('delete refuses a mismatched confirm and a host without a delete API', async () => {
  const controller = installController(mounted)
  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'keep me', title: 'keep me',
  })
  const sessionId = (valueOf(started) as { started: { sessionId: string } }).started.sessionId

  const mismatch = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'delete', workspace: String(workspaceB.id), sessionId, confirm: 'session-other',
  })
  expect(mismatch.isError).toBe(true)
  expect(textOf(mismatch)).toContain('confirm')

  const unavailable = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'delete', workspace: String(workspaceB.id), sessionId, confirm: sessionId,
  })
  expect(unavailable.isError).toBe(true)
  expect(textOf(unavailable)).toContain('no Session delete API')
  expect(controller.deleted).toEqual([])
})

test('an ordinary agent writes Sessions in its own workspace but not in another one', async () => {
  const controller = installController(mounted)
  const start = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'started by the super agent', title: 'super session',
  })
  const sessionId = (valueOf(start) as { started: { sessionId: string } }).started.sessionId

  const attempts: Record<string, Record<string, unknown>> = {
    start: { action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'task', title: 'title' },
    append: { action: 'append', access: 'read', workspace: String(workspaceB.id), sessionId, text: 'text' },
    prompt: { action: 'prompt', access: 'read', workspace: String(workspaceB.id), sessionId, text: 'text' },
    stop: { action: 'stop', workspace: String(workspaceB.id), sessionId },
    abort: { action: 'abort', workspace: String(workspaceB.id), sessionId, text: 'text' },
    fork: { action: 'fork', workspace: String(workspaceB.id), sessionId },
    archive: { action: 'archive', workspace: String(workspaceB.id), sessionId },
    compact: { action: 'compact', workspace: String(workspaceB.id), sessionId },
    delete: { action: 'delete', workspace: String(workspaceB.id), sessionId, confirm: sessionId },
  }
  const before = {
    created: controller.created.length,
    prompts: controller.prompts.length,
    cancelled: controller.cancelled.length,
    forked: controller.forked.length,
    deleted: controller.deleted.length,
  }
  for (const [action, args] of Object.entries(attempts)) {
    const refused = await callTool(mounted.ctx, ordinaryAgent, 'workspace_sessions', args)
    expect(refused.isError, `${action} must be refused for an ordinary agent`).toBe(true)
    expect(textOf(refused)).toContain('super agent')
  }
  expect({
    created: controller.created.length,
    prompts: controller.prompts.length,
    cancelled: controller.cancelled.length,
    forked: controller.forked.length,
    deleted: controller.deleted.length,
  }).toEqual(before)

  const read = await callTool(mounted.ctx, ordinaryAgent, 'workspace_sessions', { action: 'get', sessionId: String(ordinaryAgent.id) })
  expect(read.isError).toBe(false)
  const list = await callTool(mounted.ctx, ordinaryAgent, 'workspace_sessions', { action: 'list' })
  expect(list.isError).toBe(false)
  expect((valueOf(list) as { items: { sessionId: string }[] }).items.some(item => item.sessionId === String(ordinaryAgent.id))).toBe(true)
})

test('an ordinary agent may start, prompt, and stop a Session in its own workspace', async () => {
  const controller = installController(mounted)
  const started = await callTool(mounted.ctx, ordinaryAgent, 'workspace_sessions', {
    action: 'start', access: 'read', task: 'ordinary task', title: 'ordinary session',
  })
  expect(started.isError).toBe(false)
  const sessionId = (valueOf(started) as { started: { sessionId: string } }).started.sessionId
  expect(controller.created).toHaveLength(1)

  const prompted = await callTool(mounted.ctx, ordinaryAgent, 'workspace_sessions', {
    action: 'prompt', access: 'read', sessionId, text: 'ordinary follow-up',
  })
  expect(prompted.isError).toBe(false)

  const stopped = await callTool(mounted.ctx, ordinaryAgent, 'workspace_sessions', { action: 'stop', sessionId })
  expect(stopped.isError).toBe(false)
  expect(controller.cancelled).toHaveLength(1)
})

test('the roster attributes a UI-created Session to the user and reflects a manual archive', async () => {
  const uiSession = await createRoot(mounted, 'roster-ui', projectA)
  await workspaceA.attachSession(uiSession.session.id)

  type Row = {
    sessionId: string
    createdBy?: string
    role?: string
    workspaceTitle?: string
    archived?: boolean
    archivedBy?: string
    archivedAt?: string
  }
  const listOf = async (): Promise<Row[]> => {
    const result = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
      action: 'list', workspace: String(workspaceA.id),
    })
    expect(result.isError).toBe(false)
    return (valueOf(result) as { items: Row[] }).items
  }

  const row = (await listOf()).find(item => item.sessionId === 'roster-ui')
  expect(row).toMatchObject({ createdBy: 'user', role: 'agent', archived: false, workspaceTitle: 'lifecycle-a' })

  // The person archives from the UI: the registry updates, no tool call runs.
  await mounted.registry.archiveSession(uiSession.session.id)

  const archivedRow = (await listOf()).find(item => item.sessionId === 'roster-ui')
  expect(archivedRow?.archived).toBe(true)
  expect(archivedRow?.archivedBy).toBe('user')
  expect(archivedRow?.archivedAt).toBeTypeOf('string')

  // A manual unarchive clears the archive stamp; the roster reflects current state.
  mounted.registry.archivedSessionIds = mounted.registry.archivedSessionIds
    .filter(id => String(id) !== 'roster-ui')
  const unarchivedRow = (await listOf()).find(item => item.sessionId === 'roster-ui')
  expect(unarchivedRow?.archived).toBe(false)
  expect(unarchivedRow?.archivedBy).toBeUndefined()
  expect(unarchivedRow?.archivedAt).toBeUndefined()
})

test('a tool archive records the calling agent as the archiver', async () => {
  installController(mounted)
  const victim = await createRoot(mounted, 'roster-victim', projectA)
  await workspaceA.attachSession(victim.session.id)
  // A read first records the entry as user-created; the tool archive then stamps the actor.
  await callTool(mounted.ctx, superAgent, 'workspace_sessions', { action: 'list', workspace: String(workspaceA.id) })

  const archived = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'archive', workspace: String(workspaceA.id), sessionId: 'roster-victim',
  })
  expect(archived.isError, textOf(archived)).toBe(false)

  const read = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'get', workspace: String(workspaceA.id), sessionId: 'roster-victim',
  })
  expect(read.isError).toBe(false)
  expect((valueOf(read) as { session: { archived: boolean; archivedBy?: string } }).session)
    .toMatchObject({ archived: true, archivedBy: 'agent:lifecycle-super' })
})

test('start derives a title when none is given', async () => {
  installController(mounted)
  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'implement the parser',
  })
  expect(started.isError).toBe(false)
  expect((valueOf(started) as { started: { title: string } }).started.title).toContain('implement the parser')
})

test('run starts a new Session when sessionId is omitted', async () => {
  const controller = installController(mounted)
  const first = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceB.id), text: 'first dispatch',
  })
  expect(first.isError, textOf(first)).toBe(false)
  const started = (valueOf(first) as { started: { sessionId: string; title: string } }).started
  expect(started.sessionId).toBe('session-1')
  expect(started.title).toContain('first dispatch')
  expect(controller.created).toHaveLength(1)

  const second = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceB.id), text: 'second dispatch',
  })
  expect(second.isError, textOf(second)).toBe(false)
  const next = (valueOf(second) as { started: { sessionId: string } }).started
  expect(next.sessionId).not.toBe(started.sessionId)
  expect(controller.created).toHaveLength(2)
  expect(controller.prompts).toHaveLength(2)
  expect(controller.prompts.at(-1)?.sessionId).toBe(next.sessionId)
  expect(controller.prompts.at(-1)?.text).toContain('second dispatch')
})

test('run with an unknown sessionId refuses instead of starting a Session', async () => {
  const controller = installController(mounted)
  await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'a real Session', title: 'a real Session',
  })
  const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceB.id), sessionId: 'missing-session', text: 'follow up',
  })
  expect(refused.isError).toBe(true)
  expect(refused).toMatchObject({ error: { info: { code: 'WORKSPACE_RECORD_NOT_FOUND' } } })
  expect(textOf(refused)).toContain('holds no Session')
  expect(controller.created).toHaveLength(1)
  expect(controller.prompts).toHaveLength(1)
})

test('run with an explicit sessionId prompts that Session', async () => {
  const controller = installController(mounted)
  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'explicit target', title: 'explicit target',
  })
  const sessionId = (valueOf(started) as { started: { sessionId: string } }).started.sessionId

  const followUp = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceB.id), sessionId, text: 'follow up',
  })
  expect(followUp.isError, textOf(followUp)).toBe(false)
  expect(controller.created).toHaveLength(1)
  expect(controller.prompts.at(-1)?.sessionId).toBe(sessionId)
  expect(controller.prompts.at(-1)?.text).toContain('follow up')
})

test('run with new_session: true starts a fresh Session even when one exists', async () => {
  const controller = installController(mounted)
  const first = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceB.id), text: 'first dispatch',
  })
  const firstId = (valueOf(first) as { started: { sessionId: string } }).started.sessionId

  const fresh = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceB.id), text: 'isolated dispatch', new_session: true,
  })
  expect(fresh.isError, textOf(fresh)).toBe(false)
  const freshId = (valueOf(fresh) as { started: { sessionId: string } }).started.sessionId
  expect(freshId).not.toBe(firstId)
  expect(controller.created).toHaveLength(2)
  expect(controller.prompts.at(-1)?.sessionId).toBe(freshId)
})

test('run refuses new_session: true together with an explicit target', async () => {
  const controller = installController(mounted)
  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'explicit target', title: 'explicit target',
  })
  const sessionId = (valueOf(started) as { started: { sessionId: string } }).started.sessionId

  const refused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceB.id), text: 'ambiguous', new_session: true, sessionId,
  })
  expect(refused.isError).toBe(true)
  expect(textOf(refused)).toContain('omit sessionId')
  expect(controller.created).toHaveLength(1)
})

test('start records the calling agent as the creator in the roster sidecar', async () => {
  installController(mounted)
  const started = await callTool(mounted.ctx, ordinaryAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceA.id), task: 'roster task', title: 'Roster started',
  })
  expect(started.isError).toBe(false)
  const sessionId = (valueOf(started) as { started: { sessionId: string } }).started.sessionId
  const entry = JSON.parse(await readFile(
    join(home, 'workspaces', String(workspaceA.id), 'sessions', `${sessionId}.json`),
    'utf8',
  )) as { createdBy?: string; workspaceId?: string }
  expect(entry).toMatchObject({ createdBy: 'agent:lifecycle-ordinary', workspaceId: String(workspaceA.id) })
})

test('start and run accept a structured handover that generates the first task', async () => {
  const controller = installController(mounted)
  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read',
    workspace: String(workspaceB.id),
    handover: {
      oldSessionId: 'old-session-1',
      whatToCheck: 'the review checklist in the old session',
      completed: 'port the module',
      state: 'branch cli-desktop, HEAD abc123, clean tree',
      keyPaths: ['packages/a.ts', 'packages/b.ts'],
      nextStep: 'run the focused tests',
    },
  })
  expect(started.isError, textOf(started)).toBe(false)
  const prompt = controller.prompts.at(-1)
  expect(prompt?.text).toContain('Handover:')
  expect(prompt?.text).toContain('- Completed: port the module')
  expect(prompt?.text).toContain('- State: branch cli-desktop, HEAD abc123, clean tree')
  expect(prompt?.text).toContain('- Key paths: packages/a.ts, packages/b.ts')
  expect(prompt?.text).toContain('- Next step: run the focused tests')
  expect(prompt?.text).toContain('- Old Session: old-session-1')
  expect(prompt?.text).toContain('- What to check there: the review checklist in the old session')
  expect(controller.renamed.at(-1)?.title).toBe('run the focused tests')
  expect(valueOf(started)).toMatchObject({
    scope: { requested: String(workspaceB.id), resolved: String(workspaceB.id), defaulted: false },
  })

  const ran = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read',
    workspace: String(workspaceB.id),
    text: 'also read the design note',
    handover: {
      completed: 'collect the notes',
      state: 'branch cli-desktop, uncommitted notes',
      keyPaths: ['docs/design/v4/2026-12-06-设计改进.md'],
      nextStep: 'summarize the gaps',
    },
  })
  expect(ran.isError, textOf(ran)).toBe(false)
  expect(controller.prompts.at(-1)?.text).toContain('Task: also read the design note')
})

test('start and run refuse an incomplete handover and handover on a reused Session', async () => {
  const controller = installController(mounted)
  const missing = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read',
    workspace: String(workspaceB.id),
    handover: { completed: '', state: 's', keyPaths: [], nextStep: 'n' },
  })
  expect(missing.isError).toBe(true)
  expect(textOf(missing)).toContain('handover.completed')
  expect(textOf(missing)).toContain('handover.keyPaths')

  const paired = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read',
    workspace: String(workspaceB.id),
    handover: { oldSessionId: 'old-1', completed: 'c', state: 's', keyPaths: ['a'], nextStep: 'n' },
  })
  expect(paired.isError).toBe(true)
  expect(textOf(paired)).toContain('oldSessionId and whatToCheck are supplied together')

  const started = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'target',
  })
  const sessionId = (valueOf(started) as { started: { sessionId: string } }).started.sessionId
  const reused = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read',
    workspace: String(workspaceB.id),
    sessionId,
    text: 'continue',
    handover: { completed: 'c', state: 's', keyPaths: ['a'], nextStep: 'n' },
  })
  expect(reused.isError).toBe(true)
  expect(textOf(reused)).toContain('handover applies only to a new Session')
  expect(controller.created).toHaveLength(1)
})

test('run and start report requested, resolved, and defaulted workspace scope', async () => {
  installController(mounted)
  const named = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'start', access: 'read', workspace: String(workspaceB.id), task: 'named scope',
  })
  expect(valueOf(named)).toMatchObject({
    scope: { requested: String(workspaceB.id), resolved: String(workspaceB.id), defaulted: false },
  })
  expect(textOf(named)).toContain('Scope:')
  expect(textOf(named)).toContain('requested')

  const defaulted = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', text: 'default scope',
  })
  expect(valueOf(defaulted)).toMatchObject({
    scope: { resolved: String(workspaceA.id), defaulted: true },
  })
  expect(textOf(defaulted)).toContain('defaulted from the caller')
})

test('a taskId dispatch must cover the task acceptance points', async () => {
  installController(mounted)
  const created = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'create',
    workspace: String(workspaceA.id),
    goal: 'ship the structured dispatch changes',
    acceptance: ['add the handover tests', 'report the scope'],
    boundaries: ['no force push'],
  })
  const taskId = (valueOf(created) as { taskId: string }).taskId
  const uncovered = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read', workspace: String(workspaceA.id), text: 'do the work', taskId,
  })
  expect(uncovered.isError).toBe(true)
  expect(textOf(uncovered)).toContain('does not cover its acceptance point')
  expect(textOf(uncovered)).toContain('add the handover tests')

  const accepted = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read',
    workspace: String(workspaceA.id),
    text: 'ship it: add the handover tests and report the scope',
    taskId,
  })
  expect(accepted.isError, textOf(accepted)).toBe(false)

  const repeated = await callTool(mounted.ctx, superAgent, 'workspace_sessions', {
    action: 'run', access: 'read',
    workspace: String(workspaceA.id),
    text: 'ship it again: add the handover tests and report the scope',
    taskId,
  })
  expect(repeated.isError, textOf(repeated)).toBe(false)
})
