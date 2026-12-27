import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import FeatureService from '@deepseek-ai/dsh-feature'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  apply, inject, name,
} from '../src/index.ts'
import { WORKSPACE_STORAGE_ROUTE_BACKEND } from '../src/workspace-storage-route.ts'
import { workspaceRemovalBlockers } from '../src/removal-guard.ts'
import Storage, { storageBackendServiceKey } from '@deepseek-ai/dsh-storage'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import * as StorageDomainPlugin from '@deepseek-ai/dsh-storage-domain'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { WorkspaceId, workspaceDomainSpec } from '@deepseek-ai/dsh-workspace'

const homes: string[] = []
const contexts: Context[] = []
const saved = { home: process.env.DSH_HOME, mode: process.env.DSH_WORKSPACE_STORAGE }

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
  if (saved.home === undefined) Reflect.deleteProperty(process.env, 'DSH_HOME')
  else process.env.DSH_HOME = saved.home
  if (saved.mode === undefined) Reflect.deleteProperty(process.env, 'DSH_WORKSPACE_STORAGE')
  else process.env.DSH_WORKSPACE_STORAGE = saved.mode
})

async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'dsh-workspace-removal-guard-'))
  homes.push(home)
  return home
}

async function writeTask(home: string, root: 'workspaces' | 'workspace', workspaceId: string, file: string, value: unknown): Promise<void> {
  const directory = join(home, root, workspaceId, 'tasks')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, file), typeof value === 'string' ? value : JSON.stringify(value))
}

describe('workspace removal guard', () => {
  it('blocks active dispatch tasks in legacy and unified records while ignoring terminal tasks', async () => {
    const home = await makeHome()
    process.env.DSH_WORKSPACE_STORAGE = 'legacy'
    await writeTask(home, 'workspaces', 'ws-a', 'task-active.json', { taskId: 'task-active', status: 'in_progress' })
    await writeTask(home, 'workspaces', 'ws-a', 'task-done.json', { taskId: 'task-done', status: 'done' })
    const ctx = new Context()
    contexts.push(ctx)
    expect(workspaceRemovalBlockers(ctx, home)).toEqual([
      'dispatch task task-active in workspace ws-a is in_progress',
    ])

    process.env.DSH_WORKSPACE_STORAGE = 'unified'
    await writeTask(home, 'workspace', 'ws-b', 'task-pending.json', { taskId: 'task-pending', status: 'pending' })
    await writeTask(home, 'workspace', 'ws-b', 'task-cancelled.json', { taskId: 'task-cancelled', status: 'cancelled' })
    expect(workspaceRemovalBlockers(ctx, home)).toEqual([
      'dispatch task task-pending in workspace ws-b is pending',
    ])
  })

  it('blocks active workspace sessions and unreadable task records instead of treating them as idle', async () => {
    const home = await makeHome()
    process.env.DSH_WORKSPACE_STORAGE = 'legacy'
    await writeTask(home, 'workspaces', 'ws-a', 'broken.json', '{not json')
    const ctx = new Context()
    contexts.push(ctx)
    ctx.provide('workspaceRegistry', {
      list: () => [{ id: 'ws-a', title: 'Alpha', sessionIds: ['s-1', 's-2'] }],
    } as never)
    ctx.provide('agents', {
      list: () => [{ id: 's-1', status: 'running' }, { id: 's-2', status: 'idle' }],
    } as never)
    const blockers = workspaceRemovalBlockers(ctx, home)
    expect(blockers).toContain('workspace session s-1 in "Alpha" is running')
    expect(blockers.some(blocker => blocker.includes('broken.json is unreadable'))).toBe(true)
    expect(blockers.some(blocker => blocker.includes('s-2'))).toBe(false)
  })

  it('mounts the built-in storage route, mirror, and removal guard without the external workspace toolset', async () => {
    const home = await makeHome()
    process.env.DSH_HOME = home
    process.env.DSH_WORKSPACE_STORAGE = 'dual'
    await mkdir(join(home, 'storages'), { recursive: true })
    await writeFile(join(home, 'storages', 'workspace.json'), JSON.stringify({
      unit: { name: 'workspace', version: 2 },
      global: { initialized: true, workspaceIds: ['ws-a'], archivedSessionIds: [], pinnedSessionIds: [] },
      tables: { workspaces: { 'ws-a': { path: 'C:/work/a', title: 'Alpha', sessionIds: [], createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' } } },
    }))
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(FeatureService, {})
    await ctx.plugin(Storage)
    const legacy = new JsonStorageBackend(join(home, 'storages'))
    ctx.storage.backend.register('json', legacy)
    ctx.provide(storageBackendServiceKey('json'), legacy)
    const disposeGuard = vi.fn()
    const registerRemovalGuard = vi.fn((_bundle: string, _probe: () => readonly string[]) => disposeGuard)
    ctx.provide('pluginManager', { registerRemovalGuard } as never)
    await ctx.plugin({ name, inject, apply }, { removableBundlePackage: '@example/removable-bundle' })
    expect(ctx.storage.backend.get(WORKSPACE_STORAGE_ROUTE_BACKEND)).toBeDefined()
    expect(registerRemovalGuard).toHaveBeenCalledWith('@example/removable-bundle', expect.any(Function))
    const probe = registerRemovalGuard.mock.calls[0]?.[1]
    expect(probe?.()).toEqual([])
    await writeTask(home, 'workspaces', 'ws-a', 'task-active.json', { taskId: 'task-active', status: 'in_progress' })
    expect(probe?.()).toEqual(['dispatch task task-active in workspace ws-a is in_progress'])

    await ctx.plugin(StorageDomainPlugin, { backend: 'json', routes: { workspace: WORKSPACE_STORAGE_ROUTE_BACKEND } })
    await vi.waitFor(() => { expect(ctx.get('storageDomain')).toBeInstanceOf(DomainFacility) })
    const domain = await ctx.storageDomain.open(workspaceDomainSpec)
    await domain.table('workspaces').update(WorkspaceId('ws-a'), record => ({ ...record, title: 'Alpha revised' }))
    await vi.waitFor(async () => {
      const registry = JSON.parse(await (await import('node:fs/promises')).readFile(join(home, 'workspace', 'registry.json'), 'utf8')) as {
        workspaces: { title: string }[]
      }
      expect(registry.workspaces[0]?.title).toBe('Alpha revised')
    })
    await ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(ctx), 1)
    expect(disposeGuard).toHaveBeenCalled()
  })
})
