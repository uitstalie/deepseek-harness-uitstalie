/**
 * Which root the toolset's records live under, and that the migrated copy is
 * what `unified` mode reads.
 *
 * The store is driven directly rather than through the toolset: the composition
 * mounts a storage mirror in every mode but `legacy`, and this spec is about the
 * record paths, not the mirror.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { createDshStore } from '@deepseek-ai/dsh-store-atom/src/api.ts'
import type { TaskRecord } from '../src/records.ts'
import { migrateWorkspaceStorage } from '@deepseek-ai/dsh-workspace-storage/api'
import { appendDecision, readDecisionLog, readTask, recordsRoot, writeTask } from '../src/store.ts'

/** Workspace the spec records against. */
const WORKSPACE = 'ws-records'

let home: string
let contexts: Context[]

/** One minimal task record. */
function task(taskId: string): TaskRecord {
  return {
    taskId,
    workspaceId: WORKSPACE,
    title: taskId,
    goal: taskId,
    acceptance: [],
    boundaries: [],
    status: 'pending',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    requestId: `request-${taskId}`,
    receipts: [],
    artifactIds: [],
  }
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-records-root-'))
  process.env['DSH_HOME'] = home
  // Empty selects the default (legacy) mode, which is what a fresh home is.
  process.env.DSH_WORKSPACE_STORAGE = ''
  contexts = []
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  process.env.DSH_WORKSPACE_STORAGE = ''
  await rm(home, { recursive: true, force: true })
})

/**
 * Mount the filesystem and the `.dsh` store on a bare context.
 * @returns the context carrying the store.
 */
async function mountStore(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: home })
  ctx.provide('dshStore', createDshStore(ctx, false))
  return ctx
}

/**
 * Write the v2 unit the migration reads.
 */
async function writeUnit(): Promise<void> {
  await mkdir(join(home, 'storages'), { recursive: true })
  await writeFile(join(home, 'storages', 'workspace.json'), JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds: [WORKSPACE], archivedSessionIds: [], pinnedSessionIds: [] },
    tables: {
      workspaces: {
        [WORKSPACE]: {
          path: 'C:/work/records',
          title: 'Records',
          sessionIds: [],
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      },
    },
  }, undefined, 2), 'utf8')
}

describe('records root', () => {
  it('keeps the legacy root for every mode but unified, and refuses an unknown mode', () => {
    expect(recordsRoot()).toBe('workspaces')
    process.env.DSH_WORKSPACE_STORAGE = 'dual'
    expect(recordsRoot()).toBe('workspaces')
    process.env.DSH_WORKSPACE_STORAGE = 'unified'
    expect(recordsRoot()).toBe('workspace')
    process.env.DSH_WORKSPACE_STORAGE = 'unifiedd'
    expect(() => recordsRoot()).toThrow(/must be one of legacy, dual, unified/u)
  })

  it('reads the migrated records in unified mode and writes new ones beside them', async () => {
    const ctx = await mountStore()
    await writeUnit()
    await writeTask(ctx, WORKSPACE, task('legacy-task'))
    await appendDecision(ctx, WORKSPACE, {
      id: 'decision-legacy',
      at: '2026-12-01T00:00:00.000Z',
      request: 'an older dispatch',
      judgment: 'approved',
      target: WORKSPACE,
      result: 'pending',
      pointer: { sessionId: 'target' },
    })
    expect(await readFile(join(home, 'workspaces', WORKSPACE, 'tasks', 'legacy-task.json'), 'utf8')).toContain('legacy-task')

    await migrateWorkspaceStorage({ home })
    expect(await readFile(join(home, 'workspace', WORKSPACE, 'tasks', 'legacy-task.json'), 'utf8')).toContain('legacy-task')

    // Switch the mode: the store now reads the copied layout, so the record
    // written before the switch is still served.
    process.env.DSH_WORKSPACE_STORAGE = 'unified'
    const reopened = await mountStore()
    expect((await readTask(reopened, WORKSPACE, 'legacy-task'))?.task.taskId).toBe('legacy-task')
    expect((await readDecisionLog(reopened, WORKSPACE)).records.map(row => row.id)).toEqual(['decision-legacy'])

    await writeTask(reopened, WORKSPACE, task('unified-task'))
    expect(await readFile(join(home, 'workspace', WORKSPACE, 'tasks', 'unified-task.json'), 'utf8')).toContain('unified-task')
    await expect(stat(join(home, 'workspaces', WORKSPACE, 'tasks', 'unified-task.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })

    await appendDecision(reopened, WORKSPACE, {
      id: 'decision-unified',
      at: '2026-12-02T00:00:00.000Z',
      request: 'a dispatch in the new layout',
      judgment: 'approved',
      target: WORKSPACE,
      result: 'pending',
      pointer: { sessionId: 'target' },
      dispatcherSessionId: 'dispatcher',
      dispatcherTurn: 4,
    })
    const ledger = await readFile(join(home, 'workspace', WORKSPACE, 'decisions', 'log.jsonl'), 'utf8')
    expect(ledger).toContain('decision-unified')
    expect(ledger).toContain('decision-legacy')
    // The dispatcher fields survive the layout move unchanged.
    expect((await readDecisionLog(reopened, WORKSPACE)).records.at(-1)).toMatchObject({
      dispatcherSessionId: 'dispatcher',
      dispatcherTurn: 4,
    })
  })
})
