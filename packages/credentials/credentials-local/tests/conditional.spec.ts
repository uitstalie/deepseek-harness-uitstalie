/** Conditional reference writes compare and mutate under the shared file lock across provider instances. */
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { LocalCredentialProvider } from '../src/index.ts'

const KEY = credentialRef('DSH_CONDITIONAL_KEY')
const OTHER = credentialRef('DSH_CONDITIONAL_OTHER')
const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!()
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-credentials-conditional-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function boot(path: string): Promise<Context> {
  const ctx = new Context()
  const fiber = ctx.plugin(LocalCredentialProvider, { path, watch: false })
  cleanups.push(async () => { await fiber.dispose() })
  await fiber
  return ctx
}

describe('conditional reference operations', () => {
  it('setIfAbsent stores only an absent reference and preserves an existing value', async () => {
    const dir = await tempDir()
    const path = join(dir, '.credentials.yaml')
    const ctx = await boot(path)
    expect(await ctx.credentials.setIfAbsent(KEY, 'first-value')).toBe(true)
    expect(await ctx.credentials.setIfAbsent(KEY, 'second-value')).toBe(false)
    expect(await ctx.credentials.resolve(KEY)).toEqual({ value: 'first-value', source: 'file' })
    expect(await readFile(path, 'utf8')).toContain('first-value')
    expect(await readFile(path, 'utf8')).not.toContain('second-value')
  })

  it('two provider instances racing setIfAbsent for one reference produce one winner', async () => {
    const dir = await tempDir()
    const path = join(dir, '.credentials.yaml')
    const left = await boot(path)
    const right = await boot(path)
    const results = await Promise.all([
      left.credentials.setIfAbsent(KEY, 'left-writer'),
      right.credentials.setIfAbsent(KEY, 'right-writer'),
    ])
    expect(results.filter(Boolean)).toHaveLength(1)
    const stored = await left.credentials.resolve(KEY)
    const text = await readFile(path, 'utf8')
    if (results[0]) {
      expect(stored).toEqual({ value: 'left-writer', source: 'file' })
      expect(text).not.toContain('right-writer')
    } else {
      expect(stored).toEqual({ value: 'right-writer', source: 'file' })
      expect(text).not.toContain('left-writer')
    }
  })

  it('setIfAbsent observes a value written externally after this provider loaded', async () => {
    const dir = await tempDir()
    const path = join(dir, '.credentials.yaml')
    const ctx = await boot(path)
    await writeFile(path, 'version: 1\nrefs:\n  DSH_CONDITIONAL_KEY: external-value\n', { mode: 0o600 })
    expect(await ctx.credentials.setIfAbsent(KEY, 'local-overwrite')).toBe(false)
    expect(await ctx.credentials.resolve(KEY)).toEqual({ value: 'external-value', source: 'file' })
    expect(await readFile(path, 'utf8')).toContain('external-value')
  })

  it('unsetIfValue removes only the expected unchanged value and reports actual outcomes', async () => {
    const dir = await tempDir()
    const path = join(dir, '.credentials.yaml')
    const ctx = await boot(path)
    expect(await ctx.credentials.unsetIfValue(KEY, 'missing')).toBe('absent')
    await ctx.credentials.setIfAbsent(KEY, 'original-value')
    await ctx.credentials.set(OTHER, 'other-value')
    expect(await ctx.credentials.unsetIfValue(KEY, 'different-value')).toBe('changed')
    expect(await ctx.credentials.resolve(KEY)).toEqual({ value: 'original-value', source: 'file' })
    expect(await ctx.credentials.unsetIfValue(KEY, 'original-value')).toBe('removed')
    expect(await ctx.credentials.resolve(KEY)).toBeUndefined()
    expect(await ctx.credentials.resolve(OTHER)).toEqual({ value: 'other-value', source: 'file' })
  })

  it('a concurrent replacement is preserved by compare-and-delete', async () => {
    const dir = await tempDir()
    const path = join(dir, '.credentials.yaml')
    const left = await boot(path)
    const right = await boot(path)
    expect(await left.credentials.setIfAbsent(KEY, 'created-by-left')).toBe(true)
    await right.credentials.set(KEY, 'replaced-by-right')
    expect(await left.credentials.unsetIfValue(KEY, 'created-by-left')).toBe('changed')
    expect(await left.credentials.resolve(KEY)).toEqual({ value: 'replaced-by-right', source: 'file' })
    expect(await readFile(path, 'utf8')).toContain('replaced-by-right')
  })

  it('concurrent compare-and-delete of the same expected value removes it once', async () => {
    const dir = await tempDir()
    const path = join(dir, '.credentials.yaml')
    const left = await boot(path)
    const right = await boot(path)
    await left.credentials.setIfAbsent(KEY, 'shared-created-value')
    const [first, second] = await Promise.all([
      left.credentials.unsetIfValue(KEY, 'shared-created-value'),
      right.credentials.unsetIfValue(KEY, 'shared-created-value'),
    ])
    expect([first, second].sort()).toEqual(['absent', 'removed'])
    expect(await left.credentials.resolve(KEY)).toBeUndefined()
  })

  it('keeps the legacy unconditional set and unset atoms callable', async () => {
    const dir = await tempDir()
    const path = join(dir, '.credentials.yaml')
    const ctx = await boot(path)
    await ctx.credentials.setIfAbsent(KEY, 'conditional-value')
    await ctx.credentials.set(KEY, 'legacy-overwrite')
    expect(await ctx.credentials.resolve(KEY)).toEqual({ value: 'legacy-overwrite', source: 'file' })
    await ctx.credentials.unset(KEY)
    expect(await ctx.credentials.resolve(KEY)).toBeUndefined()
  })
})
