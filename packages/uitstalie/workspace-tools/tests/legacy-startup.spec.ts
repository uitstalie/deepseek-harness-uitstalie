import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import { WORKSPACE_STORAGE_ROUTE_BACKEND, WORKSPACE_BUNDLE_PACKAGE } from '@deepseek-ai/dsh-workspace-storage'
import { afterEach, expect, it, vi } from 'vitest'
import * as LegacyStartup from '../src/startup.ts'

let home: string | undefined
let ctx: Context | undefined
const originalHome = process.env.DSH_HOME

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  if (home !== undefined) await rm(home, { recursive: true, force: true })
  home = undefined
  if (originalHome === undefined) Reflect.deleteProperty(process.env, 'DSH_HOME')
  else process.env.DSH_HOME = originalHome
})

it('keeps the old workspace-tools/startup row working through the built-in storage component', async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-workspace-legacy-startup-'))
  process.env.DSH_HOME = home
  ctx = new Context()
  await ctx.plugin(Storage)
  ctx.storage.backend.register('json', new JsonStorageBackend(join(home, 'storages')))
  const registerRemovalGuard = vi.fn(() => () => {})
  ctx.provide('pluginManager', { registerRemovalGuard } as never)
  await ctx.plugin(LegacyStartup)
  expect(LegacyStartup.name).toBe('workspace-storage')
  expect(LegacyStartup.inject).toEqual(['storage'])
  expect(ctx.storage.backend.get(WORKSPACE_STORAGE_ROUTE_BACKEND)).toBeDefined()
  expect(registerRemovalGuard).toHaveBeenCalledWith(WORKSPACE_BUNDLE_PACKAGE, expect.any(Function))
})
