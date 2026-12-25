/**
 * Action-to-projection parameter parity: every composite action's actual
 * parameters are compared with the projection table, and every published
 * projection is called through the real tool registry.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  registerWorkspace,
  textOf,
  valueOf,
} from './harness.ts'
import type { WorkspaceToolsHarness } from './harness.ts'
import { workspaceTools } from '../src/tools.ts'

/** Declared parameters of every composite action, including the unprojected decisions action. */
const EXPECTED_ACTIONS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  workspace_sessions: {
    list_workspaces: [],
    list: ['workspace', 'status', 'cursor', 'limit'],
    get: ['workspace', 'sessionId'],
    run: ['workspace', 'sessionId', 'task', 'title', 'text', 'delivery', 'new_session', 'agentPreset', 'taskId', 'handover', 'provider', 'model', 'reasoning_effort', 'access'],
    start: ['workspace', 'task', 'title', 'agentPreset', 'taskId', 'handover', 'provider', 'model', 'reasoning_effort', 'access'],
    append: ['workspace', 'sessionId', 'text', 'delivery', 'provider', 'model', 'reasoning_effort', 'access'],
    prompt: ['workspace', 'sessionId', 'text', 'delivery', 'provider', 'model', 'reasoning_effort', 'access'],
    stop: ['workspace', 'sessionId', 'scope'],
    abort: ['workspace', 'sessionId', 'text'],
    fork: ['workspace', 'sessionId', 'atSeq'],
    archive: ['workspace', 'sessionId'],
    compact: ['workspace', 'sessionId'],
    delete: ['workspace', 'sessionId', 'confirm'],
    job_kill: ['workspace', 'sessionId', 'jobId'],
    job_adopt: ['workspace', 'sessionId', 'jobId'],
  },
  workspace_tasks: {
    list: ['workspace', 'status', 'assignee', 'cursor', 'limit'],
    get: ['workspace', 'taskId'],
    create: ['workspace', 'taskId', 'status', 'assignee', 'title', 'goal', 'acceptance', 'boundaries', 'outputForm', 'taskType', 'targetSessionId', 'note', 'requestId'],
    update: ['workspace', 'taskId', 'status', 'assignee', 'note', 'requestId'],
    receipt: ['workspace', 'taskId', 'status', 'note', 'stateVersion', 'taskUpdatedAt', 'requestId'],
    decisions: ['workspace', 'query', 'dispatcherSessionId', 'turn', 'kind', 'limit'],
  },
  workspace_message: {
    send: ['workspace', 'targetSessionId', 'text', 'kind', 'priority', 'urgentReason', 'mode', 'replyTo', 'references', 'taskId', 'requestId'],
    read: ['workspace', 'targetSessionId', 'messageId', 'cursor', 'limit'],
    status: ['workspace', 'targetSessionId', 'messageId'],
    retry: ['workspace', 'messageId'],
    edit: ['workspace', 'messageId', 'text'],
    retract: ['workspace', 'messageId'],
  },
}

/** Actions that intentionally have no projection. */
const UNPROJECTED: Readonly<Record<string, readonly string[]>> = {
  workspace_tasks: ['decisions'],
}

const RETIRED_FIELDS = ['intentId', 'intentVersion', 'coverage', 'nonCoverage', 'alignment']

let project: string
let home: string
let contexts: Context[]
let mounted: WorkspaceToolsHarness
let workspaceId: string
let agent: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-projection-parity-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-projection-parity-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  const workspace = await registerWorkspace(mounted.registry, project, 'projection-parity')
  workspaceId = String(workspace.id)
  agent = await createRoot(mounted, 'projection-parity-agent', project, 'super')
  await workspace.attachSession(agent.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

test('every composite action and projection matches the per-action parameter table', () => {
  const declared = workspaceTools(mounted.ctx)
  for (const [compositeName, actions] of Object.entries(EXPECTED_ACTIONS)) {
    const composite = declared.find(tool => tool.name === compositeName)
    expect(composite, compositeName).toBeDefined()
    const properties = Object.keys((composite?.parameters as { properties?: Record<string, unknown> }).properties ?? {})
    const expectedComposite = new Set(['action', ...Object.values(actions).flat()])
    expect(new Set(properties), compositeName).toEqual(expectedComposite)
    expect(properties).toHaveLength(expectedComposite.size)
    for (const retired of RETIRED_FIELDS) expect(properties).not.toContain(retired)

    const splitNames = compositeName === 'workspace_tasks'
      ? Object.keys(actions).filter(action => action !== 'decisions')
      : Object.keys(actions)
    const declaredProjections = declared
      .filter(tool => tool.name.startsWith(`${compositeName}_`))
      .map(tool => tool.name.slice(compositeName.length + 1))
    expect(new Set(declaredProjections), compositeName).toEqual(new Set(splitNames))
    for (const action of splitNames) {
      const projection = declared.find(tool => tool.name === `${compositeName}_${action}`)
      expect(projection, `${compositeName}_${action}`).toBeDefined()
      const projectionProperties = Object.keys(
        (projection?.parameters as { properties?: Record<string, unknown> }).properties ?? {},
      )
      expect(projectionProperties, `${compositeName}_${action}`).toEqual([...actions[action] ?? []])
      expect(projection?.parameters).toEqual({
        type: 'object',
        properties: Object.fromEntries(projectionProperties.map(field => [
          field,
          (composite?.parameters as { properties: Record<string, unknown> }).properties[field],
        ])),
      })
      expect(projection?.deferLoading).toBe(true)
      for (const retired of RETIRED_FIELDS) expect(projectionProperties).not.toContain(retired)
    }
    for (const action of UNPROJECTED[compositeName] ?? []) {
      expect(declared.some(tool => tool.name === `${compositeName}_${action}`)).toBe(false)
    }
  }
})

test('every projection is callable through the real registry and reaches its composite action', async () => {
  for (const [compositeName, actions] of Object.entries(EXPECTED_ACTIONS)) {
    for (const action of Object.keys(actions)) {
      if ((UNPROJECTED[compositeName] ?? []).includes(action)) continue
      const name = `${compositeName}_${action}`
      // An empty call is enough to prove the projection exists, validates and
      // forwards its fixed action; actions whose fields are required refuse
      // with their own domain error rather than an unknown tool or action.
      const result = await callTool(mounted.ctx, agent, name, {})
      expect(textOf(result), name).not.toContain(`unknown ${compositeName} action`)
      expect(textOf(result), name).not.toMatch(/unknown tool/iu)
    }
  }
})

test('the task projections run the complete create to done flow without cards', async () => {
  const created = await callTool(mounted.ctx, agent, 'workspace_tasks_create', {
    workspace: workspaceId, requestId: 'parity-create', goal: 'Projection parity task',
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = (valueOf(created) as { taskId: string }).taskId
  const started = await callTool(mounted.ctx, agent, 'workspace_tasks_update', {
    workspace: workspaceId, taskId, status: 'in_progress', requestId: 'parity-update',
  })
  expect(started.isError, textOf(started)).toBe(false)
  const read = await callTool(mounted.ctx, agent, 'workspace_tasks_get', { workspace: workspaceId, taskId })
  expect(read.isError, textOf(read)).toBe(false)
  const stateVersion = (valueOf(read) as { task: { stateVersion: { version: number; hash: string } } }).task.stateVersion
  const done = await callTool(mounted.ctx, agent, 'workspace_tasks_receipt', {
    workspace: workspaceId, taskId, status: 'done', stateVersion, requestId: 'parity-done',
  })
  expect(done.isError, textOf(done)).toBe(false)
  expect(valueOf(done)).toMatchObject({ status: 'done' })
  const listed = await callTool(mounted.ctx, agent, 'workspace_tasks_list', { workspace: workspaceId })
  expect(listed.isError, textOf(listed)).toBe(false)
  expect(valueOf(listed)).toMatchObject({ items: [expect.objectContaining({ taskId, status: 'done' })] })
})

test('the message and session projections work through the real registry', async () => {
  const listedWorkspaces = await callTool(mounted.ctx, agent, 'workspace_sessions_list_workspaces', {})
  expect(listedWorkspaces.isError, textOf(listedWorkspaces)).toBe(false)
  const sessions = await callTool(mounted.ctx, agent, 'workspace_sessions_list', { workspace: workspaceId })
  expect(sessions.isError, textOf(sessions)).toBe(false)
  const session = await callTool(mounted.ctx, agent, 'workspace_sessions_get', {
    workspace: workspaceId, sessionId: String(agent.session.id),
  })
  expect(session.isError, textOf(session)).toBe(false)

  const sent = await callTool(mounted.ctx, agent, 'workspace_message_send', {
    workspace: workspaceId, targetSessionId: String(agent.session.id),
    text: 'projection parity message', requestId: 'parity-send',
  })
  expect(sent.isError, textOf(sent)).toBe(false)
  const messageId = (valueOf(sent) as { sent: { messageId: string } }).sent.messageId
  const read = await callTool(mounted.ctx, agent, 'workspace_message_read', {
    workspace: workspaceId, targetSessionId: String(agent.session.id),
  })
  expect(read.isError, textOf(read)).toBe(false)
  const status = await callTool(mounted.ctx, agent, 'workspace_message_status', {
    workspace: workspaceId, targetSessionId: String(agent.session.id), messageId,
  })
  expect(status.isError, textOf(status)).toBe(false)
})
