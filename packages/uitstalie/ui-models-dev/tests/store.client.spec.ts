/**
 * The models.dev page store: catalog loading and polling, draft editing, the
 * OAuth polling bridge, the "my routes" management area, and the submit write
 * with its validation, conflict, credential, and receipt branches.
 *
 * The wire is a recording fake: every result kind is injectable, so the
 * store's own state transitions and guards are asserted without a host.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ModelsDevStore } from '@deepseek-ai/dsh-client-ui-models-dev/src/client/store.ts'

const PROVIDER = { id: 'deepseek', modelCount: 2, name: 'DeepSeek', npm: '@ai-sdk/openai-compatible' }

/** One RemoteResult body. */
type Result = { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: { readonly code?: string; readonly message: string } }

/**
 * @param value - success value.
 * @returns an ok result.
 */
function ok(value: unknown): Result {
  return { ok: true, value }
}

/**
 * @param message - failure message.
 * @param code - optional failure code.
 * @returns a failed result.
 */
function fail(message: string, code?: string): Result {
  return { ok: false, error: { message, ...code === undefined ? {} : { code } } }
}

/** Recording fake wire whose every result is injectable. */
class FakeWire {
  providerResults: Result[] = [ok([PROVIDER])]
  /** Replaces the catalog provider call when set. */
  providerImpl: (() => Promise<Result>) | undefined
  modelResults: Result[] = [ok([{ id: 'm1' }, { id: 'm2' }])]
  describeResults: Result[] = [ok({ namespaces: [{ ns: 'llm-plus', value: { routes: {} } }] })]
  mutateResults: Result[] = [ok({})]
  credentialResults: Result[] = [ok({})]
  oauthRouteResults: Result[] = [ok([])]
  /** Replaces the OAuth route list call when set. */
  oauthRouteImpl: (() => Promise<Result>) | undefined
  beginResults: Result[] = [ok({ attemptId: 'attempt-1' })]
  attemptResults: Result[] = [ok({ id: 'attempt-1', status: 'completed' })]
  answerResults: Result[] = [ok({})]

  providersCalls = 0
  modelsCalls: string[] = []
  mutations: { readonly ns: string; readonly ops: readonly unknown[] }[] = []
  secrets: { readonly ref: string; readonly key: string }[] = []
  cancels: string[] = []
  answers: unknown[] = []
  describedAttempts = 0

  /**
   * Shift the next queued result, or repeat the last one.
   * @param queue - result queue.
   * @returns the next result.
   */
  private next(queue: Result[]): Result {
    const shifted = queue.length > 1 ? queue.shift() : undefined
    const result = shifted ?? queue[0]
    if (result === undefined) throw new Error('the fake wire queue is empty')
    return result
  }

  /** Expose the fake as the store's narrowed wire. */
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
      },
      settings: {
        describe: async (): Promise<Result> => this.next(this.describeResults),
        mutate: async (ns: string, ops: readonly unknown[]): Promise<Result> => {
          this.mutations.push({ ns, ops })
          return this.next(this.mutateResults)
        },
      },
      credentials: {
        set: async (ref: string, key: string): Promise<Result> => {
          this.secrets.push({ ref, key })
          return this.next(this.credentialResults)
        },
      },
      llmPlusAuth: {
        listOAuthRoutes: async (): Promise<Result> => {
          if (this.oauthRouteImpl !== undefined) return await this.oauthRouteImpl()
          return this.next(this.oauthRouteResults)
        },
        beginFlow: async (): Promise<Result> => this.next(this.beginResults),
        describeAttempt: async (): Promise<Result> => {
          this.describedAttempts += 1
          return this.next(this.attemptResults)
        },
        submitPromptAnswer: async (attemptId: string, promptId: string, value: string): Promise<Result> => {
          this.answers.push({ attemptId, promptId, value })
          return this.next(this.answerResults)
        },
        cancelAttempt: async (attemptId: string): Promise<void> => {
          this.cancels.push(attemptId)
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

/**
 * Build one store with the given wire and fast pacing.
 * @param fake - recording fake wire.
 * @returns the store under test.
 */
function storeOf(fake: FakeWire): ModelsDevStore {
  return new ModelsDevStore(fake.wire() as never, { pollIntervalMs: 5, promptPollDelayMs: 5 })
}

describe('catalog loading', () => {
  it('loads providers into ready state and keeps state on a background error', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    await store.load()
    expect(store.store.getSnapshot()).toMatchObject({ status: 'ready', providers: [PROVIDER], error: null })

    fake.providerResults = [fail('upstream down')]
    await store.load(true)
    expect(store.store.getSnapshot()).toMatchObject({ status: 'ready', providers: [PROVIDER] })
    await store.load()
    expect(store.store.getSnapshot()).toMatchObject({ status: 'error', error: 'upstream down' })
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

    // A rejected background refresh logs and keeps the ready state.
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

  it('updates the filter and toggles provider drafts', () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.setFilter('deep')
    expect(store.store.getSnapshot().filter).toBe('deep')

    store.toggleProvider(PROVIDER, true)
    expect(store.store.getSnapshot().drafts['deepseek']).toBeDefined()
    store.updateDraft('deepseek', { displayName: 'Renamed' })
    expect(store.store.getSnapshot().drafts['deepseek']?.displayName).toBe('Renamed')
    store.updateDraft('missing-provider', { displayName: 'ignored' })
    expect(store.store.getSnapshot().drafts['missing-provider']).toBeUndefined()
    store.toggleProvider(PROVIDER, false)
    expect(store.store.getSnapshot().drafts['deepseek']).toBeUndefined()
  })

  it('fetches models once, treats a failure as empty, and selects all for a subset draft', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.toggleProvider(PROVIDER, true)
    store.setModelMode('deepseek', 'subset')
    await store.ensureModels('deepseek')
    expect(fake.modelsCalls).toEqual(['deepseek'])
    expect(store.store.getSnapshot().drafts['deepseek']?.modelIds).toEqual(['m1', 'm2'])

    await store.ensureModels('deepseek')
    expect(fake.modelsCalls).toEqual(['deepseek'])

    fake.modelResults = [fail('no catalog')]
    store.toggleProvider({ id: 'other', modelCount: 0 }, true)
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
})

describe('OAuth sign-in bridge', () => {
  it('loads OAuth routes for success, failure, and rejection', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    fake.oauthRouteResults = [ok([{ routeId: 'r1' }])]
    await store.loadOAuthRoutes()
    expect(store.store.getSnapshot().oauth).toMatchObject({ status: 'ready', routes: [{ routeId: 'r1' }] })

    fake.oauthRouteResults = [fail('routes unavailable')]
    await store.loadOAuthRoutes()
    expect(store.store.getSnapshot().oauth.status).toBe('ready')

    const rejecting = new FakeWire()
    rejecting.oauthRouteImpl = async () => {
      throw new Error('rejected')
    }
    const rejectStore = storeOf(rejecting)
    await rejectStore.loadOAuthRoutes()
    expect(rejectStore.store.getSnapshot().oauth.status).toBe('error')
  })

  it('polls a sign-in attempt until it completes, then refreshes the route list', async () => {
    const fake = new FakeWire()
    fake.attemptResults = [ok({ id: 'attempt-1', status: 'running' }), ok({ id: 'attempt-1', status: 'completed' })]
    const store = storeOf(fake)
    await store.beginLogin('route-1')
    expect(fake.describedAttempts).toBe(2)
    expect(store.store.getSnapshot().oauth.attempts['route-1']).toEqual({ id: 'attempt-1', status: 'completed' })
    expect(fake.mutations).toEqual([])
  })

  it('ends a login when beginFlow fails and retries a failed attempt description', async () => {
    const failing = new FakeWire()
    failing.beginResults = [fail('no flow')]
    const startStore = storeOf(failing)
    await startStore.beginLogin('route-1')
    expect(failing.describedAttempts).toBe(0)

    const retry = new FakeWire()
    retry.attemptResults = [fail('not found yet'), ok({ id: 'attempt-1', status: 'completed' })]
    const retryStore = storeOf(retry)
    await retryStore.beginLogin('route-1')
    expect(retry.describedAttempts).toBe(2)
  })

  it('stops polling when disposed while an attempt is still running', async () => {
    vi.useFakeTimers()
    const fake = new FakeWire()
    fake.attemptResults = [ok({ id: 'attempt-1', status: 'running' })]
    const store = new ModelsDevStore(fake.wire() as never, { pollIntervalMs: 5, promptPollDelayMs: 50 })
    const pending = store.beginLogin('route-1')
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.describedAttempts).toBe(1)
    store.dispose()
    await pending
    await vi.advanceTimersByTimeAsync(100)
    expect(fake.describedAttempts).toBe(1)
  })

  it('answers a prompt and clears its draft only when accepted', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.setAnswerDraft('prompt-1', 'the code')
    store.store.update((state) => {
      state.oauth.attempts['route-1'] = { id: 'attempt-1', status: 'running' } as never
    })
    await store.answerPrompt('route-1', 'prompt-1')
    expect(fake.answers).toEqual([{ attemptId: 'attempt-1', promptId: 'prompt-1', value: 'the code' }])
    expect(store.store.getSnapshot().oauth.answerDrafts).toEqual({})

    fake.answerResults = [fail('expired')]
    store.setAnswerDraft('prompt-2', 'again')
    await store.answerPrompt('missing-route', 'prompt-2')
    expect(fake.answers[1]).toEqual({ attemptId: '', promptId: 'prompt-2', value: 'again' })
    expect(store.store.getSnapshot().oauth.answerDrafts['prompt-2']).toBe('again')

    // An answer with no draft text submits the empty string.
    await store.answerPrompt('missing-route', 'prompt-3')
    expect(fake.answers[2]).toEqual({ attemptId: '', promptId: 'prompt-3', value: '' })
  })

  it('cancels the stored attempt and ignores a route with none', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    await store.cancelLogin('route-1')
    expect(fake.cancels).toEqual([])
    store.store.update((state) => {
      state.oauth.attempts['route-1'] = { id: 'attempt-1', status: 'running' } as never
    })
    await store.cancelLogin('route-1')
    expect(fake.cancels).toEqual(['attempt-1'])
  })
})

describe('my routes area', () => {
  it('loads the llm-plus route table and tolerates a failed or missing view', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    fake.describeResults = [ok({ namespaces: [{ ns: 'llm-plus', value: { routes: { r1: { protocol: 'gemini' } } } }] })]
    await store.loadMyRoutes()
    expect(store.store.getSnapshot().myRoutes.routes).toEqual({ r1: { protocol: 'gemini' } })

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
        ns: 'llm-plus',
        value: {
          routes: {
            r1: {
              protocol: 'openai-completions',
              displayName: 'Old',
              modelsDevProvider: 'deepseek',
              models: [{ id: 'm1' }],
              retryPolicy: { maxAttempts: 1 },
              requestImagePolicy: { mode: 'allow' },
            },
          },
        },
      }],
    })]
    const bridge = new ModelsDevStore(fake.wire() as never, { pollIntervalMs: 5, promptPollDelayMs: 5 })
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

    bridge.patchEditDraft({ headersText: '' })
    await bridge.saveEditRoute()
    expect(bridge.store.getSnapshot().myRoutes.editing).toBeUndefined()
    expect(fake.mutations).toHaveLength(1)
    const ops = fake.mutations[0]?.ops as { value: Record<string, unknown> }[]
    expect(ops[0]?.value).toMatchObject({
      protocol: 'openai-completions',
      displayName: 'Renamed',
      defaultMaxTokens: 64,
      modelsDevProvider: 'deepseek',
      models: [{ id: 'm1' }],
      retryPolicy: { maxAttempts: 1 },
      requestImagePolicy: { mode: 'allow' },
    })

    bridge.startEditRoute('r1')
    bridge.cancelEditRoute()
    expect(bridge.store.getSnapshot().myRoutes.editing).toBeUndefined()
    await bridge.saveEditRoute()
    expect(fake.mutations).toHaveLength(1)
  })

  it('records a mutation failure on save and delete', async () => {
    const fake = new FakeWire()
    fake.describeResults = [ok({ namespaces: [{ ns: 'llm-plus', value: { routes: { r1: { protocol: 'gemini' } } } }] })]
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
    fake.mutateResults = [ok({})]
    await store.deleteRoute('r1')
    expect(store.store.getSnapshot().myRoutes.failure).toBeNull()
  })
})

describe('submit', () => {
  it('does nothing while already submitting or with no drafts', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    await store.submit()
    expect(fake.mutations).toEqual([])
    store.store.update((state) => {
      state.submitting = true
    })
    store.toggleProvider(PROVIDER, true)
    await store.submit()
    expect(fake.mutations).toEqual([])
  })

  it('blocks the write on the first invalid draft', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.toggleProvider(PROVIDER, true)
    store.updateDraft('deepseek', { protocol: '' })
    await store.submit()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'protocol', provider: 'deepseek' })
    expect(store.store.getSnapshot().submitting).toBe(false)

    store.updateDraft('deepseek', { protocol: 'openai-completions', headersText: '{bad' })
    await store.submit()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'invalidJson', field: 'headers', provider: 'deepseek' })

    store.updateDraft('deepseek', { headersText: '{}', bodyText: '[]' })
    await store.submit()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'invalidJson', field: 'body', provider: 'deepseek' })
    expect(fake.mutations).toEqual([])
  })

  it('maps a conflict and a general mutation failure', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.toggleProvider(PROVIDER, true)
    fake.mutateResults = [fail('conflict on write', 'settings/conflict')]
    await store.submit()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'conflict' })
    fake.mutateResults = [fail('write refused')]
    await store.submit()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'message', message: 'write refused' })
  })

  it('writes the route, stores the secret, and records the receipt', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.toggleProvider(PROVIDER, true)
    store.updateDraft('deepseek', {
      routeId: 'my-deepseek',
      apiKeyRef: 'DEEPSEEK_KEY',
      apiKey: 'secret-value',
    })
    store.toggleProvider({ id: 'other', modelCount: 1 }, true)
    store.updateDraft('other', { protocol: 'openai-completions' })
    await store.submit()
    expect(fake.secrets).toEqual([{ ref: 'DEEPSEEK_KEY', key: 'secret-value' }])
    const ops = fake.mutations[0]?.ops as { path: string[]; value: Record<string, unknown> }[]
    expect(ops[0]?.path).toEqual(['routes', 'my-deepseek'])
    expect(ops[0]?.value).toMatchObject({ modelsDevProvider: 'deepseek' })
    expect(store.store.getSnapshot()).toMatchObject({
      submitting: false,
      addedRoutes: ['my-deepseek', 'other'],
      drafts: {},
      submitError: null,
    })
  })

  it('reports a failed secret write and keeps the drafts', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.toggleProvider(PROVIDER, true)
    store.updateDraft('deepseek', { apiKeyRef: 'DEEPSEEK_KEY', apiKey: 'secret-value' })
    fake.credentialResults = [fail('credential store refused')]
    await store.submit()
    expect(store.store.getSnapshot().submitError).toEqual({ kind: 'message', message: 'credential store refused' })
    expect(store.store.getSnapshot().drafts['deepseek']).toBeDefined()
  })

  it('skips the secret write when either half is empty', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.toggleProvider(PROVIDER, true)
    store.updateDraft('deepseek', { apiKeyRef: 'DEEPSEEK_KEY', apiKey: '' })
    await store.submit()
    expect(fake.secrets).toEqual([])
    expect(store.store.getSnapshot().addedRoutes).toEqual(['deepseek'])
  })

  it('materializes checked models for a subset draft and tolerates a loading model list', async () => {
    const fake = new FakeWire()
    const store = storeOf(fake)
    store.toggleProvider(PROVIDER, true)
    store.setModelMode('deepseek', 'subset')
    await store.ensureModels('deepseek')
    await store.submit()
    const ops = fake.mutations[0]?.ops as { value: Record<string, unknown> }[]
    expect(ops[0]?.value).toMatchObject({ models: [{ id: 'm1' }, { id: 'm2' }] })

    store.toggleProvider(PROVIDER, true)
    store.store.update((state) => {
      state.models['deepseek'] = 'loading'
    })
    await store.submit()
    const loadingOps = fake.mutations[1]?.ops as { value: Record<string, unknown> }[]
    expect(loadingOps[0]?.value).not.toHaveProperty('models')
  })
})
