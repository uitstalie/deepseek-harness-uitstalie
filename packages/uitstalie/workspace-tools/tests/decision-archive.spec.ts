/**
 * Monthly decision-segment archiving: which rows move, what the index records,
 * and that a read merges segments with the active ledger.
 *
 * Rows and tasks are seeded through the same store the tools read, so the
 * assertions are about files rather than about returned summaries.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  objectValue,
  registerWorkspace,
  seedRecord,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { rebuildDecisionIndex } from '../src/ledger.ts'
import { residentDecisions } from '../src/decision-residency.ts'
import { readDecisionLedger, readDecisionSegmentsIndex, segmentDecisionLedger } from '../src/decision-archive.ts'
import { decisionLogPath, decisionSegmentPath, readDecisionLog } from '../src/store.ts'
import type { DecisionRecord, TaskRecord } from '../src/records.ts'

/** Clock far enough ahead that every seeded row is closed and past the TTL. */
const NOW = () => new Date('2026-12-10T00:00:00.000Z')

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let caller: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-decision-archive-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-decision-archive-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'decision-archive')
  caller = await createRoot(mounted, 'archive-root', project, 'super')
  await workspace.attachSession(caller.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/**
 * Path of one store-relative record inside the fixture home.
 * @param relative - store-relative path.
 * @returns the absolute path.
 */
function record(relative: string): string {
  return join(home, ...relative.split('/'))
}

/**
 * Seed one decision row and the task that closes it, when a task is given.
 * @param row - the ledger row.
 * @param task - task that closes the row, when the row has one.
 */
async function seedDecision(row: DecisionRecord, task?: TaskRecord): Promise<void> {
  const ledger = await readDecisionLog(mounted.ctx, String(workspace.id))
  const text = `${ledger.text}${ledger.text === '' || ledger.text.endsWith('\n') ? '' : '\n'}${JSON.stringify(row)}\n`
  await mounted.ctx.dshStore.writeObserved(undefined, decisionLogPath(String(workspace.id)), text, {
    scope: 'global',
    ...ledger.version === undefined ? {} : { expected: ledger.version },
  })
  if (task !== undefined) {
    await seedRecord(mounted, `workspaces/${String(workspace.id)}/tasks/${task.taskId}.json`, task)
  }
}

/**
 * One row, defaulted to a closed failed dispatch with no task.
 * @param id - row id.
 * @param at - row instant, which also picks its month.
 * @param taskId - task the row cites, when it cites one.
 * @returns the row.
 */
function rowOf(id: string, at: string, taskId?: string): DecisionRecord {
  return {
    id,
    at,
    request: `request ${id}`,
    judgment: 'approved',
    target: String(workspace.id),
    result: taskId === undefined ? 'failed' : 'pending',
    pointer: { sessionId: 'target', ...taskId === undefined ? {} : { taskId } },
  }
}

/**
 * One task in the state and at the instant that closes its decision.
 * @param taskId - task id.
 * @param status - task state.
 * @param updatedAt - last mutation instant.
 * @returns the task record.
 */
function taskOf(taskId: string, status: TaskRecord['status'], updatedAt: string): TaskRecord {
  return {
    taskId,
    workspaceId: String(workspace.id),
    title: taskId,
    goal: taskId,
    acceptance: [],
    boundaries: [],
    status,
    createdAt: updatedAt,
    updatedAt,
    requestId: `request-${taskId}`,
    receipts: [],
    artifactIds: [],
  }
}

describe('decision segments', () => {
  it('moves the closed rows that left the resident set into their months', async () => {
    await seedDecision(rowOf('decision-oct', '2026-10-10T00:00:00.000Z', 'task-oct'), taskOf('task-oct', 'done', '2026-10-12T00:00:00.000Z'))
    await seedDecision(rowOf('decision-nov', '2026-11-20T00:00:00.000Z', 'task-nov'), taskOf('task-nov', 'cancelled', '2026-11-25T00:00:00.000Z'))
    // A closed row with no task, which is resident while it is the most recent closure.
    await seedDecision(rowOf('decision-failed', '2026-11-30T00:00:00.000Z'))
    // An open row never moves.
    await seedDecision({ ...rowOf('decision-open', '2026-12-01T00:00:00.000Z'), result: 'pending' })

    const result = await segmentDecisionLedger(mounted.ctx, String(workspace.id), {
      policy: { residentClosedRows: 1, pointerTtlDays: 7 },
      now: NOW,
    })
    expect(result.moved).toBe(2)
    expect(result.activeRows).toBe(2)
    expect(result.segments.map(segment => [segment.month, segment.rows])).toEqual([['2026-10', 1], ['2026-11', 1]])

    const active = await readDecisionLog(mounted.ctx, String(workspace.id))
    expect(active.records.map(entry => entry.id)).toEqual(['decision-failed', 'decision-open'])
    expect(await readFile(record(`workspaces/${String(workspace.id)}/decisions/2026-10.jsonl`), 'utf8'))
      .toContain('decision-oct')
    expect(await readFile(record(`workspaces/${String(workspace.id)}/decisions/2026-11.jsonl`), 'utf8'))
      .toContain('decision-nov')

    const index = await readDecisionSegmentsIndex(mounted.ctx, String(workspace.id))
    expect(index?.segments.map(segment => segment.path)).toEqual([
      `workspaces/${String(workspace.id)}/decisions/2026-10.jsonl`,
      `workspaces/${String(workspace.id)}/decisions/2026-11.jsonl`,
    ])
    expect(index?.segments[0]).toMatchObject({ firstAt: '2026-10-10T00:00:00.000Z', lastAt: '2026-10-10T00:00:00.000Z' })

    const residency = await residentDecisions(mounted.ctx, String(workspace.id), {
      policy: { residentClosedRows: 1, pointerTtlDays: 7 },
      now: NOW,
    })
    expect(residency.resident.map(view => view.id).sort()).toEqual(['decision-failed', 'decision-open'])
    // The archived ids come from both months, newest closure first.
    expect(residency.archived).toEqual(['decision-nov', 'decision-oct'])
  })

  it('is idempotent: a second run moves nothing and rewrites the same boundaries', async () => {
    await seedDecision(rowOf('decision-oct', '2026-10-10T00:00:00.000Z', 'task-oct'), taskOf('task-oct', 'done', '2026-10-12T00:00:00.000Z'))
    await seedDecision(rowOf('decision-nov', '2026-11-20T00:00:00.000Z', 'task-nov'), taskOf('task-nov', 'done', '2026-11-25T00:00:00.000Z'))
    const first = await segmentDecisionLedger(mounted.ctx, String(workspace.id), {
      policy: { residentClosedRows: 0, pointerTtlDays: 7 },
      now: NOW,
    })
    const segmentText = await readFile(record(`workspaces/${String(workspace.id)}/decisions/2026-10.jsonl`), 'utf8')

    const second = await segmentDecisionLedger(mounted.ctx, String(workspace.id), {
      policy: { residentClosedRows: 0, pointerTtlDays: 7 },
      now: NOW,
    })
    expect(second.moved).toBe(0)
    expect(second.segments).toEqual(first.segments)
    expect(await readFile(record(`workspaces/${String(workspace.id)}/decisions/2026-10.jsonl`), 'utf8')).toBe(segmentText)
    expect((await readDecisionLedger(mounted.ctx, String(workspace.id))).records).toHaveLength(2)
  })

  it('merges segments with the active ledger and reports a row a crash left in both', async () => {
    await seedDecision(rowOf('decision-oct', '2026-10-10T00:00:00.000Z', 'task-oct'), taskOf('task-oct', 'done', '2026-10-12T00:00:00.000Z'))
    await seedDecision({ ...rowOf('decision-open', '2026-12-01T00:00:00.000Z'), result: 'pending' })
    await segmentDecisionLedger(mounted.ctx, String(workspace.id), {
      policy: { residentClosedRows: 0, pointerTtlDays: 7 },
      now: NOW,
    })
    // An interrupted run: the segment and the index exist, the active ledger was
    // not rewritten yet, so the same row is in both places.
    const segment = await readFile(record(`workspaces/${String(workspace.id)}/decisions/2026-10.jsonl`), 'utf8')
    const ledger = await readDecisionLog(mounted.ctx, String(workspace.id))
    await mounted.ctx.dshStore.writeObserved(
      undefined,
      decisionLogPath(String(workspace.id)),
      `${segment}${ledger.text}`,
      {
        scope: 'global',
        ...ledger.version === undefined ? {} : { expected: ledger.version },
      },
    )

    const merged = await readDecisionLedger(mounted.ctx, String(workspace.id))
    expect(merged.records.map(entry => entry.id).sort()).toEqual(['decision-oct', 'decision-open'])
    expect(merged.segments).toHaveLength(1)

    const index = await rebuildDecisionIndex(mounted.ctx, String(workspace.id))
    expect([...index.decisions.keys()].sort()).toEqual(['decision-oct', 'decision-open'])
  })

  it('serves an archived row from an older month through the tool', async () => {
    await seedDecision(rowOf('decision-oct', '2026-10-10T00:00:00.000Z', 'task-oct'), taskOf('task-oct', 'done', '2026-10-12T00:00:00.000Z'))
    await seedDecision(rowOf('decision-nov', '2026-11-20T00:00:00.000Z', 'task-nov'), taskOf('task-nov', 'done', '2026-11-25T00:00:00.000Z'))
    await segmentDecisionLedger(mounted.ctx, String(workspace.id), {
      policy: { residentClosedRows: 0, pointerTtlDays: 7 },
      now: NOW,
    })

    const found = await callTool(mounted.ctx, caller, 'workspace_tasks', {
      action: 'decisions', workspace: String(workspace.id), query: 'decision-oct',
    })
    expect(found.isError, textOf(found)).toBe(false)
    const matches = objectValue<{ matches: readonly { readonly id: string }[] }>(valueOf(found)).matches
    expect(matches.map(entry => entry.id)).toEqual(['decision-oct'])
  })

  it('refuses a ledger whose recorded segment cannot be read', async () => {
    await seedDecision(rowOf('decision-oct', '2026-10-10T00:00:00.000Z', 'task-oct'), taskOf('task-oct', 'done', '2026-10-12T00:00:00.000Z'))
    await segmentDecisionLedger(mounted.ctx, String(workspace.id), {
      policy: { residentClosedRows: 0, pointerTtlDays: 7 },
      now: NOW,
    })
    await rm(record(`workspaces/${String(workspace.id)}/decisions/2026-10.jsonl`))

    await expect(readDecisionLedger(mounted.ctx, String(workspace.id)))
      .rejects.toMatchObject({ code: 'WORKSPACE_RECORD_CORRUPT' })
  })

  it('reads the active ledger alone until the first segmentation', async () => {
    await seedDecision(rowOf('decision-oct', '2026-10-10T00:00:00.000Z'))
    expect(await readDecisionSegmentsIndex(mounted.ctx, String(workspace.id))).toBeUndefined()
    const read = await readDecisionLedger(mounted.ctx, String(workspace.id))
    expect(read.records.map(entry => entry.id)).toEqual(['decision-oct'])
    expect(read.segments).toEqual([])
    await expect(stat(record(`workspaces/${String(workspace.id)}/decisions/index.json`)))
      .rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('runs with the policy and clock the context supplies when none are given', async () => {
    // Failed rows with no task close on their own instant, so the ordering walks
    // both sides of "closed at, else the row instant".
    await seedDecision(rowOf('decision-oct', '2026-10-10T00:00:00.000Z'))
    await seedDecision(rowOf('decision-sep', '2026-09-10T00:00:00.000Z'))
    await seedDecision(rowOf('decision-aug', '2026-08-10T00:00:00.000Z'))
    await seedDecision(rowOf('decision-jul', '2026-07-10T00:00:00.000Z', 'task-jul'), taskOf('task-jul', 'done', '2026-07-12T00:00:00.000Z'))

    const result = await segmentDecisionLedger(mounted.ctx, String(workspace.id))
    const index = await readDecisionSegmentsIndex(mounted.ctx, String(workspace.id))

    // Every row is either still active or moved; none is lost.
    expect(result.activeRows + result.moved).toBe(4)
    expect(index?.segments).toHaveLength(result.segments.length)
    expect(index?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('does not append a row its month segment already holds', async () => {
    await seedDecision(rowOf('decision-oct', '2026-10-10T00:00:00.000Z', 'task-oct'), taskOf('task-oct', 'done', '2026-10-12T00:00:00.000Z'))
    const policy = { residentClosedRows: 0, pointerTtlDays: 7 }
    await segmentDecisionLedger(mounted.ctx, String(workspace.id), { policy, now: NOW })
    const segmentText = await readFile(record(`workspaces/${String(workspace.id)}/decisions/2026-10.jsonl`), 'utf8')
    // An interrupted run left the row in the active ledger as well.
    await seedDecision(rowOf('decision-oct', '2026-10-10T00:00:00.000Z', 'task-oct'))

    const second = await segmentDecisionLedger(mounted.ctx, String(workspace.id), { policy, now: NOW })

    expect(second.moved).toBe(1)
    expect(await readFile(record(`workspaces/${String(workspace.id)}/decisions/2026-10.jsonl`), 'utf8'))
      .toBe(segmentText)
    expect(second.segments[0]?.rows).toBe(1)
  })

  it('separates a new row from a segment file that does not end in a newline', async () => {
    await seedDecision(rowOf('decision-oct', '2026-10-10T00:00:00.000Z', 'task-oct'), taskOf('task-oct', 'done', '2026-10-12T00:00:00.000Z'))
    const path = record(`workspaces/${String(workspace.id)}/decisions/2026-10.jsonl`)
    const stranger = JSON.stringify({ ...rowOf('decision-crash', '2026-10-01T00:00:00.000Z'), result: 'failed' })
    await mounted.ctx.dshStore.writeObserved(undefined, decisionSegmentPath(String(workspace.id), '2026-10'), stranger, { scope: 'global' })

    await segmentDecisionLedger(mounted.ctx, String(workspace.id), {
      policy: { residentClosedRows: 0, pointerTtlDays: 7 },
      now: NOW,
    })

    const lines = (await readFile(path, 'utf8')).split('\n').filter(line => line !== '')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('decision-crash')
    expect(lines[1]).toContain('decision-oct')
  })
})
