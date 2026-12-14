/**
 * The package entries and copy dictionary: the browser half mounts its two
 * Remotes, registers the bilingual dictionaries, builds the page controller
 * from the mounted services, and exposes the section contribution; the copy
 * tables stay key-balanced and interpolate `{name}` placeholders.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply as hostApply } from '../src/index.ts'
import { Config, apply, inject } from '../src/client/index.ts'
import type { ModelsDevSectionInjected } from '../src/client/ModelsDevSection.tsx'
import { ModelsDevSection } from '../src/client/ModelsDevSection.tsx'
import { ModelsDevStore } from '../src/client/store.ts'
import { de, en, es, fill, fr, ja, pt, ru, zh } from '../src/client/locales.ts'

afterEach(() => { vi.restoreAllMocks() })

/** The contribution captured from the fake slot registry. */
interface CapturedContribution {
  spec: {
    name: string
    id: string
    order: number
    label: () => string
    inject: () => ModelsDevSectionInjected
  }
  component: typeof ModelsDevSection
}

/** A fake service map keyed by Cordis service name. */
interface FakeServices {
  'remote.modelsDev'?: object
  'remote.llmPlusAuth'?: object
}

/** The fake browser context handed to apply, plus the recorded wiring. */
function fixture(options: { services?: FakeServices; runInject?: boolean } = {}) {
  const services: FakeServices = options.services ?? {}
  const mountDisposers: (() => Promise<void>)[] = []
  const effects: { label: string | undefined; result: unknown }[] = []
  const registered: { value: CapturedContribution | undefined } = { value: undefined }
  const register = vi.fn((spec: CapturedContribution['spec'], component: typeof ModelsDevSection) => {
    registered.value = { spec, component }
    return (): void => {}
  })
  const injectSlot = vi.fn((_name: string, setup: () => unknown) => setup())
  const scoped = {
    remote: {
      modelsDev: { listCatalogProviders: vi.fn(async () => ({ ok: true, value: [] })), listCatalogModels: vi.fn() },
      settings: { mutate: vi.fn(), describe: vi.fn() },
      credentials: { set: vi.fn() },
      llmPlusAuth: {
        listOAuthRoutes: vi.fn(),
        beginFlow: vi.fn(),
        describeAttempt: vi.fn(),
        submitPromptAnswer: vi.fn(),
        cancelAttempt: vi.fn(),
      },
    },
    slots: { inject: injectSlot, register },
  }
  const localeRegister = vi.fn(() => (): void => {})
  const localeBind = vi.fn((ns: string) => (key: string): string => `t:${ns}:${key}`)
  const mount = vi.fn(async (_contribution: unknown) => {
    const disposer = vi.fn(async (): Promise<void> => {})
    mountDisposers.push(disposer)
    return disposer
  })
  const ctx = {
    get: (name: keyof FakeServices): object | undefined => services[name],
    remote: { $mount: mount },
    effect: (callback: () => unknown, label?: string): unknown => {
      const result = callback()
      effects.push({ label, result })
      return result
    },
    locale: { register: localeRegister, bind: localeBind },
    inject: (deps: readonly string[], callback: (scope: typeof scoped) => void): void => {
      injectDeps = deps
      if (options.runInject !== false) callback(scoped)
    },
  }
  let injectDeps: readonly string[] = []
  return {
    ctx,
    mount,
    mountDisposers,
    effects,
    registered,
    register,
    injectSlot,
    scoped,
    localeRegister,
    localeBind,
    deps: () => injectDeps,
  }
}

/** The cleanup function captured from the remotes-and-polling effect. */
function cleanupOf(effects: { label: string | undefined; result: unknown }[]): () => Promise<void> {
  const entry = effects.find(effect => effect.label === 'ui-models-dev: remotes and polling')
  return entry?.result as () => Promise<void>
}

/** Prototype spies for every store method the page entry calls or delegates. */
function storeSpies() {
  return {
    dispose: vi.spyOn(ModelsDevStore.prototype, 'dispose').mockImplementation(() => {}),
    load: vi.spyOn(ModelsDevStore.prototype, 'load').mockResolvedValue(undefined),
    loadOAuthRoutes: vi.spyOn(ModelsDevStore.prototype, 'loadOAuthRoutes').mockResolvedValue(undefined),
    loadMyRoutes: vi.spyOn(ModelsDevStore.prototype, 'loadMyRoutes').mockResolvedValue(undefined),
    beginLogin: vi.spyOn(ModelsDevStore.prototype, 'beginLogin').mockResolvedValue(undefined),
    cancelLogin: vi.spyOn(ModelsDevStore.prototype, 'cancelLogin').mockResolvedValue(undefined),
    answerPrompt: vi.spyOn(ModelsDevStore.prototype, 'answerPrompt').mockResolvedValue(undefined),
    saveEditRoute: vi.spyOn(ModelsDevStore.prototype, 'saveEditRoute').mockResolvedValue(undefined),
    deleteRoute: vi.spyOn(ModelsDevStore.prototype, 'deleteRoute').mockResolvedValue(undefined),
    submit: vi.spyOn(ModelsDevStore.prototype, 'submit').mockResolvedValue(undefined),
    setAnswerDraft: vi.spyOn(ModelsDevStore.prototype, 'setAnswerDraft').mockImplementation(() => {}),
    startEditRoute: vi.spyOn(ModelsDevStore.prototype, 'startEditRoute').mockImplementation(() => {}),
    patchEditDraft: vi.spyOn(ModelsDevStore.prototype, 'patchEditDraft').mockImplementation(() => {}),
    cancelEditRoute: vi.spyOn(ModelsDevStore.prototype, 'cancelEditRoute').mockImplementation(() => {}),
    setFilter: vi.spyOn(ModelsDevStore.prototype, 'setFilter').mockImplementation(() => {}),
    toggleProvider: vi.spyOn(ModelsDevStore.prototype, 'toggleProvider').mockImplementation(() => {}),
    updateDraft: vi.spyOn(ModelsDevStore.prototype, 'updateDraft').mockImplementation(() => {}),
    setModelMode: vi.spyOn(ModelsDevStore.prototype, 'setModelMode').mockImplementation(() => {}),
    toggleModel: vi.spyOn(ModelsDevStore.prototype, 'toggleModel').mockImplementation(() => {}),
    startCatalogPolling: vi.spyOn(ModelsDevStore.prototype, 'startCatalogPolling').mockImplementation(() => {}),
  }
}

describe('locales', () => {
  it('keeps every language key-balanced with English and fills placeholders', () => {
    const englishKeys = Object.keys(en).sort()
    for (const dictionary of [zh, ja, es, fr, de, ru, pt]) {
      expect(Object.keys(dictionary).sort()).toEqual(englishKeys)
      for (const value of Object.values(dictionary)) expect(typeof value).toBe('string')
    }
    expect(fill(en.modelsCount, { count: '3' })).toBe('3 models')
    expect(fill('{a}-{b}-{a}', { a: 'x', b: 'y' })).toBe('x-y-x')
    expect(fill('plain', {})).toBe('plain')
  })
})

describe('host entry', () => {
  it('has no host-side behavior', () => {
    expect(() => { hostApply() }).not.toThrow()
  })
})

describe('client entry', () => {
  it('declares injections and default timing config', () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.settings', 'remote.credentials'])
    expect(Config({})).toEqual({ pollIntervalMs: 60_000, promptPollDelayMs: 800 })
    expect(Config({ pollIntervalMs: 1_000, promptPollDelayMs: 50 })).toEqual({ pollIntervalMs: 1_000, promptPollDelayMs: 50 })
  })

  it('mounts both Remotes when absent, registers copy, and withdraws on cleanup', async () => {
    const f = fixture()
    await apply(f.ctx as never)

    expect(f.mount).toHaveBeenCalledTimes(2)
    expect(f.localeRegister).toHaveBeenCalledWith('settings.models-dev', { zh, en, ja, es, fr, de, ru, pt })
    expect(f.localeBind).toHaveBeenCalledWith('settings.models-dev')
    expect(f.deps()).toEqual(['slots', 'remote.modelsDev', 'remote.llmPlusAuth', 'remote.settings', 'remote.credentials'])

    const contribution = f.registered.value
    expect(contribution?.component).toBe(ModelsDevSection)
    expect(contribution?.spec.name).toBe('settings.section')
    expect(contribution?.spec.id).toBe('models-dev')
    expect(contribution?.spec.order).toBe(12)
    expect(contribution?.spec.label()).toBe('t:settings.models-dev:nav')
    expect(f.injectSlot).toHaveBeenCalledWith('settings.section', expect.any(Function))

    const spies = storeSpies()
    const cleanup = cleanupOf(f.effects)
    await cleanup()
    expect(spies.dispose).toHaveBeenCalledTimes(1)
    expect(f.mountDisposers).toHaveLength(2)
    for (const disposer of f.mountDisposers) expect(disposer).toHaveBeenCalledTimes(1)
  })

  it('skips mounting services that are already present and leaves no remotes to dispose', async () => {
    const f = fixture({ services: { 'remote.modelsDev': {}, 'remote.llmPlusAuth': {} } })
    await apply(f.ctx as never, { pollIntervalMs: 5_000, promptPollDelayMs: 100 })

    expect(f.mount).not.toHaveBeenCalled()
    const spies = storeSpies()
    await cleanupOf(f.effects)()
    expect(spies.dispose).toHaveBeenCalledTimes(1)
  })

  it('leaves the controller unset when the scoped services never arrive', async () => {
    const f = fixture({ services: { 'remote.modelsDev': {}, 'remote.llmPlusAuth': {} }, runInject: false })
    await apply(f.ctx as never)
    const spies = storeSpies()
    expect(f.injectSlot).not.toHaveBeenCalled()
    await cleanupOf(f.effects)()
    expect(spies.dispose).not.toHaveBeenCalled()
  })

  it('delegates every injected action to the page store and activates once', async () => {
    const f = fixture()
    await apply(f.ctx as never, { pollIntervalMs: 5_000, promptPollDelayMs: 250 })
    const injected = f.registered.value?.spec.inject()
    if (injected === undefined) throw new Error('the section injection was not registered')
    const spies = storeSpies()

    injected.activate()
    expect(spies.load).toHaveBeenCalledTimes(1)
    expect(spies.loadOAuthRoutes).toHaveBeenCalledTimes(1)
    expect(spies.loadMyRoutes).toHaveBeenCalledTimes(1)
    expect(spies.startCatalogPolling).toHaveBeenCalledTimes(1)
    injected.activate()
    expect(spies.load).toHaveBeenCalledTimes(1)
    expect(spies.startCatalogPolling).toHaveBeenCalledTimes(1)

    await injected.actions.load()
    await injected.actions.beginLogin('anthropic')
    await injected.actions.cancelLogin('anthropic')
    await injected.actions.answerPrompt('anthropic', 'p1')
    injected.actions.setAnswerDraft('p1', 'value')
    injected.actions.startEditRoute('anthropic')
    injected.actions.patchEditDraft({ displayName: 'Claude' })
    await injected.actions.saveEditRoute()
    injected.actions.cancelEditRoute()
    await injected.actions.deleteRoute('anthropic')
    injected.actions.setFilter('deep')
    const provider = { id: 'deepseek', modelCount: 1 }
    injected.actions.toggleProvider(provider, true)
    injected.actions.updateDraft('deepseek', { displayName: 'DeepSeek' })
    injected.actions.setModelMode('deepseek', 'subset')
    injected.actions.toggleModel('deepseek', 'm1', true)
    await injected.actions.submit()

    expect(spies.load).toHaveBeenCalledTimes(2)
    expect(spies.beginLogin).toHaveBeenCalledWith('anthropic')
    expect(spies.cancelLogin).toHaveBeenCalledWith('anthropic')
    expect(spies.answerPrompt).toHaveBeenCalledWith('anthropic', 'p1')
    expect(spies.setAnswerDraft).toHaveBeenCalledWith('p1', 'value')
    expect(spies.startEditRoute).toHaveBeenCalledWith('anthropic')
    expect(spies.patchEditDraft).toHaveBeenCalledWith({ displayName: 'Claude' })
    expect(spies.saveEditRoute).toHaveBeenCalledTimes(1)
    expect(spies.cancelEditRoute).toHaveBeenCalledTimes(1)
    expect(spies.deleteRoute).toHaveBeenCalledWith('anthropic')
    expect(spies.setFilter).toHaveBeenCalledWith('deep')
    expect(spies.toggleProvider).toHaveBeenCalledWith(provider, true)
    expect(spies.updateDraft).toHaveBeenCalledWith('deepseek', { displayName: 'DeepSeek' })
    expect(spies.setModelMode).toHaveBeenCalledWith('deepseek', 'subset')
    expect(spies.toggleModel).toHaveBeenCalledWith('deepseek', 'm1', true)
    expect(spies.submit).toHaveBeenCalledTimes(1)
    expect(injected.hooks.snapshot).toBeDefined()
    expect(injected.t('nav')).toBe('t:settings.models-dev:nav')
  })
})
