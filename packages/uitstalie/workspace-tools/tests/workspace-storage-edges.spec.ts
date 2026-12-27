/**
 * Edge cases of the workspace storage document protocol: a home with nothing to
 * migrate, a migration whose unit disappeared between runs, a corrupt state
 * document, and the plan's measured sample.
 *
 * The composition spec (`workspace-storage.spec.ts`) covers the round trips;
 * these cases pin the refusals and the empty-home answers that keep a failed
 * read from looking like an empty workspace.
 */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ARCHIVE_INDEX_PATH,
  LEGACY_REGISTRY_PATH,
  MIGRATION_STATE_PATH,
  drillWorkspaceRollback,
  migrateWorkspaceStorage,
  parseArchiveIndex,
  planWorkspaceMigration,
} from '@deepseek-ai/dsh-workspace-storage/api'

const homes: string[] = []

afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})

/** One legacy unit with a single workspace and one archived Session. */
const LEGACY = {
  unit: { name: 'workspace', version: 2 },
  global: {
    initialized: true,
    defaultWorkspaceId: 'ws-a',
    workspaceIds: ['ws-a'],
    archivedSessionIds: ['s-1'],
    pinnedSessionIds: [],
  },
  tables: {
    workspaces: {
      'ws-a': {
        path: 'C:/work/a',
        title: 'Alpha',
        sessionIds: ['s-1'],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      },
    },
  },
}

/**
 * Create a temporary home holding one legacy record.
 * @returns the home directory, removed after the case.
 */
async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'dsh-workspace-storage-edges-'))
  homes.push(home)
  await mkdir(join(home, 'storages'), { recursive: true })
  await writeFile(join(home, LEGACY_REGISTRY_PATH), `${JSON.stringify(LEGACY, undefined, 2)}\n`, 'utf8')
  await mkdir(join(home, 'workspaces', 'ws-a', 'tasks'), { recursive: true })
  await writeFile(join(home, 'workspaces', 'ws-a', 'tasks', 'task-1.json'), '{"taskId":"task-1"}\n', 'utf8')
  return home
}

/**
 * Create a temporary home with no unit and no record directories.
 * @returns the home directory, removed after the case.
 */
async function makeEmptyHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'dsh-workspace-storage-empty-'))
  homes.push(home)
  return home
}

describe('archive index parsing', () => {
  it('rejects a pin field that is present but not an array', () => {
    expect(() => parseArchiveIndex({
      unit: { name: 'workspace-archive', version: 1 },
      archivedSessionIds: [],
      pinnedSessionIds: 's-1',
    })).toThrow(/pinnedSessionIds field that is not an array/)
  })
})

describe('migration plan edges', () => {
  it('plans an empty home as nothing to copy and no rate', async () => {
    const plan = await planWorkspaceMigration(await makeEmptyHome())

    expect(plan.toCopy).toEqual({ files: 0, bytes: 0 })
    expect(plan.present).toEqual({ files: 0, bytes: 0 })
    expect(plan.skipped).toEqual([])
    // No bytes read means no measured rate, and an estimate of zero rather than
    // a division that would report an infinite rate.
    expect(plan.estimate).toEqual({ seconds: 0, bytesPerSecond: 0, sampleBytes: 0 })
  })

  it('stops reading once the sample is full and honors the caller signal', async () => {
    const home = await makeEmptyHome()
    const directory = join(home, 'workspaces', 'ws-a', 'tasks')
    await mkdir(directory, { recursive: true })
    const chunk = Buffer.alloc(5 * 1024 * 1024, 1)
    for (const name of ['a.json', 'b.json', 'c.json']) {
      await writeFile(join(directory, name), chunk)
    }

    const plan = await planWorkspaceMigration(home, { signal: new AbortController().signal })

    expect(plan.toCopy.files).toBe(3)
    // Two 5 MiB reads reach the 8 MiB sample; the third file is still planned
    // but never read to size the estimate.
    expect(plan.estimate.sampleBytes).toBe(10 * 1024 * 1024)
    expect(plan.estimate.bytesPerSecond).toBeGreaterThan(0)
  })
})

describe('migration refusals', () => {
  it('refuses to migrate a home with neither a unit nor a prior run', async () => {
    await expect(migrateWorkspaceStorage({ home: await makeEmptyHome() })).rejects.toMatchObject({
      code: 'WORKSPACE_STORAGE_INDEX_MISSING',
      message: expect.stringContaining('there is no workspace registry to migrate') as string,
    })
  })

  it('refuses to rebuild the indexes once the unit it reads is gone', async () => {
    const home = await makeHome()
    await migrateWorkspaceStorage({ home })
    // A later run finds the migration state but the unit it would rebuild from
    // is missing, and records moved since the recorded digest.
    await rm(join(home, LEGACY_REGISTRY_PATH))
    await writeFile(join(home, 'workspaces', 'ws-a', 'tasks', 'task-2.json'), '{"taskId":"task-2"}\n', 'utf8')

    await expect(migrateWorkspaceStorage({ home })).rejects.toMatchObject({
      code: 'WORKSPACE_STORAGE_INDEX_MISSING',
      message: expect.stringContaining('restore the v2 unit or roll back') as string,
    })
  })

  it('refuses a state document that is not the declared migration state', async () => {
    const home = await makeHome()
    await mkdir(join(home, 'workspace'), { recursive: true })
    await writeFile(
      join(home, MIGRATION_STATE_PATH),
      `${JSON.stringify({ unit: { name: 'other', version: 1 }, records: { digest: 'd' } }, undefined, 2)}\n`,
      'utf8',
    )

    await expect(migrateWorkspaceStorage({ home })).rejects.toMatchObject({
      code: 'WORKSPACE_STORAGE_STATE_CORRUPT',
    })
  })
})

describe('rollback drill', () => {
  it('rehearses a rollback with the caller clock and an index archive', async () => {
    const home = await makeHome()
    await migrateWorkspaceStorage({ home })

    const drill = await drillWorkspaceRollback({ home, now: () => new Date('2026-12-14T00:00:00.000Z') })

    expect(drill).toEqual({ ok: true, archiveSize: 1 })
  })

  it('names the first document the drill cannot copy', async () => {
    const home = await makeHome()
    await migrateWorkspaceStorage({ home })
    await rm(join(home, ARCHIVE_INDEX_PATH))

    const drill = await drillWorkspaceRollback({ home })

    expect(drill.ok).toBe(false)
    expect(drill.error).toContain(ARCHIVE_INDEX_PATH)
  })
})
