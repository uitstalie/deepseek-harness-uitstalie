/**
 * `workspace_context`: the milestone state card.
 *
 * The card has to survive the Session that wrote it, so the interruption case
 * reads it back from the store after the mounting context is disposed rather
 * than from anything held in memory.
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
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { readCaseCard } from '../src/state.ts'

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let superAgent: Agent
let taskId: string

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-context-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-context-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'context')
  superAgent = await createRoot(mounted, 'context-super', project, 'super')
  const created = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'create', workspace: String(workspace.id), goal: 'Write the milestone card',
  })
  expect(created.isError, textOf(created)).toBe(false)
  taskId = (valueOf(created) as { readonly taskId: string }).taskId
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Read one case card from the store. */
async function card(): Promise<{
  readonly version: number
  readonly request: string
  readonly next: string
  readonly open?: readonly string[]
  readonly failed?: readonly string[]
  readonly files?: readonly string[]
}> {
  const read = await readCaseCard(mounted.ctx, String(workspace.id), taskId)
  if (read === undefined) throw new Error('no card was written')
  return { version: read.parsed.version, ...read.parsed.card }
}

test('a milestone write carries the six fields and mints the next version', async () => {
  const first = await callTool(mounted.ctx, superAgent, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), taskId,
    judgment: 'ship the route', open: ['does the window hold?'], failed: ['fork the unloader'], files: ['src/route.ts'], next: 'run the gates',
  })
  expect(first.isError, textOf(first)).toBe(false)
  expect(await card()).toMatchObject({
    version: 1,
    judgment: 'ship the route',
    next: 'run the gates',
    open: ['does the window hold?'],
    failed: ['fork the unloader'],
    files: ['src/route.ts'],
  })

  const second = await callTool(mounted.ctx, superAgent, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), taskId, next: 'ship it',
  })
  expect(second.isError, textOf(second)).toBe(false)
  const after = await card()
  expect(after.version).toBe(2)
  expect(after.next).toBe('ship it')
  // A section the second write did not name keeps the first write's value.
  expect(after.open).toEqual(['does the window hold?'])
})

test('a milestone survives disposing the context that wrote it', async () => {
  await callTool(mounted.ctx, superAgent, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), taskId, next: 'resume after the interruption', files: ['src/a.ts'],
  })
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()

  const reopened = new Context()
  contexts.push(reopened)
  const remounted = await mountWorkspaceTools(reopened, home)
  const read = await readCaseCard(remounted.ctx, String(workspace.id), taskId)
  expect(read?.parsed.card.next).toBe('resume after the interruption')
  expect(read?.parsed.card.files).toEqual(['src/a.ts'])
  expect(read?.parsed.version).toBe(1)
})

test('an ordinary call writes no card', async () => {
  await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'get', workspace: String(workspace.id), taskId,
  })
  await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'list', workspace: String(workspace.id),
  })
  expect(await readCaseCard(mounted.ctx, String(workspace.id), taskId)).toBeUndefined()
})

test('a done receipt cites the card version and the task records it', async () => {
  const written = await callTool(mounted.ctx, superAgent, 'workspace_context', {
    action: 'write', workspace: String(workspace.id), taskId, next: 'close',
  })
  const cited = valueOf(written) as { readonly version: number; readonly hash: string }
  await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'update', workspace: String(workspace.id), taskId, status: 'in_progress',
  })

  const receipt = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'done', stateVersion: { version: cited.version, hash: cited.hash },
  })
  expect(receipt.isError, textOf(receipt)).toBe(false)

  const read = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'get', workspace: String(workspace.id), taskId,
  })
  const task = (valueOf(read) as {
    readonly task: { readonly status: string; readonly stateVersion?: { readonly version: number }; readonly stateStale?: boolean }
  }).task
  expect(task.status).toBe('done')
  expect(task.stateVersion?.version).toBeGreaterThan(cited.version)
  expect(task.stateStale).toBe(false)
})

test('a done receipt without a cited version is refused, and says what to do', async () => {
  await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'in_progress',
  })
  const refused = await callTool(mounted.ctx, superAgent, 'workspace_tasks', {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'done',
  })
  expect(refused.isError).toBe(true)
  expect(textOf(refused)).toContain('stateVersion')
})
