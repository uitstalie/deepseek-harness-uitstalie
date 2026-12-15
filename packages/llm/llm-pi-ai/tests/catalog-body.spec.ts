/** External catalog sources, profile `catalog` references, and route-level request body fields. */

import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { createDeveloperMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { PiAiCatalogRegistry } from '../src/catalog-source.ts'
import type { PiAiCatalogSource } from '../src/catalog-source.ts'
import { Config, resolveProfiles } from '../src/config.ts'
import type { Options } from '../src/config.ts'
import * as PiAi from '../src/index.ts'
import { assemble } from './assemble.ts'
import { memoryAuth } from './auth-double.ts'
import { closeMockServers, mockServer, textEvents } from './mock-server.ts'

afterEach(async () => {
  await closeMockServers()
  vi.unstubAllEnvs()
})

function source(overrides: Partial<PiAiCatalogSource> = {}): PiAiCatalogSource {
  return { id: 'fixture', provider: () => undefined, ...overrides }
}

function catalogsOf(...sources: PiAiCatalogSource[]): ReadonlyMap<string, PiAiCatalogSource> {
  return new Map(sources.map(entry => [entry.id, entry]))
}

describe('catalog reference validation', () => {
  it('rejects malformed references in strict reads and keeps them as diagnostics in deferred reads', () => {
    expect(() => resolveProfiles({ gateway: { api: 'openai-completions', baseURL: 'https://g.test', catalog: 'models-dev' } }))
      .toThrow(/must be "<source>:<provider>"/)
    expect(() => resolveProfiles({ gateway: { api: 'openai-completions', baseURL: 'https://g.test', catalog: ':p' } }))
      .toThrow(/must be "<source>:<provider>"/)
    expect(() => resolveProfiles({ gateway: { api: 'openai-completions', baseURL: 'https://g.test', catalog: 'models-dev:' } }))
      .toThrow(/must be "<source>:<provider>"/)
    const deferred = resolveProfiles(
      { gateway: { api: 'openai-completions', baseURL: 'https://g.test', catalog: 'bad' } },
      'deferred',
    ).get('gateway')
    expect(deferred?.catalogError).toContain('must be "<source>:<provider>"')
  })

  it('rejects an unregistered source in strict reads and keeps a diagnostic in deferred reads', () => {
    expect(() => resolveProfiles({ gateway: { api: 'openai-completions', baseURL: 'https://g.test', catalog: 'fixture:notes' } }))
      .toThrow(/names catalog source "fixture", which is not registered/)
    const deferred = resolveProfiles(
      { gateway: { api: 'openai-completions', baseURL: 'https://g.test', catalog: 'fixture:notes' } },
      'deferred',
    ).get('gateway')
    expect(deferred?.catalogError).toContain('which is not registered')
  })

  it('falls back to static and configured models when the source has no entry for the provider', () => {
    const resolved = resolveProfiles(
      { gateway: { api: 'openai-completions', baseURL: 'https://g.test', catalog: 'fixture:missing', models: [{ id: 'm' }] } },
      'strict',
      catalogsOf(source()),
    ).get('gateway')
    expect(resolved?.piProvider?.getModels().map(model => model.id)).toEqual(['m'])
    expect(() => resolveProfiles(
      { gateway: { api: 'openai-completions', baseURL: 'https://g.test', catalog: 'fixture:missing' } },
      'strict',
      catalogsOf(source()),
    )).toThrow(/resolves no models/)
  })
})

describe('external catalog models', () => {
  const catalog: PiAiCatalogSource = {
    id: 'models-dev',
    provider: id => id !== 'notes' ? undefined : {
      models: [
        {
          id: 'm1',
          name: 'Model One',
          contextWindow: 65536,
          maxTokens: 4096,
          input: ['text', 'image'],
          reasoningEfforts: { off: null, high: 'high' },
        },
        { id: 'm2' },
      ],
    },
  }

  it('serves the external model list and its metadata for a hand-declared route', () => {
    const profile = resolveProfiles(
      { gateway: { api: 'openai-completions', baseURL: 'https://g.test', catalog: 'models-dev:notes' } },
      'strict',
      catalogsOf(catalog),
    ).get('gateway')
    const models = profile?.piProvider?.getModels() ?? []
    expect(models.map(model => model.id)).toEqual(['m1', 'm2'])
    expect(models[0]).toMatchObject({
      name: 'Model One',
      contextWindow: 65536,
      maxTokens: 4096,
      input: ['text', 'image'],
      reasoning: true,
      baseUrl: 'https://g.test',
      api: 'openai-completions',
    })
    expect(models[1]).toMatchObject({ id: 'm2', name: 'm2', input: ['text'] })
  })

  it('lets an explicit models list and modelOverrides win field by field over external metadata', () => {
    const explicit = resolveProfiles({
      gateway: {
        api: 'openai-completions',
        baseURL: 'https://g.test',
        catalog: 'models-dev:notes',
        models: [{ id: 'm1', input: [], name: 'Renamed' }],
      },
    }, 'strict', catalogsOf(catalog)).get('gateway')
    expect(explicit?.piProvider?.getModels()[0]).toMatchObject({
      id: 'm1',
      name: 'Renamed',
      contextWindow: 65536,
      maxTokens: 4096,
      input: ['text', 'image'],
      reasoning: true,
    })

    const overridden = resolveProfiles({
      gateway: {
        api: 'openai-completions',
        baseURL: 'https://g.test',
        catalog: 'models-dev:notes',
        modelOverrides: { m1: { name: 'Override', compat: { supportsStore: false } } },
      },
    }, 'strict', catalogsOf(catalog)).get('gateway')
    expect(overridden?.piProvider?.getModels()[0]).toMatchObject({ name: 'Override', contextWindow: 65536 })
    expect(overridden?.piProvider?.getModels()[0]?.compat).toMatchObject({ supportsStore: false })
  })

  it('refuses modelOverrides naming a model the external catalog does not describe', () => {
    expect(() => resolveProfiles({
      gateway: {
        api: 'openai-completions',
        baseURL: 'https://g.test',
        catalog: 'models-dev:notes',
        modelOverrides: { ghost: { name: 'Ghost' } },
      },
    }, 'strict', catalogsOf(catalog))).toThrow(/modelOverrides names "ghost", which the catalog does not describe/)
    expect(() => resolveProfiles({
      gateway: {
        api: 'openai-completions',
        baseURL: 'https://g.test',
        catalog: 'models-dev:notes',
        modelOverrides: { m2: { name: 'x' } },
      },
    }, 'strict', catalogsOf({
      id: 'models-dev',
      provider: () => ({ models: [{ id: 'm1' }] }),
    }))).toThrow(/modelOverrides names "m2", which the catalog does not describe/)
  })

  it('overrides a static catalog entry per field when the route is a catalog provider', () => {
    const profile = resolveProfiles(
      { deepseek: { catalog: 'models-dev:deepseek' } },
      'strict',
      catalogsOf({
        id: 'models-dev',
        provider: () => ({ models: [{ id: 'deepseek-flash', name: 'Catalog Flash', contextWindow: 12345, input: ['text', 'image'] }] }),
      }),
    ).get('deepseek')
    const models = profile?.piProvider?.getModels() ?? []
    expect(models.map(model => model.id)).toEqual(['deepseek-flash'])
    expect(models[0]).toMatchObject({ name: 'Catalog Flash', contextWindow: 12345, input: ['text', 'image'] })
  })
})

describe('catalog registry and dynamic resolution', () => {
  it('registers, replaces, and withdraws a source and refreshes the routes that reference it', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(PiAi, {
      providers: {
        gateway: { api: 'openai-completions', baseURL: 'https://g.test', catalog: 'fixture:notes' },
      },
    })
    expect(ctx.llm.listConfigurableProviders().find(entry => entry.provider === 'gateway')?.error)
      .toContain('not registered')

    const catalogs = ctx.get('piAiCatalogs')
    if (catalogs === undefined) throw new Error('piAiCatalogs was not registered')
    const handle = catalogs.register({
      id: 'fixture',
      provider: () => ({ models: [{ id: 'm1', name: 'First' }] }),
    })
    expect(ctx.piAiCatalogs.sources().get('fixture')?.provider('notes')?.models[0]?.id).toBe('m1')
    expect(await ctx.llm.listModels('gateway')).toEqual([{ provider: 'gateway', id: 'm1', name: 'First', inputModalities: ['text'] }])
    expect(await ctx.llm.discoverModels('llm-pi-ai', { provider: 'gateway' }))
      .toEqual([{ id: 'm1', name: 'First', contextWindow: 1_000_000, maxTokens: 128_000, inputModalities: ['text'] }])

    handle.replace({ id: 'fixture', provider: () => ({ models: [{ id: 'm2', name: 'Second', contextWindow: 2048 }] }) })
    expect(await ctx.llm.listModels('gateway')).toEqual([{ provider: 'gateway', id: 'm2', name: 'Second', inputModalities: ['text'] }])
    expect((await ctx.llm.discoverModels('llm-pi-ai', { provider: 'gateway' }))[0])
      .toMatchObject({ id: 'm2', name: 'Second', contextWindow: 2048 })

    expect(() => {
      handle.replace({
        id: 'fixture',
        provider: () => { throw new Error('catalog exploded') },
      })
    }).toThrow('catalog exploded')
    expect(await ctx.llm.listModels('gateway')).toEqual([{ provider: 'gateway', id: 'm2', name: 'Second', inputModalities: ['text'] }])

    handle()
    expect(ctx.piAiCatalogs.sources().has('fixture')).toBe(false)
    expect(ctx.llm.listConfigurableProviders().find(entry => entry.provider === 'gateway')?.error)
      .toContain('not registered')
  })

  it('rejects invalid and duplicate source ids and keeps a failed publish rolled back', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    let fail = false
    const registry = new PiAiCatalogRegistry(ctx, () => {
      if (fail) throw new Error('publish failed')
    })
    expect(() => registry.register(source({ id: '' }))).toThrow(/non-empty id/)
    const first = registry.register(source({ id: 'fixture' }))
    expect(() => registry.register(source({ id: 'fixture' }))).toThrow(/already registered/)
    expect(registry.sources().has('fixture')).toBe(true)

    fail = true
    expect(() => { first.replace(source({ id: 'other' })) }).toThrow(/cannot change its id/)
    expect(() => { first.replace(source({ id: 'fixture' })) }).toThrow(/publish failed/)
    expect(registry.sources().has('fixture')).toBe(true)
    fail = false
    first.replace(source({ id: 'fixture', provider: () => ({ models: [{ id: 'replaced' }] }) }))
    expect(registry.sources().get('fixture')?.provider('x')?.models[0]?.id).toBe('replaced')
    first()
    expect(registry.sources().has('fixture')).toBe(false)
    expect(() => { first.replace(source({ id: 'fixture' })) }).toThrow(/withdrawn/)
  })

  it('rolls back a registration whose first publish fails', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    let fail = true
    const registry = new PiAiCatalogRegistry(ctx, () => {
      if (fail) throw new Error('publish failed')
    })
    expect(() => registry.register(source({ id: 'fixture' }))).toThrow(/publish failed/)
    expect(registry.sources().has('fixture')).toBe(false)
    fail = false
    const handle = registry.register(source({ id: 'fixture' }))
    expect(registry.sources().has('fixture')).toBe(true)
    handle()
  })

  it('leaves the source map alone when its owner adapter is no longer active at disposal', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(LlmRuntime)
    const adapter = ctx.plugin(PiAi, {})
    await adapter
    const catalogs = ctx.get('piAiCatalogs')
    if (catalogs === undefined) throw new Error('piAiCatalogs was not registered')
    const handle = catalogs.register(source({ id: 'fixture' }))
    await adapter.dispose()
    handle()
    expect(catalogs.sources().has('fixture')).toBe(true)
  })
})

describe('profile body configuration', () => {
  it('detaches a configured JSON body and treats an empty object as absent', () => {
    const materialized = Config({
      providers: {
        gateway: {
          api: 'openai-completions',
          baseURL: 'https://g.test',
          models: [{ id: 'm' }],
          body: { custom: { nested: [1, true] } },
        },
      },
    })
    const resolved = resolveProfiles(materialized.providers.get() as Options['providers']).get('gateway')
    expect(resolved?.body).toEqual({ custom: { nested: [1, true] } })
    expect(resolveProfiles({
      gateway: { api: 'openai-completions', baseURL: 'https://g.test', models: [{ id: 'm' }], body: {} },
    }).get('gateway')?.body).toBeUndefined()
  })

  it('refuses non-object bodies and values that cannot round-trip through JSON', () => {
    expect(() => resolveProfiles({
      gateway: { api: 'openai-completions', baseURL: 'https://g.test', models: [{ id: 'm' }], body: [] as never },
    })).toThrow(/body must be a JSON object/)
    expect(() => resolveProfiles({
      gateway: { api: 'openai-completions', baseURL: 'https://g.test', models: [{ id: 'm' }], body: { bad: Number.NaN } },
    })).toThrow(/body must contain only JSON values/)
    expect(() => resolveProfiles({
      gateway: { api: 'openai-completions', baseURL: 'https://g.test', models: [{ id: 'm' }], body: { bad: undefined } },
    })).toThrow(/body must contain only JSON values/)
  })
})

describe('request body injection', () => {
  async function harness(baseURL: string, body?: Record<string, unknown>): Promise<Context> {
    vi.stubEnv('PI_BODY_KEY', 'fixture-key')
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(PiAi, {
      providers: {
        gateway: {
          apiKeyEnv: 'PI_BODY_KEY',
          api: 'openai-completions',
          baseURL,
          ...body === undefined ? {} : { body },
          models: [{ id: 'm' }],
        },
      },
    })
    return ctx
  }

  it('merges profile body fields over pi-ai payload and lets request-body contributors add fields', async () => {
    const server = await mockServer([{ events: textEvents }, { events: textEvents }, { events: textEvents }])
    const ctx = await harness(server.url, { custom_field: 'route', temperature: 0.25 })
    const result = await assemble(ctx, { provider: 'gateway', model: 'm', messages: [] })
    expect(result.finish).toEqual({ kind: 'stop' })
    expect(server.requests[0]).toMatchObject({ model: 'm', custom_field: 'route', temperature: 0.25 })

    ctx.on('llm-pi-ai/request-body', (request, body, next) => {
      expect(request.provider).toBe('gateway')
      expect(request.model).toBe('m')
      expect(request.baseURL).toBe(server.url)
      expect(body).toEqual({ custom_field: 'route', temperature: 0.25 })
      body.added = request.purpose ?? request.sessionId ?? 'none'
      return next()
    })
    await assemble(ctx, { provider: 'gateway', model: 'm', messages: [] })
    expect(server.requests[1]).toMatchObject({ added: 'none' })
    await assemble(ctx, { provider: 'gateway', model: 'm', messages: [], purpose: 'title' as never })
    expect(server.requests[2]).toMatchObject({ added: 'title' })
  })

  it.each([
    ['throw', 'fixture body failure'],
    ['TypeError', 'TypeError during body preparation; check the contributing plugin\'s JSON values and configuration'],
    ['array', 'request body contributors must return a JSON object'],
    ['non-json', 'request body contributors must return JSON values'],
    ['non-Error', 'the contributing plugin threw a non-Error value; throw an Error with a safe diagnostic'],
  ] as const)('reports a safe REQUEST_BODY failure before dispatch when a contributor reports %s', async (failure, detail) => {
    const server = await mockServer([])
    const ctx = await harness(server.url)
    ctx.on('llm-pi-ai/request-body', (_request, _body, next) => {
      if (failure === 'throw') throw new Error('fixture body failure', { cause: new Error('private-cause-fixture') })
      if (failure === 'TypeError') {
        const body: Record<string, unknown> = {}
        Object.defineProperty(body, 'bad', { enumerable: true, get() { throw new TypeError('private-body-fixture') } })
        return body as never
      }
      if (failure === 'array') return [] as never
      if (failure === 'non-json') return { bad: undefined } as never
      if (failure === 'non-Error') throw 'private-thrown-fixture'
      return next()
    })
    const result = await assemble(ctx, { provider: 'gateway', model: 'm', messages: [] })
    expect(result.finish).toMatchObject({ kind: 'error', failure: {
      code: 'REQUEST_BODY',
      message: `pi-ai request body preparation failed for provider "gateway": ${detail}`,
    } })
    expect(JSON.stringify(result.finish)).not.toContain('private-')
    expect(server.requests).toHaveLength(0)
  })
})

describe('deferred tool anchor selection', () => {
  it('returns no anchor when a developer update only removes a tool', async () => {
    const server = await mockServer([{ status: 401, body: '{}' }])
    const profiles = resolveProfiles({
      anthropic: { baseURL: server.url, models: [{ id: 'claude-opus-4-8' }] },
    })
    const adapter = new PiAi.PiAiAdapter({
      profiles: () => profiles,
      resolveApiKey: () => Promise.resolve('fixture-key'),
      auth: memoryAuth(),
    })
    const remove = createDeveloperMessage({
      source: { kind: 'tool-registry' },
      content: [{ type: 'tool-removal', toolName: 'search' }],
    })
    const tools = [{ name: 'search', description: 'Search', parameters: { type: 'object' }, deferLoading: true as const }]
    try {
      for await (const _chunk of adapter.stream({
        provider: 'anthropic',
        model: 'claude-opus-4-8',
        messages: [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }), remove],
        tools,
      })) { /* The 401 server ends the call; the anchor selection ran before dispatch. */ }
    } catch (_error) {
      // The fixture server rejects the prepared request; anchor selection already ran.
    }
    expect(server.requests).toHaveLength(1)
  })
})
