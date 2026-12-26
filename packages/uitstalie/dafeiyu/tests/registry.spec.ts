/**
 * Registry tests: generic contribution registration, status, failure
 * isolation, reload generations, legacy configuration reporting, and disposal.
 */
import { afterEach, expect, test, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SessionProjection from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import Tools from '@deepseek-ai/dsh-tools'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import Dafeiyu from '../src/api.ts'
import type {
  Contribution,
  ContributionProvider,
  ContributionRuntime,
  Config,
} from '../src/api.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

/** Mount the organizer on a fresh context. */
async function mount(config: Config = {}): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Dafeiyu, config)
  return ctx
}

/** Let a started activation continuation run. */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
}

/** Poll until a test-owned condition becomes true. */
async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return
    await new Promise<void>((resolve) => { setTimeout(resolve, 1) })
  }
  throw new Error('condition was not met')
}

interface ProviderOptions {
  readonly id?: string
  readonly create?: (runtime: ContributionRuntime) => Contribution | undefined | Promise<Contribution | undefined>
}

/** Build a generic contribution provider. */
function provider(options: ProviderOptions = {}): ContributionProvider {
  return {
    id: options.id ?? 'memory',
    create: options.create ?? (() => ({})),
  }
}

test('register creates the contribution once and status lists its state', async () => {
  const ctx = await mount()
  const create = vi.fn((_runtime: ContributionRuntime) => ({}))
  const off = ctx.dafeiyu.register(provider({ create }))

  expect(create).toHaveBeenCalledTimes(1)
  await settle()
  expect(ctx.dafeiyu.status()).toEqual([{ id: 'memory', state: 'active' }])

  off()
  expect(ctx.dafeiyu.status()).toEqual([])
  expect(() => ctx.dafeiyu.register(provider({ id: 'memory' }))).not.toThrow()
})

test('rejects duplicate and invalid contribution ids', async () => {
  const ctx = await mount()
  ctx.dafeiyu.register(provider({ id: 'memory' }))
  expect(() => ctx.dafeiyu.register(provider({ id: 'memory' }))).toThrow(/contribution "memory" is already registered/)
  expect(() => ctx.dafeiyu.register(provider({ id: ' ' }))).toThrow(/requires a non-empty id/)
  expect(() => ctx.dafeiyu.register({ id: 'broken' } as never)).toThrow(/requires a create function/)
  expect(ctx.dafeiyu.status().map(entry => entry.id)).toEqual(['memory'])
})

test('one create failure does not stop another contribution', async () => {
  const ctx = await mount()
  const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
  ctx.dafeiyu.register(provider({
    id: 'memory',
    create: () => { throw new Error('memory preload failed\nwith details') },
  }))
  ctx.dafeiyu.register(provider({ id: 'personality' }))
  await settle()

  const statuses = ctx.dafeiyu.status()
  expect(statuses.find(status => status.id === 'memory')).toEqual({
    id: 'memory',
    state: 'failed',
    failure: 'memory preload failed with details',
  })
  expect(statuses.find(status => status.id === 'personality')).toEqual({
    id: 'personality',
    state: 'active',
  })
  expect(warn).toHaveBeenCalledTimes(1)
})

test('waits for an asynchronous create, reporting starting then active', async () => {
  const ctx = await mount()
  const runtime: ContributionRuntime[] = []
  const gate = Promise.withResolvers<undefined>()
  ctx.dafeiyu.register(provider({
    id: 'memory',
    create: async (input) => {
      runtime.push(input)
      await gate.promise
      return {}
    },
  }))

  expect(ctx.dafeiyu.status()[0]).toEqual({ id: 'memory', state: 'starting' })
  gate.resolve(undefined)
  await settle()
  expect(ctx.dafeiyu.status()[0]).toEqual({ id: 'memory', state: 'active' })
  expect(runtime[0]?.signal.aborted).toBe(false)
})

test('create returning undefined leaves an available stopped registration', async () => {
  const ctx = await mount()
  ctx.dafeiyu.register(provider({ id: 'optional', create: () => undefined }))
  await settle()
  expect(ctx.dafeiyu.status()).toEqual([{ id: 'optional', state: 'stopped' }])
})

test('removing a registration aborts it and disposes its contribution', async () => {
  const ctx = await mount()
  const dispose = vi.fn()
  const runtime: ContributionRuntime[] = []
  const gate = Promise.withResolvers<undefined>()
  const off = ctx.dafeiyu.register(provider({
    id: 'memory',
    create: async (input) => {
      runtime.push(input)
      await gate.promise
      return { dispose }
    },
  }))
  await settle()

  off()
  expect(runtime[0]?.signal.aborted).toBe(true)
  gate.resolve(undefined)
  await settle()
  expect(dispose).toHaveBeenCalledTimes(1)
  expect(ctx.dafeiyu.status()).toEqual([])
})

test('unloading the service disposes registered contributions', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  const fiber = await ctx.plugin(Dafeiyu)
  const dispose = vi.fn()
  const off = ctx.dafeiyu.register(provider({ create: () => ({ dispose }) }))
  await settle()

  await fiber.dispose()
  expect(dispose).toHaveBeenCalledTimes(1)
  expect(() => ctx.dafeiyu.register(provider({ id: 'memory' }))).toThrow()
  off()
})

test('a contribution that activates before the tool registry publishes once it mounts', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjection)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Dafeiyu, {})
  ctx.dafeiyu.register(provider({
    create: () => ({
      tools: () => [defineContentToolFixture({
        name: 'memory_probe',
        description: 'Probe the memory contribution.',
        parameters: {},
        execute: async () => [{ type: 'text', text: 'ok' }],
      })],
    }),
  }))

  await settle()
  expect(ctx.dafeiyu.status()).toContainEqual(expect.objectContaining({ id: 'memory', state: 'active' }))
  expect(ctx.get('tools')).toBeUndefined()

  await ctx.plugin(Tools)
  await ctx.plugin(NativeToolRegistry)
  await vi.waitFor(() => { expect(ctx.tools.get('memory_probe')).toBeDefined() })
})

test('legacy capabilities configuration is ignored, reported by keys only, and logged', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
  await ctx.plugin(Dafeiyu, {
    capabilities: {
      memory: { enabled: false },
      tokens: { enabled: false },
    },
  })
  // No gate exists: a provider that registers when its own plugin row is enabled always activates.
  const create = vi.fn(() => ({}))
  ctx.dafeiyu.register(provider({ id: 'memory', create }))
  await settle()
  expect(create).toHaveBeenCalledTimes(1)
  expect(ctx.dafeiyu.status()).toEqual([{ id: 'memory', state: 'active' }])
  expect(ctx.dafeiyu.legacyConfig()).toEqual(['capabilities.memory', 'capabilities.tokens'])
  const messages = warn.mock.calls.map(call => call.map(String).join(' '))
  expect(messages.some(message => message.includes('ignoring removed legacy capability switch configuration'))).toBe(true)
  expect(messages.some(message => message.includes('capabilities.memory'))).toBe(true)
})

test('a profile config reload rebuilds registrations without any organizer switch', async () => {
  const ctx = await mount()
  const dispose = vi.fn()
  let creates = 0
  ctx.dafeiyu.register(provider({
    id: 'memory',
    create: () => {
      creates += 1
      return { dispose }
    },
  }))
  await settle()
  expect(creates).toBe(1)

  ctx.emit('app-boot/config-reload')
  await until(() => creates === 2 && ctx.dafeiyu.status()[0]?.state === 'active')
  expect(dispose).toHaveBeenCalledTimes(1)
})

test('a superseded create cannot publish over the newer generation', async () => {
  const ctx = await mount()
  const first = Promise.withResolvers<Contribution>()
  const second = Promise.withResolvers<Contribution>()
  const disposeFirst = vi.fn()
  const disposeSecond = vi.fn()
  let calls = 0
  ctx.dafeiyu.register(provider({
    id: 'memory',
    create: () => {
      calls += 1
      return calls === 1 ? first.promise : second.promise
    },
  }))

  ctx.emit('app-boot/config-reload')
  await until(() => calls === 2)
  expect(ctx.dafeiyu.status()).toEqual([{ id: 'memory', state: 'starting' }])

  first.resolve({ dispose: disposeFirst })
  await settle()
  expect(disposeFirst).toHaveBeenCalledTimes(1)
  expect(ctx.dafeiyu.status()).toEqual([{ id: 'memory', state: 'starting' }])

  second.resolve({ dispose: disposeSecond })
  await until(() => ctx.dafeiyu.status()[0]?.state === 'active')
  expect(disposeSecond).not.toHaveBeenCalled()
})

test('a superseded create failure cannot mark the newer generation failed', async () => {
  const ctx = await mount()
  const first = Promise.withResolvers<Contribution>()
  const second = Promise.withResolvers<Contribution>()
  let calls = 0
  ctx.dafeiyu.register(provider({
    id: 'memory',
    create: () => {
      calls += 1
      return calls === 1 ? first.promise : second.promise
    },
  }))

  ctx.emit('app-boot/config-reload')
  await until(() => calls === 2)
  first.reject(new Error('older generation failed'))
  await settle()
  expect(ctx.dafeiyu.status()).toEqual([{ id: 'memory', state: 'starting' }])

  second.resolve({})
  await until(() => ctx.dafeiyu.status()[0]?.state === 'active')
})

test('registers the neutral name fallback when systemPrompt mounts after the organizer', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Dafeiyu, {})
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjection)
  await ctx.plugin(SystemPrompt)

  expect((await ctx.systemPrompt.assemble()).variables.name).toBe('an AI agent')
})
