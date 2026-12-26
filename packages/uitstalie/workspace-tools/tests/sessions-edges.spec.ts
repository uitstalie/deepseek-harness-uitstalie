/**
 * Edge cases of `workspace_sessions`: argument validation, model routing,
 * cross-workspace authorization, controller capability gaps, the lifecycle
 * branches (stop/abort/fork/archive/delete/compact), and the summary/fact
 * projection and render paths.
 *
 * The composition spec (`sessions-lifecycle.spec.ts`) covers the ordinary
 * dispatch flow; these cases pin the refusals, the missing host APIs, the
 * turn-end reasons, and the render branches.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import { createLiveSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  objectValue,
  registerWorkspace,
  seedRecord,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

const AT = '2026-12-14T00:00:00.000Z'

interface RecordedPrompt {
  readonly sessionId: string
  readonly mode: 'queue' | 'steer'
  readonly text: string
}

/** One Session row the stub controller reports. */
interface RecordedRow {
  readonly sessionId: string
  running: boolean
  readonly cwd: string
  readonly parentSessionId?: unknown
  readonly origin?: string
  readonly blank?: boolean
  readonly updatedAt?: number
}

/** A recording stand-in for the host Session controller. */
class RecordingController {
  readonly created: { readonly workspaceId?: string; readonly agentPreset?: string }[] = []
  readonly prompts: RecordedPrompt[] = []
  readonly cancelled: string[] = []
  readonly selected: { readonly sessionId: string; readonly provider: string; readonly model: string }[] = []
  readonly renamed: { readonly sessionId: string; readonly title: string }[] = []
  readonly forked: { readonly sessionId: string; readonly atSeq?: number }[] = []
  readonly deleted: string[] = []
  acceptPrompt = true
  renameError: Error | undefined
  selectModelError: Error | undefined
  forkError: Error | undefined
  deleteError: Error | undefined
  cancelError: Error | undefined
  resolveAgentResult: { readonly agent: unknown; readonly error?: unknown } | undefined
  resolveAgentError: Error | undefined

  private readonly sessions: RecordedRow[] = []
  private counter = 0

  /**
   * @param registry - mounted workspace registry, so created Sessions attach.
   */
  constructor(private readonly registry: TestWorkspaceRegistryLike) {}

  /** Create one Session attached to the requested workspace. */
  async create(request: { readonly workspaceId?: string; readonly agentPreset?: string }): Promise<{ readonly sessionId: string }> {
    this.created.push(request)
    this.counter += 1
    const sessionId = `session-${String(this.counter)}`
    const workspace = this.workspaceOf(request.workspaceId)
    if (workspace !== undefined) await workspace.attachSession(SessionId(sessionId))
    this.sessions.push({ sessionId, running: true, cwd: (workspace as TestWorkspace | undefined)?.path ?? '', updatedAt: Date.now() + this.counter })
    return { sessionId }
  }

  /** Admit one prompt. */
  async prompt(request: { readonly sessionId: string; readonly mode: 'queue' | 'steer'; readonly content: readonly { readonly type: 'text'; readonly text: string }[] }): Promise<{ readonly accepted: boolean }> {
    this.prompts.push({
      sessionId: request.sessionId,
      mode: request.mode,
      text: request.content.map(part => part.type === 'text' ? part.text : '').join(''),
    })
    return { accepted: this.acceptPrompt }
  }

  /** Report every Session row. */
  async list(): Promise<{ readonly items: readonly RecordedRow[] }> {
    return { items: this.sessions.map(session => ({ ...session })) }
  }

  /** Stop one Session's turn. */
  async cancel(request: { readonly sessionId: string }): Promise<{ readonly accepted: boolean }> {
    if (this.cancelError !== undefined) throw this.cancelError
    this.cancelled.push(request.sessionId)
    if (this.cancelError === undefined) {
      const row = this.sessions.find(session => session.sessionId === request.sessionId)
      if (row !== undefined) row.running = false
    }
    return { accepted: true }
  }

  /** Record a model selection. */
  async selectModel(request: { readonly sessionId: string; readonly provider: string; readonly model: string }): Promise<unknown> {
    if (this.selectModelError !== undefined) throw this.selectModelError
    this.selected.push(request)
    return { selected: { provider: request.provider, model: request.model } }
  }

  /** Record a durable title. */
  async rename(request: { readonly sessionId: string; readonly title: string }): Promise<{ readonly title: string }> {
    if (this.renameError !== undefined) throw this.renameError
    this.renamed.push(request)
    return { title: request.title }
  }

  /** Resolve the Agent a compaction addresses. */
  async resolveAgent(sessionId: string): Promise<{ readonly agent: unknown; readonly error?: unknown }> {
    if (this.resolveAgentError !== undefined) throw this.resolveAgentError
    if (this.resolveAgentResult !== undefined) return this.resolveAgentResult
    return { agent: { session: { sessionId }, ctx: {} } }
  }

  /** Branch one Session into a new row. */
  async fork(request: { readonly sessionId: string; readonly atSeq?: number }): Promise<{ readonly sessionId: string }> {
    if (this.forkError !== undefined) throw this.forkError
    this.forked.push(request)
    this.counter += 1
    const sessionId = `session-${String(this.counter)}`
    this.sessions.push({ sessionId, running: false, cwd: '', updatedAt: Date.now() + this.counter })
    for (const candidate of this.registry.list()) {
      if (candidate.sessionIds.some(id => String(id) === request.sessionId)) await candidate.attachSession(SessionId(sessionId))
    }
    return { sessionId }
  }

  /** Delete one stored Session row. */
  async delete(sessionId: string): Promise<void> {
    if (this.deleteError !== undefined) throw this.deleteError
    this.deleted.push(sessionId)
    const index = this.sessions.findIndex(session => session.sessionId === sessionId)
    if (index >= 0) this.sessions.splice(index, 1)
  }

  /** Resolve a workspace id against the mounted registry. */
  private workspaceOf(workspaceId: string | undefined): Workspace | undefined {
    return this.registry.list().find(candidate => String(candidate.id) === workspaceId)
  }
}

interface TestWorkspaceRegistryLike {
  list(): Workspace[]
}

interface ControllerOptions {
  readonly cancel?: boolean
  readonly selectModel?: boolean
  readonly rename?: boolean
  readonly resolveAgent?: boolean
  readonly fork?: boolean
  readonly deleteApi?: boolean
}

/**
 * Expose the stub as the duck-typed `sessionController` service.
 * @param mounted - mounted composition.
 * @param options - which optional verbs the host exposes.
 * @returns the recording controller.
 */
function installController(mounted: WorkspaceToolsHarness, options: ControllerOptions = {}): RecordingController {
  const controller = new RecordingController(mounted.registry)
  const service: Record<string, unknown> = {
    create: controller.create.bind(controller),
    prompt: controller.prompt.bind(controller),
    list: controller.list.bind(controller),
  }
  if (options.cancel ?? true) service['cancel'] = controller.cancel.bind(controller)
  if (options.selectModel ?? true) service['selectModel'] = controller.selectModel.bind(controller)
  if (options.rename ?? true) service['rename'] = controller.rename.bind(controller)
  if (options.resolveAgent ?? true) service['resolveAgent'] = controller.resolveAgent.bind(controller)
  if (options.fork ?? true) service['fork'] = controller.fork.bind(controller)
  if (options.deleteApi ?? false) service['delete'] = controller.delete.bind(controller)
  mounted.ctx.provide('sessionController' as never, service as never)
  return controller
}

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let other: string
let workspace: TestWorkspace
let elsewhere: TestWorkspace
let superAgent: Agent
let ordinaryAgent: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-sessions-edges-'))
  other = await mkdtemp(join(tmpdir(), 'dsh-sessions-edges-other-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-sessions-edges-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  await mkdir(join(other, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'sessions-edges')
  elsewhere = await registerWorkspace(mounted.registry, other, 'sessions-edges-other')
  superAgent = await createRoot(mounted, 'sessions-edges-super', project, 'super')
  ordinaryAgent = await createRoot(mounted, 'sessions-edges-ordinary', project)
  await workspace.attachSession(superAgent.session.id)
  await workspace.attachSession(ordinaryAgent.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(other, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/**
 * Call the sessions tool as one agent.
 * @param agent - calling agent.
 * @param args - tool arguments.
 * @returns the tool result.
 */
async function sessions(agent: Agent, args: Record<string, unknown>) {
  return await callTool(mounted.ctx, agent, 'workspace_sessions', args)
}

/**
 * Append one raw event to a Session log.
 * @param agent - Session owner.
 * @param type - event type.
 * @param data - event payload.
 */
function appendEvent(agent: Agent, type: string, data: Record<string, unknown>): void {
  const session = agent.session
  if (type === 'assistant/message') {
    session.append([[type, data, { surfaceOp: 'append' }] as never])
    return
  }
  session.append([[type, data] as never])
}

/**
 * Create one Session attached to the caller's workspace with its events.
 * @param id - session id.
 * @param events - events to append in order.
 * @returns the created agent.
 */
async function seedSession(id: string, events: readonly (readonly [string, Record<string, unknown>])[] = []): Promise<Agent> {
  const agent = await createRoot(mounted, id, project)
  await workspace.attachSession(agent.session.id)
  for (const [type, data] of events) appendEvent(agent, type, data)
  return agent
}

/**
 * Write one durable task record.
 * @param taskId - task identity.
 * @param overrides - fields the case varies.
 */
async function seedTask(taskId: string, overrides: Record<string, unknown> = {}): Promise<void> {
  await seedRecord(mounted, `workspaces/${String(workspace.id)}/tasks/${taskId}.json`, {
    taskId,
    workspaceId: String(workspace.id),
    title: taskId,
    goal: `goal of ${taskId}`,
    acceptance: [],
    boundaries: [],
    status: 'pending',
    createdAt: AT,
    updatedAt: AT,
    requestId: `request-${taskId}`,
    receipts: [],
    artifactIds: [],
    ...overrides,
  })
}

test('lifecycle arguments are validated before any write, naming every misplaced option', async () => {
  const cases: readonly [Record<string, unknown>, string][] = [
    [{ action: 'start', access: 'read', workspace: String(workspace.id) }, 'requires task'],
    [{ action: 'run', access: 'read', workspace: String(workspace.id) }, 'requires text (or task for a new Session)'],
    [{ action: 'append', access: 'read', workspace: String(workspace.id) }, 'requires text'],
    [{ action: 'prompt', access: 'read', workspace: String(workspace.id) }, 'requires sessionId'],
    [{ action: 'abort', workspace: String(workspace.id) }, 'requires sessionId'],
    [{ action: 'stop', workspace: String(workspace.id) }, 'requires sessionId'],
    [{ action: 'fork', workspace: String(workspace.id) }, 'requires sessionId'],
    [{ action: 'archive', workspace: String(workspace.id) }, 'requires sessionId'],
    [{ action: 'compact', workspace: String(workspace.id) }, 'requires sessionId'],
    [{ action: 'delete', workspace: String(workspace.id) }, 'requires sessionId'],
    [{ action: 'start', access: 'read', workspace: String(workspace.id), task: 't', delivery: 'queue' }, 'delivery is accepted only by append, prompt, and run'],
    [{ action: 'start', access: 'read', workspace: String(workspace.id), task: 't', atSeq: 1 }, 'atSeq is accepted only by fork'],
    [{ action: 'start', access: 'read', workspace: String(workspace.id), task: 't', new_session: true }, 'new_session is accepted only by run'],
    [{ action: 'append', access: 'read', workspace: String(workspace.id), text: 'x', agentPreset: 'reviewer' }, 'agentPreset is accepted only by run and start'],
    [{ action: 'append', access: 'read', workspace: String(workspace.id), text: 'x', taskId: 'task-1' }, 'taskId is accepted only by run and start'],
    [{ action: 'stop', workspace: String(workspace.id), sessionId: 's', provider: 'p' }, 'provider, model, and reasoning_effort are accepted only by'],
    [{ action: 'run', access: 'read', workspace: String(workspace.id), text: 'x', sessionId: 'session-1', agentPreset: 'reviewer' }, 'run reuses the named Session'],
    [{ action: 'run', access: 'read', workspace: String(workspace.id), text: 'x', sessionId: 'session-1', new_session: true }, 'run with new_session: true starts a fresh Session'],
  ]
  for (const [args, message] of cases) {
    const result = await sessions(superAgent, args)
    expect(result.isError, JSON.stringify(args)).toBe(true)
    expect(textOf(result)).toContain(message)
  }

  const noText = await sessions(superAgent, { action: 'prompt', access: 'read', workspace: String(workspace.id), sessionId: 's' })
  expect(textOf(noText)).toContain('requires text')
  const noConfirm = await sessions(superAgent, { action: 'delete', workspace: String(workspace.id), sessionId: 's' })
  expect(textOf(noConfirm)).toContain('requires confirm')
})

test('a lifecycle model route needs both provider and model, and the host selection API', async () => {
  installController(mounted)
  const modelOnly = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 't', model: 'm' })
  expect(textOf(modelOnly)).toContain('provider is required when model or reasoning_effort is supplied')
  const providerOnly = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 't', provider: 'p' })
  expect(textOf(providerOnly)).toContain('model is required when provider or reasoning_effort is supplied')
  const blankEffort = await sessions(superAgent, {
    action: 'start', access: 'read', workspace: String(workspace.id), task: 't', provider: 'p', model: 'm', reasoning_effort: '  ',
  })
  expect(textOf(blankEffort)).toContain('reasoning_effort must be non-empty when supplied')
  const effortOnly = await sessions(superAgent, {
    action: 'start', access: 'read', workspace: String(workspace.id), task: 't', reasoning_effort: 'high',
  })
  expect(textOf(effortOnly)).toContain('reasoning_effort requires provider and model')
})

test('a host without model selection refuses a requested route', async () => {
  installController(mounted, { selectModel: false })
  const noSelectionApi = await sessions(superAgent, {
    action: 'start', access: 'read', workspace: String(workspace.id), task: 't', provider: 'p', model: 'm',
  })
  expect(noSelectionApi.isError).toBe(true)
  expect(textOf(noSelectionApi)).toContain('no Session model-selection API')
})

test('a model selection the host rejects is reported with the route it named', async () => {
  const controller = installController(mounted)
  controller.selectModelError = new Error('unknown model')
  const result = await sessions(superAgent, {
    action: 'start', access: 'read', workspace: String(workspace.id), task: 't', provider: 'p', model: 'm',
  })
  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('the host rejected the model selection p/m')
  expect(textOf(result)).toContain('unknown model')
})

test('a lifecycle call from another workspace needs the super agent and a mounted controller', async () => {
  const denied = await sessions(ordinaryAgent, {
    action: 'start', access: 'read', workspace: String(elsewhere.id), task: 't',
  })
  expect(denied.isError).toBe(true)
  expect(textOf(denied)).toContain('requires the super agent')

  const noController = await sessions(superAgent, {
    action: 'start', access: 'read', workspace: String(workspace.id), task: 't',
  })
  expect(noController.isError).toBe(true)
  expect(textOf(noController)).toContain('no Session controller')

  // A controller that lacks a required verb counts as no controller.
  mounted.ctx.provide('sessionController' as never, { create: async () => ({ sessionId: 'x' }) } as never)
  const partial = await sessions(superAgent, {
    action: 'start', access: 'read', workspace: String(workspace.id), task: 't',
  })
  expect(partial.isError).toBe(true)
  expect(textOf(partial)).toContain('no Session controller')
})

test('get requires a sessionId and list pages and renders summaries', async () => {
  const noId = await sessions(superAgent, { action: 'get', workspace: String(workspace.id) })
  expect(noId.isError).toBe(true)
  expect(textOf(noId)).toContain('requires sessionId')

  const titled = await seedSession('edges-titled', [
    ['session/title', { title: 'Titled session', messageSeqs: [], source: { kind: 'user' } }],
    ['turn/start', { turn: 3 }],
    ['assistant/message', {
      turn: 3,
      step: 1,
      message: createAssistantMessage({
        content: [{ type: 'text', text: 'Checking the read side.' }],
        source: { provider: 'stub', model: 'stub' },
      }),
      stream: [],
    }],
    ['tool/call', { turn: 3, step: 1, callId: 'call-1', name: 'bash', arguments: '{}' }],
    ['turn/end', { turn: 3, reason: { kind: 'completed' } }],
    ['session/title', { title: 'Titled session', messageSeqs: [], source: { kind: 'user' } }],
  ])
  await seedRecord(mounted, `workspaces/${String(workspace.id)}/sessions/${String(titled.session.id)}.json`, {
    sessionId: String(titled.session.id),
    workspaceId: String(workspace.id),
    createdBy: 'user',
    createdAt: AT,
    forkedFrom: 'parent-session',
    archivedBy: 'user',
    archivedAt: AT,
    observedAt: AT,
  })
  await seedTask('task-active', { targetSessionId: String(titled.session.id) })
  await seedTask('task-active-2', {
    targetSessionId: String(titled.session.id),
    updatedAt: '2026-12-14T00:02:00.000Z',
  })
  await seedTask('task-done', {
    targetSessionId: String(titled.session.id),
    status: 'done',
    updatedAt: '2026-12-14T00:01:00.000Z',
  })
  await seedTask('task-targetless')
  await seedRecord(mounted, `workspaces/${String(workspace.id)}/artifacts/edge-artifact.json`, {
    artifactId: 'edge-artifact',
    workspaceId: String(workspace.id),
    versions: [{
      artifactId: 'edge-artifact',
      workspaceId: String(workspace.id),
      path: 'reports/edge.md',
      sha256: 'a'.repeat(64),
      size: 4,
      version: 1,
      kind: 'report',
      sessionId: String(titled.session.id),
      createdAt: AT,
    }],
  })
  await seedSession('edges-blocked', [
    ['turn/start', { turn: 1 }],
    ['turn/end', { turn: 1, reason: { kind: 'blocked' } }],
  ])
  await seedSession('edges-failed', [
    ['turn/end', { turn: 1, reason: { kind: 'error', error: { message: 'boom' } } }],
  ])
  await seedSession('edges-aborted', [['turn/end', { turn: 1, reason: { kind: 'aborted' } }]])
  await seedSession('edges-max', [['turn/end', { turn: 1, reason: { kind: 'max-tokens' } }]])
  await seedSession('edges-interrupted', [['turn/end', { turn: 1, reason: { kind: 'interrupted' } }]])
  await seedSession('edges-forked', [['turn/end', { turn: 1, reason: { kind: 'forked' } }]])
  await seedSession('edges-tool', [
    ['tool/call', { turn: 1, step: 1, callId: 'call-2', name: 'bash', arguments: '{}' }],
  ])
  await seedSession('edges-reasoning', [
    ['assistant/message', {
      turn: 1,
      step: 1,
      message: createAssistantMessage({
        content: [{ type: 'reasoning', text: 'thinking it over' }],
        source: { provider: 'stub', model: 'stub' },
      }),
      stream: [],
    }],
  ])
  await seedSession('edges-legacy', [
    ['turn/end', { turn: 1, reason: { kind: 'legacy-close' } }],
  ])
  await seedSession('edges-quiet', [
    ['assistant/message', {
      turn: 1,
      step: 1,
      message: createAssistantMessage({ content: [], source: { provider: 'stub', model: 'stub' } }),
      stream: [],
    }],
  ])

  const firstPage = await sessions(superAgent, { action: 'list', workspace: String(workspace.id), limit: 2 })
  expect(firstPage.isError, textOf(firstPage)).toBe(false)
  const page = valueOf(firstPage) as { items?: unknown[]; nextCursor?: string }
  expect(page.items).toHaveLength(2)
  expect(page.nextCursor).toBe('2')
  expect(textOf(firstPage)).toContain('(more sessions: pass cursor')

  const filtered = await sessions(superAgent, {
    action: 'list', workspace: String(workspace.id), status: 'blocked',
  })
  expect(objectValue<{ items: { sessionId: string }[] }>(valueOf(filtered)).items.map(item => item.sessionId))
    .toEqual(['edges-blocked'])

  const described = await sessions(superAgent, {
    action: 'get', workspace: String(workspace.id), sessionId: String(titled.session.id),
  })
  expect(described.isError, textOf(described)).toBe(false)
  expect(valueOf(described)).toMatchObject({
    session: {
      sessionId: String(titled.session.id),
      title: 'Titled session',
      currentTurn: 3,
      status: 'idle',
      taskId: 'task-active-2',
      artifactCount: 1,
    },
  })
  const text = textOf(described)
  expect(text).toContain('Titled session (edges-titled)')
  expect(text).not.toContain('ctx')
  expect(text).toContain('Current: Turn completed')
  expect(text).toContain('Recent progress:')

  const all = await sessions(superAgent, { action: 'list', workspace: String(workspace.id), limit: 50 })
  const rendered = textOf(all)
  for (const line of ['Blocked', 'Turn failed: boom', 'Turn aborted', 'Turn reached the output token cap', 'Turn was interrupted', 'Turn was closed by a fork']) {
    expect(rendered).toContain(line)
  }
  expect(rendered).toContain('Calling bash')
  expect(rendered).toContain('Turn ended')
  expect(rendered).toContain('task task-active-2')
})

test('stop, abort, fork, archive, and delete walk the lifecycle branches and refusals', async () => {
  const controller = installController(mounted, { deleteApi: true })
  const created = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'run a turn' })
  expect(created.isError, textOf(created)).toBe(false)
  const sessionId = objectValue<{ started: { sessionId: string } }>(valueOf(created)).started.sessionId
  expect(textOf(created)).toContain('first task admitted')

  const stopped = await sessions(superAgent, { action: 'stop', workspace: String(workspace.id), sessionId })
  expect(valueOf(stopped)).toMatchObject({ stopped: { accepted: true, wasRunning: true } })
  expect(textOf(stopped)).toContain('the running turn was cancelled')

  const idleStop = await sessions(superAgent, { action: 'stop', workspace: String(workspace.id), sessionId })
  expect(valueOf(idleStop)).toMatchObject({ stopped: { accepted: false, alreadyIdle: true } })
  expect(textOf(idleStop)).toContain('already idle')

  const idleAbort = await sessions(superAgent, {
    action: 'abort', workspace: String(workspace.id), sessionId, text: 'continue',
  })
  expect(idleAbort.isError).toBe(true)
  expect(textOf(idleAbort)).toContain('is idle, so there is nothing to abort')

  const second = objectValue<{ started: { sessionId: string } }>(valueOf(await sessions(superAgent, {
    action: 'start', access: 'read', workspace: String(workspace.id), task: 'another turn',
  }))).started.sessionId
  const aborted = await sessions(superAgent, {
    action: 'abort', workspace: String(workspace.id), sessionId: second, text: 'after abort',
  })
  expect(aborted.isError, textOf(aborted)).toBe(false)
  expect(valueOf(aborted)).toMatchObject({ aborted: { sessionId: second, accepted: true, resumed: true } })
  expect(textOf(aborted)).toContain('and admitted the follow-up instruction')

  const forked = await sessions(superAgent, {
    action: 'fork', workspace: String(workspace.id), sessionId, atSeq: 4,
  })
  expect(valueOf(forked)).toMatchObject({ forked: { forkedFrom: sessionId, atSeq: 4 } })
  expect(textOf(forked)).toContain('at event 4')
  const forkedDefault = await sessions(superAgent, { action: 'fork', workspace: String(workspace.id), sessionId })
  expect(textOf(forkedDefault)).toContain('from the latest completed turn')

  const archived = await sessions(superAgent, { action: 'archive', workspace: String(workspace.id), sessionId })
  expect(valueOf(archived)).toMatchObject({ archived: { sessionId, archived: true } })
  expect(textOf(archived)).toContain('Archived')

  const mismatch = await sessions(superAgent, {
    action: 'delete', workspace: String(workspace.id), sessionId, confirm: 'wrong-id',
  })
  expect(mismatch.isError).toBe(true)
  expect(textOf(mismatch)).toContain('requires confirm to repeat the Session id')

  const self = await sessions(superAgent, {
    action: 'delete', workspace: String(workspace.id), sessionId: String(superAgent.session.id), confirm: String(superAgent.session.id),
  })
  expect(self.isError).toBe(true)
  expect(textOf(self)).toContain('cannot delete the Session that is calling')

  const notMember = await sessions(superAgent, {
    action: 'delete', workspace: String(workspace.id), sessionId: 'not-a-member', confirm: 'not-a-member',
  })
  expect(notMember.isError).toBe(true)
  expect(textOf(notMember)).toContain('is not a session of workspace')

  const deleted = await sessions(superAgent, {
    action: 'delete', workspace: String(workspace.id), sessionId: second, confirm: second,
  })
  expect(deleted.isError, textOf(deleted)).toBe(false)
  expect(textOf(deleted)).toContain('its stored Session log is gone')
  expect(controller.deleted).toContain(second)

  controller.deleteError = new Error('storage locked')
  const undeleted = await sessions(superAgent, {
    action: 'delete', workspace: String(workspace.id), sessionId, confirm: sessionId,
  })
  expect(undeleted.isError).toBe(true)
  expect(textOf(undeleted)).toContain('could not be deleted')

  controller.forkError = new Error('fork refused')
  const forkFailed = await sessions(superAgent, { action: 'fork', workspace: String(workspace.id), sessionId })
  expect(forkFailed.isError).toBe(true)
  expect(textOf(forkFailed)).toContain('could not be branched')

  controller.cancelError = new Error('cancel refused')
  const runningAgain = objectValue<{ started: { sessionId: string } }>(valueOf(await sessions(superAgent, {
    action: 'start', access: 'read', workspace: String(workspace.id), task: 'a running turn',
  }))).started.sessionId
  const stopFailed = await sessions(superAgent, { action: 'stop', workspace: String(workspace.id), sessionId: runningAgain })
  expect(stopFailed.isError).toBe(true)
  expect(textOf(stopFailed)).toContain('was refused')
})

test('lifecycle render covers a title the host could not record and an unadmitted first task', async () => {
  const controller = installController(mounted, { rename: false })
  controller.acceptPrompt = false
  const started = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'no title api' })
  expect(started.isError, textOf(started)).toBe(false)
  expect(valueOf(started)).toMatchObject({ started: { titleRecorded: false, admitted: false } })
  expect(textOf(started)).toContain('title not recorded')
  expect(textOf(started)).toContain('first task not admitted')

  const sessionId = objectValue<{ started: { sessionId: string } }>(valueOf(started)).started.sessionId
  const stopped = await sessions(superAgent, { action: 'stop', workspace: String(workspace.id), sessionId })
  expect(stopped.isError, textOf(stopped)).toBe(false)
  const appended = await sessions(superAgent, {
    action: 'append', access: 'read',
    workspace: String(workspace.id),
    sessionId,
    text: 'a delivery',
    delivery: 'interrupt',
  })
  expect(appended.isError, textOf(appended)).toBe(false)
  expect(valueOf(appended)).toMatchObject({ delivery: { used: 'queue', fallback: true, unmeasured: true } })
  expect(textOf(appended)).toContain('the Session was idle, so interrupt queued')
  expect(textOf(appended)).toContain('occupancy unmeasured')
})

test('missing host verbs are reported for each lifecycle action', async () => {
  const controller = installController(mounted, {
    cancel: false,
    fork: false,
    deleteApi: false,
    selectModel: false,
    resolveAgent: false,
  })
  const created = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'needs verbs' })
  const sessionId = objectValue<{ started: { sessionId: string } }>(valueOf(created)).started.sessionId

  const noCancel = await sessions(superAgent, { action: 'stop', workspace: String(workspace.id), sessionId })
  expect(textOf(noCancel)).toContain('no Session cancel')

  const noFork = await sessions(superAgent, { action: 'fork', workspace: String(workspace.id), sessionId })
  expect(textOf(noFork)).toContain('cannot branch a Session')

  const noDelete = await sessions(superAgent, {
    action: 'delete', workspace: String(workspace.id), sessionId, confirm: sessionId,
  })
  expect(textOf(noDelete)).toContain('no Session delete API')

  const noCompaction = await sessions(superAgent, {
    action: 'compact', workspace: String(workspace.id), sessionId,
  })
  expect(textOf(noCompaction)).toContain('no Agent resolution')

  const noModel = await sessions(superAgent, {
    action: 'append', access: 'read', workspace: String(workspace.id), sessionId, text: 'x', provider: 'p', model: 'm',
  })
  expect(textOf(noModel)).toContain('no Session model-selection API')
  expect(controller.created).toHaveLength(1)
})

test('a host rename failure reports the created Session and sends no task', async () => {
  const controller = installController(mounted)
  controller.renameError = new Error('title refused')
  const renameFailed = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 't' })
  expect(renameFailed.isError).toBe(true)
  expect(textOf(renameFailed)).toContain('its title could not be recorded')
  expect(controller.prompts).toEqual([])
})

test('append and prompt refuse an unknown selector, an empty workspace, and an unlisted member', async () => {
  installController(mounted)
  const created = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'seed a session' })
  expect(created.isError, textOf(created)).toBe(false)

  const unknown = await sessions(superAgent, {
    action: 'append', access: 'read', workspace: String(workspace.id), sessionId: 'session-nope', text: 'x',
  })
  expect(unknown.isError).toBe(true)
  expect(textOf(unknown)).toContain('holds no Session session-nope')

  const empty = await sessions(superAgent, { action: 'append', access: 'read', workspace: String(elsewhere.id), text: 'x' })
  expect(empty.isError).toBe(true)
  expect(textOf(empty)).toContain('has no Session to continue yet')

  await workspace.attachSession(SessionId('ghost-session'))
  const unlisted = await sessions(superAgent, {
    action: 'prompt', access: 'read', workspace: String(workspace.id), sessionId: 'ghost-session', text: 'x',
  })
  expect(unlisted.isError).toBe(true)
  expect(textOf(unlisted)).toContain('holds no listed Session ghost-session')

  const listFail = await sessions(superAgent, { action: 'stop', workspace: String(workspace.id), sessionId: 'ghost-session' })
  expect(textOf(listFail)).toContain('holds no listed Session ghost-session')
})

test('compact reports nothing to compact, a measured compaction, and the engine failure class', async () => {
  installController(mounted)
  const created = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'compact me' })
  const sessionId = objectValue<{ started: { sessionId: string } }>(valueOf(created)).started.sessionId

  let mode: 'compacted' | 'empty' | 'summary' | 'busy' = 'empty'
  const projected = { value: 700 }
  mounted.ctx.provide('tokenMeter' as never, {
    contextPressure: () => ({ pressureTokens: 700, projectedTokens: projected.value, contextWindow: 1000 }),
  } as never)
  mounted.ctx.provide('compaction' as never, {
    compactNow: async () => {
      if (mode === 'summary') throw Object.assign(new Error('nothing smaller'), { code: 'summary' })
      if (mode === 'busy') throw Object.assign(new Error('turn running'), { code: 'busy' })
      if (mode === 'empty') return null
      projected.value = 100
      return { shadowedTokenCount: 12 }
    },
  } as never)

  const nothing = await sessions(superAgent, { action: 'compact', workspace: String(workspace.id), sessionId })
  expect(nothing.isError, textOf(nothing)).toBe(false)
  expect(valueOf(nothing)).toMatchObject({ compacted: { compacted: false } })
  expect(textOf(nothing)).toContain('Nothing to compact')

  mode = 'compacted'
  const compacted = await sessions(superAgent, { action: 'compact', workspace: String(workspace.id), sessionId })
  expect(compacted.isError, textOf(compacted)).toBe(false)
  expect(valueOf(compacted)).toMatchObject({
    compacted: { compacted: true, shadowedTokens: 12, before: { percent: 70 }, after: { percent: 10 } },
  })
  expect(textOf(compacted)).toContain('context 70% → 10%')
  expect(textOf(compacted)).toContain('12 tokens shadowed')

  mode = 'summary'
  const noReduction = await sessions(superAgent, { action: 'compact', workspace: String(workspace.id), sessionId })
  expect(noReduction.isError).toBe(true)
  expect(textOf(noReduction)).toContain('code=summary')

  mode = 'busy'
  const busy = await sessions(superAgent, { action: 'compact', workspace: String(workspace.id), sessionId })
  expect(busy.isError).toBe(true)
  expect(textOf(busy)).toContain('code=busy')
})

test('compact names a missing preset compaction bridge and an unresolved Agent', async () => {
  const controller = installController(mounted)
  const created = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'compact me' })
  const sessionId = objectValue<{ started: { sessionId: string } }>(valueOf(created)).started.sessionId

  // No compaction service and no agent-presets bridge.
  const noBridge = await sessions(superAgent, { action: 'compact', workspace: String(workspace.id), sessionId })
  expect(noBridge.isError).toBe(true)
  expect(textOf(noBridge)).toContain('no agent-presets bridge')

  // A preset bridge exists, but the Agent's preset mounts no engine.
  let presetBehavior: 'none' | 'throw' = 'none'
  mounted.ctx.provide('agentPresets' as never, {
    serviceFor: () => {
      if (presetBehavior === 'throw') throw new Error('registry broke')
      return undefined
    },
  } as never)
  const noEngine = await sessions(superAgent, { action: 'compact', workspace: String(workspace.id), sessionId })
  expect(noEngine.isError).toBe(true)
  expect(textOf(noEngine)).toContain('no compaction engine mounted')

  // A preset bridge whose lookup throws is treated as mounting no engine.
  presetBehavior = 'throw'
  const throwingPreset = await sessions(superAgent, { action: 'compact', workspace: String(workspace.id), sessionId })
  expect(textOf(throwingPreset)).toContain('no compaction engine mounted')

  controller.resolveAgentResult = { agent: undefined }
  const noAgent = await sessions(superAgent, { action: 'compact', workspace: String(workspace.id), sessionId })
  expect(textOf(noAgent)).toContain('the host returned no Agent')

  controller.resolveAgentResult = { agent: undefined, error: new Error('gone') }
  const failedAgent = await sessions(superAgent, { action: 'compact', workspace: String(workspace.id), sessionId })
  expect(textOf(failedAgent)).toContain('the Session could not be resolved: gone')

  controller.resolveAgentResult = undefined
  controller.resolveAgentError = new Error('lookup failed')
  const threw = await sessions(superAgent, { action: 'compact', workspace: String(workspace.id), sessionId })
  expect(textOf(threw)).toContain('the Session could not be resolved: lookup failed')
})

test('a preset-mounted compaction engine is reached through the agent presets bridge', async () => {
  installController(mounted)
  const created = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'preset compact' })
  const sessionId = objectValue<{ started: { sessionId: string } }>(valueOf(created)).started.sessionId
  mounted.ctx.provide('agentPresets' as never, {
    serviceFor: (_agent: unknown, name: string) => name === 'compaction'
      ? { compactNow: async () => ({ shadowedTokenCount: 3 }) }
      : undefined,
  } as never)

  const result = await sessions(superAgent, { action: 'compact', workspace: String(workspace.id), sessionId })
  expect(result.isError, textOf(result)).toBe(false)
  expect(valueOf(result)).toMatchObject({ compacted: { compacted: true, shadowedTokens: 3 } })
  expect(textOf(result)).toContain('Compacted')
  expect(textOf(result)).toContain('3 tokens shadowed')
})

test('archive reports a missing archive API and a registry refusal', async () => {
  installController(mounted)
  const created = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'archive me' })
  const sessionId = objectValue<{ started: { sessionId: string } }>(valueOf(created)).started.sessionId

  Reflect.set(mounted.registry, 'archiveSession', async () => {
    throw new Error('archive refused')
  })
  const failed = await sessions(superAgent, { action: 'archive', workspace: String(workspace.id), sessionId })
  expect(failed.isError).toBe(true)
  expect(textOf(failed)).toContain('could not be archived')

  Reflect.set(mounted.registry, 'archiveSession', undefined)
  const unavailable = await sessions(superAgent, { action: 'archive', workspace: String(workspace.id), sessionId })
  expect(unavailable.isError).toBe(true)
  expect(textOf(unavailable)).toContain('no Session archive API')
})

test('start and run accept a task id and report the recorded decision', async () => {
  installController(mounted)
  await seedTask('task-start', {
    targetSessionId: String(superAgent.session.id),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  })
  const started = await sessions(superAgent, {
    action: 'start', access: 'read', workspace: String(workspace.id), task: 'task-bound start', taskId: 'task-start',
  })
  expect(started.isError, textOf(started)).toBe(false)
  expect(textOf(started)).toContain('Started')
  expect(objectValue<{ decision: { id: string } }>(valueOf(started)).decision.id).toBeTruthy()

  const ranNew = await sessions(superAgent, {
    action: 'run', access: 'read', workspace: String(workspace.id), task: 'run from the task only',
  })
  expect(ranNew.isError, textOf(ranNew)).toBe(false)
  expect(textOf(ranNew)).toContain('Started')
})

test('run into a named live session notes the dispatch', async () => {
  const target = await seedSession('edges-run-target', [['turn/start', { turn: 1 }]])
  await seedTask('task-run', {
    targetSessionId: String(target.session.id),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  })
  const prompts: { readonly sessionId: string; readonly mode: string; readonly text: string }[] = []
  mounted.ctx.provide('sessionController' as never, {
    async create(): Promise<{ readonly sessionId: string }> {
      return { sessionId: 'unused' }
    },
    async prompt(request: {
      readonly sessionId: string
      readonly mode: string
      readonly content: readonly { readonly type: string; readonly text?: string }[]
    }): Promise<{ readonly accepted: boolean }> {
      prompts.push({
        sessionId: request.sessionId,
        mode: request.mode,
        text: request.content.map(part => part.text ?? '').join('|'),
      })
      return { accepted: true }
    },
    async list(): Promise<{ readonly items: readonly RecordedRow[] }> {
      return { items: [{ sessionId: String(target.session.id), running: true, cwd: project, updatedAt: Date.now() }] }
    },
  } as never)

  const ran = await sessions(superAgent, {
    action: 'run', access: 'read',
    workspace: String(workspace.id),
    text: 'continue the work',
    sessionId: String(target.session.id),
    taskId: 'task-run',
  })
  expect(ran.isError, textOf(ran)).toBe(false)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]?.sessionId).toBe(String(target.session.id))
  expect(textOf(ran)).toContain('Delivered to')
  expect(objectValue<{ decision: { id: string } }>(valueOf(ran)).decision.id).toBeTruthy()
})

test('run with an unadmitted instruction records the decision without linking a task', async () => {
  const target = await seedSession('edges-run-refused', [['turn/start', { turn: 1 }]])
  await seedTask('task-refused', {
    targetSessionId: String(target.session.id),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  })
  mounted.ctx.provide('sessionController' as never, {
    async create(): Promise<{ readonly sessionId: string }> {
      return { sessionId: 'unused' }
    },
    async prompt(): Promise<{ readonly accepted: boolean }> {
      return { accepted: false }
    },
    async list(): Promise<{ readonly items: readonly RecordedRow[] }> {
      return { items: [{ sessionId: String(target.session.id), running: true, cwd: project, updatedAt: Date.now() }] }
    },
  } as never)

  const refused = await sessions(superAgent, {
    action: 'run', access: 'read',
    workspace: String(workspace.id),
    text: 'refused instruction',
    sessionId: String(target.session.id),
    taskId: 'task-refused',
  })
  expect(refused.isError, textOf(refused)).toBe(false)
  expect(valueOf(refused)).toMatchObject({ delivery: { accepted: false } })
  expect(textOf(refused)).toContain('not accepted')
})

test('an abort whose follow-up is not admitted still cancels the running turn', async () => {
  const controller = installController(mounted)
  controller.acceptPrompt = false
  const started = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'to abort' })
  const sessionId = objectValue<{ started: { sessionId: string } }>(valueOf(started)).started.sessionId
  const aborted = await sessions(superAgent, {
    action: 'abort', workspace: String(workspace.id), sessionId, text: 'after the abort',
  })
  expect(aborted.isError, textOf(aborted)).toBe(false)
  expect(valueOf(aborted)).toMatchObject({ aborted: { accepted: true, resumed: false } })
  expect(textOf(aborted)).toContain('the follow-up instruction was not admitted')
})

test('a Session list failure is reported with the host message', async () => {
  mounted.ctx.provide('sessionController' as never, {
    async create(): Promise<{ readonly sessionId: string }> {
      return { sessionId: 'unused' }
    },
    async prompt(): Promise<{ readonly accepted: boolean }> {
      return { accepted: true }
    },
    async list(): Promise<{ readonly items: readonly RecordedRow[] }> {
      throw new Error('list broke')
    },
  } as never)
  const result = await sessions(superAgent, { action: 'append', access: 'read', workspace: String(workspace.id), text: 'x' })
  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('the Session list could not be read: list broke')
})

test('a host refusal that is not an Error is stringified', async () => {
  const controller = installController(mounted)
  const started = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'to fork' })
  const sessionId = objectValue<{ started: { sessionId: string } }>(valueOf(started)).started.sessionId
  Reflect.set(controller, 'forkError', 'plain refusal')
  const result = await sessions(superAgent, { action: 'fork', workspace: String(workspace.id), sessionId })
  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('could not be branched: plain refusal')
})

test('list in a workspace with no sessions renders the empty result', async () => {
  const empty = await sessions(superAgent, { action: 'list', workspace: String(elsewhere.id) })
  expect(empty.isError, textOf(empty)).toBe(false)
  expect(valueOf(empty)).toMatchObject({ items: [] })
  expect(textOf(empty)).toContain('No sessions in workspace')
})

test('append skips child, subagent, and blank rows and sorts unset update times as zero', async () => {
  for (const id of ['cand-sub', 'cand-child', 'cand-blank', 'cand-valid', 'cand-old', 'cand-old2']) {
    await workspace.attachSession(SessionId(id))
  }
  const rows: RecordedRow[] = [
    { sessionId: 'cand-sub', running: false, cwd: project, origin: 'subagent', updatedAt: 10 },
    { sessionId: 'cand-child', running: false, cwd: project, parentSessionId: 'parent', updatedAt: 10 },
    { sessionId: 'cand-blank', running: false, cwd: project, blank: true, updatedAt: 10 },
    { sessionId: 'cand-valid', running: false, cwd: project, updatedAt: 5 },
    { sessionId: 'cand-old', running: false, cwd: project },
    { sessionId: 'cand-old2', running: false, cwd: project },
  ]
  const prompts: string[] = []
  mounted.ctx.provide('sessionController' as never, {
    async create(): Promise<{ readonly sessionId: string }> {
      return { sessionId: 'unused' }
    },
    async prompt(request: { readonly sessionId: string }): Promise<{ readonly accepted: boolean }> {
      prompts.push(request.sessionId)
      return { accepted: true }
    },
    async list(): Promise<{ readonly items: readonly RecordedRow[] }> {
      return { items: rows }
    },
  } as never)

  const appended = await sessions(superAgent, { action: 'append', access: 'read', workspace: String(workspace.id), text: 'hello' })
  expect(appended.isError, textOf(appended)).toBe(false)
  expect(prompts).toEqual(['cand-valid'])
})

test('context usage falls back to nothing for an unmeasurable meter and renders a measured percent', async () => {
  await seedSession('edges-metered', [['turn/start', { turn: 1 }]])
  mounted.ctx.provide('tokenMeter' as never, {
    contextPressure: () => ({ pressureTokens: undefined, projectedTokens: undefined, contextWindow: 0 }),
  } as never)
  const unmeasured = await sessions(superAgent, { action: 'list', workspace: String(workspace.id), limit: 50 })
  expect(unmeasured.isError, textOf(unmeasured)).toBe(false)
  expect(textOf(unmeasured)).not.toContain('ctx ')
})

test('a measured context usage renders its percent on list and get', async () => {
  const metered = await seedSession('edges-metered', [['turn/start', { turn: 1 }]])
  mounted.ctx.provide('tokenMeter' as never, {
    contextPressure: () => ({ pressureTokens: 250, projectedTokens: 250, contextWindow: 1000 }),
  } as never)
  const got = await sessions(superAgent, {
    action: 'get', workspace: String(workspace.id), sessionId: String(metered.session.id),
  })
  expect(got.isError, textOf(got)).toBe(false)
  expect(textOf(got)).toContain('ctx 25%')
  const listed = await sessions(superAgent, { action: 'list', workspace: String(workspace.id), limit: 50 })
  expect(textOf(listed)).toContain('ctx 25%')
})

test('a dispatched session inherits the approval policy even without a sandbox mode', async () => {
  mounted.ctx.provide('approval' as never, {} as never)
  const sessionId = SessionId('inherited-approval')
  mounted.ctx.provide('sessionController' as never, {
    async create(): Promise<{ readonly sessionId: string }> {
      await createLiveSession(mounted.ctx, { id: sessionId, meta: { cwd: workspace.path } })
      await workspace.attachSession(sessionId)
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

  const started = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'inherit approval' })
  expect(started.isError, textOf(started)).toBe(false)
  const inherited = mounted.ctx.sessions.get(sessionId)
  const events = inherited!.snapshotEvents().filter(event =>
    event.type === 'approval/policy' || event.type === 'sandbox/mode' || event.type === 'permission/preset')
  expect(events).toMatchObject([{ type: 'approval/policy', data: { policy: 'never', source: 'delegation' } }])
  expect(events).toHaveLength(1)
})

test('a host create failure is reported without a created Session', async () => {
  mounted.ctx.provide('sessionController' as never, {
    async create(): Promise<{ readonly sessionId: string }> {
      throw new Error('create refused')
    },
    async prompt(): Promise<{ readonly accepted: boolean }> {
      return { accepted: true }
    },
    async list(): Promise<{ readonly items: readonly never[] }> {
      return { items: [] }
    },
  } as never)
  const failed = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 't' })
  expect(failed.isError).toBe(true)
  expect(textOf(failed)).toContain('could not create a Session: create refused')
})

test('stop acts on an idle Session that still owns a background job', async () => {
  const controller = installController(mounted)
  const started = await sessions(superAgent, { action: 'start', access: 'read', workspace: String(workspace.id), task: 'background job' })
  const sessionId = objectValue<{ started: { sessionId: string } }>(valueOf(started)).started.sessionId
  const stoppedTurn = await sessions(superAgent, { action: 'stop', workspace: String(workspace.id), sessionId })
  expect(stoppedTurn.isError, textOf(stoppedTurn)).toBe(false)

  mounted.ctx.on('workspace/session-activity' as never, (() => Promise.resolve([
    { kind: 'other' },
    { kind: 'job' },
  ])) as never)
  const stoppedWork = await sessions(superAgent, { action: 'stop', workspace: String(workspace.id), sessionId })
  expect(stoppedWork.isError, textOf(stoppedWork)).toBe(false)
  expect(valueOf(stoppedWork)).toMatchObject({
    stopped: { accepted: true, wasRunning: false, scope: 'turn' },
  })
  expect(valueOf(stoppedWork)).toMatchObject({
    stopped: { boundWork: [{ kind: 'job', id: 'job', state: 'owned-by-stopped-turn' }] },
  })
  expect(textOf(stoppedWork)).toContain('Stopped the work owned by')
  expect(controller.cancelled).toHaveLength(1)
})
