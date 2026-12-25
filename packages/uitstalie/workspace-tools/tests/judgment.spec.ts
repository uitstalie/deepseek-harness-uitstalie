/**
 * `workspace_judgment`: the rows an agent writes for a decision it made without
 * dispatching, and how they read back beside the dispatch rows.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { callTool, createRoot, mountWorkspaceTools, objectValue, registerWorkspace, textOf, valueOf } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { residentDecisions } from '../src/decision-residency.ts'
import { decisionLogPath, readDecisionLog } from '../src/store.ts'
import type { DecisionRecord } from '../src/records.ts'

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let caller: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-judgment-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-judgment-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'judgment')
  caller = await createRoot(mounted, 'judgment-root', project, 'super')
  await workspace.attachSession(caller.session.id)
  // `workspace_sessions.run` needs a host controller to create the target; the
  // kind test dispatches once to compare a dispatch row with a judgment row.
  mounted.ctx.provide('sessionController' as never, {
    create: async () => ({ sessionId: 'controller-session-1' }),
    prompt: async () => ({ accepted: true }),
    list: async () => ({ items: [] }),
  } as never)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/**
 * Read the ledger file as the rows it holds.
 * @returns the parsed rows in append order.
 */
async function rows(): Promise<DecisionRecord[]> {
  const text = await readFile(join(home, ...decisionLogPath(String(workspace.id)).split('/')), 'utf8')
  return text.split('\n').filter(line => line.trim() !== '').map(line => JSON.parse(line) as DecisionRecord)
}

/**
 * Open one turn on the caller's log.
 * @param turn - turn number to open.
 */
function openTurn(turn: number): void {
  caller.session.append([['turn/start', { turn }]])
}

/**
 * Read the resident decision set through the tool.
 * @param extra - filter arguments besides the action.
 * @returns the resident views the tool returned.
 */
async function residentViews(extra: Record<string, unknown>): Promise<readonly { readonly id: string; readonly kind?: string }[]> {
  const result = await callTool(mounted.ctx, caller, 'workspace_tasks', {
    action: 'decisions', workspace: String(workspace.id), ...extra,
  })
  expect(result.isError, textOf(result)).toBe(false)
  return objectValue<{ resident: readonly { readonly id: string; readonly kind?: string }[] }>(valueOf(result)).resident
}

describe('workspace_judgment', () => {
  it('records what was settled, by whom, on which turn, with no dispatch target', async () => {
    openTurn(3)
    const recorded = await callTool(mounted.ctx, caller, 'workspace_judgment', {
      workspace: String(workspace.id),
      question: 'delegate the schema review or do it here',
      conclusion: 'do it here',
      reason: 'the reviewer already has the file open on this branch',
    })
    expect(recorded.isError, textOf(recorded)).toBe(false)
    const id = objectValue<{ id: string; turn?: number }>(valueOf(recorded)).id

    const ledger = await rows()
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({
      id,
      kind: 'judgment',
      judgment: 'noted',
      result: 'recorded',
      dispatcherSessionId: String(caller.session.id),
      dispatcherTurn: 3,
      conclusion: 'do it here',
      reason: 'the reviewer already has the file open on this branch',
    })
    // A judgment dispatched nothing, so it points at no target.
    expect(ledger[0]?.pointer).toBeUndefined()

    const found = await residentViews({ dispatcherSessionId: String(caller.session.id), turn: 3 })
    expect(found.map(view => [view.id, view.kind])).toEqual([[id, 'judgment']])
  })

  it('keeps judgment rows apart from dispatch rows by kind', async () => {
    openTurn(2)
    const judgment = await callTool(mounted.ctx, caller, 'workspace_judgment', {
      workspace: String(workspace.id),
      question: 'who reviews this',
      conclusion: 'nobody yet',
      reason: 'the change is still a draft',
    })
    expect(judgment.isError, textOf(judgment)).toBe(false)
    const dispatched = await callTool(mounted.ctx, caller, 'workspace_sessions', {
      action: 'run', access: 'read', workspace: String(workspace.id), text: 'do the review',
    })
    expect(dispatched.isError, textOf(dispatched)).toBe(false)

    const all = await residentViews({})
    expect(all.map(view => view.kind).sort((a, b) => String(a).localeCompare(String(b)))).toEqual(['dispatch', 'judgment'])
    expect(await residentViews({ kind: 'judgment' })).toHaveLength(1)
    expect((await residentViews({ kind: 'dispatch' })).map(view => view.kind)).toEqual(['dispatch'])
  })

  it('reads a row written before the kind existed as a dispatch', async () => {
    const legacy = JSON.stringify({
      id: 'decision-legacy',
      at: '2026-11-02T00:00:00.000Z',
      request: 'an older dispatch',
      judgment: 'approved',
      target: String(workspace.id),
      result: 'pending',
      pointer: { sessionId: 'target' },
    })
    await mounted.ctx.dshStore.writeObserved(undefined, decisionLogPath(String(workspace.id)), `${legacy}\n`, { scope: 'global' })

    expect((await residentViews({ kind: 'dispatch' })).map(view => view.id)).toEqual(['decision-legacy'])
    expect(await residentViews({ kind: 'judgment' })).toEqual([])
    // The row itself carries no kind: the reader supplies the default.
    expect((await readDecisionLog(mounted.ctx, String(workspace.id))).records[0]?.kind).toBeUndefined()
  })

  it('fails loudly when the row cannot be appended, and records nothing', async () => {
    // A directory where the ledger file belongs makes the append impossible
    // while leaving the rest of the store usable.
    await mkdir(join(home, ...decisionLogPath(String(workspace.id)).split('/')), { recursive: true })
    const recorded = await callTool(mounted.ctx, caller, 'workspace_judgment', {
      workspace: String(workspace.id),
      question: 'can this be recorded',
      conclusion: 'no',
      reason: 'the ledger file cannot be written',
    })
    expect(recorded.isError).toBe(true)
    expect(recorded.error?.info?.code).toBe('WORKSPACE_DECISION_UNRECORDED')
    expect((await residentViews({})).length).toBe(0)
  })

  it('ages into the archive like a closed row', async () => {
    const policy = { residentClosedRows: 0, pointerTtlDays: 7 }
    const now = () => new Date('2026-12-20T00:00:00.000Z')
    openTurn(1)
    await callTool(mounted.ctx, caller, 'workspace_judgment', {
      workspace: String(workspace.id),
      question: 'start now or wait',
      conclusion: 'start now',
      reason: 'the dependency landed',
    })
    const residency = await residentDecisions(mounted.ctx, String(workspace.id), { policy, now })
    expect(residency.resident).toEqual([])
    expect(residency.archived).toHaveLength(1)
  })
})
