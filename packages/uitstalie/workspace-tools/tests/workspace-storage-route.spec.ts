/**
 * The storage route that stops writing the v2 unit in `unified` mode.
 *
 * The cases here run the real composition (storage hub, JSON backend, domain
 * facility, routed workspace domain) over a temporary harness home and read the
 * medium directly, so "the v2 unit was not written" is a fact about files
 * rather than about a mock.
 */

import { cp, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import FeatureService from '@deepseek-ai/dsh-feature'
import Storage, { storageBackendServiceKey } from '@deepseek-ai/dsh-storage'
import type { KvUnitDescriptor } from '@deepseek-ai/dsh-storage'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import * as StorageDomainPlugin from '@deepseek-ai/dsh-storage-domain'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { WorkspaceId, workspaceDomainSpec } from '@deepseek-ai/dsh-workspace'
import { LEGACY_REGISTRY_PATH } from '@deepseek-ai/dsh-workspace-storage/api'
import {
  WORKSPACE_STORAGE_MODE_ENV,
  adoptWorkspaceStorageIndexes,
  readWorkspaceIndexes,
  storageUnitLocation,
  verifyWorkspaceStorage,
} from '@deepseek-ai/dsh-workspace-storage/api'
import { mountWorkspaceStorageMirror } from '@deepseek-ai/dsh-workspace-storage/api'
import {
  WORKSPACE_STORAGE_ROUTE_BACKEND,
  WorkspaceStorageRouteBackend,
  mountWorkspaceStorageRoute,
  seedUnifiedUnit,
} from '@deepseek-ai/dsh-workspace-storage/api'
import type { WorkspaceStorageMode } from '@deepseek-ai/dsh-workspace-storage/api'

const homes: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})

const AT = '2026-12-05T00:00:00.000Z'

/** The v2 unit a switching home starts from. */
const LEGACY = {
  unit: { name: 'workspace', version: 2 },
  global: {
    initialized: true,
    defaultWorkspaceId: 'ws-a',
    workspaceIds: ['ws-a'],
    archivedSessionIds: ['s-2'],
    pinnedSessionIds: [],
  },
  tables: {
    workspaces: {
      'ws-a': {
        path: 'C:/work/a', title: 'Alpha', role: 'super', sessionIds: ['s-1'], createdAt: AT, updatedAt: AT,
      },
    },
  },
}

/**
 * Create one harness home.
 * @returns its absolute path.
 */
async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'workspace-route-'))
  homes.push(home)
  return home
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

/** A routed composition: storage hub, v2 backend, v3 backend, and the opened workspace domain. */
interface RoutedComposition {
  readonly ctx: Context
  readonly domain: Domain<typeof workspaceDomainSpec>
  readonly unifiedRoot: string
}

/**
 * Mount the storage stack with the `workspace` domain routed through the branch backend.
 * @param home - harness home.
 * @param mode - storage mode the route resolves.
 * @returns the context, the opened domain, and the unified root path.
 */
async function openRouted(home: string, mode: WorkspaceStorageMode): Promise<RoutedComposition> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(FeatureService, {})
  await ctx.plugin(Storage)
  const legacy = new JsonStorageBackend(join(home, 'storages'))
  ctx.storage.backend.register('json', legacy)
  ctx.provide(storageBackendServiceKey('json'), legacy)
  const unifiedRoot = join(home, storageUnitLocation('unified').root)
  const unified = new JsonStorageBackend(unifiedRoot)
  const route = new WorkspaceStorageRouteBackend({
    legacy: () => legacy,
    unified,
    home,
    env: { [WORKSPACE_STORAGE_MODE_ENV]: mode },
  })
  ctx.storage.backend.register(WORKSPACE_STORAGE_ROUTE_BACKEND, route)
  ctx.provide(storageBackendServiceKey(WORKSPACE_STORAGE_ROUTE_BACKEND), route)
  await ctx.plugin(StorageDomainPlugin, { backend: 'json', routes: { workspace: WORKSPACE_STORAGE_ROUTE_BACKEND } })
  await vi.waitFor(() => { expect(ctx.storageDomain).toBeInstanceOf(DomainFacility) })
  return { ctx, domain: await ctx.storageDomain.open(workspaceDomainSpec), unifiedRoot }
}

/**
 * Read one file as text.
 * @param path - absolute path.
 * @returns its text.
 */
async function text(path: string): Promise<string> {
  return await readFile(path, 'utf8')
}

/**
 * Rename one workspace record through the domain, so the open unit commits.
 * @param domain - the opened workspace domain.
 * @param title - new title.
 */
async function retitle(domain: Domain<typeof workspaceDomainSpec>, title: string): Promise<void> {
  await domain.table('workspaces').update(WorkspaceId('ws-a'), record => ({ ...record, title, updatedAt: AT }))
}

describe('storage route resolution', () => {
  it('names the v2 unit outside unified and the unified unit inside it', () => {
    expect(storageUnitLocation('legacy').path).toBe(LEGACY_REGISTRY_PATH)
    expect(storageUnitLocation('dual').path).toBe(LEGACY_REGISTRY_PATH)
    expect(storageUnitLocation('unified').path).toBe('storages-v3/workspace.json')
  })
})

describe('forwarding modes', () => {
  it('keeps writing the v2 unit and never creates the unified location', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    const { domain } = await openRouted(home, 'dual')
    await retitle(domain, 'Alpha revised')

    expect(JSON.parse(await text(join(home, LEGACY_REGISTRY_PATH))) as { tables: { workspaces: Record<string, { title: string }> } })
      .toMatchObject({ tables: { workspaces: { 'ws-a': { title: 'Alpha revised' } } } })
    await expect(stat(join(home, storageUnitLocation('unified').root))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('unified mode', () => {
  it('seeds the unified unit from the legacy unit and then writes only there', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    const { domain } = await openRouted(home, 'unified')
    const frozen = await text(join(home, LEGACY_REGISTRY_PATH))

    await retitle(domain, 'Alpha revised')

    const stored: unknown = JSON.parse(await text(join(home, storageUnitLocation('unified').path)))
    expect(stored)
      .toMatchObject({ unit: { name: 'workspace', version: 3 }, tables: { workspaces: { 'ws-a': { title: 'Alpha revised' } } } })
    expect(await text(join(home, LEGACY_REGISTRY_PATH))).toBe(frozen)
  })

  it('serves an empty unit on a home with no v2 unit', async () => {
    const home = await makeHome()
    const { domain } = await openRouted(home, 'unified')

    await domain.table('workspaces').put(WorkspaceId('ws-new'), {
      path: 'C:/work/new', title: 'New', sessionIds: [], createdAt: AT, updatedAt: AT,
    })

    const stored: unknown = JSON.parse(await text(join(home, storageUnitLocation('unified').path)))
    expect(stored)
      .toMatchObject({ tables: { workspaces: { 'ws-new': { title: 'New' } } } })
    await expect(stat(join(home, LEGACY_REGISTRY_PATH))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('does not overwrite a unified unit that already carries post-switch writes', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    const descriptor: KvUnitDescriptor = { name: 'workspace', version: 2, tables: ['workspaces'], hasGlobal: true }
    const mode: WorkspaceStorageMode = 'unified'
    expect(await seedUnifiedUnit(home, descriptor, mode)).toBe(true)
    const seeded = await text(join(home, storageUnitLocation('unified').path))
    await writeFile(join(home, LEGACY_REGISTRY_PATH), `${JSON.stringify({ ...LEGACY, unit: { name: 'workspace', version: 2 } })}\n`, 'utf8')

    expect(await seedUnifiedUnit(home, descriptor, mode)).toBe(false)
    expect(await text(join(home, storageUnitLocation('unified').path))).toBe(seeded)
  })

  it('refuses to seed a per-record unit instead of starting it empty', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    const descriptor: KvUnitDescriptor = { name: 'workspace', version: 2, tables: ['workspaces'], hasGlobal: true, layout: 'per-record' }

    await expect(seedUnifiedUnit(home, descriptor, 'unified'))
      .rejects.toMatchObject({ code: 'WORKSPACE_STORAGE_ROUTE_UNSUPPORTED' })
  })

  it('keeps the frozen v2 unit readable as the old-path fallback', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    const { domain, ctx } = await openRouted(home, 'unified')
    mountWorkspaceStorageMirror(ctx, { home, mode: 'unified', now: () => new Date(AT) })
    await retitle(domain, 'Alpha revised')

    const read = await readWorkspaceIndexes({ home, mode: 'unified' })
    expect(read.source).toBe('registry')
    expect(read.registry?.workspaces.map(entry => entry.title)).toEqual(['Alpha revised'])
    // The read side still parses the v2 unit; the route is the only writer that moved.
    expect(JSON.parse(await text(join(home, LEGACY_REGISTRY_PATH))) as { tables: { workspaces: Record<string, { title: string }> } })
      .toMatchObject({ tables: { workspaces: { 'ws-a': { title: 'Alpha' } } } })
  })
})

describe('rollback copy', () => {
  it('verifies clean after the frozen v2 copy is restored over the unified unit', async () => {
    const home = await makeHome()
    await writeLegacyUnit(home)
    const { domain, ctx } = await openRouted(home, 'unified')
    mountWorkspaceStorageMirror(ctx, { home, mode: 'unified', now: () => new Date(AT) })
    await retitle(domain, 'Alpha revised')
    expect((await verifyWorkspaceStorage({ home, mode: 'unified' })).differences).toEqual([])

    // The drill: the frozen v2 copy is the rollback medium. Restoring it over
    // the unified unit and re-projecting the index from the restored unit is
    // what a rollback does, and the result must verify clean.
    await cp(join(home, LEGACY_REGISTRY_PATH), join(home, storageUnitLocation('unified').path))
    expect(await adoptWorkspaceStorageIndexes(home, 'unified')).toEqual({ adopted: true, workspaces: 1 })
    await expect(verifyWorkspaceStorage({ home, mode: 'unified' })).resolves.toMatchObject({ differences: [] })
    const restored = await readWorkspaceIndexes({ home, mode: 'unified' })
    expect(restored.source).toBe('registry')
    expect(restored.registry?.workspaces.map(entry => entry.title)).toEqual(['Alpha'])
  })
})

describe('route registration', () => {
  it('registers nothing when the composition has no storage hub', () => {
    const ctx = new Context()
    contexts.push(ctx)
    expect(() => { mountWorkspaceStorageRoute(ctx, 'unused') }).not.toThrow()
    expect(ctx.get('storage')).toBeUndefined()
  })

  it('fails the routed open, not the mount, when no v2 backend is registered', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(Storage)
    const home = await makeHome()
    mountWorkspaceStorageRoute(ctx, home)

    await expect(ctx.storage.backend.get(WORKSPACE_STORAGE_ROUTE_BACKEND).kv?.open({
      name: 'workspace', version: 2, tables: ['workspaces'], hasGlobal: true,
    })).rejects.toMatchObject({ code: 'backend-not-found' })
  })

  it('activates the domain facility when the route registers after the domain plugin', async () => {
    // The branch composition mounts `workspace-tools` after the storage stack,
    // so the facility must wait for the backend name instead of failing the
    // open. This pins that order.
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(Storage)
    const home = await makeHome()
    const legacy = new JsonStorageBackend(join(home, 'storages'))
    ctx.storage.backend.register('json', legacy)
    ctx.provide(storageBackendServiceKey('json'), legacy)
    await ctx.plugin(StorageDomainPlugin, { backend: 'json', routes: { workspace: WORKSPACE_STORAGE_ROUTE_BACKEND } })
    expect(ctx.get('storageDomain')).toBeUndefined()

    mountWorkspaceStorageRoute(ctx, home)

    await vi.waitFor(() => { expect(ctx.get('storageDomain')).toBeInstanceOf(DomainFacility) })
  })

  it('registers the backend the storage-domain route names', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(Storage)
    const home = await makeHome()
    ctx.storage.backend.register('json', new JsonStorageBackend(join(home, 'storages')))
    mountWorkspaceStorageRoute(ctx, home)

    expect(ctx.storage.backend.get(WORKSPACE_STORAGE_ROUTE_BACKEND)).toBeInstanceOf(WorkspaceStorageRouteBackend)
  })
})
