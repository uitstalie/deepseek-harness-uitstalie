/**
 * A dispatch whose decision row cannot be written is refused: a dispatch with no
 * recorded decision was not made, so the refusal says so instead of letting the
 * caller proceed.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createRoot, mountWorkspaceTools, registerWorkspace } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { recordDecisionFrom, recordJudgment } from '../src/ledger.ts'

let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-ledger-failure-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-ledger-failure-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  mounted = await mountWorkspaceTools(new Context(), home)
  workspace = await registerWorkspace(mounted.registry, project, 'ledger-failure')
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

test('a dispatch from a Session with no readable log is refused before it is made', async () => {
  const unreadable = { id: 'session-that-was-never-created' }

  await expect(recordDecisionFrom(
    mounted.ctx,
    String(workspace.id),
    unreadable as never,
    { request: 'hand the work over', targetSessionId: 'target-session' },
  )).rejects.toMatchObject({
    code: 'WORKSPACE_DECISION_UNRECORDED',
    message: expect.stringContaining('nothing was dispatched') as string,
  })
})

test('a judgment is recorded even when the Session turn cannot be read', async () => {
  const agent = await createRoot(mounted, 'ledger-failure-judgment', project)
  // Only the log read fails; the ledger store and the logger stay usable.
  const unreadableLog = {
    dshStore: mounted.ctx.dshStore,
    logger: mounted.ctx.logger,
    sessionQuery: { observeSession: async () => { throw new Error('the session log is unreadable') } },
  }

  const row = await recordJudgment(unreadableLog as never, String(workspace.id), agent.session, {
    question: 'record without the turn?',
    conclusion: 'record it',
    reason: 'the turn number is an annotation, not part of the decision',
  })

  expect(row).toMatchObject({ kind: 'judgment', judgment: 'noted', conclusion: 'record it' })
  expect(row.dispatcherTurn).toBeUndefined()
  expect(String(row.dispatcherSessionId)).toBe(String(agent.session.id))
})
