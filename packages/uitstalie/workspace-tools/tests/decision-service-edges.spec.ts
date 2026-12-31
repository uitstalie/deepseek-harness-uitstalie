/** The decisions service other packages call: recording a dispatch row on their behalf. */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { WORKSPACE_DECISIONS_SERVICE } from '../src/decision-service.ts'
import type { WorkspaceDecisionsService } from '../src/decision-service.ts'
import { readDecisionLog } from '../src/store.ts'
import { createRoot, mountWorkspaceTools, registerWorkspace } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let dispatcher: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-decision-service-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-decision-service-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  mounted = await mountWorkspaceTools(new Context(), home)
  workspace = await registerWorkspace(mounted.registry, project, 'decision-service')
  dispatcher = await createRoot(mounted, 'decision-service-dispatcher', project, 'super')
  await workspace.attachSession(dispatcher.session.id)
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** The service this composition published. */
function service(): WorkspaceDecisionsService {
  const provided = mounted.ctx.get(WORKSPACE_DECISIONS_SERVICE) as WorkspaceDecisionsService | undefined
  if (provided === undefined) throw new Error('the decisions service was not published')
  return provided
}

test('a dispatch recorded through the service carries its task when it has one', async () => {
  const withTask = await service().recordDispatch({
    request: 'delegate the review',
    targetSessionId: 'child-session',
    taskId: 'task-1',
    dispatcher: dispatcher.session,
  }, new AbortController().signal)
  const withoutTask = await service().recordDispatch({
    request: 'delegate the fix',
    targetSessionId: 'child-session',
    dispatcher: dispatcher.session,
  })

  expect(withTask.workspaceId).toBe(String(workspace.id))
  expect(withoutTask.workspaceId).toBe(String(workspace.id))
  const rows = (await readDecisionLog(mounted.ctx, String(workspace.id))).records
  expect(rows).toHaveLength(2)
  expect(rows[0]?.pointer?.taskId).toBe('task-1')
  expect(rows[1]?.pointer?.taskId).toBeUndefined()
})
