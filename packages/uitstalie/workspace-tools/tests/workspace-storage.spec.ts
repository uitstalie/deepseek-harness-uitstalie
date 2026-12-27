/**
 * Workspace storage migration: idempotency, half-migrated homes, legacy roles,
 * and the unit version move in both directions.
 */

import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ARCHIVE_INDEX_PATH,
  DUAL_WRITE_COUNTER_PATH,
  LEGACY_REGISTRY_PATH,
  MIGRATION_STATE_PATH,
  REGISTRY_INDEX_PATH,
  assertRecordsMigrated,
  buildArchiveIndex,
  buildRegistryIndex,
  compareIndexes,
  drillWorkspaceRollback,
  migrateWorkspaceStorage,
  parseArchiveIndex,
  planWorkspaceMigration,
  parseLegacyRegistry,
  parseRegistryIndex,
  readOptionalText,
  readJson,
  recordsMigrationState,
  rollbackWorkspaceStorage,
} from '@deepseek-ai/dsh-workspace-storage/api'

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
    expect((await readJson(join(home, MIGRATION_STATE_PATH)) as { migratedAt: string }).migratedAt)
      .toBe('2026-12-05T00:00:00.000Z')
  })

  it('merges into a half-migrated home without overwriting a file already in place', async () => {
    const home = await makeHome({ presentInCurrent: ['ws-a'] })
    await writeFile(join(home, 'workspace', 'ws-a', 'marker.txt'), 'already here\n', 'utf8')
    await mkdir(join(home, 'workspace', 'ws-a', 'tasks'), { recursive: true })
    await writeFile(join(home, 'workspace', 'ws-a', 'tasks', 'task-1.json'), '{"taskId":"written-in-unified"}\n', 'utf8')

    const result = await migrateWorkspaceStorage({ home })
    expect(result.migratedRecords).toBe(1)
    expect(result.presentRecords).toBe(1)
    expect(await text(join(home, 'workspace', 'ws-a', 'marker.txt'))).toBe('already here\n')
    expect(await text(join(home, 'workspace', 'ws-b', 'tasks', 'task-1.json'))).toContain('task-1')
    // A file the unified runtime already wrote is not overwritten by the copy.
    expect(await text(join(home, 'workspace', 'ws-a', 'tasks', 'task-1.json'))).toContain('written-in-unified')
  })

  it('copies a record written during a legacy window on the next run', async () => {
    const home = await makeHome()
    await migrateWorkspaceStorage({ home })
    // A rollback window wrote these through the legacy root; the re-run picks
    // them up so the unified layout serves them too.
    await writeFile(join(home, 'workspaces', 'ws-a', 'tasks', 'task-2.json'), '{"taskId":"task-2"}\n', 'utf8')
    await mkdir(join(home, 'workspaces', 'ws-b', 'messages'), { recursive: true })
    await writeFile(join(home, 'workspaces', 'ws-b', 'messages', 'message-1.json'), '{"messageId":"message-1"}\n', 'utf8')

    const rerun = await migrateWorkspaceStorage({ home })
    expect(rerun.status).toBe('migrated')
    expect(rerun.migratedRecords).toBe(2)
    expect(await text(join(home, 'workspace', 'ws-a', 'tasks', 'task-2.json'))).toContain('task-2')

    const third = await migrateWorkspaceStorage({ home })
    expect(third.status).toBe('already-migrated')
    expect(third.migratedRecords).toBe(0)
    expect(third.recordsDigest).toBe(rerun.recordsDigest)
  })

  it('plans the copy read-only, naming what it cannot carry and what it would keep', async () => {
    const home = await makeHome()
    // A stray file at the legacy root belongs to no workspace; a symlink would
    // be followed by a copy instead of carried as a link.
    await writeFile(join(home, 'workspaces', 'stray.txt'), 'not a workspace\n', 'utf8')
    await symlink(join(home, 'workspaces', 'ws-a', 'tasks', 'task-1.json'), join(home, 'workspaces', 'ws-a', 'link.json'))

    const plan = await planWorkspaceMigration(home)
    expect(plan.toCopy.files).toBe(2)
    expect(plan.toCopy.bytes).toBeGreaterThan(0)
    expect(plan.present.files).toBe(0)
    expect(plan.conflicts).toEqual([])
    expect(plan.skipped.map(entry => [entry.path, entry.reason.slice(0, 8)])).toEqual([
      ['stray.txt', 'not insi'],
      // The plan reports a relative path in the host's own separator, so the
      // expectation spells the one segment with `join` rather than assuming `/`.
      [join('ws-a', 'link.json'), 'symbolic'],
    ])
    expect(plan.estimate.bytesPerSecond).toBeGreaterThan(0)
    expect(plan.targetRoot).toBe(join(home, 'workspace'))

    // The plan writes nothing.
    expect(await recordsMigrationState(home)).toBe('unmigrated')
    await expect(stat(join(home, 'workspace'))).rejects.toMatchObject({ code: 'ENOENT' })

    await migrateWorkspaceStorage({ home })
    const settled = await planWorkspaceMigration(home)
    expect(settled.toCopy).toEqual({ files: 0, bytes: 0 })
    expect(settled.present.files).toBe(2)

    // A target copy that differs from the legacy file is a conflict: the copy
    // would keep the target's version, so the plan reports it instead of
    // quietly accepting the divergence.
    await writeFile(join(home, 'workspaces', 'ws-a', 'tasks', 'task-1.json'), '{"taskId":"rewritten"}\n', 'utf8')
    const diverged = await planWorkspaceMigration(home)
    expect(diverged.conflicts).toHaveLength(1)
    expect(diverged.conflicts[0]?.path).toBe(join('ws-a', 'tasks', 'task-1.json'))
  })

  it('reports where the records live and refuses unified mode before the copy', async () => {
    const home = await makeHome()
    expect(await recordsMigrationState(home)).toBe('unmigrated')
    await expect(assertRecordsMigrated(home, 'unified')).rejects.toMatchObject({
      code: 'WORKSPACE_STORAGE_RECORDS_UNMIGRATED',
    })
    // Every other mode reads the legacy root, so the precondition does not apply.
    await expect(assertRecordsMigrated(home, 'dual')).resolves.toBeUndefined()

    await migrateWorkspaceStorage({ home })
    expect(await recordsMigrationState(home)).toBe('migrated')
    await expect(assertRecordsMigrated(home, 'unified')).resolves.toBeUndefined()

    const empty = await mkdtemp(join(tmpdir(), 'dsh-workspace-empty-'))
    homes.push(empty)
    expect(await recordsMigrationState(empty)).toBe('nothing-to-migrate')
    await expect(assertRecordsMigrated(empty, 'unified')).resolves.toBeUndefined()
  })

  it('rehearses a rollback on a copy and leaves the home untouched', async () => {
    const home = await makeHome()
    await migrateWorkspaceStorage({ home })
    const before = await text(join(home, LEGACY_REGISTRY_PATH))

    const drill = await drillWorkspaceRollback({ home })
    expect(drill).toEqual({ ok: true, archiveSize: 2 })
    // The drill reads the home and writes only its scratch copy.
    expect(await text(join(home, LEGACY_REGISTRY_PATH))).toBe(before)
    expect(parseRegistryIndex(JSON.parse(await text(join(home, REGISTRY_INDEX_PATH)))).unit.name)
      .toBe('workspace-registry')

    const unindexed = await makeHome()
    const failed = await drillWorkspaceRollback({ home: unindexed })
    expect(failed.ok).toBe(false)
    expect(failed.error).toContain(REGISTRY_INDEX_PATH)
  })

  it('indexes the pin order and reports it as a difference when it moves', async () => {
    const withPins = {
      ...LEGACY,
      global: { ...LEGACY.global, pinnedSessionIds: ['s-2', 's-1'] },
    }
    const legacy = parseLegacyRegistry(withPins)
    const archive = buildArchiveIndex(legacy)
    expect(archive.pinnedSessionIds).toEqual(['s-2', 's-1'])

    const home = await makeHome()
    await writeFile(join(home, LEGACY_REGISTRY_PATH), `${JSON.stringify(withPins, undefined, 2)}\n`, 'utf8')
    await migrateWorkspaceStorage({ home })
    const stored = parseArchiveIndex(JSON.parse(await text(join(home, ARCHIVE_INDEX_PATH))))
    expect(stored.pinnedSessionIds).toEqual(['s-2', 's-1'])
    expect(compareIndexes(parseLegacyRegistry(withPins), buildRegistryIndex(legacy), stored)).toEqual([])
    expect(compareIndexes(parseLegacyRegistry(withPins), buildRegistryIndex(legacy), { ...stored, pinnedSessionIds: ['s-1', 's-2'] }))
      .toContain('pin order differs')

    // A rollback restores both registry-global Session sets, not only the archive.
    await writeFile(
      join(home, ARCHIVE_INDEX_PATH),
      `${JSON.stringify({ ...stored, pinnedSessionIds: ['s-1'] }, undefined, 2)}\n`,
      'utf8',
    )
    await rollbackWorkspaceStorage({ home })
    const rolledBack = parseLegacyRegistry(JSON.parse(await text(join(home, LEGACY_REGISTRY_PATH))))
    expect(rolledBack.pinnedSessionIds).toEqual(['s-1'])
  })

  it('parses an index written before pins were recorded', () => {
    const withoutPins = { unit: { name: 'workspace-archive', version: 1 }, archivedSessionIds: ['s-1'] }
    expect(parseArchiveIndex(withoutPins).pinnedSessionIds).toEqual([])
  })

  it('reads an absent legacy role as agent and leaves the legacy value untouched', async () => {
    const home = await makeHome()
    await migrateWorkspaceStorage({ home })

    const registry = parseRegistryIndex(JSON.parse(await text(join(home, REGISTRY_INDEX_PATH))))
    expect(registry.workspaces.find(entry => entry.id === 'ws-a')?.role).toBe('super')
    expect(registry.workspaces.find(entry => entry.id === 'ws-b')?.role).toBe('agent')

    const legacy = await readJson(join(home, LEGACY_REGISTRY_PATH)) as {
      tables: { workspaces: Record<string, { role?: string }> }
    }
    expect(legacy.tables.workspaces['ws-b']?.role).toBeUndefined()
    expect(legacy.tables.workspaces['ws-a']?.role).toBe('super')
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

    const legacy = await readJson(join(home, LEGACY_REGISTRY_PATH)) as {
      unit: unknown
      global: { archivedSessionIds: unknown }
    }
    expect(legacy.unit).toEqual({ name: 'workspace', version: 2 })
    expect(legacy.global.archivedSessionIds).toEqual(['s-1', 's-2', 's-9'])
    await expect(stat(join(home, REGISTRY_INDEX_PATH))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(home, ARCHIVE_INDEX_PATH))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(home, MIGRATION_STATE_PATH))).rejects.toMatchObject({ code: 'ENOENT' })
    // The counters of the window are gone too: a later attempt starts fresh.
    await expect(stat(join(home, DUAL_WRITE_COUNTER_PATH))).rejects.toMatchObject({ code: 'ENOENT' })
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

describe('workspace storage documents', () => {
  it('reads an absent file as absent and propagates a read that failed for another reason', async () => {
    const home = await makeHome()
    expect(await readOptionalText(join(home, 'missing.json'))).toBeUndefined()
    // A directory is present but unreadable as a file; that is a failure, not
    // an absence, so it must not read as "no file here".
    await expect(readOptionalText(home)).rejects.toBeInstanceOf(Error)
  })

  it('rejects a document that is not the declared unit', () => {
    expect(() => parseLegacyRegistry({ unit: { name: 'other', version: 2 }, tables: {} }))
      .toThrow(/expected unit workspace v2/)
    expect(() => parseRegistryIndex({ unit: { name: 'workspace-registry', version: 1 } }))
      .toThrow(/missing its workspaces or order array/)
    expect(() => parseRegistryIndex({ unit: { name: 'workspace', version: 2 }, workspaces: [], order: [] }))
      .toThrow(/expected unit workspace-registry v1/)
    expect(() => parseArchiveIndex({ unit: { name: 'workspace-archive', version: 1 } }))
      .toThrow(/missing its archivedSessionIds array/)
    expect(() => parseArchiveIndex({ unit: { name: 'workspace', version: 2 }, archivedSessionIds: [] }))
      .toThrow(/expected unit workspace-archive v1/)
  })

  it('fills a sparse legacy record with defaults and orders records the order array omits', () => {
    const sparse = parseLegacyRegistry({
      unit: { name: 'workspace', version: 2 },
      global: { workspaceIds: ['ws-b'] },
      tables: { workspaces: { 'ws-a': {}, 'ws-b': { path: 'C:/work/b', title: 'Beta', sessionIds: ['s-1', 's-2'] } } },
    })
    const index = buildRegistryIndex(sparse)

    expect(index.order).toEqual(['ws-b', 'ws-a'])
    expect(index.workspaces[1]).toEqual({
      id: 'ws-a', path: '', title: '', role: 'agent', createdAt: '', updatedAt: '', sessionCount: 0,
    })
    expect(index.workspaces[0]).toMatchObject({ id: 'ws-b', role: 'agent', sessionCount: 2 })
    // No recorded default Workspace: the field stays out of the document.
    expect(index).not.toHaveProperty('defaultWorkspaceId')

    // A unit that carries no record table at all represents no workspaces.
    const tableless = parseLegacyRegistry({
      unit: { name: 'workspace', version: 2 },
      global: { workspaceIds: ['ws-a'] },
    })
    expect(buildRegistryIndex(tableless).workspaces).toEqual([])
  })

  it('reports every field a tampered index changes', () => {
    const legacy = parseLegacyRegistry(LEGACY)
    const registry = buildRegistryIndex(legacy)
    const archive = buildArchiveIndex(legacy)
    const tampered = {
      ...registry,
      defaultWorkspaceId: 'ws-b',
      order: ['ws-b', 'ws-a'],
      workspaces: [{ ...registry.workspaces[0]!, path: 'C:/elsewhere' }, { ...registry.workspaces[1]!, sessionCount: 9 }],
    }
    expect(compareIndexes(legacy, tampered, archive)).toEqual([
      'ws-a: path C:/elsewhere != C:/work/a',
      'ws-b: sessionCount 9 != 2',
      'workspace order differs',
      'default workspace differs',
    ])

    const missing = { ...registry, workspaces: registry.workspaces.filter(entry => entry.id !== 'ws-b') }
    expect(compareIndexes(legacy, missing, archive)).toContain('ws-b: missing from the registry index')

    const rerolled = {
      ...registry,
      workspaces: registry.workspaces.map(entry => entry.id === 'ws-b' ? { ...entry, role: 'super' as const } : entry),
    }
    expect(compareIndexes(legacy, rerolled, archive)).toContain('ws-b: role super != agent')
  })

  it('copies only directories under the legacy root and resumes over a partial index', async () => {
    const home = await makeHome()
    await writeFile(join(home, 'workspaces', 'stray.txt'), 'not a workspace root\n', 'utf8')
    // An index written without its migration state (an interrupted run).
    await mkdir(join(home, 'workspace'), { recursive: true })

    const result = await migrateWorkspaceStorage({ home })
    expect(result.migratedRecords).toBe(2)
    await expect(stat(join(home, 'workspace', 'stray.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('fails loud on a corrupt migration state instead of migrating over it', async () => {
    const home = await makeHome()
    await mkdir(join(home, 'workspace'), { recursive: true })
    await writeFile(join(home, MIGRATION_STATE_PATH), 'not json', 'utf8')
    await expect(migrateWorkspaceStorage({ home })).rejects.toBeInstanceOf(Error)
  })

  it('fails loud when the home path itself is unusable', async () => {
    const unusable = 'C:\\dsh-invalid\u0000path'
    await expect(migrateWorkspaceStorage({ home: unusable })).rejects.toBeInstanceOf(Error)
    await expect(rollbackWorkspaceStorage({ home: unusable })).rejects.toBeInstanceOf(Error)
  })
})
