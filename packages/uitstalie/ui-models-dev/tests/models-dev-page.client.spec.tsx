// @vitest-environment jsdom
/**
 * The models.dev catalog page: it guards its inject face, renders the load /
 * error / empty / filtered / submit states, maps every structured failure to
 * dictionary copy, and wires the route panel to the store actions.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { CatalogProviderSummary, ProtocolName, ProviderDraft } from '@deepseek-ai/dsh-models-dev/types'
import type { PiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import { ModelsDevSection, type ModelsDevSectionProps } from '../src/client/ModelsDevSection.tsx'
import type { ModelsDevActions, ModelsDevState, SubmitFailure } from '../src/client/store.ts'
import type { RouteDraft } from '../src/client/route-edit.ts'
import { en, fill, type ModelsDevKey } from '../src/client/locales.ts'

const t = (key: ModelsDevKey): string => en[key]
const PROTOCOLS: readonly ProtocolName[] = ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai']

afterEach(cleanup)

/** A catalog provider summary with the given overrides. */
function provider(overrides: Partial<CatalogProviderSummary> = {}): CatalogProviderSummary {
  return { id: 'alpha', modelCount: 2, ...overrides }
}

/** A draft built from the catalog defaults plus the given overrides. */
function draftOf(base: CatalogProviderSummary, overrides: Partial<ProviderDraft> = {}): ProviderDraft {
  return {
    routeId: base.id,
    displayName: base.name ?? base.id,
    api: 'openai-completions',
    baseURL: base.api ?? '',
    apiKeyEnv: base.env?.[0] ?? '',
    apiKey: '',
    headersText: '',
    bodyText: '',
    modelMode: 'all',
    modelIds: [],
    ...overrides,
  }
}

/** A route edit draft for a test route. */
function routeDraft(overrides: Partial<RouteDraft> = {}): RouteDraft {
  return {
    displayName: 'Route B',
    api: 'google-generative-ai',
    baseURL: 'https://b.test',
    apiKeyEnv: 'B_KEY',
    headersText: '',
    bodyText: '',
    defaultMaxTokensText: '',
    ...overrides,
  }
}

/** A ready page snapshot with empty areas and the given overrides. */
function pageState(overrides: Partial<ModelsDevState> = {}): ModelsDevState {
  return {
    status: 'ready',
    error: null,
    providers: [],
    protocols: PROTOCOLS,
    filter: '',
    drafts: {},
    models: {},
    submitting: false,
    submitError: null,
    addedRoutes: [],
    myRoutes: { routes: {}, editing: undefined, failure: null },
    ...overrides,
  }
}

/** Every ModelsDevActions method recorded as a spy. */
function actionSpies() {
  const actions = {
    load: vi.fn(async (): Promise<void> => {}),
    startEditRoute: vi.fn((_routeId: string): void => {}),
    patchEditDraft: vi.fn((_patch: Partial<RouteDraft>): void => {}),
    saveEditRoute: vi.fn(async (): Promise<void> => {}),
    cancelEditRoute: vi.fn((): void => {}),
    deleteRoute: vi.fn(async (_routeId: string): Promise<void> => {}),
    setFilter: vi.fn((_value: string): void => {}),
    toggleProvider: vi.fn(async (_provider: CatalogProviderSummary, _checked: boolean): Promise<void> => {}),
    updateDraft: vi.fn((_id: string, _patch: Partial<ProviderDraft>): void => {}),
    setModelMode: vi.fn((_id: string, _mode: ProviderDraft['modelMode']): void => {}),
    toggleModel: vi.fn((_id: string, _modelId: string, _checked: boolean): void => {}),
    submit: vi.fn(async (): Promise<void> => {}),
  } satisfies ModelsDevActions
  return actions
}

/**
 * Mount the page over a mutable snapshot holder so a test can publish a new
 * snapshot and rerender through the injected selector hook.
 * @param initial - first page snapshot.
 * @param overrides - extra or overriding section props.
 * @returns the action spies and the snapshot publisher.
 */
function mount(initial: ModelsDevState, overrides: Partial<ModelsDevSectionProps> = {}) {
  const actions = actionSpies()
  const holder = { state: initial }
  const snapshot: NonNullable<ModelsDevSectionProps['useSnapshot']> = selector => selector(holder.state)
  const props: ModelsDevSectionProps = { actions, useSnapshot: snapshot, t, ...overrides }
  const view = render(<ModelsDevSection {...props} />)
  return {
    actions,
    view,
    set: (next: ModelsDevState): void => {
      holder.state = next
      view.rerender(<ModelsDevSection {...props} />)
    },
  }
}

describe('ModelsDevSection', () => {
  it('renders nothing until actions, the snapshot hook, and copy are all present', () => {
    const actions = actionSpies()
    const snapshot: NonNullable<ModelsDevSectionProps['useSnapshot']> = selector => selector(pageState())
    const activate = vi.fn()
    const noActions = render(<ModelsDevSection useSnapshot={snapshot} t={t} activate={activate} />)
    expect(noActions.container.innerHTML).toBe('')
    expect(activate).toHaveBeenCalledTimes(1)
    noActions.unmount()

    const noSnapshot = render(<ModelsDevSection actions={actions} t={t} />)
    expect(noSnapshot.container.innerHTML).toBe('')
    noSnapshot.unmount()

    const noCopy = render(<ModelsDevSection actions={actions} useSnapshot={snapshot} />)
    expect(noCopy.container.innerHTML).toBe('')
  })

  it('activates once when mounted with an activate callback', () => {
    const activate = vi.fn()
    const { set } = mount(pageState(), { activate })
    expect(activate).toHaveBeenCalledTimes(1)
    set(pageState({ filter: 'alpha' }))
    expect(activate).toHaveBeenCalledTimes(1)
  })

  it('shows the loading notice while idle or loading', () => {
    const { set } = mount(pageState({ status: 'idle' }))
    expect(screen.getByText(en.loading)).toBeTruthy()
    set(pageState({ status: 'loading' }))
    expect(screen.getByText(en.loading)).toBeTruthy()
  })

  it('shows the load failure and retries through the store', () => {
    const { actions, set } = mount(pageState({ status: 'error', error: 'catalog down' }))
    expect(screen.getByText(fill(en.loadFailed, { message: 'catalog down' }))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.retry }))
    expect(actions.load).toHaveBeenCalledTimes(1)

    set(pageState({ status: 'error', error: null }))
    expect(screen.getByText(/Catalog failed to load:/u).textContent)
      .toBe(fill(en.loadFailed, { message: '' }))
  })

  it('filters providers by id, name, or npm and shows the matching empty notice', () => {
    const providers: readonly CatalogProviderSummary[] = [
      provider({ id: 'alpha', name: 'Alpha Name', npm: '@ai-sdk/openai', modelCount: 1 }),
      provider({ id: 'beta', modelCount: 2 }),
      provider({ id: 'gamma', name: 'Gamma Name', modelCount: 3 }),
      provider({ id: 'delta', npm: '@ai-sdk/gemini', modelCount: 4 }),
    ]
    const { actions, set } = mount(pageState({ providers }))
    expect(screen.getByText(en.title)).toBeTruthy()
    expect(screen.getByText(en.intro)).toBeTruthy()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(4)
    const filterInput = screen.getByPlaceholderText(en.filterPlaceholder) as HTMLInputElement
    expect(filterInput.value).toBe('')

    fireEvent.change(filterInput, { target: { value: 'alpha' } })
    expect(actions.setFilter).toHaveBeenCalledWith('alpha')

    set(pageState({ providers, filter: '  GAMMA NAME  ' }))
    expect(screen.queryAllByRole('checkbox')).toHaveLength(1)
    expect(screen.getByText('Gamma Name')).toBeTruthy()
    expect(screen.getByPlaceholderText<HTMLInputElement>(en.filterPlaceholder).value).toBe('  GAMMA NAME  ')

    set(pageState({ providers, filter: 'alpha' }))
    expect(screen.queryAllByRole('checkbox')).toHaveLength(1)

    set(pageState({ providers, filter: '@ai-sdk/openai' }))
    expect(screen.queryAllByRole('checkbox')).toHaveLength(1)

    set(pageState({ providers, filter: 'alpha', drafts: { alpha: draftOf(providers[0] as CatalogProviderSummary) } }))
    fireEvent.click(screen.getByRole('checkbox'))
    const first = providers[0] as CatalogProviderSummary
    expect(actions.toggleProvider).toHaveBeenCalledWith(first, false)

    set(pageState({ providers, filter: 'zeta' }))
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    expect(screen.getByText(en.emptyFilter)).toBeTruthy()

    set(pageState({ providers: [] }))
    expect(screen.getByText(en.empty)).toBeTruthy()
  })

  it('shows the submit bar with selected drafts and calls submit or reflects submission', () => {
    const entry = provider({ id: 'alpha', name: 'Alpha Name' })
    const drafts = { alpha: draftOf(entry) }
    const { actions, set } = mount(pageState({ providers: [entry], drafts }))

    expect(screen.getByLabelText<HTMLInputElement>(en.fieldRouteId).value).toBe('alpha')
    const submit = screen.getByRole('button', { name: fill(en.addSelected, { count: '1' }) }) as HTMLButtonElement
    expect(submit.disabled).toBe(false)
    fireEvent.click(submit)
    expect(actions.submit).toHaveBeenCalledTimes(1)

    set(pageState({ providers: [entry], drafts, submitting: true }))
    const adding = screen.getByRole('button', { name: en.adding }) as HTMLButtonElement
    expect(adding.disabled).toBe(true)

    set(pageState({ providers: [entry] }))
    expect(screen.queryByRole('button', { name: fill(en.addSelected, { count: '1' }) })).toBeNull()
    expect(screen.queryByLabelText(en.fieldRouteId)).toBeNull()
  })

  it('maps every submit failure to dictionary copy and shows the added-routes receipt', () => {
    const { set } = mount(pageState())
    const cases: readonly [SubmitFailure, string][] = [
      [{ kind: 'protocol', provider: 'alpha' }, fill(en.protocolRequired, { provider: 'alpha' })],
      [
        { kind: 'invalidJson', field: 'headers', provider: 'alpha' },
        fill(en.invalidJson, { field: 'headers', provider: 'alpha' }),
      ],
      [{ kind: 'conflict' }, en.conflict],
      [{ kind: 'message', message: 'host failed' }, fill(en.addFailed, { message: 'host failed' })],
    ]
    for (const [failure, copy] of cases) {
      set(pageState({ submitError: failure }))
      expect(screen.getByText(copy)).toBeTruthy()
    }

    set(pageState({ addedRoutes: [] }))
    expect(screen.queryByText(/Added routes:/u)).toBeNull()
    set(pageState({ addedRoutes: ['alpha', 'beta'] }))
    expect(screen.getByText(fill(en.addedRoutes, { routes: 'alpha, beta' }))).toBeTruthy()
  })

  it('wires the my-routes edit, save, cancel, and delete actions to the store', () => {
    const routes: Record<string, PiAiProviderProfile> = {
      routeA: { api: 'openai-completions', displayName: 'Route A' },
      routeB: { api: 'google-generative-ai', displayName: 'Route B' },
      routeC: {},
    }
    const myRoutes = {
      routes,
      editing: { routeId: 'routeB', draft: routeDraft() },
      failure: null,
    }
    const { actions } = mount(pageState({ myRoutes }))

    fireEvent.click(screen.getAllByRole('button', { name: en.routeEdit })[0] as HTMLButtonElement)
    expect(actions.startEditRoute).toHaveBeenCalledWith('routeA')

    fireEvent.click(screen.getAllByRole('button', { name: en.routeDelete })[0] as HTMLButtonElement)
    expect(actions.deleteRoute).toHaveBeenCalledWith('routeA')

    fireEvent.change(screen.getByLabelText(en.fieldDisplayName), { target: { value: 'New B' } })
    expect(actions.patchEditDraft).toHaveBeenCalledWith({ displayName: 'New B' })

    fireEvent.click(screen.getByRole('button', { name: en.routeSave }))
    expect(actions.saveEditRoute).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: en.routeCancel }))
    expect(actions.cancelEditRoute).toHaveBeenCalledTimes(1)

    fireEvent.change(screen.getByLabelText(en.fieldProtocol), { target: { value: 'openai-responses' } })
    expect(actions.patchEditDraft).toHaveBeenCalledWith({ api: 'openai-responses' })
    fireEvent.change(screen.getByLabelText(en.fieldBaseURL), { target: { value: 'https://new.test' } })
    expect(actions.patchEditDraft).toHaveBeenCalledWith({ baseURL: 'https://new.test' })
    fireEvent.change(screen.getByLabelText(en.fieldApiKeyRef), { target: { value: 'NEW_KEY' } })
    expect(actions.patchEditDraft).toHaveBeenCalledWith({ apiKeyEnv: 'NEW_KEY' })
    fireEvent.change(screen.getByLabelText(en.fieldHeaders), { target: { value: '{"x":"1"}' } })
    expect(actions.patchEditDraft).toHaveBeenCalledWith({ headersText: '{"x":"1"}' })
    fireEvent.change(screen.getByLabelText(en.fieldBody), { target: { value: '{"y":2}' } })
    expect(actions.patchEditDraft).toHaveBeenCalledWith({ bodyText: '{"y":2}' })
    fireEvent.change(screen.getByLabelText(en.fieldMaxTokens), { target: { value: '128' } })
    expect(actions.patchEditDraft).toHaveBeenCalledWith({ defaultMaxTokensText: '128' })
    expect(screen.getAllByText('routeC')).toHaveLength(2)
  })

  it('maps route edit failures to dictionary copy', () => {
    const routes: Record<string, PiAiProviderProfile> = { routeA: { displayName: 'Route A' } }
    for (const [failure, copy] of [
      ['headers', en.routeFailureHeaders],
      ['body', en.routeFailureBody],
      ['maxTokens', en.routeFailureMaxTokens],
      ['host failure', 'host failure'],
    ] as const) {
      mount(pageState({ myRoutes: { routes, editing: undefined, failure } }))
      expect(screen.getByText(copy)).toBeTruthy()
      cleanup()
    }
  })
})
