/**
 * The dispatch-relation lookup: one durable file per ordered delivery pair,
 * matched exactly.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { mountWorkspaceTools, registerWorkspace } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { WORKSPACE_DISPATCH_RELATIONS_SERVICE } from '@deepseek-ai/dsh-feature/constant'
import { findDispatchRelation } from '../src/dispatch-relations.ts'
import type { DispatchRelationsService } from '../src/dispatch-relations.ts'
import { recordDispatchRelation } from '../src/store.ts'

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-dispatch-relations-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-dispatch-relations-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'dispatch-relations')
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

test('a recorded delivery authorizes exactly its own pair', async () => {
  await recordDispatchRelation(mounted.ctx, String(workspace.id), {
    sourceSessionId: 'super-session',
    targetSessionId: 'dev-session',
    sourceRole: 'super',
    lastAction: 'run',
  })

  expect(await findDispatchRelation(mounted.ctx, 'super-session', 'dev-session')).toBe(true)
  // The reverse direction was never recorded: receiving is not dispatching.
  expect(await findDispatchRelation(mounted.ctx, 'dev-session', 'super-session')).toBe(false)
  expect(await findDispatchRelation(mounted.ctx, 'super-session', 'other-session')).toBe(false)
  expect(await findDispatchRelation(mounted.ctx, 'other-session', 'dev-session')).toBe(false)
})

test('a home with no recorded delivery authorizes nothing', async () => {
  expect(await findDispatchRelation(mounted.ctx, 'super-session', 'dev-session')).toBe(false)
})

test('the published service answers the same question', async () => {
  await recordDispatchRelation(mounted.ctx, String(workspace.id), {
    sourceSessionId: 'super-session',
    targetSessionId: 'dev-session',
    lastAction: 'start',
  })
  const service = mounted.ctx.get(WORKSPACE_DISPATCH_RELATIONS_SERVICE) as DispatchRelationsService | undefined
  expect(service).toBeDefined()
  expect(await service?.sentBy('super-session', 'dev-session')).toBe(true)
  expect(await service?.sentBy('super-session', 'someone-else')).toBe(false)
})
