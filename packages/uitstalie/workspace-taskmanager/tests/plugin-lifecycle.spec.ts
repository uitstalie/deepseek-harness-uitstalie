/**
 * The workspace toolset's generic contribution follows its plugin row: unloading withdraws the
 * tools and prompt sections, and loading again registers them for later agents.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import * as WorkspaceTools from '../src/api.ts'
import { createRoot, mountWorkspaceTools } from './harness.ts'
import type { WorkspaceToolsHarness } from './harness.ts'

let project: string
let home: string
let contexts: Context[]
let mounted: WorkspaceToolsHarness

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-workspace-plugin-lifecycle-project-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-workspace-plugin-lifecycle-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

test('unloading and reloading the taskmanager row withdraws and restores its tools and prompt sections', async () => {
  const agent = await createRoot(mounted, 'workspace-plugin-before', project)
  expect(mounted.ctx.dafeiyu.status()).toEqual([{ id: 'workspace-taskmanager', state: 'active' }])
  expect(mounted.ctx.tools.get('workspace_sessions', agent)).toBeDefined()
  expect((await mounted.ctx.systemPrompt.assemble(assembleContextFor(agent))).sections
    .some(section => section.name === 'workspace-routing')).toBe(true)

  await mounted.fiber.dispose()
  expect(mounted.ctx.dafeiyu.status()).toEqual([])
  expect(mounted.ctx.tools.get('workspace_sessions', agent)).toBeUndefined()

  await mounted.ctx.plugin(WorkspaceTools as never, {} as never)
  await vi.waitFor(() => {
    expect(mounted.ctx.dafeiyu.status()).toEqual([{ id: 'workspace-taskmanager', state: 'active' }])
  })
  const restored = await createRoot(mounted, 'workspace-plugin-after', project)
  expect(mounted.ctx.tools.get('workspace_sessions', restored)).toBeDefined()
  expect((await mounted.ctx.systemPrompt.assemble(assembleContextFor(restored))).sections
    .some(section => section.name === 'workspace-routing')).toBe(true)
})
