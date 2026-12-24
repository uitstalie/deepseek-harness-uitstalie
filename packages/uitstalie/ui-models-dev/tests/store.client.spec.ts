/**
 * The models.dev page store: catalog and editor metadata loading, polling,
 * controlled draft editing, the "my routes" area, and submit through the host
 * route service. The page never keeps its own validation, materialization, or
 * credentials write: submit forwards drafts to `modelsDev.commitRouteBatch`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ModelsDevStore } from '@deepseek-ai/dsh-client-ui-models-dev/src/client/store.ts'
import type { ProtocolName, ProviderDraft } from '@deepseek-ai/dsh-models-dev/types'

const PROVIDER = { id: 'deepseek', modelCount: 2, name: 'DeepSeek', npm: '@ai-sdk/openai-compatible' }
const PROTOCOLS: readonly ProtocolName[] = ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai']

type Result = { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: { readonly code?: string; readonly message: string } }

function ok(value: unknown): Result {
  return { ok: true, value }
}

function fail(message: string, code?: string): Result {
  return { ok: false, error: { message, ...code === undefined ? {} : { code } } }
}

function hostDraft(id: string, overrides: Partial<ProviderDraft> = {}): ProviderDraft {
  return {
    routeId: id,
    displayName: id,
    api: 'openai-completions',
    baseURL: '',
    apiKeyEnv: '',
    apiKey: '',
    headersText: '',
    bodyText: '',
    modelMode: 'all',
    modelIds: [],
    ...overrides,
  }
}

/** Recording fake wire whose every remote result is injectable. */
class FakeWire {
  providerResults: Result[] = [ok([PROVIDER])]
  providerImpl: (() => Promise<Result>) | undefined
  metaResults: Result[] = [ok({ protocols: PROTOCOLS })]
  modelResults: Result[] = [ok([{ id: 'm1' }, { id: 'm2' }])]
  describeResults: Result[] = [ok({ namespaces: [{ ns: 'llm-pi-ai', value: { providers: {} } }] })]
  mutateResults: Result[] = [ok({})]
  defaultDraftResults: Result[] = []
  defaultDraftImpl: ((id: string) => Promise<Result>) | undefined
  commitResults: Result[] = [ok({
    settingsNamespace: 'llm-pi-ai', routeIds: ['deepseek'], credentialRefs: [], revision: 1,
  })]

  providersCalls = 0
  modelsCalls: string[] = []
  defaultDraftCalls: string[] = []
  commitCalls: Record<string, ProviderDraft>[] = []
  mutations: { readonly ns: string; readonly ops: readonly unknown[] }[] = []

  private next(queue: Result[]): Result {
    const shifted = queue.length > 1 ? queue.shift() : undefined
    const result = shifted ?? queue[0]
    if (result === undefined) throw new Error('the fake wire queue is empty')
    return result
  }

  wire(): unknown {
    return {
      modelsDev: {
        listCatalogProviders: async (): Promise<Result> => {
          this.providersCalls += 1
          if (this.providerImpl !== undefined) return await this.providerImpl()
          return this.next(this.providerResults)
        },
        listCatalogModels: async (id: string): Promise<Result> => {
          this.modelsCalls.push(id)
          return this.next(this.modelResults)
        },
        routeEditorMeta: async (): Promise<Result> => this.next(this.metaResults),
        defaultRouteDraft: async (id: string): Promise<Result> => {
          this.defaultDraftCalls.push(id)
          if (this.defaultDraftImpl !== undefined) return await this.defaultDraftImpl(id)
          const queued = this.defaultDraftResults.length > 0 ? this.next(this.defaultDraftResults) : undefined
          return queued ?? ok(hostDraft(id))
        },
        previewRouteBatch: async (): Promise<Result> => fail('preview is covered by the host tests'),
        commitRouteBatch: async (drafts: Record<string, ProviderDraft>): Promise<Result> => {
          this.commitCalls.push(JSON.parse(JSON.stringify(drafts)) as Record<string, ProviderDraft>)
          return this.next(this.commitResults)
        },
      },
      settings: {
        describe: async (): Promise<Result> => this.next(this.describeResults),
        mutate: async (ns: string, ops: readonly unknown[]): Promise<Result> => {
          this.mutations.push({ ns, ops })
          return this.next(this.mutateResults)
        },
      },
    }
  }
}

let errorSpy: { mockRestore(): void } = { mockRestore: () => {} }

beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  errorSpy.mockRestore()
  vi.useRealTimers()
})

function storeOf(fake: FakeWire): ModelsDevStore {
  return new ModelsDevStore(fake.wire() as never, { pollIntervalMs: 5 })
}

describe('catalog loading', () => {
  it('loads providers and host protocols into ready state and keeps state on a background error', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    await store.load()
    expect(store.store.getSnapshot()).toMatchObject({
      status: 'ready', providers: [PROVIDER], protocols: PROTOCOLS, error: null,
    })

    fake.providerResults = [fail('upstream down')]
    await store.load(true)
    expect(store.store.getSnapshot()).toMatchObject({ status: 'ready', providers: [PROVIDER], protocols: PROTOCOLS })
    await store.load()
    expect(store.store.getSnapshot()).toMatchObject({ status: 'error', error: 'upstream down' })
  })

  it('reports editor metadata failure instead of keeping a local protocol list', async () => {
    const fake = new FakeWire()
    fake.metaResults = [fail('metadata unavailable')]
    const store = storeOf(fake)
    await store.load()
    expect(store.store.getSnapshot()).toMatchObject({ status: 'error', error: 'metadata unavailable', protocols: [] })
  })

  it('enters the error state on a rejected explicit load and logs a rejected background refresh', async () => {
    const thrown = new FakeWire()
    thrown.providerImpl = async () => {
      throw new Error('assembly fault')
    }
    const store = storeOf(thrown)
    await store.load()
    expect(store.store.getSnapshot()).toMatchObject({ status: 'error', error: 'assembly fault' })

    const nonError = new FakeWire()
    nonError.providerImpl = async () => {
      throw 'plain fault'
    }
    const stringStore = storeOf(nonError)
    await stringStore.load()
    expect(stringStore.store.getSnapshot()).toMatchObject({ status: 'error', error: 'plain fault' })

    const background = new FakeWire()
    let calls = 0
    background.providerImpl = async () => {
      calls += 1
      if (calls > 1) throw new Error('background fault')
      return ok([PROVIDER])
    }
    const backgroundStore = storeOf(background)
    await backgroundStore.load()
    await backgroundStore.load(true)
    expect(backgroundStore.store.getSnapshot()).toMatchObject({ status: 'ready', providers: [PROVIDER] })
  })

  it('polls the catalog on its interval and stops on request or disposal', async () => {
    vi.useFakeTimers()
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.startCatalogPolling()
    store.startCatalogPolling()
    await vi.advanceTimersByTimeAsync(30)
    expect(fake.providersCalls).toBeGreaterThanOrEqual(2)
    store.stopCatalogPolling()
    const calls = fake.providersCalls
    await vi.advanceTimersByTimeAsync(50)
    expect(fake.providersCalls).toBe(calls)
    store.dispose()
    expect(store.store.getSnapshot().status).not.toBe('loading')
  })

  it('fetches the default draft from the host and ignores a stale toggle response', async () => {
    const fake = new FakeWire()
    const deferred = Promise.withResolvers<Result>()
    fake.defaultDraftImpl = async () => await deferred.promise
    const store = storeOf(fake)
    const pending = store.toggleProvider(PROVIDER, true)
    await store.toggleProvider(PROVIDER, false)
    deferred.resolve(ok(hostDraft('deepseek')))
    await pending
    expect(store.store.getSnapshot().drafts['deepseek']).toBeUndefined()
    expect(fake.defaultDraftCalls).toEqual(['deepseek'])

    fake.defaultDraftImpl = undefined
    await store.toggleProvider(PROVIDER, true)
    expect(store.store.getSnapshot().drafts['deepseek']).toEqual(hostDraft('deepseek'))
    store.updateDraft('deepseek', { displayName: 'Renamed' })
    expect(store.store.getSnapshot().drafts['deepseek']?.displayName).toBe('Renamed')
    store.updateDraft('missing-provider', { displayName: 'ignored' })
    expect(store.store.getSnapshot().drafts['missing-provider']).toBeUndefined()
    await store.toggleProvider(PROVIDER, false)
    expect(store.store.getSnapshot().drafts['deepseek']).toBeUndefined()
  })

  it('surfaces a default draft failure and logs a rejected call', async () => {
    const fake = new FakeWire()
    fake.defaultDraftImpl = async () => fail('unknown catalog provider')
    const store = storeOf(fake)
    await store.load()
    await store.toggleProvider(PROVIDER, true)
    expect(store.store.getSnapshot().drafts['deepseek']).toBeUndefined()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'message', message: 'unknown catalog provider' })

    fake.defaultDraftImpl = async () => { throw new Error('assembly fault') }
    await store.toggleProvider(PROVIDER, true)
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'message', message: 'assembly fault' })
  })

  it('fetches models once, treats a failure as empty, and selects all for a subset draft', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    await store.toggleProvider(PROVIDER, true)
    store.setModelMode('deepseek', 'subset')
    await store.ensureModels('deepseek')
    expect(fake.modelsCalls).toEqual(['deepseek'])
    expect(store.store.getSnapshot().drafts['deepseek']?.modelIds).toEqual(['m1', 'm2'])

    await store.ensureModels('deepseek')
    expect(fake.modelsCalls).toEqual(['deepseek'])

    fake.modelResults = [fail('no catalog')]
    await store.toggleProvider({ id: 'other', modelCount: 0 }, true)
    await store.ensureModels('other')
    expect(store.store.getSnapshot().models['other']).toEqual([])

    store.toggleModel('deepseek', 'm2', false)
    expect(store.store.getSnapshot().drafts['deepseek']?.modelIds).toEqual(['m1'])
    store.toggleModel('deepseek', 'm1', true)
    expect(store.store.getSnapshot().drafts['deepseek']?.modelIds).toEqual(['m1', 'm1'])
    store.toggleModel('missing-provider', 'm1', true)
    store.setModelMode('missing-provider', 'all')

    store.setModelMode('deepseek', 'all')
    expect(store.store.getSnapshot().drafts['deepseek']?.modelIds).toEqual([])
  })

  it('releases a pending timer wait when disposed before the interval elapses', async () => {
    vi.useFakeTimers()
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.startCatalogPolling()
    await vi.advanceTimersByTimeAsync(0)
    store.dispose()
    await vi.advanceTimersByTimeAsync(10)
    expect(fake.providersCalls).toBe(0)
    store.startCatalogPolling()
    store.stopCatalogPolling()
    await vi.advanceTimersByTimeAsync(10)
    expect(fake.providersCalls).toBe(0)
  })
})

describe('my routes area', () => {
  it('loads the llm-pi-ai provider table and tolerates a failed or missing view', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    fake.describeResults = [ok({ namespaces: [{ ns: 'llm-pi-ai', value: { providers: { r1: { api: 'openai-completions' } } } }] })]
    await store.loadMyRoutes()
    expect(store.store.getSnapshot().myRoutes.routes).toEqual({ r1: { api: 'openai-completions' } })

    fake.describeResults = [ok({ namespaces: [{ ns: 'other', value: {} }] })]
    await store.loadMyRoutes()
    expect(store.store.getSnapshot().myRoutes.routes).toEqual({})

    fake.describeResults = [fail('settings unavailable')]
    await store.loadMyRoutes()
    expect(store.store.getSnapshot().myRoutes.routes).toEqual({})
  })

  it('edits, patches, cancels, and saves a route while carrying non-edit fields', async () => {
    const fake = new FakeWire()
    fake.describeResults = [ok({
      namespaces: [{
        ns: 'llm-pi-ai',
        value: {
          providers: {
            r1: {
              api: 'openai-completions',
              displayName: 'Old',
              baseURL: 'https://old.example/v1',
              apiKeyEnv: 'OLD_KEY',
              catalog: 'models-dev:deepseek',
              models: [{ id: 'm1' }],
              retryPolicy: { maxAttempts: 1 },
              requestImagePixelBudget: 4194304,
            },
          },
        },
      }],
    })]
    const bridge = new ModelsDevStore(fake.wire() as never, { pollIntervalMs: 5 })
    bridge.store.update((state) => {
      state.protocols = PROTOCOLS
    })
    await bridge.loadMyRoutes()

    bridge.startEditRoute('missing')
    expect(bridge.store.getSnapshot().myRoutes.editing).toBeUndefined()
    bridge.patchEditDraft({ displayName: 'ignored' })
    expect(bridge.store.getSnapshot().myRoutes.editing).toBeUndefined()

    bridge.startEditRoute('r1')
    expect(bridge.store.getSnapshot().myRoutes.editing?.routeId).toBe('r1')
    bridge.patchEditDraft({ displayName: 'Renamed', defaultMaxTokensText: '64' })
    expect(bridge.store.getSnapshot().myRoutes.editing?.draft.displayName).toBe('Renamed')

    bridge.patchEditDraft({ headersText: '[]' })
    await bridge.saveEditRoute()
    expect(bridge.store.getSnapshot().myRoutes.failure).toBe('headers')
    expect(fake.mutations).toEqual([])

    bridge.patchEditDraft({ headersText: '', apiKeyEnv: 'NEW_KEY' })
    await bridge.saveEditRoute()
    expect(bridge.store.getSnapshot().myRoutes.editing).toBeUndefined()
    expect(fake.mutations).toHaveLength(1)
    expect(fake.mutations[0]?.ns).toBe('llm-pi-ai')
    const ops = fake.mutations[0]?.ops as { path: string[]; value: Record<string, unknown> }[]
    expect(ops[0]?.path).toEqual(['providers', 'r1'])
    expect(ops[0]?.value).toEqual({
      api: 'openai-completions',
      displayName: 'Renamed',
      baseURL: 'https://old.example/v1',
      apiKeyEnv: 'NEW_KEY',
      defaultMaxTokens: 64,
      catalog: 'models-dev:deepseek',
      models: [{ id: 'm1' }],
      retryPolicy: { maxAttempts: 1 },
      requestImagePixelBudget: 4194304,
    })

    bridge.startEditRoute('r1')
    bridge.cancelEditRoute()
    expect(bridge.store.getSnapshot().myRoutes.editing).toBeUndefined()
    const count = fake.mutations.length
    await bridge.saveEditRoute()
    expect(fake.mutations).toHaveLength(count)
  })

  it('records a mutation failure on save and delete', async () => {
    const fake = new FakeWire()
    fake.describeResults = [ok({ namespaces: [{ ns: 'llm-pi-ai', value: { providers: { r1: { api: 'google-generative-ai' } } } }] })]
    const store = storeOf(fake)
    await store.loadMyRoutes()
    store.startEditRoute('r1')
    fake.mutateResults = [fail('save refused')]
    await store.saveEditRoute()
    expect(store.store.getSnapshot().myRoutes.failure).toBe('save refused')
    expect(store.store.getSnapshot().myRoutes.editing).toBeDefined()

    fake.mutateResults = [fail('delete refused')]
    await store.deleteRoute('r1')
    expect(store.store.getSnapshot().myRoutes.failure).toBe('delete refused')
    expect(fake.mutations.at(-1)?.ns).toBe('llm-pi-ai')
    fake.mutateResults = [ok({})]
    await store.deleteRoute('r1')
    expect(store.store.getSnapshot().myRoutes.failure).toBeNull()
  })

  it('saves an edit whose route was removed from the table as a fresh provider entry', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.store.update((state) => {
      state.myRoutes.editing = {
        routeId: 'gone',
        draft: {
          displayName: 'Gone',
          api: 'openai-completions',
          baseURL: '',
          apiKeyEnv: '',
          headersText: '',
          bodyText: '',
          defaultMaxTokensText: '',
        },
      }
    })
    await store.saveEditRoute()
    expect(fake.mutations).toHaveLength(1)
    const ops = fake.mutations[0]?.ops as { value: Record<string, unknown> }[]
    expect(ops[0]?.value).toEqual({ api: 'openai-completions', displayName: 'Gone' })
  })
})

describe('submit through the host route service', () => {
  it('does nothing while already submitting or with no drafts', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    await store.submit()
    expect(fake.commitCalls).toEqual([])
    store.store.update((state) => {
      state.submitting = true
    })
    await store.toggleProvider(PROVIDER, true)
    await store.submit()
    expect(fake.commitCalls).toEqual([])
  })

  it('forwards drafts to the host without local validation or direct settings/credentials writes', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    await store.toggleProvider(PROVIDER, true)
    store.updateDraft('deepseek', { api: '', headersText: '{bad' })
    fake.commitResults = [fail('route batch is invalid: deepseek.api: protocol required; deepseek.headers: invalid JSON', 'modelsDev/route-invalid')]
    await store.submit()
    expect(fake.commitCalls).toHaveLength(1)
    expect(fake.commitCalls[0]?.['deepseek']).toMatchObject({ api: '', headersText: '{bad' })
    expect(fake.mutations).toEqual([])
    expect('credentials' in (fake.wire() as object)).toBe(false)
    expect(store.store.getSnapshot().submitError).toEqual({
      kind: 'message', message: 'route batch is invalid: deepseek.api: protocol required; deepseek.headers: invalid JSON',
    })
    expect(store.store.getSnapshot().submitting).toBe(false)
    expect(store.store.getSnapshot().drafts['deepseek']).toBeDefined()
  })

  it('maps host conflict and general commit failures', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    await store.toggleProvider(PROVIDER, true)
    fake.commitResults = [fail('revision changed', 'modelsDev/route-conflict')]
    await store.submit()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'conflict' })
    fake.commitResults = [fail('settings rejected', 'settings/conflict')]
    await store.submit()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'conflict' })
    fake.commitResults = [fail('write refused', 'modelsDev/commit-failed')]
    await store.submit()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'message', message: 'write refused' })
    expect(fake.mutations).toEqual([])
  })

  it('forwards the one-time key in the host call, records the host receipt, and clears submitted drafts', async () => {
    const fake = new FakeWire()
    fake.describeResults = [ok({ namespaces: [{ ns: 'llm-pi-ai', value: { providers: {} } }] })]
    const store = storeOf(fake)
    await store.toggleProvider(PROVIDER, true)
    await store.toggleProvider({ id: 'other', modelCount: 1 }, true)
    store.updateDraft('deepseek', {
      routeId: 'my-deepseek',
      apiKeyEnv: 'DEEPSEEK_KEY',
      apiKey: 'secret-value',
    })
    fake.commitResults = [ok({
      settingsNamespace: 'llm-pi-ai',
      routeIds: ['my-deepseek', 'other'],
      credentialRefs: ['DEEPSEEK_KEY'],
      revision: 3,
    })]
    await store.submit()
    expect(fake.commitCalls).toHaveLength(1)
    expect(fake.commitCalls[0]?.['deepseek']).toMatchObject({
      routeId: 'my-deepseek', apiKeyEnv: 'DEEPSEEK_KEY', apiKey: 'secret-value',
    })
    expect(fake.mutations).toEqual([])
    expect(store.store.getSnapshot()).toMatchObject({
      submitting: false,
      addedRoutes: ['my-deepseek', 'other'],
      drafts: {},
      submitError: null,
    })
  })

  it('reports a host failure and keeps the drafts', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    await store.toggleProvider(PROVIDER, true)
    store.updateDraft('deepseek', { apiKeyEnv: 'DEEPSEEK_KEY', apiKey: 'secret-value' })
    fake.commitResults = [fail('credential store refused', 'modelsDev/credential-failed')]
    await store.submit()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'message', message: 'credential store refused' })
    expect(store.store.getSnapshot().drafts['deepseek']).toBeDefined()

    fake.commitResults = [fail('route exists', 'modelsDev/route-invalid')]
    await store.submit()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'message', message: 'route exists' })
  })

  it('catches a rejected host call and resets the submitting state', async () => {
    const fake = new FakeWire()
    const wire = fake.wire() as { modelsDev: { commitRouteBatch: () => Promise<Result> } }
    wire.modelsDev.commitRouteBatch = async () => { throw new Error('assembly fault') }
    const store = new ModelsDevStore(wire as never, { pollIntervalMs: 5 })
    await store.toggleProvider(PROVIDER, true)
    await store.submit()
    expect(store.store.getSnapshot()).toMatchObject({
      submitting: false, submitError: { kind: 'message', message: 'assembly fault' },
    })
  })
})
