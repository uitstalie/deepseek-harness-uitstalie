/**
 * The completion notice when the dispatcher's archive state cannot be read: the
 * notice is skipped and logged, and the turn is not failed.
 *
 * Scope resolution needs the registry, so a mounted registry that disappears
 * mid-turn is the only way `sessionArchiveState` answers `unknown`; this spec
 * pins the branch at its consumer by making that answer explicit.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { callTool, createRoot, mountWorkspaceTools, objectValue, registerWorkspace, valueOf } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

vi.mock('../src/delivery.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/delivery.ts')>()
  return { ...actual, sessionArchiveState: () => 'unknown' as const }
})

let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let dispatcher: Agent
let executor: Agent
let prompts: { readonly requestId: string }[]

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-completion-unknown-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-completion-unknown-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  mounted = await mountWorkspaceTools(new Context(), home, { config: { completionNotice: 'task-bound' } })
  workspace = await registerWorkspace(mounted.registry, project, 'completion-unknown')
  dispatcher = await createRoot(mounted, 'completion-unknown-dispatcher', project, 'super')
  executor = await createRoot(mounted, 'completion-unknown-executor', project)
  prompts = []
  mounted.ctx.provide('sessionController' as never, {
    prompt: async (request: { readonly requestId: string }) => {
      prompts.push({ requestId: request.requestId })
      return { accepted: true }
    },
  } as never)
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Emit one synthesized Session event to the toolset's global listener. */
function emit(event: SessionEvent): void {
  mounted.ctx.emit('session/event', executor.session, event)
}

test('an unreadable archive state skips the notice and warns instead of failing the turn', async () => {
  const warn = vi.spyOn(mounted.ctx.logger, 'warn')
  const created = await callTool(mounted.ctx, dispatcher, 'workspace_tasks', {
    action: 'create',
    workspace: String(workspace.id),
    goal: 'report back',
    targetSessionId: String(executor.session.id),
  })
  expect(created.isError).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  emit({ type: 'turn/start', seq: SessionSeq(0), time: 1_000, data: { turn: 1 } })
  emit({ type: 'turn/end', seq: SessionSeq(0), time: 1_001, data: { turn: 1, reason: { kind: 'completed' } } })
  await vi.waitFor(() => {
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('archive state of dispatcher'), expect.any(String), taskId)
  })

  expect(prompts).toEqual([])
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('was not delivered'), expect.any(String), taskId)
})
