/**
 * Dual write of the workspace registry: the mirror that keeps the two index
 * documents in step with the v2 unit, the read side that chooses between them,
 * the three-state mode switch, and the counters of the dual-write window.
 *
 * Half of these cases run a real composition (domain facility, JSON storage
 * backend, temporary harness home); the rest exercise one layer of the file
 * protocol at a time.
 */

import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import FeatureService from '@deepseek-ai/dsh-feature'
import Storage, { storageBackendServiceKey } from '@deepseek-ai/dsh-storage'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import * as StorageDomainPlugin from '@deepseek-ai/dsh-storage-domain'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { SessionId } from '@deepseek-ai/dsh-session'
import { WorkspaceId, workspaceDomainSpec } from '@deepseek-ai/dsh-workspace'
import {
  ARCHIVE_INDEX_PATH,
  LEGACY_REGISTRY_PATH,
  MIGRATION_STATE_PATH,
  REGISTRY_INDEX_PATH,
  compareIndexes,
  migrateWorkspaceStorage,
  parseArchiveIndex,
  parseLegacyRegistry,
  parseRegistryIndex,
} from '@deepseek-ai/dsh-workspace-storage/api'
import {
  DUAL_WRITE_COUNTER_PATH,
  WORKSPACE_STORAGE_MODE_ENV,
  adoptWorkspaceStorageIndexes,
  readDualWriteCounters,
  readWorkspaceIndexes,
  recordRollbackDrill,
  resolveWorkspaceStorageMode,
  updateDualWriteCounters,
  verifyWorkspaceStorage,
  windowMaturity,
} from '@deepseek-ai/dsh-workspace-storage/api'
import type { DualWriteCounters } from '@deepseek-ai/dsh-workspace-storage/api'
import {
  createWorkspaceStorageMirror,
  domainRegistry,
  mountWorkspaceStorageMirror,
} from '@deepseek-ai/dsh-workspace-storage/api'

const homes: string[] = []

afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})

/** A fixed instant for every recorded timestamp. */
const AT = '2026-12-05T00:00:00.000Z'

/** A v2 unit with one super workspace, one role-less workspace, and one archived session. */
const LEGACY = {
  unit: { name: 'workspace', version: 2 },
  global: {
    initialized: true,
    defaultWorkspaceId: 'ws-a',
    workspaceIds: ['ws-a', 'ws-b'],
    archivedSessionIds: ['s-2'],
    pinnedSessionIds: [],
  },
  tables: {
    workspaces: {
      'ws-a': {
        path: 'C:/work/a',
        title: 'Alpha',
        role: 'super',
        sessionIds: ['s-1'],
        createdAt: AT,
        updatedAt: AT,
      },
      'ws-b': {
        path: 'C:/work/b',
        title: 'Beta',
        sessionIds: [],
        createdAt: AT,
        updatedAt: AT,
      },
    },
  },
}

/**
 * Create a temporary harness home.
 * @returns the home directory, removed after the case.
 */
async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'dsh-workspace-dual-'))
  homes.push(home)
  return home
}

/**
 * Read one file as text.
 * @param path - absolute path.
 * @returns the text.
 */
async function text(path: string): Promise<string> {
  return await readFile(path, 'utf8')
}

/**
 * Write the v2 unit a home starts from.
 * @param home - harness home.
 * @param value - unit document; the shared fixture by default.
 */
async function writeLegacyUnit(home: string, value: unknown = LEGACY): Promise<void> {
  await mkdir(join(home, 'storages'), { recursive: true })
  await writeFile(join(home, LEGACY_REGISTRY_PATH), `${JSON.stringify(value, undefined, 2)}\n`, 'utf8')
}

/**
 * Write one index document.
 * @param home - harness home.
 * @param relative - home-relative index path.
 * @param value - the document to store.
 */
async function writeIndex(home: string, relative: string, value: unknown): Promise<void> {
  await mkdir(join(home, 'workspace'), { recursive: true })
  await writeFile(join(home, relative), `${JSON.stringify(value, undefined, 2)}\n`, 'utf8')
}

/**
 * Read one index document back.
 * @param home - harness home.
 * @param relative - home-relative index path.
 * @returns the parsed document.
 */
async function readDocument(home: string, relative: string): Promise<unknown> {
  return JSON.parse(await text(join(home, relative)))
}

/** Real composition: the storage hub, a JSON backend, and the opened workspace domain. */
interface Composition {
  readonly ctx: Context
  readonly domain: Domain<typeof workspaceDomainSpec>
}

/**
 * Mount the storage hub, a JSON backend rooted at one home, and the domain
 * facility — without opening any domain.
 * @param home - harness home; the backend writes `<home>/storages/workspace.json`.
 * @returns the context carrying `storageDomain`.
 */
async function openFacility(home: string): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(FeatureService, {})
  await ctx.plugin(Storage)
  const backend = new JsonStorageBackend(join(home, 'storages'))
  ctx.storage.backend.register('json', backend)
  ctx.provide(storageBackendServiceKey('json'), backend)
  await ctx.plugin(StorageDomainPlugin, { backend: 'json' })
  await vi.waitFor(() => { expect(ctx.storageDomain).toBeInstanceOf(DomainFacility) })
  return ctx
}

/**
 * Open the workspace domain over a JSON backend rooted at one home.
 * @param home - harness home; the backend writes `<home>/storages/workspace.json`.
 * @returns the context and the opened domain.
 */
async function openComposition(home: string): Promise<Composition> {
  const ctx = await openFacility(home)
  return { ctx, domain: await ctx.storageDomain.open(workspaceDomainSpec) }
}

/**
 * Write the registry fixture through the domain, one commit per write.
 * @param domain - the opened workspace domain.
 */
async function seedRegistry(domain: Domain<typeof workspaceDomainSpec>): Promise<void> {
  const table = domain.table('workspaces')
  await table.put(WorkspaceId('ws-a'), {
    path: 'C:/work/a', title: 'Alpha', role: 'super', sessionIds: [SessionId('s-1')], createdAt: AT, updatedAt: AT,
  })
  await table.put(WorkspaceId('ws-b'), {
    path: 'C:/work/b', title: 'Beta', sessionIds: [], createdAt: AT, updatedAt: AT,
  })
  await domain.global.set({
    initialized: true,
    defaultWorkspaceId: WorkspaceId('ws-a'),
    workspaceIds: [WorkspaceId('ws-a'), WorkspaceId('ws-b')],
    archivedSessionIds: [SessionId('s-2')],
    pinnedSessionIds: [],
  })
}

describe('workspace storage mode', () => {
  it('defaults to legacy and refuses an unrecognized mode instead of guessing one', () => {
    expect(resolveWorkspaceStorageMode({})).toBe('legacy')
    expect(resolveWorkspaceStorageMode({ [WORKSPACE_STORAGE_MODE_ENV]: '' })).toBe('legacy')
    expect(resolveWorkspaceStorageMode({ [WORKSPACE_STORAGE_MODE_ENV]: 'dual' })).toBe('dual')
    expect(resolveWorkspaceStorageMode({ [WORKSPACE_STORAGE_MODE_ENV]: 'unified' })).toBe('unified')
    expect(() => resolveWorkspaceStorageMode({ [WORKSPACE_STORAGE_MODE_ENV]: 'mirror' }))
      .toThrow(expect.objectContaining({ code: 'WORKSPACE_STORAGE_MODE_INVALID' }))
  })
})

describe('mirror registration', () => {
  it('registers nothing in legacy mode, so a committed write creates only the workspace unit', async () => {
    const home = await makeHome()
    const { ctx, domain } = await openComposition(home)
    mountWorkspaceStorageMirror(ctx, { home, mode: 'legacy' })
    await seedRegistry(domain)

    const unit = await readDocument(home, LEGACY_REGISTRY_PATH) as { unit: unknown }
    expect(unit.unit).toEqual({ name: 'workspace', version: 3 })
    // No index, no counters, no unified root: the legacy branch of the mount
    // performs no work at all.
    await expect(stat(join(home, 'workspace'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('fails loud when a mirroring mode has no domain facility', () => {
    const ctx = new Context()
    expect(() => { mountWorkspaceStorageMirror(ctx, { home: 'unused', mode: 'dual' }) })
      .toThrow(expect.objectContaining({ code: 'WORKSPACE_STORAGE_FACILITY_MISSING' }))
  })

  it('logs a mount-time adoption failure instead of leaving it unhandled', async () => {
    const home = await makeHome()
    await mkdir(join(home, 'storages'), { recursive: true })
    await writeFile(join(home, LEGACY_REGISTRY_PATH), 'not a unit', 'utf8')
    const ctx = await openFacility(home)
    const logged = vi.spyOn(ctx.logger, 'error')
    mountWorkspaceStorageMirror(ctx, { home, mode: 'dual' })
    await vi.waitFor(() => { expect(logged).toHaveBeenCalled() })
    expect(String(logged.mock.calls[0]?.[0])).toContain('adoption failed')
  })

  it('mirrors every committed registry state into both indexes', async () => {
    const home = await makeHome()
    const { ctx, domain } = await openComposition(home)
    mountWorkspaceStorageMirror(ctx, { home, mode: 'dual', now: () => new Date(AT) })
    await seedRegistry(domain)

    const registry = parseRegistryIndex(await readDocument(home, REGISTRY_INDEX_PATH))
    const archive = parseArchiveIndex(await readDocument(home, ARCHIVE_INDEX_PATH))
    const legacy = parseLegacyRegistry(await readDocument(home, LEGACY_REGISTRY_PATH))
    expect(compareIndexes(legacy, registry, archive)).toEqual([])
    expect(registry.workspaces.map(entry => [entry.id, entry.role, entry.sessionCount]))
      .toEqual([['ws-a', 'super', 1], ['ws-b', 'agent', 0]])
    expect(archive.archivedSessionIds).toEqual(['s-2'])

    const counters = await readDualWriteCounters(home)
    expect(counters).toMatchObject({
      mode: 'dual',
      legacyReadHits: 0,
      lastVerify: { at: AT, ok: true, differences: [] },
      lastMirror: { at: AT, ok: true },
    })
  })

  it('follows a deletion with the same index, so a removed workspace leaves both representations', async () => {
    const home = await makeHome()
    const { ctx, domain } = await openComposition(home)
    mountWorkspaceStorageMirror(ctx, { home, mode: 'dual' })
    await seedRegistry(domain)
    await domain.table('workspaces').delete(WorkspaceId('ws-b'))
    await domain.global.set({
      initialized: true,
      defaultWorkspaceId: WorkspaceId('ws-a'),
      workspaceIds: [WorkspaceId('ws-a')],
      archivedSessionIds: [SessionId('s-2')],
      pinnedSessionIds: [],
    })

    const registry = parseRegistryIndex(await readDocument(home, REGISTRY_INDEX_PATH))
    expect(registry.workspaces.map(entry => entry.id)).toEqual(['ws-a'])
    expect(compareIndexes(parseLegacyRegistry(await readDocument(home, LEGACY_REGISTRY_PATH)), registry,
      parseArchiveIndex(await readDocument(home, ARCHIVE_INDEX_PATH)))).toEqual([])
  })
})

describe('window maturity', () => {
  /** Seven clean days measured from the window start. */
  const DAY = 86_400_000
  const SINCE = '2026-12-01T00:00:00.000Z'
  const NOW = new Date(Date.parse(SINCE) + 8 * DAY)

  /**
   * Build counters as the writer records them.
   * @param patch - fields to replace in the mature baseline.
   * @returns the counter document.
   */
  function counters(patch: Partial<DualWriteCounters> = {}): DualWriteCounters {
    return {
      unit: { name: 'workspace-dual-write', version: 1 },
      mode: 'dual',
      modeSince: SINCE,
      legacyReadHits: 0,
      lastVerify: { at: new Date(NOW.getTime() - 1000).toISOString(), ok: true, differences: [], mode: 'dual' },
      verifyDays: Array.from({ length: 7 }, (_, index) =>
        new Date(NOW.getTime() - index * DAY).toISOString().slice(0, 10)),
      lastMirror: { at: SINCE, ok: true },
      lastRollbackDrill: { at: '2026-12-02T00:00:00.000Z', ok: true },
      ...patch,
    }
  }

  it('reports all four conditions met only when the evidence supports the window', () => {
    const mature = windowMaturity(counters(), NOW)
    expect(mature.ready).toBe(true)
    expect(mature.days).toBe(8)
    expect(mature.conditions.map(condition => [condition.id, condition.met])).toEqual([
      ['window-days', true],
      ['daily-verify', true],
      ['legacy-reads', true],
      ['rollback-drill', true],
    ])
  })

  it('names the condition that is missing instead of answering a bare no', () => {
    const tooEarly = windowMaturity(counters({ modeSince: new Date(NOW.getTime() - 2 * DAY).toISOString() }), NOW)
    expect(tooEarly.ready).toBe(false)
    expect(tooEarly.conditions[0]).toMatchObject({ id: 'window-days', met: false })

    const gaps = windowMaturity(counters({ verifyDays: ['2026-12-08'] }), NOW)
    expect(gaps.conditions[1]).toMatchObject({ id: 'daily-verify', met: false })

    const readYesterday = windowMaturity(counters({
      legacyReadHits: 1,
      lastLegacyReadAt: new Date(NOW.getTime() - 1000).toISOString(),
    }), NOW)
    expect(readYesterday.conditions[2]).toMatchObject({ id: 'legacy-reads', met: false })

    const { lastRollbackDrill: _withoutDrill, ...noDrillCounters } = counters()
    const noDrill = windowMaturity(noDrillCounters, NOW)
    expect(noDrill.conditions[3]).toMatchObject({ id: 'rollback-drill', met: false })

    const failedDrill = windowMaturity(counters({
      lastRollbackDrill: { at: '2026-12-02T00:00:00.000Z', ok: false, error: 'x' },
    }), NOW)
    expect(failedDrill.ready).toBe(false)

    const unifiedWriter = windowMaturity(counters({ mode: 'unified' }), NOW)
    expect(unifiedWriter.conditions[0]).toMatchObject({ id: 'window-days', met: false })
  })

  it('treats a legacy fallback read older than the window as no hit during it', () => {
    const old = windowMaturity(counters({
      legacyReadHits: 4,
      lastLegacyReadAt: new Date(NOW.getTime() - 8 * DAY).toISOString(),
    }), NOW)
    expect(old.conditions[2]?.met).toBe(true)
    // Without the dated hit, a nonzero count cannot be placed inside or outside
    // the window, so the condition stays unmet rather than guessed.
    const undated = windowMaturity(counters({ legacyReadHits: 4 }), NOW)
    expect(undated.conditions[2]?.met).toBe(false)
  })

  it('records the mode start once and moves it when the writer changes mode', async () => {
    const home = await makeHome()
    const { ctx, domain } = await openComposition(home)
    mountWorkspaceStorageMirror(ctx, { home, mode: 'dual', now: () => new Date('2026-12-01T00:00:00.000Z') })
    await seedRegistry(domain)
    expect((await readDualWriteCounters(home))?.modeSince).toBe('2026-12-01T00:00:00.000Z')

    // A later write in the same mode keeps the original start.
    await domain.table('workspaces').put(WorkspaceId('ws-b'), {
      path: 'C:/work/b', title: 'Beta', sessionIds: [SessionId('s-9')], createdAt: AT, updatedAt: AT,
    })
    expect((await readDualWriteCounters(home))?.modeSince).toBe('2026-12-01T00:00:00.000Z')

    // A writer in another mode starts its own window at its first write.
    const switched = createWorkspaceStorageMirror(
      { home, mode: 'unified', now: () => new Date('2026-12-10T00:00:00.000Z') },
      Promise.resolve(),
    )
    await switched.mirror(domain)
    expect(await readDualWriteCounters(home)).toMatchObject({
      mode: 'unified',
      modeSince: '2026-12-10T00:00:00.000Z',
    })
  })

  it('dates the fallback read and keeps the verify streak only while it is clean', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await readWorkspaceIndexes({ home, mode: 'dual', now: () => new Date(AT) })
    expect((await readDualWriteCounters(home))?.lastLegacyReadAt).toBe(AT)

    await migrateWorkspaceStorage({ home, now: () => new Date(AT) })
    await verifyWorkspaceStorage({ home, now: () => new Date('2026-12-06T00:00:00.000Z') })
    expect((await readDualWriteCounters(home))?.verifyDays).toEqual(['2026-12-06'])

    const registry = await readDocument(home, REGISTRY_INDEX_PATH) as { workspaces: { id: string; title: string }[] }
    await writeIndex(home, REGISTRY_INDEX_PATH, {
      ...registry,
      workspaces: registry.workspaces.map(entry => entry.id === 'ws-b' ? { ...entry, title: 'Renamed' } : entry),
    })
    await verifyWorkspaceStorage({ home, now: () => new Date('2026-12-07T00:00:00.000Z') })
    // One failed day ends the streak: the condition is every day of the window.
    expect((await readDualWriteCounters(home))?.verifyDays).toEqual([])
  })

  it('records a rollback rehearsal in the counters', async () => {
    const home = await makeHome()
    await expect(recordRollbackDrill(home, { ok: true })).resolves.toMatchObject({
      lastRollbackDrill: { ok: true },
    })
    expect((await readDualWriteCounters(home))?.lastRollbackDrill?.at).toBeDefined()
  })

  it('keeps the error of a failed rollback rehearsal', async () => {
    const home = await makeHome()
    await expect(recordRollbackDrill(home, { ok: false, error: 'archive set differs' }))
      .resolves.toMatchObject({ lastRollbackDrill: { ok: false, error: 'archive set differs' } })
  })

  it('names what it lacks when the counters carry no window evidence', () => {
    const empty = windowMaturity(undefined, NOW)
    expect(empty.days).toBe(0)
    expect(empty.ready).toBe(false)
    // No counter document means no fallback read happened: that condition is the
    // only one an absent document can satisfy.
    expect(empty.conditions.map(condition => condition.met)).toEqual([false, false, true, false])

    // A drill that predates the mode start is still a drill; only the window
    // itself has no evidence.
    const { modeSince: _since, ...noSince } = counters({
      lastRollbackDrill: { at: '2026-12-31T00:00:00.000Z', ok: true },
    })
    const undated = windowMaturity(noSince, NOW)
    expect(undated.days).toBe(0)
    expect(undated.conditions[0]).toMatchObject({ met: false, evidence: expect.stringContaining('never') as string })
    expect(undated.conditions[3]?.met).toBe(true)

    const { lastVerify: _verify, ...noVerify } = counters()
    const unverified = windowMaturity({ ...noVerify, verifyDays: [] }, NOW)
    expect(unverified.conditions[1]).toMatchObject({
      met: false, evidence: expect.stringContaining('last verify never ok=false') as string,
    })
    expect(unverified.conditions[1]?.evidence).toContain('verified days none')
  })
})

describe('mirror projection', () => {
  it('refuses to write an index that does not represent the v2 unit', async () => {
    // The mirror reads one home while the live registry lives in another: the
    // medium it projects against holds a different title, so the projection
    // does not represent that unit and nothing may be written.
    const medium = await makeHome()
    await writeLegacyUnit(medium)
    const state = await makeHome()
    const { ctx, domain } = await openComposition(state)
    ctx.storageDomain.registerMirror(
      workspaceDomainSpec,
      createWorkspaceStorageMirror({ home: medium, mode: 'dual', now: () => new Date(AT) }, Promise.resolve()),
    )
    await domain.table('workspaces').put(WorkspaceId('ws-b'), {
      path: 'C:/work/b', title: 'Gamma', sessionIds: [], createdAt: AT, updatedAt: AT,
    })

    await expect(stat(join(medium, REGISTRY_INDEX_PATH))).rejects.toMatchObject({ code: 'ENOENT' })
    const counters = await readDualWriteCounters(medium)
    expect(counters?.lastVerify).toMatchObject({ ok: false })
    expect(counters?.lastVerify?.differences).toContain('ws-b: title Gamma != Beta')
    expect(counters?.lastMirror).toMatchObject({ ok: false })
  })

  it('writes an index that matches the unit in unified mode', async () => {
    const home = await makeHome()
    const { ctx, domain } = await openComposition(home)
    mountWorkspaceStorageMirror(ctx, { home, mode: 'unified', now: () => new Date(AT) })
    await seedRegistry(domain)

    const registry = parseRegistryIndex(await readDocument(home, REGISTRY_INDEX_PATH))
    const archive = parseArchiveIndex(await readDocument(home, ARCHIVE_INDEX_PATH))
    expect(compareIndexes(parseLegacyRegistry(await readDocument(home, LEGACY_REGISTRY_PATH)), registry, archive))
      .toEqual([])
    expect((await readDualWriteCounters(home))?.mode).toBe('unified')
  })

  it('waits for the mount-time adoption before its first projection', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    let adopted = false
    const ready = (async () => { adopted = true })()
    const mirror = createWorkspaceStorageMirror({ home, mode: 'dual' }, ready)
    const { domain } = await openComposition(home)
    await mirror.mirror(domain)
    expect(adopted).toBe(true)
  })

  it('writes both indexes on a home that holds no v2 unit yet', async () => {
    // The medium holds no v2 unit at all, so the projection becomes the
    // baseline instead of being compared with one.
    const medium = await makeHome()
    const { domain } = await openComposition(await makeHome())
    const mirror = createWorkspaceStorageMirror({ home: medium, mode: 'dual' }, Promise.resolve())
    await mirror.mirror(domain)
    expect(parseRegistryIndex(await readDocument(medium, REGISTRY_INDEX_PATH)).workspaces).toEqual([])
    expect((await readDualWriteCounters(medium))?.lastVerify).toMatchObject({ ok: true, differences: [] })
  })

  it('reads the live registry through the domain handle', async () => {
    const home = await makeHome()
    const { domain } = await openComposition(home)
    await seedRegistry(domain)
    const registry = domainRegistry(domain)
    expect(registry.order).toEqual(['ws-a', 'ws-b'])
    expect(registry.defaultWorkspaceId).toBe('ws-a')
    expect(registry.archivedSessionIds).toEqual(['s-2'])
    expect(registry.workspaces.size).toBe(2)
  })
})

describe('mount-time adoption', () => {
  it('adopts the v2 unit as the baseline and leaves a home without one alone', async () => {
    const home = await makeHome()
    expect(await adoptWorkspaceStorageIndexes(home)).toEqual({ adopted: false, workspaces: 0 })

    await writeLegacyUnit(home)
    expect(await adoptWorkspaceStorageIndexes(home)).toEqual({ adopted: true, workspaces: 2 })
    const registry = parseRegistryIndex(await readDocument(home, REGISTRY_INDEX_PATH))
    const archive = parseArchiveIndex(await readDocument(home, ARCHIVE_INDEX_PATH))
    expect(compareIndexes(parseLegacyRegistry(await readDocument(home, LEGACY_REGISTRY_PATH)), registry, archive))
      .toEqual([])
  })

  it('writes the same index bytes the migration writes for the same unit', async () => {
    const adopted = await makeHome()
    await writeLegacyUnit(adopted)
    await adoptWorkspaceStorageIndexes(adopted)

    const migrated = await makeHome()
    await writeLegacyUnit(migrated)
    await migrateWorkspaceStorage({ home: migrated })

    expect(await text(join(adopted, REGISTRY_INDEX_PATH))).toBe(await text(join(migrated, REGISTRY_INDEX_PATH)))
    expect(await text(join(adopted, ARCHIVE_INDEX_PATH))).toBe(await text(join(migrated, ARCHIVE_INDEX_PATH)))
    // Adoption is not a migration: no migration state, no record copy.
    await expect(stat(join(adopted, MIGRATION_STATE_PATH))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('read side', () => {
  it('reads the v2 unit in legacy mode and writes no counter', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    const read = await readWorkspaceIndexes({ home, mode: 'legacy' })
    expect(read.source).toBe('legacy')
    expect(read.legacy?.workspaces.size).toBe(2)
    await expect(stat(join(home, DUAL_WRITE_COUNTER_PATH))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('reports neither representation on an empty home without inventing one', async () => {
    const home = await makeHome()
    expect(await readWorkspaceIndexes({ home, mode: 'legacy' })).toMatchObject({ source: 'none' })
    expect(await readWorkspaceIndexes({ home, mode: 'dual' })).toMatchObject({ source: 'none' })
    expect(await readWorkspaceIndexes({ home, mode: 'unified' })).toMatchObject({ source: 'none' })
  })

  it('falls back to the v2 unit in dual mode and counts every fallback read', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    expect(await readWorkspaceIndexes({ home, mode: 'dual', now: () => new Date(AT) }))
      .toMatchObject({ source: 'legacy', differences: [] })
    const first = await readDualWriteCounters(home)
    // Counting a fallback is a reader action: it does not claim a writer mode.
    expect(first).toMatchObject({ legacyReadHits: 1 })
    expect(first?.mode).toBeUndefined()

    expect((await readWorkspaceIndexes({ home, mode: 'dual' })).source).toBe('legacy')
    expect((await readDualWriteCounters(home))?.legacyReadHits).toBe(2)
  })

  it('answers from the index when both representations exist and agree', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await adoptWorkspaceStorageIndexes(home)
    const read = await readWorkspaceIndexes({ home, mode: 'dual', now: () => new Date(AT) })
    expect(read.source).toBe('registry')
    expect(read.differences).toEqual([])
    expect(read.registry?.workspaces.map(entry => entry.id)).toEqual(['ws-a', 'ws-b'])
    expect(read.archive?.archivedSessionIds).toEqual(['s-2'])
    expect((await readDualWriteCounters(home))?.lastVerify).toMatchObject({ ok: true, differences: [] })
  })

  it('answers from the index alone when the retired unit is already gone', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await adoptWorkspaceStorageIndexes(home)
    await rm(join(home, LEGACY_REGISTRY_PATH))
    // No `now`: the record still lands with the wall clock.
    const read = await readWorkspaceIndexes({ home, mode: 'dual' })
    expect(read.source).toBe('registry')
    expect(read.legacy).toBeUndefined()
    expect(read.differences).toEqual([])
  })

  it('throws WORKSPACE_STORAGE_DIVERGED instead of picking one representation', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await adoptWorkspaceStorageIndexes(home)
    const registry = await readDocument(home, REGISTRY_INDEX_PATH) as { workspaces: { id: string; title: string }[] }
    await writeIndex(home, REGISTRY_INDEX_PATH, {
      ...registry,
      workspaces: registry.workspaces.map(entry => entry.id === 'ws-b' ? { ...entry, title: 'Renamed' } : entry),
    })

    await expect(readWorkspaceIndexes({ home, mode: 'dual', now: () => new Date(AT) }))
      .rejects.toMatchObject({ code: 'WORKSPACE_STORAGE_DIVERGED' })
    expect((await readDualWriteCounters(home))?.lastVerify)
      .toMatchObject({ at: AT, ok: false, differences: ['ws-b: title Renamed != Beta'] })
  })

  it('requires the index in unified mode and refuses to read the retired unit', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await expect(readWorkspaceIndexes({ home, mode: 'unified' }))
      .rejects.toMatchObject({ code: 'WORKSPACE_STORAGE_INDEX_MISSING' })

    await adoptWorkspaceStorageIndexes(home)
    expect((await readWorkspaceIndexes({ home, mode: 'unified' })).source).toBe('registry')
  })

  it('names the unified unit as the seed when the index is absent', async () => {
    // `unified` reads `storages-v3/workspace.json`: a unit there is unmigrated
    // input, so the refusal must name that file rather than the v2 unit path.
    const home = await makeHome()
    await mkdir(join(home, 'storages-v3'), { recursive: true })
    await writeFile(join(home, 'storages-v3', 'workspace.json'), `${JSON.stringify(LEGACY, undefined, 2)}\n`, 'utf8')

    await expect(readWorkspaceIndexes({ home, mode: 'unified' })).rejects.toMatchObject({
      code: 'WORKSPACE_STORAGE_INDEX_MISSING',
      message: expect.stringContaining('storages-v3/workspace.json exists') as string,
    })
  })

  it('treats a half-present index pair as a defect, not as an absent index', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await adoptWorkspaceStorageIndexes(home)
    await rm(join(home, ARCHIVE_INDEX_PATH))
    await expect(readWorkspaceIndexes({ home, mode: 'dual' }))
      .rejects.toMatchObject({ code: 'WORKSPACE_STORAGE_INDEX_MISSING' })

    // The other half of the pair: an archive without its registry.
    const archiveOnly = await makeHome()
    await writeLegacyUnit(archiveOnly)
    await adoptWorkspaceStorageIndexes(archiveOnly)
    await rm(join(archiveOnly, REGISTRY_INDEX_PATH))
    await expect(readWorkspaceIndexes({ home: archiveOnly, mode: 'dual' }))
      .rejects.toMatchObject({ code: 'WORKSPACE_STORAGE_INDEX_MISSING' })
  })

  it('refuses an index document that is not the declared unit', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await adoptWorkspaceStorageIndexes(home)
    await writeIndex(home, REGISTRY_INDEX_PATH, { unit: { name: 'workspace-registry', version: 2 }, workspaces: [], order: [] })
    await expect(readWorkspaceIndexes({ home, mode: 'dual' }))
      .rejects.toMatchObject({ code: 'WORKSPACE_STORAGE_STATE_CORRUPT' })
  })
})

describe('verify and counters', () => {
  it('records the verify outcome for the window', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await adoptWorkspaceStorageIndexes(home)
    const result = await verifyWorkspaceStorage({ home, now: () => new Date(AT) })
    expect(result).toMatchObject({ workspaces: 2, archivedSessionIds: 1, differences: [] })
    expect((await readDualWriteCounters(home))?.lastVerify).toMatchObject({ at: AT, ok: true, differences: [] })
    // A second verify carries no clock; it still records the wall clock.
    expect((await verifyWorkspaceStorage({ home })).differences).toEqual([])
    expect((await readDualWriteCounters(home))?.lastVerify?.at).not.toBe(AT)
    // The check's own mode is recorded with the check, never as the writer's.
    expect((await readDualWriteCounters(home))?.lastVerify?.mode).toBe('legacy')
    // `unified` compares the unit that mode serves, so the check reads the
    // unified location rather than the v2 one.
    await mkdir(join(home, 'storages-v3'), { recursive: true })
    await writeFile(join(home, 'storages-v3', 'workspace.json'), await text(join(home, LEGACY_REGISTRY_PATH)), 'utf8')
    await verifyWorkspaceStorage({ home, mode: 'unified' })
    expect((await readDualWriteCounters(home))?.lastVerify?.mode).toBe('unified')
    expect((await readDualWriteCounters(home))?.mode).toBeUndefined()
  })

  it('keeps the writer\'s mode when a diagnostic runs from a shell without the variable', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await adoptWorkspaceStorageIndexes(home)
    // The app writes in dual and declares it.
    await updateDualWriteCounters(home, { mode: 'dual', lastMirror: { at: AT, ok: true } })

    // A diagnostic shell has no variable, so it verifies as `legacy`.
    const counters = await readDualWriteCounters(home)
    expect(counters?.mode).toBe('dual')
    await verifyWorkspaceStorage({ home, now: () => new Date(AT), mode: 'legacy' })

    const after = await readDualWriteCounters(home)
    expect(after?.mode).toBe('dual')
    expect(after?.lastVerify).toMatchObject({ mode: 'legacy', ok: true })
  })

  it('reports the differences a verify exits on and records them', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await adoptWorkspaceStorageIndexes(home)
    await writeIndex(home, ARCHIVE_INDEX_PATH, {
      unit: { name: 'workspace-archive', version: 1 },
      archivedSessionIds: [],
    })
    const result = await verifyWorkspaceStorage({ home, now: () => new Date(AT) })
    expect(result.differences).toEqual(['archive set differs'])
    expect((await readDualWriteCounters(home))?.lastVerify).toMatchObject({ ok: false })
  })

  it('refuses a verify on a home with no index or no unit', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await expect(verifyWorkspaceStorage({ home })).rejects
      .toMatchObject({ code: 'WORKSPACE_STORAGE_INDEX_MISSING' })

    const empty = await makeHome()
    await expect(verifyWorkspaceStorage({ home: empty })).rejects
      .toMatchObject({ code: 'WORKSPACE_STORAGE_INDEX_MISSING' })
  })

  it('refuses a counter file that is present but not a counter document', async () => {
    const home = await makeHome()
    await mkdir(join(home, 'workspace'), { recursive: true })
    await writeFile(join(home, DUAL_WRITE_COUNTER_PATH), 'not json', 'utf8')
    await expect(readDualWriteCounters(home)).rejects
      .toMatchObject({ code: 'WORKSPACE_STORAGE_COUNTER_CORRUPT' })

    const foreign = await makeHome()
    await writeIndex(foreign, DUAL_WRITE_COUNTER_PATH, { unit: { name: 'other', version: 1 } })
    await expect(readDualWriteCounters(foreign)).rejects
      .toMatchObject({ code: 'WORKSPACE_STORAGE_COUNTER_CORRUPT' })
  })

  it('keeps the stored counter fields an update does not touch', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    await readWorkspaceIndexes({ home, mode: 'dual' })
    await adoptWorkspaceStorageIndexes(home)
    await verifyWorkspaceStorage({ home, now: () => new Date(AT) })
    const counters = await readDualWriteCounters(home)
    expect(counters).toMatchObject({ legacyReadHits: 1, lastVerify: { ok: true } })
  })
})
