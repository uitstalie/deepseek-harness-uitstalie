/**
 * The decisions service other packages call: recording a dispatch row on their
 * behalf, and answering which turns a Session decided — including the rows that
 * cannot be attributed to it.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { DecisionRecord } from '../src/records.ts'
import { WORKSPACE_DECISIONS_SERVICE } from '../src/decision-service.ts'
import type { WorkspaceDecisionsService } from '../src/decision-service.ts'
import { decisionLogPath, readDecisionLog } from '../src/store.ts'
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

/** Append one hand-written row to the workspace ledger. */
async function seedRow(row: DecisionRecord): Promise<void> {
  const ledger = await readDecisionLog(mounted.ctx, String(workspace.id))
  const separator = ledger.text === '' || ledger.text.endsWith('\n') ? '' : '\n'
  await mounted.ctx.dshStore.writeObserved(
    undefined, decisionLogPath(String(workspace.id)), `${ledger.text}${separator}${JSON.stringify(row)}\n`, {
      scope: 'global',
      ...ledger.version === undefined ? {} : { expected: ledger.version },
    },
  )
}

/** One row decided on a turn, or one that cannot be attributed. */
function rowOf(id: string, extra: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    id,
    at: '2026-12-14T00:00:00.000Z',
    request: `request ${id}`,
    judgment: 'noted',
    target: String(workspace.id),
    result: 'recorded',
    ...extra,
  }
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

test('a Session outside every workspace has no decided turns to report', async () => {
  const outside = await service().decidedTurns({ sessionId: 'session-nowhere' })

  expect(outside).toEqual({ registered: false, turns: [], unknownTurnRows: 0 })
})

test('decided turns count only this Session, and unattributable rows are counted as doubt', async () => {
  const createdAt = Date.parse('2026-12-14T00:00:00.000Z')
  const mine = String(dispatcher.session.id)
  await seedRow(rowOf('row-turn-2', { dispatcherSessionId: mine, dispatcherTurn: 2 }))
  await seedRow(rowOf('row-turn-1', { dispatcherSessionId: mine, dispatcherTurn: 1 }))
  await seedRow(rowOf('row-other', { dispatcherSessionId: 'session-someone-else', dispatcherTurn: 9 }))
  // Legacy rows name no dispatcher: a later Session is not kept in doubt by rows
  // that predate it, while an earlier one and one with an unreadable instant are.
  await seedRow(rowOf('row-before', { at: '2026-12-13T00:00:00.000Z' }))
  await seedRow(rowOf('row-after', { at: '2026-12-15T00:00:00.000Z' }))
  await seedRow(rowOf('row-unreadable', { at: 'not a timestamp' }))

  const decided = await service().decidedTurns({ sessionId: mine, createdAt })

  expect(decided.registered).toBe(true)
  expect(decided.turns).toEqual([1, 2])
  // The later legacy row and the unreadable one count as doubt; the earlier one
  // predates this Session and the other-dispatcher row belongs to someone else.
  expect(decided.unknownTurnRows).toBe(2)
})

test('without a creation instant every legacy row is doubt', async () => {
  const mine = String(dispatcher.session.id)
  await seedRow(rowOf('row-before', { at: '2026-12-13T00:00:00.000Z' }))
  await seedRow(rowOf('row-named-no-turn', { dispatcherSessionId: mine }))

  const decided = await service().decidedTurns({ sessionId: mine })

  expect(decided.turns).toEqual([])
  expect(decided.unknownTurnRows).toBe(2)
})
