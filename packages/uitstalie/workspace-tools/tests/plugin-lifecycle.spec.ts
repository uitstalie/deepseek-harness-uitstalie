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
import * as WorkspaceFile from '../../workspace-file/src/index.ts'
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

test('unloading and reloading the workspace compatibility row withdraws and restores its tools and prompt sections', async () => {
  const agent = await createRoot(mounted, 'workspace-plugin-before', project)
  expect(mounted.ctx.dafeiyu.status()).toEqual([{ id: 'workspace-tools', state: 'active' }])
  expect(mounted.ctx.tools.get('workspace_sessions', agent)).toBeDefined()
  expect((await mounted.ctx.systemPrompt.assemble(assembleContextFor(agent))).sections
    .some(section => section.name === 'workspace-routing')).toBe(true)

  await mounted.fiber.dispose()
  expect(mounted.ctx.dafeiyu.status()).toEqual([])
  expect(mounted.ctx.tools.get('workspace_sessions', agent)).toBeUndefined()

  await mounted.ctx.plugin(WorkspaceTools as never, {} as never)
  await vi.waitFor(() => {
    expect(mounted.ctx.dafeiyu.status()).toEqual([{ id: 'workspace-tools', state: 'active' }])
  })
  const restored = await createRoot(mounted, 'workspace-plugin-after', project)
  expect(mounted.ctx.tools.get('workspace_sessions', restored)).toBeDefined()
  expect((await mounted.ctx.systemPrompt.assemble(assembleContextFor(restored))).sections
    .some(section => section.name === 'workspace-routing')).toBe(true)
})

test('workspace-tools keeps only workspace_records when taskmanager is mounted', async () => {
  const facadeContext = new Context()
  contexts.push(facadeContext)
  const facade = await mountWorkspaceTools(facadeContext, home, { taskmanagerMounted: true })
  const agent = await createRoot(facade, 'workspace-plugin-facade', project)
  const names = facade.ctx.tools.getAll(agent).map(tool => tool.name)

  expect(names.filter(name => name === 'workspace_records')).toHaveLength(1)
  expect(names.filter(name => name === 'workspace_sessions')).toHaveLength(1)
  expect(names.filter(name => name === 'workspace_tasks')).toHaveLength(1)
  expect(names.filter(name => name === 'ask_user_question_plus')).toHaveLength(1)
  expect((await facade.ctx.systemPrompt.assemble(assembleContextFor(agent))).sections
    .filter(section => section.name === 'workspace-routing')).toHaveLength(1)
})

test('workspace-file supplies read_inputs once beside taskmanager and workspace_records facade', async () => {
  const fileContext = new Context()
  contexts.push(fileContext)
  const combined = await mountWorkspaceTools(fileContext, home, { taskmanagerMounted: true })
  combined.ctx.provide('refresh', { register: () => () => {} } as never)
  await combined.ctx.plugin(WorkspaceFile as never, {} as never)
  const superAgent = await createRoot(combined, 'workspace-plugin-file-read-inputs', project, 'super')
  const names = combined.ctx.tools.getAll(superAgent).map(tool => tool.name)

  expect(names.filter(name => name === 'read_inputs')).toHaveLength(1)
  expect(names.filter(name => name === 'workspace_records')).toHaveLength(1)
  expect(names.filter(name => name === 'workspace_tasks')).toHaveLength(1)
})

test('facade-only mode does not restore taskmanager tools after its row is disabled', async () => {
  const legacyContext = new Context()
  contexts.push(legacyContext)
  const legacyFacade = await mountWorkspaceTools(legacyContext, home, {
    config: { facadeOnly: true, provideReadInputs: false },
  })
  const supervisor = await createRoot(legacyFacade, 'workspace-plugin-disabled-taskmanager', project, 'super')
  const names = legacyFacade.ctx.tools.getAll(supervisor).map(tool => tool.name)

  expect(names.filter(name => name === 'workspace_records')).toHaveLength(1)
  expect(names.filter(name => name === 'ask_user_question_plus')).toHaveLength(1)
  expect(names.some(name => name === 'workspace_sessions' || name === 'workspace_tasks' || name === 'workspace_message')).toBe(false)
  expect(legacyFacade.ctx.get('workspaceTasks')).toBeUndefined()
})
