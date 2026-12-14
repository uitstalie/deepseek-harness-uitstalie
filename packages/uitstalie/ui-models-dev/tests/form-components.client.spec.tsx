// @vitest-environment jsdom
/**
 * The shared form fields, the provider row, and the draft form: each control
 * renders its label/value/empty-option states and reports edits back through
 * its callback, and the provider row dispatches through the store actions it
 * receives.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { CatalogModelSummary, CatalogProviderSummary } from '@deepseek-ai/dsh-models-dev/types'
import { CredentialFields, JsonField, OAuthSelect, SelectField, TextField } from '../src/client/fields.tsx'
import { ProviderCard } from '../src/client/ProviderCard.tsx'
import { DraftForm } from '../src/client/DraftForm.tsx'
import { OAUTH_FLOW_CHOICES, PROTOCOLS, type RouteDraft } from '../src/client/route-edit.ts'
import { defaultDraft, type ProviderDraft } from '../src/client/draft.ts'
import { en, type ModelsDevKey } from '../src/client/locales.ts'
import type { ModelsDevActions } from '../src/client/store.ts'

const t = (key: ModelsDevKey): string => en[key]

afterEach(cleanup)

/** A provider summary with only the given fields set. */
function provider(overrides: { [K in keyof CatalogProviderSummary]?: CatalogProviderSummary[K] | undefined } = {}): CatalogProviderSummary {
  return {
    id: overrides.id ?? 'deepseek',
    modelCount: overrides.modelCount ?? 2,
    ...overrides.name === undefined ? {} : { name: overrides.name },
    ...overrides.npm === undefined ? {} : { npm: overrides.npm },
    ...overrides.api === undefined ? {} : { api: overrides.api },
    ...overrides.env === undefined ? {} : { env: overrides.env },
  }
}

/** A draft built from the catalog defaults plus the given overrides. */
function draftOf(base: CatalogProviderSummary, overrides: Partial<ProviderDraft> = {}): ProviderDraft {
  return { ...defaultDraft(base), ...overrides }
}

/** Every ModelsDevActions method recorded as a spy. */
function actionSpies() {
  const actions = {
    load: vi.fn(async (): Promise<void> => {}),
    beginLogin: vi.fn(async (_routeId: string): Promise<void> => {}),
    cancelLogin: vi.fn(async (_routeId: string): Promise<void> => {}),
    answerPrompt: vi.fn(async (_routeId: string, _promptId: string): Promise<void> => {}),
    setAnswerDraft: vi.fn((_promptId: string, _value: string): void => {}),
    startEditRoute: vi.fn((_routeId: string): void => {}),
    patchEditDraft: vi.fn((_patch: Partial<RouteDraft>): void => {}),
    saveEditRoute: vi.fn(async (): Promise<void> => {}),
    cancelEditRoute: vi.fn((): void => {}),
    deleteRoute: vi.fn(async (_routeId: string): Promise<void> => {}),
    setFilter: vi.fn((_value: string): void => {}),
    toggleProvider: vi.fn((_provider: CatalogProviderSummary, _checked: boolean): void => {}),
    updateDraft: vi.fn((_id: string, _patch: Partial<ProviderDraft>): void => {}),
    setModelMode: vi.fn((_id: string, _mode: ProviderDraft['modelMode']): void => {}),
    toggleModel: vi.fn((_id: string, _modelId: string, _checked: boolean): void => {}),
    submit: vi.fn(async (): Promise<void> => {}),
  } satisfies ModelsDevActions
  return actions
}

describe('form fields', () => {
  it('renders a text field with label, default type, and optional placeholder', () => {
    const seen: string[] = []
    const { rerender } = render(
      <TextField label="Route id" value="start" onChange={(value) => { seen.push(value) }} />,
    )
    const input = screen.getByLabelText('Route id') as HTMLInputElement
    expect(input.value).toBe('start')
    expect(input.type).toBe('text')
    expect(input.placeholder).toBe('')

    fireEvent.change(input, { target: { value: 'next' } })
    expect(seen).toEqual(['next'])

    rerender(
      <TextField label="Route id" value="start" type="password" placeholder="secret" onChange={() => {}} />,
    )
    const masked = screen.getByLabelText('Route id') as HTMLInputElement
    expect(masked.type).toBe('password')
    expect(masked.placeholder).toBe('secret')
  })

  it('renders a select field with or without the blank option', () => {
    const seen: string[] = []
    const { rerender } = render(
      <SelectField label="Protocol" value="a" choices={['a', 'b']} onChange={(value) => { seen.push(value) }} />,
    )
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['a', 'b'])
    fireEvent.change(screen.getByLabelText('Protocol'), { target: { value: 'b' } })
    expect(seen).toEqual(['b'])

    rerender(
      <SelectField label="Protocol" value="a" choices={['a', 'b']} emptyLabel="choose…" onChange={() => {}} />,
    )
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['choose…', 'a', 'b'])
  })

  it('renders the shared OAuth flow select with the blank option first', () => {
    const seen: string[] = []
    render(<OAuthSelect label="OAuth flow" emptyLabel="none" value="" onChange={(value) => { seen.push(value) }} />)
    expect(screen.getAllByRole('option').map(option => option.textContent))
      .toEqual(['none', ...OAUTH_FLOW_CHOICES])
    fireEvent.change(screen.getByLabelText('OAuth flow'), { target: { value: 'anthropic' } })
    expect(seen).toEqual(['anthropic'])
  })

  it('renders the credential fields with an optional one-time API key input', () => {
    const changes = { apiKeyRef: [] as string[], oauth: [] as string[], apiKey: [] as string[] }
    const baseProps = {
      apiKeyRef: 'OLD_REF',
      oauth: '',
      apiKeyRefLabel: 'Ref',
      oauthLabel: 'OAuth',
      oauthNoneLabel: 'none',
      onApiKeyRef: (value: string): void => { changes.apiKeyRef.push(value) },
      onOAuth: (value: string): void => { changes.oauth.push(value) },
    }
    // No key at all: only the reference and OAuth fields render.
    const { rerender } = render(<CredentialFields {...baseProps} />)
    expect(screen.queryByLabelText('Key')).toBeNull()
    fireEvent.change(screen.getByLabelText('Ref'), { target: { value: 'NEW_REF' } })
    fireEvent.change(screen.getByLabelText('OAuth'), { target: { value: 'xai' } })
    expect(changes.apiKeyRef).toEqual(['NEW_REF'])
    expect(changes.oauth).toEqual(['xai'])

    // A key value without its handler still hides the input.
    rerender(<CredentialFields {...baseProps} apiKey="sk-1" apiKeyLabel="Key" />)
    expect(screen.queryByLabelText('Key')).toBeNull()

    // A key value and handler without a label still hides the input.
    rerender(<CredentialFields {...baseProps} apiKey="sk-1" onApiKey={() => {}} />)
    expect(screen.queryByLabelText('Key')).toBeNull()

    // All three present without a placeholder: the password input renders bare.
    rerender(
      <CredentialFields
        {...baseProps}
        apiKey="sk-1"
        apiKeyLabel="Key"
        onApiKey={(value) => { changes.apiKey.push(value) }}
      />,
    )
    const bare = screen.getByLabelText('Key') as HTMLInputElement
    expect(bare.type).toBe('password')
    expect(bare.placeholder).toBe('')
    fireEvent.change(bare, { target: { value: 'sk-2' } })
    expect(changes.apiKey).toEqual(['sk-2'])

    // With a placeholder the hint is forwarded.
    rerender(
      <CredentialFields
        {...baseProps}
        apiKey="sk-1"
        apiKeyLabel="Key"
        apiKeyPlaceholder="paste once"
        onApiKey={() => {}}
      />,
    )
    expect((screen.getByLabelText('Key') as HTMLInputElement).placeholder).toBe('paste once')
  })

  it('renders a JSON textarea and reports edits', () => {
    const seen: string[] = []
    render(<JsonField label="Headers" value="{}" onChange={(value) => { seen.push(value) }} />)
    const textarea = screen.getByLabelText('Headers') as HTMLTextAreaElement
    expect(textarea.rows).toBe(2)
    expect(textarea.value).toBe('{}')
    fireEvent.change(textarea, { target: { value: '{"x":"y"}' } })
    expect(seen).toEqual(['{"x":"y"}'])
  })
})

describe('ProviderCard', () => {
  it('renders an unchecked row from the catalog summary and toggles the provider', () => {
    const actions = actionSpies()
    const entry = provider({ name: undefined, npm: undefined, api: undefined })
    render(<ProviderCard provider={entry} draft={undefined} models={undefined} t={t} actions={actions} />)

    const checkbox = screen.getByRole('checkbox') as HTMLInputElement
    expect(checkbox.checked).toBe(false)
    expect(screen.getAllByText('deepseek')).toHaveLength(2)
    expect(screen.getByText('2 models')).toBeTruthy()
    expect(screen.queryByText('OAuth')).toBeNull()
    expect(screen.queryByLabelText(en.fieldRouteId)).toBeNull()
    expect(screen.queryByText(/api\./u)).toBeNull()

    fireEvent.click(checkbox)
    expect(actions.toggleProvider).toHaveBeenCalledWith(entry, true)
  })

  it('renders a checked row with its badges and expanded draft form', () => {
    const actions = actionSpies()
    const entry = provider({
      id: 'anthropic',
      name: 'Anthropic',
      npm: '@ai-sdk/anthropic',
      api: 'https://api.anthropic.com/${ANTHROPIC_KEY}',
      modelCount: 5,
    })
    const draft = draftOf(entry, {
      modelMode: 'subset',
      modelIds: ['m1'],
      apiKey: 'sk-1',
      apiKeyRef: 'ANTHROPIC_API_KEY',
    })
    const models: readonly CatalogModelSummary[] = [{ id: 'm1', name: 'Model One' }, { id: 'm2' }]
    render(<ProviderCard provider={entry} draft={draft} models={models} t={t} actions={actions} />)

    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes[0]?.checked).toBe(true)
    expect(screen.getByText('Anthropic')).toBeTruthy()
    expect(screen.getByText('@ai-sdk/anthropic')).toBeTruthy()
    expect(screen.getByText('OAuth')).toBeTruthy()
    expect(screen.getByText('5 models')).toBeTruthy()
    expect(screen.getByText('https://api.anthropic.com/${ANTHROPIC_KEY}')).toBeTruthy()
    expect(screen.getByLabelText(en.fieldRouteId)).toBeTruthy()

    fireEvent.change(screen.getByLabelText(en.fieldDisplayName), { target: { value: 'Claude' } })
    expect(actions.updateDraft).toHaveBeenCalledWith('anthropic', { displayName: 'Claude' })

    fireEvent.click(screen.getByRole('radio', { name: en.modelsAll }))
    expect(actions.setModelMode).toHaveBeenCalledWith('anthropic', 'all')

    fireEvent.click(boxes[2] as HTMLInputElement)
    expect(actions.toggleModel).toHaveBeenCalledWith('anthropic', 'm2', true)
  })
})

describe('DraftForm', () => {
  it('renders every editable field and patches the matching key', () => {
    const onPatch = vi.fn()
    const onModelMode = vi.fn()
    const onToggleModel = vi.fn()
    const entry = provider({
      name: 'DeepSeek',
      npm: '@ai-sdk/openai-compatible',
      api: 'https://api.deepseek.com/${KEY}',
      env: ['DEEPSEEK_API_KEY'],
      modelCount: 2,
    })
    const draft = draftOf(entry)
    render(
      <DraftForm
        provider={entry}
        draft={draft}
        models={undefined}
        t={t}
        onPatch={onPatch}
        onModelMode={onModelMode}
        onToggleModel={onToggleModel}
      />,
    )

    expect(screen.getByText(en.interpolatedUrl)).toBeTruthy()
    expect((screen.getByLabelText(en.fieldRouteId) as HTMLInputElement).value).toBe('deepseek')
    expect((screen.getByLabelText(en.fieldBaseURL) as HTMLInputElement).value).toBe('https://api.deepseek.com/${KEY}')
    expect((screen.getByLabelText(en.fieldApiKeyRef) as HTMLInputElement).value).toBe('DEEPSEEK_API_KEY')
    expect((screen.getByLabelText(en.fieldProtocol) as HTMLSelectElement).value).toBe('openai-completions')
    expect(screen.getAllByRole('option').slice(0, PROTOCOLS.length + 1).map(option => option.textContent))
      .toEqual([en.protocolChoose, ...PROTOCOLS])
    expect((screen.getByLabelText(en.fieldApiKey) as HTMLInputElement).type).toBe('password')

    fireEvent.change(screen.getByLabelText(en.fieldRouteId), { target: { value: 'custom' } })
    fireEvent.change(screen.getByLabelText(en.fieldDisplayName), { target: { value: 'Custom' } })
    fireEvent.change(screen.getByLabelText(en.fieldProtocol), { target: { value: 'gemini' } })
    fireEvent.change(screen.getByLabelText(en.fieldBaseURL), { target: { value: 'https://example.test' } })
    fireEvent.change(screen.getByLabelText(en.fieldApiKeyRef), { target: { value: 'OTHER_KEY' } })
    fireEvent.change(screen.getByLabelText(en.fieldOAuth), { target: { value: 'anthropic' } })
    fireEvent.change(screen.getByLabelText(en.fieldApiKey), { target: { value: 'sk-secret' } })
    fireEvent.change(screen.getByLabelText(en.fieldHeaders), { target: { value: '{"a":"b"}' } })
    fireEvent.change(screen.getByLabelText(en.fieldBody), { target: { value: '{"temperature":1}' } })

    expect(onPatch.mock.calls).toEqual([
      [{ routeId: 'custom' }],
      [{ displayName: 'Custom' }],
      [{ protocol: 'gemini' }],
      [{ baseURL: 'https://example.test' }],
      [{ apiKeyRef: 'OTHER_KEY' }],
      [{ oauth: 'anthropic' }],
      [{ apiKey: 'sk-secret' }],
      [{ headersText: '{"a":"b"}' }],
      [{ bodyText: '{"temperature":1}' }],
    ])
  })

  it('omits the interpolation notice when the catalog api is plain', () => {
    const entry = provider({ name: undefined, api: 'https://api.deepseek.com' })
    render(
      <DraftForm
        provider={entry}
        draft={draftOf(entry)}
        models={undefined}
        t={t}
        onPatch={() => {}}
        onModelMode={() => {}}
        onToggleModel={() => {}}
      />,
    )
    expect(screen.queryByText(en.interpolatedUrl)).toBeNull()
    expect((screen.getByLabelText(en.fieldDisplayName) as HTMLInputElement).value).toBe('deepseek')
  })

  it('switches subset modes and lists the catalog models in subset mode', () => {
    const onModelMode = vi.fn()
    const onToggleModel = vi.fn()
    const entry = provider({ name: 'DeepSeek' })
    const base = draftOf(entry, { modelMode: 'all' })
    const { rerender } = render(
      <DraftForm
        provider={entry}
        draft={base}
        models={undefined}
        t={t}
        onPatch={() => {}}
        onModelMode={onModelMode}
        onToggleModel={onToggleModel}
      />,
    )

    const all = screen.getByRole('radio', { name: en.modelsAll }) as HTMLInputElement
    const subset = screen.getByRole('radio', { name: en.modelsSubset }) as HTMLInputElement
    expect(all.checked).toBe(true)
    expect(subset.checked).toBe(false)
    expect(screen.queryByText(en.modelsLoading)).toBeNull()

    fireEvent.click(subset)
    expect(onModelMode).toHaveBeenCalledWith('subset')

    // Subset mode with no fetched models yet shows the loading notice.
    rerender(
      <DraftForm
        provider={entry}
        draft={draftOf(entry, { modelMode: 'subset' })}
        models="loading"
        t={t}
        onPatch={() => {}}
        onModelMode={onModelMode}
        onToggleModel={onToggleModel}
      />,
    )
    expect(screen.getByText(en.modelsLoading)).toBeTruthy()

    const models: readonly CatalogModelSummary[] = [{ id: 'm1', name: 'Model One' }, { id: 'm2' }]
    rerender(
      <DraftForm
        provider={entry}
        draft={draftOf(entry, { modelMode: 'subset', modelIds: ['m1'] })}
        models={models}
        t={t}
        onPatch={() => {}}
        onModelMode={onModelMode}
        onToggleModel={onToggleModel}
      />,
    )
    expect(screen.queryByText(en.modelsLoading)).toBeNull()
    expect(screen.getByText('Model One')).toBeTruthy()
    expect(screen.getByText('m2')).toBeTruthy()
    const modelBoxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(modelBoxes.map(box => box.checked)).toEqual([true, false])
    fireEvent.click(modelBoxes[1] as HTMLInputElement)
    expect(onToggleModel).toHaveBeenCalledWith('m2', true)
    fireEvent.click(modelBoxes[0] as HTMLInputElement)
    expect(onToggleModel).toHaveBeenCalledWith('m1', false)

    fireEvent.click(screen.getByRole('radio', { name: en.modelsAll }))
    expect(onModelMode).toHaveBeenCalledWith('all')
  })
})
