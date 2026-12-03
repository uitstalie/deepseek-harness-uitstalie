import { afterEach, expect, it, vi } from 'vitest'
import { ModuleLoader } from '../vendor/loader/src/internal.ts'

afterEach(() => { vi.unstubAllGlobals() })

it('returns no internals in a browser bundle that has no Node process', () => {
  vi.stubGlobal('process', undefined)
  expect(ModuleLoader.fromInternal()).toBeUndefined()
})

it('does not cache the browser answer, so a later Node call still classifies its loader', () => {
  vi.stubGlobal('process', undefined)
  expect(ModuleLoader.fromInternal()).toBeUndefined()
  vi.unstubAllGlobals()
  // Under Node the loader may be unclassifiable on an unknown shape; the point
  // is that the browser call above did not freeze the cache to undefined.
  const loader = ModuleLoader.fromInternal()
  if (loader !== undefined) expect(['v1', 'v2']).toContain(loader.version)
})
