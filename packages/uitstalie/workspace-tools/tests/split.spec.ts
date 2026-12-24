/**
 * Fine-grained projections of the composite workspace tools: one tool per
 * action, narrowed parameters, and the composites kept beside them.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  registerWorkspace,
  valueOf,
} from './harness.ts'
import type { WorkspaceToolsHarness } from './harness.ts'
import { workspaceTools } from '../src/tools.ts'

let project: string
let home: string
let contexts: Context[]
let mounted: WorkspaceToolsHarness

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-workspace-split-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-workspace-split-home-'))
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

test('registers one tool per composite action beside the composites', () => {
  const declared = workspaceTools(mounted.ctx)
  const names = declared.map(tool => tool.name)
  for (const name of [
    'workspace_sessions_list_workspaces', 'workspace_sessions_list', 'workspace_sessions_get', 'workspace_sessions_run',
    'workspace_sessions_start', 'workspace_sessions_append', 'workspace_sessions_prompt', 'workspace_sessions_stop',
    'workspace_sessions_abort', 'workspace_sessions_fork', 'workspace_sessions_archive', 'workspace_sessions_compact',
    'workspace_sessions_delete',
    'workspace_tasks_list', 'workspace_tasks_get', 'workspace_tasks_create', 'workspace_tasks_update',
    'workspace_tasks_receipt',
    'workspace_message_send', 'workspace_message_read', 'workspace_message_status', 'workspace_message_retry',
    'workspace_message_edit', 'workspace_message_retract',
  ]) {
    expect(names).toContain(name)
  }
  for (const alias of ['workspace_sessions', 'workspace_tasks', 'workspace_message',
    'workspace_artifacts', 'ask_user_question_plus']) {
    expect(names).toContain(alias)
  }
  expect(new Set(names).size).toBe(names.length)
  expect(names.filter(name => name.startsWith('workspace_intents'))).toEqual([])
})

test('keeps the composites descriptive beside the projections', () => {
  const declared = workspaceTools(mounted.ctx)
  for (const name of ['workspace_sessions', 'workspace_tasks', 'workspace_message']) {
    expect(declared.find(tool => tool.name === name)?.description).not.toContain('Deprecated alias')
  }
})

test('fixes the action and narrows the parameters of a projection', () => {
  const declared = workspaceTools(mounted.ctx)
  const get = declared.find(tool => tool.name === 'workspace_sessions_get')
  const parameters = (get?.parameters as { properties?: Record<string, unknown> }).properties ?? {}
  expect(Object.keys(parameters)).toEqual(['workspace', 'sessionId'])
  expect(get?.deferLoading).toBe(true)
  expect((parameters.action as { required?: boolean } | undefined)?.required).toBeUndefined()
  const alias = declared.find(tool => tool.name === 'workspace_sessions')
  expect(((alias?.parameters as { properties?: Record<string, unknown> }).properties ?? {}).action).toBeDefined()
  // The read face names no mutating action.
  const list = declared.find(tool => tool.name === 'workspace_sessions_list')
  expect(Object.keys((list?.parameters as { properties?: Record<string, unknown> }).properties ?? {}))
    .toEqual(['workspace', 'status', 'cursor', 'limit'])
  expect(list?.minRole).toBe('subagent')
  expect(declared.find(tool => tool.name === 'workspace_sessions_delete')?.minRole).toBe('agent')
  for (const name of ['workspace_tasks_receipt', 'workspace_message_retry', 'workspace_tasks_create']) {
    expect(declared.find(tool => tool.name === name)?.deferLoading).toBe(true)
  }
})

test('the retired intent-card composites and projections are not callable', async () => {
  await registerWorkspace(mounted.registry, project, 'split-ws-retired')
  const agent = await createRoot(mounted, 'session-split-retired', project)
  for (const name of [
    'workspace_intents', 'workspace_intents_create', 'workspace_intents_get', 'workspace_intents_confirm',
    'workspace_intents_correct', 'workspace_intents_history', 'workspace_intents_metrics',
  ]) {
    const result = await callTool(mounted.ctx, agent, name, { action: 'get', intentId: 'intent-any' })
    expect(result.isError, name).toBe(true)
  }
})

test('calls the projection and the alias through the same implementation', async () => {
  await registerWorkspace(mounted.registry, project, 'split-ws')
  const agent = await createRoot(mounted, 'session-split-call', project)
  const split = await callTool(mounted.ctx, agent, 'workspace_sessions_list_workspaces', {})
  expect(split.isError).toBe(false)
  expect(valueOf(split)).toMatchObject({ workspaces: expect.any(Array) as unknown[] })
  const alias = await callTool(mounted.ctx, agent, 'workspace_sessions', { action: 'list_workspaces' })
  expect(alias.isError).toBe(false)
  expect(valueOf(alias)).toMatchObject({ workspaces: expect.any(Array) as unknown[] })
})
