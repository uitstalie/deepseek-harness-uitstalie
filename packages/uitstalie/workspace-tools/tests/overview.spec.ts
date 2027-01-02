/**
 * `workspace_overview`: read-only scope, content projection, deterministic
 * ordering, attention rules, bounded paging, `since`/reset behavior, and
 * byte-identical stores.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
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

interface OverviewValue {
  readonly scope: { readonly kind: 'all' | 'workspace'; readonly workspaces: readonly string[] }
  readonly workspaces: readonly {
    readonly id: string
    readonly title: string
    readonly role: string
    readonly root: string
    readonly sessionCount: number
    readonly openTaskCount: number
    readonly deliveryFacts: Record<string, unknown>
  }[]
  readonly sessions: readonly {
    readonly workspaceId: string
    readonly sessionId: string
    readonly status: string
    readonly currentTurn: number
    readonly taskId?: string
    readonly pendingInbox: number
    readonly title?: string
    readonly role?: string
    readonly contextUsage?: unknown
  }[]
  readonly tasks: readonly {
    readonly workspaceId: string
    readonly taskId: string
    readonly title: string
    readonly status: string
    readonly targetSessionId?: string
    readonly dispatcherSessionId?: string
    readonly updatedAt: string
    readonly latestReceipt?: unknown
  }[]
  readonly attention: readonly Record<string, unknown>[]
  readonly totals: Record<string, number>
  readonly truncated: Record<string, boolean>
  readonly revision: string
  readonly sinceToken: string
  readonly nextCursor?: string
  readonly reset?: boolean
  readonly since?: {
    readonly applied: boolean
    readonly reset: boolean
    readonly changed: boolean
    readonly removed: Record<string, string[]>
  }
}

let projectA: string
let projectB: string
let home: string
let contexts: Context[]
let mounted: WorkspaceToolsHarness
let workspaceA: TestWorkspace
let workspaceB: TestWorkspace
let supervisor: Agent
let agentA: Agent
let agentB: Agent

beforeEach(async () => {
  projectA = await mkdtemp(join(tmpdir(), 'dsh-overview-a-'))
  projectB = await mkdtemp(join(tmpdir(), 'dsh-overview-b-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-overview-home-'))
  await mkdir(join(projectA, '.git'), { recursive: true })
  await mkdir(join(projectB, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspaceA = await registerWorkspace(mounted.registry, projectA, 'Alpha')
  workspaceB = await registerWorkspace(mounted.registry, projectB, 'Beta')
  supervisor = await createRoot(mounted, 'overview-supervisor', projectA, 'super')
  agentA = await createRoot(mounted, 'overview-a', projectA)
  agentB = await createRoot(mounted, 'overview-b', projectB)
  await workspaceA.attachSession(supervisor.session.id)
  await workspaceA.attachSession(agentA.session.id)
  await workspaceB.attachSession(agentB.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(projectA, { recursive: true, force: true })
  await rm(projectB, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

async function overview(agent: Agent, args: Record<string, unknown> = {}): Promise<OverviewValue> {
  const result = await callTool(mounted.ctx, agent, 'workspace_overview', args)
  expect(result.isError, textOf(result)).toBe(false)
  return objectValue<OverviewValue>(valueOf(result))
}

async function createTask(workspaceId: string, title: string, targetSessionId?: string): Promise<string> {
  const result = await callTool(mounted.ctx, supervisor, 'workspace_tasks', {
    action: 'create',
    workspace: workspaceId,
    title,
    goal: title,
    ...targetSessionId === undefined ? {} : { targetSessionId },
  })
  expect(result.isError, textOf(result)).toBe(false)
  return objectValue<{ taskId: string }>(valueOf(result)).taskId
}

async function updateTask(workspaceId: string, taskId: string, status: string): Promise<void> {
  const result = await callTool(mounted.ctx, supervisor, 'workspace_tasks', {
    action: 'update', workspace: workspaceId, taskId, status,
  })
  expect(result.isError, textOf(result)).toBe(false)
}

async function seedMessage(
  workspaceId: string,
  messageId: string,
  targetSessionId: string,
  status: 'failed' | 'queued',
): Promise<void> {
  const at = '2026-12-25T00:00:00.000Z'
  await seedRecord(mounted, `workspaces/${workspaceId}/messages/${messageId}.json`, {
    messageId,
    workspaceId,
    targetSessionId,
    sourceSessionId: String(supervisor.session.id),
    text: `seeded ${status}`,
    kind: 'message',
    priority: 'normal',
    references: [],
    requestId: messageId,
    status,
    createdAt: at,
    ...status === 'failed' ? { error: 'seeded failure', receipts: [{ at, status: 'failed' }] } : { receipts: [] },
  })
}


async function readTree(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  async function walk(directory: string): Promise<void> {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    for (const entry of entries) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        await walk(path)
      } else if (entry.isFile()) {
        const info = await stat(path)
        files[relative(root, path)] = `${String(info.size)}:${await readFile(path, 'base64')}`
      }
    }
  }
  await walk(root)
  return files
}

async function preparePopulated(): Promise<{
  blockedTask: string
  reviewTask: string
  openTask: string
}> {
  const blockedTask = await createTask(String(workspaceA.id), 'Blocked task', String(agentA.session.id))
  await updateTask(String(workspaceA.id), blockedTask, 'in_progress')
  await updateTask(String(workspaceA.id), blockedTask, 'blocked')
  const reviewTask = await createTask(String(workspaceB.id), 'Review task', String(agentB.session.id))
  await updateTask(String(workspaceB.id), reviewTask, 'in_progress')
  await updateTask(String(workspaceB.id), reviewTask, 'waiting_review')
  const openTask = await createTask(String(workspaceA.id), 'Open task')
  await updateTask(String(workspaceA.id), openTask, 'in_progress')
  await seedMessage(String(workspaceA.id), 'message-failed', String(agentA.session.id), 'failed')
  await seedMessage(String(workspaceB.id), 'message-queued', String(agentB.session.id), 'queued')
  return { blockedTask, reviewTask, openTask }
}

test('super sees all workspaces with sessions, open tasks, attention, and delivery facts', async () => {
  const { blockedTask, reviewTask, openTask } = await preparePopulated()
  const value = await overview(supervisor)
  expect(value.scope).toEqual({
    kind: 'all',
    workspaces: [String(workspaceA.id), String(workspaceB.id)],
  })
  expect(value.workspaces.map(workspace => workspace.id)).toEqual([String(workspaceA.id), String(workspaceB.id)])
  const alpha = value.workspaces.find(workspace => workspace.id === String(workspaceA.id))
  expect(alpha).toMatchObject({
    title: 'Alpha',
    role: 'agent',
    root: workspaceA.path,
    sessionCount: 2,
    openTaskCount: 2,
  })
  expect(alpha?.deliveryFacts.status).toBe('unknown')
  expect(alpha?.deliveryFacts.dirty).toBe('unknown')
  expect(alpha?.deliveryFacts.untracked).toBe('unknown')
  expect(Object.values(alpha?.deliveryFacts ?? {})).not.toContain('clean')

  expect(value.sessions.length).toBeGreaterThanOrEqual(3)
  const rowA = value.sessions.find(session => session.sessionId === String(agentA.session.id))
  expect(rowA).toMatchObject({
    workspaceId: String(workspaceA.id),
    pendingInbox: 0,
  })
  expect(typeof rowA?.status).toBe('string')
  expect(typeof rowA?.currentTurn).toBe('number')
  expect(value.tasks.map(task => task.taskId)).toEqual(expect.arrayContaining([blockedTask, reviewTask, openTask]))
  expect(value.tasks.every(task => !['done', 'cancelled'].includes(task.status))).toBe(true)
  const attentionKinds = value.attention.map(item => item.kind).sort()
  expect(attentionKinds).toEqual(['message', 'message', 'task', 'task'])
  const taskAttention = value.attention.filter(item => item.kind === 'task')
  expect(taskAttention.map(item => item.taskId).sort()).toEqual([blockedTask, reviewTask].sort())
  expect(taskAttention.map(item => item.status).sort()).toEqual(['blocked', 'waiting_review'])
})

test('a non-super agent sees only its own workspace and is refused another workspace', async () => {
  await preparePopulated()
  const value = await overview(agentA)
  expect(value.scope).toEqual({ kind: 'workspace', workspaces: [String(workspaceA.id)] })
  expect(value.workspaces.map(workspace => workspace.id)).toEqual([String(workspaceA.id)])
  expect(value.sessions.every(session => session.workspaceId === String(workspaceA.id))).toBe(true)
  expect(value.tasks.every(task => task.workspaceId === String(workspaceA.id))).toBe(true)
  expect(value.attention.every(item => item.workspaceId === String(workspaceA.id))).toBe(true)

  const own = await overview(agentA, { workspace: String(workspaceA.id) })
  expect(own.scope.workspaces).toEqual([String(workspaceA.id)])
  const other = await callTool(mounted.ctx, agentA, 'workspace_overview', {
    workspace: String(workspaceB.id),
  })
  expect(other.isError).toBe(true)
  expect(textOf(other)).toContain('requires the super agent')
})

test('ordering is deterministic and the call writes no store, index, memory, or checkout file', async () => {
  await preparePopulated()
  const before = {
    home: await readTree(home),
    a: await readTree(projectA),
    b: await readTree(projectB),
  }
  const first = await overview(supervisor)
  const second = await overview(supervisor)
  expect(second).toEqual(first)
  const after = {
    home: await readTree(home),
    a: await readTree(projectA),
    b: await readTree(projectB),
  }
  expect(after).toEqual(before)
  await expect(stat(join(projectA, '.dsh'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(stat(join(projectB, '.dsh'))).rejects.toMatchObject({ code: 'ENOENT' })
})

test('bounded paging walks every section with a cursor and refuses an invalid cursor', async () => {
  await preparePopulated()
  const seen = {
    workspaces: new Set<string>(),
    sessions: new Set<string>(),
    tasks: new Set<string>(),
    attention: new Set<string>(),
  }
  let cursor: string | undefined
  let pages = 0
  for (;;) {
    const page = await overview(supervisor, {
      limit: 1,
      ...cursor === undefined ? {} : { cursor },
    })
    pages += 1
    expect(page.workspaces.length).toBeLessThanOrEqual(1)
    expect(page.sessions.length).toBeLessThanOrEqual(1)
    expect(page.tasks.length).toBeLessThanOrEqual(1)
    expect(page.attention.length).toBeLessThanOrEqual(1)
    for (const workspace of page.workspaces) seen.workspaces.add(workspace.id)
    for (const session of page.sessions) seen.sessions.add(`${session.workspaceId}/${session.sessionId}`)
    for (const task of page.tasks) seen.tasks.add(`${task.workspaceId}/${task.taskId}`)
    for (const item of page.attention) seen.attention.add(JSON.stringify(item))
    if (page.nextCursor === undefined) {
      expect(page.truncated).toEqual({
        workspaces: false, sessions: false, tasks: false, attention: false,
      })
      break
    }
    expect(Object.values(page.truncated).some(Boolean)).toBe(true)
    cursor = page.nextCursor
    if (pages > 20) throw new Error('pagination did not terminate')
  }
  expect(pages).toBeGreaterThan(1)
  expect(seen.workspaces.size).toBe(2)
  expect(seen.sessions.size).toBe(3)
  expect(seen.tasks.size).toBe(3)
  expect(seen.attention.size).toBe(4)

  const invalid = await callTool(mounted.ctx, supervisor, 'workspace_overview', {
    workspace: String(workspaceA.id), cursor: 'not-a-cursor',
  })
  expect(invalid.isError).toBe(true)
  expect(textOf(invalid)).toContain('invalid cursor')
})

test('since returns only changes, resets on an unreliable cursor, and full-resets on scope change', async () => {
  await preparePopulated()
  const initial = await overview(supervisor)
  expect(initial.sinceToken).not.toBe('')
  const unchanged = await overview(supervisor, { since: initial.sinceToken })
  expect(unchanged.since).toMatchObject({ applied: true, reset: false, changed: false })
  expect(unchanged.workspaces).toEqual([])
  expect(unchanged.sessions).toEqual([])
  expect(unchanged.tasks).toEqual([])
  expect(unchanged.attention).toEqual([])
  expect(unchanged.totals).toEqual(initial.totals)

  const addedTask = await createTask(String(workspaceA.id), 'New since task')
  const changed = await overview(supervisor, { since: unchanged.sinceToken })
  expect(changed.since?.changed).toBe(true)
  expect(changed.since?.reset).toBe(false)
  expect(changed.tasks.map(task => task.taskId)).toEqual([addedTask])
  expect(changed.sessions).toEqual([])
  expect(changed.workspaces.map(workspace => workspace.id)).toEqual([String(workspaceA.id)])

  const bogus = await overview(supervisor, { since: 'not-a-valid-token' })
  expect(bogus.reset).toBe(true)
  expect(bogus.since).toMatchObject({ applied: false, reset: true, changed: true })
  expect(bogus.workspaces).toHaveLength(2)
  expect(bogus.tasks.length).toBeGreaterThan(0)

  const scoped = await overview(agentA, { since: initial.sinceToken })
  expect(scoped.reset).toBe(true)
  expect(scoped.since?.reset).toBe(true)
  expect(scoped.scope.workspaces).toEqual([String(workspaceA.id)])
})
