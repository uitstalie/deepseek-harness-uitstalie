/**
 * Host route service tests over real profile settings, credentials, and the
 * modelsDev service: defaults, validation, materialization, conditional
 * writes, concurrency conflicts, credential guards, and rollback reporting.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ModelsDevCatalog from '@deepseek-ai/dsh-models-dev'
import { remoteMethods, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { ProviderDraft, RouteIssue } from '@deepseek-ai/dsh-models-dev/types'
import { routeFixture } from './route-fixture.ts'

const FIXTURE_URL = pathToFileURL(fileURLToPath(new URL('./fixtures/api.json', import.meta.url))).href

async function mount(options: Parameters<typeof routeFixture>[0] = {}) {
  const fx = await routeFixture(options)
  await fx.ctx.plugin(ModelsDevCatalog, ModelsDevCatalog.Config({
    sourceUrl: FIXTURE_URL,
    cachePath: join(fx.home, 'models-dev-cache.json'),
  }))
  await fx.ctx.modelsDev.whenReady()
  return { ...fx, catalog: fx.ctx.modelsDev }
}

type Mounted = Awaited<ReturnType<typeof mount>>

function llmState(fx: Mounted) {
  const descriptor = fx.ctx.settings.describe().find(candidate => String(candidate.ns) === 'llm-pi-ai')
  if (descriptor === undefined) throw new Error('llm-pi-ai namespace missing')
  const value = descriptor.value as { providers?: Record<string, unknown> }
  return {
    revision: descriptor.revision,
    user: descriptor.user as Record<string, unknown>,
    providers: value.providers ?? {},
  }
}

async function credentialText(fx: Mounted): Promise<string | undefined> {
  return readFile(fx.credentialsPath, 'utf8').catch(() => undefined)
}

async function expectInvalid(action: Promise<unknown>, field: string, code?: string): Promise<RouteIssue[]> {
  const failure = await action.then(() => undefined, (error: unknown) => error)
  const remote = remoteErrorOf(failure)
  expect(remote?.code).toBe('modelsDev/route-invalid')
  const issues = (remote?.details as { issues: RouteIssue[] }).issues
  expect(issues.some(issue => issue.field === field && (code === undefined || issue.code === code))).toBe(true)
  return issues
}

function draft(overrides: Partial<ProviderDraft> = {}): ProviderDraft {
  return {
    routeId: 'deepseek-new',
    displayName: 'DeepSeek New',
    api: 'openai-completions',
    baseURL: 'https://api.deepseek.com',
    apiKeyEnv: 'DEEPSEEK_NEW_KEY',
    apiKey: '',
    headersText: '{"X-Route":"route-value"}',
    bodyText: '{"route_body":true}',
    modelMode: 'all',
    modelIds: [],
    ...overrides,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('modelsDev host route service', () => {
  it('exposes host-owned defaults, editor metadata, and RPC methods', async () => {
    const fx = await mount()
    expect(fx.catalog.routeEditorMeta()).toEqual({
      protocols: ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai'],
    })
    expect(await fx.catalog.defaultRouteDraft('deepseek')).toEqual({
      routeId: 'deepseek',
      displayName: 'DeepSeek',
      api: 'openai-completions',
      baseURL: 'https://api.deepseek.com',
      apiKeyEnv: 'DEEPSEEK_API_KEY',
      apiKey: '',
      headersText: '',
      bodyText: '',
      modelMode: 'all',
      modelIds: [],
    })
    // A provider whose dialect cannot be mapped gets an explicit empty protocol.
    expect(await fx.catalog.defaultRouteDraft('partial')).toMatchObject({
      routeId: 'partial', displayName: 'partial', api: '', baseURL: '', apiKeyEnv: '',
    })
    await expect(fx.catalog.defaultRouteDraft('missing')).rejects.toMatchObject({ code: 'modelsDev/provider-unknown' })
    expect(remoteMethods(fx.catalog).map(method => method.method)).toEqual(expect.arrayContaining([
      'listCatalogProviders', 'listCatalogModels', 'routeEditorMeta', 'defaultRouteDraft',
      'previewRouteBatch', 'commitRouteBatch',
    ]))
  })

  it('materializes every protocol and only host catalog models for a subset', async () => {
    const fx = await mount()
    for (const api of ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai'] as const) {
      const preview = await fx.catalog.previewRouteBatch({
        deepseek: draft({ api, routeId: `route-${api}` }),
      })
      expect(preview.routes[`route-${api}`]).toMatchObject({
        api,
        catalog: 'models-dev:deepseek',
        displayName: 'DeepSeek New',
        baseURL: 'https://api.deepseek.com',
        apiKeyEnv: 'DEEPSEEK_NEW_KEY',
        headers: { 'X-Route': 'route-value' },
        body: { route_body: true },
      })
    }
    const rawWithFakeModels = {
      ...draft({
        routeId: 'subset-route',
        modelMode: 'subset',
        modelIds: ['deepseek-v4-flash'],
      }),
      models: [{ id: 'caller-supplied-model' }],
    }
    const preview = await fx.catalog.previewRouteBatch({ deepseek: rawWithFakeModels })
    expect(preview.routes['subset-route']).toMatchObject({
      models: [{
        id: 'deepseek-v4-flash',
        name: 'DeepSeek V4 Flash',
        contextWindow: 1_000_000,
        maxTokens: 384_000,
        input: ['text'],
      }],
    })
    expect(JSON.stringify(preview)).not.toContain('caller-supplied-model')
    // Empty modelIds keeps the prior semantics (no manual table).
    const emptySubset = await fx.catalog.previewRouteBatch({
      deepseek: draft({ routeId: 'empty-subset', modelMode: 'subset', modelIds: [] }),
    })
    expect(emptySubset.routes['empty-subset']).not.toHaveProperty('models')
  })

  it('preview is read-only and succeeds for a valid batch with credentials', async () => {
    const fx = await mount()
    const before = llmState(fx)
    const preview = await fx.catalog.previewRouteBatch({
      deepseek: draft({ apiKey: 'sk-preview-only-secret' }),
    })
    expect(preview.settingsNamespace).toBe('llm-pi-ai')
    expect(preview.expectedRevision).toBe(before.revision)
    expect(preview.credentials).toEqual([{ providerId: 'deepseek', routeId: 'deepseek-new', ref: 'DEEPSEEK_NEW_KEY' }])
    expect(JSON.stringify(preview)).not.toContain('sk-preview-only-secret')
    expect(llmState(fx)).toEqual(before)
    expect(await credentialText(fx)).toBeUndefined()
  })

  it('rejects every invalid field before the first write and reports the field path', async () => {
    const fx = await mount({ initialProviders: { existing: { api: 'openai-completions' } } })
    const before = llmState(fx)
    const cases: Array<[Partial<ProviderDraft>, string, string?]> = [
      [{ routeId: '   ' }, 'routeId', 'route-id-required'],
      [{ routeId: 'Bad_Route' }, 'routeId', 'route-id-invalid'],
      [{ api: '' }, 'api', 'protocol-required'],
      [{ api: 'made-up' as never }, 'api', 'protocol-invalid'],
      [{ headersText: '{not json' }, 'headers', 'invalid-json'],
      [{ headersText: '[]' }, 'headers', 'not-object'],
      [{ headersText: '{"X-Bad\\nName":"v"}' }, 'headers', 'invalid-header'],
      [{ headersText: '{"X-Route":123}' }, 'headers', 'header-value-not-string'],
      [{ bodyText: '{not json' }, 'body', 'invalid-json'],
      [{ bodyText: '"not-object"' }, 'body', 'not-object'],
      [{ bodyText: '{"value":1e999}' }, 'body', 'invalid-json-value'],
      [{ modelMode: 'subset', modelIds: ['no-such-model'] }, 'modelIds', 'unknown-model'],
      [{ apiKeyEnv: 'not valid' }, 'apiKeyEnv', 'invalid-credential-ref'],
      [{ apiKey: 'sk-without-ref', apiKeyEnv: '' }, 'apiKey', 'api-key-requires-ref'],
      [{ routeId: 'existing' }, 'routeId', 'route-exists'],
    ]
    for (const [patch, field, code] of cases) {
      const issues = await expectInvalid(fx.catalog.commitRouteBatch({ deepseek: draft(patch) }), field, code)
      expect(JSON.stringify(issues)).not.toContain('sk-without-ref')
      expect(llmState(fx)).toEqual(before)
      expect(await credentialText(fx)).toBeUndefined()
    }
    // Unknown provider and duplicate target are batch-level findings.
    await expectInvalid(fx.catalog.commitRouteBatch({ missing: draft() }), 'providerId', 'unknown-provider')
    await expectInvalid(fx.catalog.commitRouteBatch({
      deepseek: draft({ routeId: 'duplicated' }),
      partial: draft({ routeId: 'duplicated', api: 'openai-completions' }),
    }), 'routeId', 'route-id-duplicate')
    // A valid first draft does not write when a later draft is invalid.
    await expectInvalid(fx.catalog.commitRouteBatch({
      deepseek: draft({ routeId: 'would-have-been-valid', apiKey: 'sk-must-not-write', apiKeyEnv: 'MUST_NOT_WRITE_KEY' }),
      partial: draft({ routeId: 'second', api: '' }),
    }), 'api', 'protocol-required')
    expect(llmState(fx)).toEqual(before)
    expect(await credentialText(fx)).toBeUndefined()
  })

  it('creates routes and one-time credentials without putting the key in settings or the receipt', async () => {
    const fx = await mount()
    const secret = 'sk-commit-secret-value-1234567890'
    const receipt = await fx.catalog.commitRouteBatch({
      deepseek: draft({ apiKey: secret }),
    })
    expect(receipt.settingsNamespace).toBe('llm-pi-ai')
    expect(receipt.routeIds).toEqual(['deepseek-new'])
    expect(receipt.credentialRefs).toEqual(['DEEPSEEK_NEW_KEY'])
    expect(JSON.stringify(receipt)).not.toContain(secret)
    const state = llmState(fx)
    expect(state.providers['deepseek-new']).toMatchObject({
      api: 'openai-completions',
      catalog: 'models-dev:deepseek',
      headers: { 'X-Route': 'route-value' },
      body: { route_body: true },
      apiKeyEnv: 'DEEPSEEK_NEW_KEY',
    })
    expect(JSON.stringify(state)).not.toContain(secret)
    expect(await credentialText(fx)).toContain(secret)
    expect(await credentialText(fx)).not.toContain('deepseek-new')

    // The underlying low-level atoms remain independently callable.
    await fx.ctx.settings.mutate('llm-pi-ai', [{
      op: 'set', path: ['providers', 'low-level'], value: { api: 'openai-completions' },
    }], llmState(fx).revision)
    expect(llmState(fx).providers['low-level']).toEqual({ api: 'openai-completions' })
    await fx.ctx.credentials.set('LOW_LEVEL_KEY' as never, 'low-level-secret')
    expect(await fx.ctx.credentials.resolve('LOW_LEVEL_KEY' as never)).toMatchObject({ value: 'low-level-secret' })
  })

  it('does not overwrite an existing credential reference', async () => {
    const existingKey = 'sk-existing-credential'
    const fx = await mount({ credentials: `version: 1\nrefs:\n  DEEPSEEK_NEW_KEY: ${existingKey}\n` })
    const before = llmState(fx)
    const issues = await expectInvalid(
      fx.catalog.commitRouteBatch({ deepseek: draft({ apiKey: 'sk-new-value' }) }),
      'apiKeyEnv',
      'credential-exists',
    )
    expect(JSON.stringify(issues)).not.toContain('sk-new-value')
    expect(JSON.stringify(issues)).not.toContain(existingKey)
    expect(llmState(fx)).toEqual(before)
    expect(await credentialText(fx)).toBe(`version: 1\nrefs:\n  DEEPSEEK_NEW_KEY: ${existingKey}\n`)
  })

  it('allows only one of two concurrent commits for the same route id', async () => {
    const fx = await mount()
    const [first, second] = await Promise.allSettled([
      fx.catalog.commitRouteBatch({ deepseek: draft({ routeId: 'same-route', apiKey: 'sk-first-concurrent' }) }),
      fx.catalog.commitRouteBatch({ deepseek: draft({ routeId: 'same-route', apiKey: 'sk-second-concurrent' }) }),
    ])
    const fulfilled = [first, second].filter(result => result.status === 'fulfilled')
    const rejected = [first, second].filter((result): result is PromiseRejectedResult => result.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    const failure = remoteErrorOf(rejected[0]!.reason)
    expect(['modelsDev/route-conflict', 'modelsDev/route-invalid']).toContain(failure?.code)
    expect(Object.keys(llmState(fx).providers)).toEqual(['same-route'])
    const text = await credentialText(fx)
    expect(text?.includes('sk-first-concurrent') || text?.includes('sk-second-concurrent')).toBe(true)
    expect(text?.includes('sk-first-concurrent') && text?.includes('sk-second-concurrent')).toBe(false)
  })

  it('protects concurrent different routes with the settings revision', async () => {
    const fx = await mount()
    const results = await Promise.allSettled([
      fx.catalog.commitRouteBatch({ deepseek: draft({ routeId: 'route-a' }) }),
      fx.catalog.commitRouteBatch({ deepseek: draft({ routeId: 'route-b' }) }),
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    expect(remoteErrorOf(rejected!.reason)?.code).toBe('modelsDev/route-conflict')
    expect(Object.keys(llmState(fx).providers)).toHaveLength(1)
    // A later retry reads the fresh revision and can create the other route.
    const other = Object.hasOwn(llmState(fx).providers, 'route-a') ? 'route-b' : 'route-a'
    await fx.catalog.commitRouteBatch({ deepseek: draft({ routeId: other }) })
    expect(Object.keys(llmState(fx).providers).sort()).toEqual(['route-a', 'route-b'])
  })

  it('passes the real namespace revision and refuses a stale read without overwriting', async () => {
    const fx = await mount()
    const original = fx.ctx.settings.mutate.bind(fx.ctx.settings)
    let injected = false
    vi.spyOn(fx.ctx.settings, 'mutate').mockImplementation(async (ns, ops, expected) => {
      if (!injected) {
        injected = true
        await original('llm-pi-ai', [{
          op: 'set', path: ['providers', 'external-route'], value: { api: 'openai-completions' },
        }], undefined)
      }
      return original(ns, ops, expected)
    })
    await expect(fx.catalog.commitRouteBatch({
      deepseek: draft({ routeId: 'stale-route', apiKey: 'sk-must-not-be-written', apiKeyEnv: 'STALE_KEY' }),
    })).rejects.toMatchObject({ code: 'modelsDev/route-conflict' })
    expect(llmState(fx).providers['external-route']).toEqual({ api: 'openai-completions' })
    expect(llmState(fx).providers).not.toHaveProperty('stale-route')
    expect(await credentialText(fx)).toBeUndefined()
  })

  it('leaves no credential when the settings write itself fails', async () => {
    const fx = await mount()
    vi.spyOn(fx.ctx.settings, 'mutate').mockRejectedValue(new Error('disk full'))
    await expect(fx.catalog.commitRouteBatch({
      deepseek: draft({ routeId: 'write-failed', apiKey: 'sk-write-failed', apiKeyEnv: 'WRITE_FAILED_KEY' }),
    })).rejects.toMatchObject({ code: 'modelsDev/commit-failed' })
    expect(llmState(fx).providers).toEqual({})
    expect(await credentialText(fx)).toBeUndefined()
  })

  it('rolls back settings and only newly created credentials when a later credential step fails', async () => {
    const existingKey = 'sk-original-credential'
    const fx = await mount({
      initialProviders: { existing: { api: 'openai-completions' } },
      credentials: `version: 1\nrefs:\n  ORIGINAL_KEY: ${existingKey}\n`,
    })
    const before = llmState(fx)
    const originalSetIfAbsent = fx.ctx.credentials.setIfAbsent.bind(fx.ctx.credentials)
    let calls = 0
    vi.spyOn(fx.ctx.credentials, 'setIfAbsent').mockImplementation(async (ref, value) => {
      calls += 1
      if (calls === 2) throw new Error('second credential failed')
      return originalSetIfAbsent(ref, value)
    })
    const failure = await fx.catalog.commitRouteBatch({
      deepseek: draft({ routeId: 'route-one', apiKey: 'sk-created-one', apiKeyEnv: 'CREATED_ONE_KEY' }),
      partial: draft({ routeId: 'route-two', api: 'openai-completions', apiKey: 'sk-created-two', apiKeyEnv: 'CREATED_TWO_KEY' }),
    }).then(() => undefined, (error: unknown) => error)
    expect(remoteErrorOf(failure)?.code).toBe('modelsDev/credential-failed')
    expect(failure instanceof Error ? failure.message : '').toContain('rolled back')
    const after = llmState(fx)
    expect(after.user).toEqual(before.user)
    expect(after.providers).toEqual(before.providers)
    const credentials = await credentialText(fx)
    expect(credentials).toContain(existingKey)
    expect(credentials).not.toContain('sk-created-one')
    expect(credentials).not.toContain('sk-created-two')
  })

  it('reports rollback failure explicitly and never overwrites a concurrent settings change', async () => {
    const fx = await mount()
    const before = llmState(fx)
    const originalMutate = fx.ctx.settings.mutate.bind(fx.ctx.settings)
    vi.spyOn(fx.ctx.credentials, 'setIfAbsent').mockImplementation(async () => {
      // Another writer changes settings after our settings commit but before rollback.
      await originalMutate('llm-pi-ai', [{
        op: 'set', path: ['providers', 'concurrent-writer'], value: { api: 'openai-completions' },
      }], llmState(fx).revision)
      throw new Error('credentials unavailable')
    })
    const failure = await fx.catalog.commitRouteBatch({
      deepseek: draft({ routeId: 'rollback-conflict-route', apiKey: 'sk-rollback', apiKeyEnv: 'ROLLBACK_KEY' }),
    }).then(() => undefined, (error: unknown) => error)
    const remote = remoteErrorOf(failure)
    expect(remote?.code).toBe('modelsDev/rollback-failed')
    const details = remote?.details as {
      settingsRestored: boolean
      settingsRevision?: number
      credentials: { ref: string; outcome: string }[]
    }
    expect(details.settingsRestored).toBe(false)
    expect(details.settingsRevision).toBeGreaterThan(before.revision)
    expect(details.credentials).toEqual([])
    // The concurrent writer's change is preserved and our route remains visible as the reported actual state.
    const state = llmState(fx)
    expect(state.providers['concurrent-writer']).toEqual({ api: 'openai-completions' })
    expect(state.providers['rollback-conflict-route']).toBeDefined()
    expect(await credentialText(fx)).toBeUndefined()
  })

  it('preserves a credential modified by another writer and reports it during rollback', async () => {
    const fx = await mount()
    const originalSetIfAbsent = fx.ctx.credentials.setIfAbsent.bind(fx.ctx.credentials)
    let calls = 0
    vi.spyOn(fx.ctx.credentials, 'setIfAbsent').mockImplementation(async (ref, value) => {
      calls += 1
      if (calls === 2) {
        await fx.ctx.credentials.set('CREATED_ONE_KEY' as never, 'sk-changed-by-other')
        throw new Error('second credential failed')
      }
      return originalSetIfAbsent(ref, value)
    })
    const failure = await fx.catalog.commitRouteBatch({
      deepseek: draft({ routeId: 'route-one', apiKey: 'sk-created-one', apiKeyEnv: 'CREATED_ONE_KEY' }),
      partial: draft({ routeId: 'route-two', api: 'openai-completions', apiKey: 'sk-created-two', apiKeyEnv: 'CREATED_TWO_KEY' }),
    }).then(() => undefined, (error: unknown) => error)
    const remote = remoteErrorOf(failure)
    expect(remote?.code).toBe('modelsDev/rollback-failed')
    expect((remote?.details as { settingsRestored: boolean }).settingsRestored).toBe(true)
    expect((remote?.details as { credentials: { ref: string; outcome: string }[] }).credentials)
      .toEqual([{ ref: 'CREATED_ONE_KEY', outcome: 'changed' }])
    expect(await fx.ctx.credentials.resolve('CREATED_ONE_KEY' as never)).toMatchObject({ value: 'sk-changed-by-other' })
    expect(Object.keys(llmState(fx).providers)).toEqual([])
  })

  it('redacts a secret echoed by a failing credential provider in every error field', async () => {
    const fx = await mount()
    const secret = 'sk-super-secret-echo-987654'
    vi.spyOn(fx.ctx.credentials, 'setIfAbsent').mockRejectedValue(new Error(`provider rejected ${secret}`))
    const failure = await fx.catalog.commitRouteBatch({
      deepseek: draft({ routeId: 'redacted-route', apiKey: secret, apiKeyEnv: 'REDACTED_KEY' }),
    }).then(() => undefined, (error: unknown) => error)
    const remote = remoteErrorOf(failure)
    expect(remote?.code).toBe('modelsDev/credential-failed')
    expect(JSON.stringify({ message: remote?.message, details: remote?.details })).not.toContain(secret)
    expect(JSON.stringify(llmState(fx))).not.toContain(secret)
    expect(await credentialText(fx)).toBeUndefined()
  })
})
