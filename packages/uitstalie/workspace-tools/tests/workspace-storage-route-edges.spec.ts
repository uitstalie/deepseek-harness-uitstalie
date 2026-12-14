/**
 * Route failures: a backend that cannot serve units, and a path that exists but
 * cannot be inspected — the second must not read as "no unit yet", because that
 * would seed over a home whose medium is present but broken.
 */
import { afterEach, expect, test } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { KvUnitDescriptor } from '@deepseek-ai/dsh-storage'
import { WorkspaceStorageRouteBackend } from '../src/workspace-storage-route.ts'
import { WORKSPACE_STORAGE_MODE_ENV } from '../src/workspace-storage-dual.ts'

const homes: string[] = []

afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})

/** One whole-unit v2 document descriptor. */
const DESCRIPTOR: KvUnitDescriptor = { name: 'workspace', version: 2, tables: [], hasGlobal: true }

/** A fresh harness home for one route case. */
async function home(): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), 'dsh-storage-route-edges-'))
  homes.push(created)
  return created
}

test('a v2 backend without a kv facet is refused with the role it played', async () => {
  const backend = new WorkspaceStorageRouteBackend({
    legacy: () => ({ close: async () => {} }) as never,
    unified: { close: async () => {} } as never,
    home: await home(),
    env: { [WORKSPACE_STORAGE_MODE_ENV]: 'legacy' },
  })

  await expect(backend.kv.open(DESCRIPTOR)).rejects.toMatchObject({
    code: 'WORKSPACE_STORAGE_ROUTE_UNSUPPORTED',
    message: expect.stringContaining('the v2 backend has no kv facet') as string,
  })
})

test('a unified backend without a kv facet is refused after the seed step', async () => {
  const backend = new WorkspaceStorageRouteBackend({
    legacy: () => ({ kv: { open: async () => { throw new Error('the legacy backend must not be opened') } } }) as never,
    unified: { close: async () => {} } as never,
    home: await home(),
    env: { [WORKSPACE_STORAGE_MODE_ENV]: 'unified' },
  })

  await expect(backend.kv.open(DESCRIPTOR)).rejects.toMatchObject({
    code: 'WORKSPACE_STORAGE_ROUTE_UNSUPPORTED',
    message: expect.stringContaining('the unified backend has no kv facet') as string,
  })
})

// `exists()` rethrows anything but ENOENT. Windows maps "path below a file" to
// ENOENT, so the rethrow needs a permission error, which only a platform with
// ACL-denied media produces; it is not reproducible on this host.
