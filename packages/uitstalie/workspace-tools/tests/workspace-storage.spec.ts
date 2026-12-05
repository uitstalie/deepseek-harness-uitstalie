/**
 * Workspace storage migration: idempotency, half-migrated homes, legacy roles,
 * and the unit version move in both directions.
 */

import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ARCHIVE_INDEX_PATH,
  LEGACY_REGISTRY_PATH,
  MIGRATION_STATE_PATH,
  REGISTRY_INDEX_PATH,
  buildArchiveIndex,
  buildRegistryIndex,
  compareIndexes,
  migrateWorkspaceStorage,
  parseArchiveIndex,
  parseLegacyRegistry,
  parseRegistryIndex,
  rollbackWorkspaceStorage,
} from '../src/workspace-storage.ts'

const homes: string[] = []

afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})

/** A legacy unit with one super workspace, one role-less workspace, and one archived session. */
const LEGACY = {
  unit: { name: 'workspace', version: 2 },
  global: {
    initialized: true,
    defaultWorkspaceId: 'ws-a',
    workspaceIds: ['ws-a', 'ws-b'],
    archivedSessionIds: ['s-1', 's-2'],
    pinnedSessionIds: [],
  },
  tables: {
    workspaces: {
      'ws-a': {
        path: 'C:/work/a',
        title: 'Alpha',
        role: 'super',
        sessionIds: ['s-1'],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      },
      'ws-b': {
        path: 'C:/work/b',
        title: 'Beta',
        sessionIds: ['s-2', 's-3'],
        createdAt: '2026-01-03T00:00:00.000Z',
        updatedAt: '2026-01-04T00:00:00.000Z',
      },
    },
  },
}

/**
 * Build a harness home holding the legacy unit and record directories.
 * @param options - which record directories to pre-create under the current root.
 * @returns the home directory.
 */
async function makeHome(options: { presentInCurrent?: readonly string[] } = {}): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'dsh-workspace-storage-'))
  homes.push(home)
  await mkdir(join(home, 'storages'), { recursive: true })
  await writeFile(join(home, 'storages', 'workspace.json'), `${JSON.stringify(LEGACY, undefined, 2)}\n`, 'utf8')
  for (const id of ['ws-a', 'ws-b']) {
    await mkdir(join(home, 'workspaces', id, 'tasks'), { recursive: true })
    await writeFile(join(home, 'workspaces', id, 'tasks', 'task-1.json'), '{"taskId":"task-1"}\n', 'utf8')
  }
  for (const id of options.presentInCurrent ?? []) {
    await mkdir(join(home, 'workspace', id), { recursive: true })
  }
  return home
}

/** Read one file as text. */
async function text(path: string): Promise<string> {
  return await readFile(path, 'utf8')
}

describe('workspace storage migration', () => {
  it('writes both indexes that represent the legacy unit and copies every record root', async () => {
    const home = await makeHome()
    const result = await migrateWorkspaceStorage({ home })
    expect(result.status).toBe('migrated')
    expect(result.migratedRecords).toBe(2)

    const registry = parseRegistryIndex(JSON.parse(await text(join(home, REGISTRY_INDEX_PATH))))
    const archive = parseArchiveIndex(JSON.parse(await text(join(home, ARCHIVE_INDEX_PATH))))
    const legacy = parseLegacyRegistry(JSON.parse(await text(join(home, LEGACY_REGISTRY_PATH))))

    expect(compareIndexes(legacy, registry, archive)).toEqual([])
    expect(registry.unit).toEqual({ name: 'workspace-registry', version: 1 })
    expect(archive.unit).toEqual({ name: 'workspace-archive', version: 1 })
    expect(registry.workspaces.map(entry => entry.id)).toEqual(['ws-a', 'ws-b'])
    expect(registry.pointers).toEqual({ sessions: 'sessions', projectionCache: 'storages/session_projcache' })
    expect(archive.archivedSessionIds).toEqual(['s-1', 's-2'])

    expect(await text(join(home, 'workspace', 'ws-a', 'tasks', 'task-1.json'))).toContain('task-1')
    // The legacy root stays readable for the whole version cycle.
    expect(await text(join(home, 'workspaces', 'ws-a', 'tasks', 'task-1.json'))).toContain('task-1')
  })

  it('is idempotent: a second run reports already-migrated and rewrites nothing', async () => {
    const home = await makeHome()
    await migrateWorkspaceStorage({ home, now: () => new Date('2026-12-05T00:00:00.000Z') })
    const first = await text(join(home, MIGRATION_STATE_PATH))
    const registryFirst = await text(join(home, REGISTRY_INDEX_PATH))

    const second = await migrateWorkspaceStorage({ home, now: () => new Date('2026-12-06T00:00:00.000Z') })
    expect(second.status).toBe('already-migrated')
    expect(await text(join(home, MIGRATION_STATE_PATH))).toBe(first)
    expect(await text(join(home, REGISTRY_INDEX_PATH))).toBe(registryFirst)
    expect(JSON.parse(first).migratedAt).toBe('2026-12-05T00:00:00.000Z')
  })

  it('resumes a half-migrated home without overwriting a record root already in place', async () => {
    const home = await makeHome({ presentInCurrent: ['ws-a'] })
    await writeFile(join(home, 'workspace', 'ws-a', 'marker.txt'), 'already here\n', 'utf8')

    const result = await migrateWorkspaceStorage({ home })
    expect(result.migratedRecords).toBe(1)
    expect(result.presentRecords).toBe(1)
    expect(await text(join(home, 'workspace', 'ws-a', 'marker.txt'))).toBe('already here\n')
    expect(await text(join(home, 'workspace', 'ws-b', 'tasks', 'task-1.json'))).toContain('task-1')
    // The skipped root did not get a copy of the legacy content either.
    await expect(stat(join(home, 'workspace', 'ws-a', 'tasks'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('reads an absent legacy role as agent and leaves the legacy value untouched', async () => {
    const home = await makeHome()
    await migrateWorkspaceStorage({ home })

    const registry = parseRegistryIndex(JSON.parse(await text(join(home, REGISTRY_INDEX_PATH))))
    expect(registry.workspaces.find(entry => entry.id === 'ws-a')?.role).toBe('super')
    expect(registry.workspaces.find(entry => entry.id === 'ws-b')?.role).toBe('agent')

    const legacy = JSON.parse(await text(join(home, LEGACY_REGISTRY_PATH)))
    expect(legacy.tables.workspaces['ws-b'].role).toBeUndefined()
    expect(legacy.tables.workspaces['ws-a'].role).toBe('super')
  })

  it('rolls back to the legacy unit at version 2 and restores the archive set', async () => {
    const home = await makeHome()
    await migrateWorkspaceStorage({ home })

    // An archive recorded after the migration only exists in the new index.
    const archive = parseArchiveIndex(JSON.parse(await text(join(home, ARCHIVE_INDEX_PATH))))
    await writeFile(
      join(home, ARCHIVE_INDEX_PATH),
      `${JSON.stringify({ ...archive, archivedSessionIds: ['s-1', 's-2', 's-9'] }, undefined, 2)}\n`,
      'utf8',
    )

    const result = await rollbackWorkspaceStorage({ home })
    expect(result.status).toBe('rolled-back')

    const legacy = JSON.parse(await text(join(home, LEGACY_REGISTRY_PATH)))
    expect(legacy.unit).toEqual({ name: 'workspace', version: 2 })
    expect(legacy.global.archivedSessionIds).toEqual(['s-1', 's-2', 's-9'])
    await expect(stat(join(home, REGISTRY_INDEX_PATH))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(home, ARCHIVE_INDEX_PATH))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(home, MIGRATION_STATE_PATH))).rejects.toMatchObject({ code: 'ENOENT' })
    // Records stay where the copy put them; the legacy root was never removed.
    expect(await text(join(home, 'workspaces', 'ws-a', 'tasks', 'task-1.json'))).toContain('task-1')
  })

  it('reports not-migrated when rollback runs on a home that never migrated', async () => {
    const home = await makeHome()
    const result = await rollbackWorkspaceStorage({ home })
    expect(result.status).toBe('not-migrated')
  })

  it('reports the differences verify would exit on', async () => {
    const legacy = parseLegacyRegistry(LEGACY)
    const registry = buildRegistryIndex(legacy)
    const archive = buildArchiveIndex(legacy)
    const tampered = {
      ...registry,
      workspaces: registry.workspaces.map(entry => entry.id === 'ws-b' ? { ...entry, title: 'Other' } : entry),
    }
    expect(compareIndexes(legacy, tampered, archive)).toEqual(['ws-b: title Other != Beta'])
    expect(compareIndexes(legacy, registry, { ...archive, archivedSessionIds: [] })).toContain('archive set differs')
  })
})
