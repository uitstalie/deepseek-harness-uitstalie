/**
 * The models.dev draft layer is pure data and pure functions: the page edits a
 * ProviderDraft and materializeRoute turns it into the llm-pi-ai provider value.
 * These cases pin the defaults the catalog supplies, the empty-value rules that
 * leave schema defaults in charge, and the validation order the form relies on.
 */
import { describe, expect, it } from 'vitest'
import type { CatalogModelSummary, CatalogProviderSummary } from '@deepseek-ai/dsh-models-dev/types'
import {
  applyDraftFields,
  defaultDraft,
  defaultProtocol,
  draftError,
  materializeRoute,
  parseJsonObjectField,
  sanitizeRouteId,
  type ProviderDraft,
} from '@deepseek-ai/dsh-client-ui-models-dev/src/client/draft.ts'

function provider(overrides: Partial<CatalogProviderSummary> = {}): CatalogProviderSummary {
  return { id: 'deepseek', modelCount: 2, ...overrides }
}

function draft(overrides: Partial<ProviderDraft> = {}): ProviderDraft {
  return { ...defaultDraft(provider()), ...overrides }
}

describe('catalog dialect mapping', () => {
  it('maps each recognizable npm dialect and leaves the rest to the user', () => {
    expect(defaultProtocol(undefined)).toBe('')
    expect(defaultProtocol('@ai-sdk/anthropic')).toBe('anthropic-messages')
    expect(defaultProtocol('@ai-sdk/google')).toBe('google-generative-ai')
    expect(defaultProtocol('@ai-sdk/openai-compatible')).toBe('openai-completions')
    expect(defaultProtocol('openai')).toBe('openai-completions')
    expect(defaultProtocol('@ai-sdk/mistral')).toBe('')
  })
})

describe('route id sanitization', () => {
  it('lowercases, collapses every run of foreign characters, and trims the edges', () => {
    expect(sanitizeRouteId('DeepSeek')).toBe('deepseek')
    expect(sanitizeRouteId('Provider_1')).toBe('provider-1')
    expect(sanitizeRouteId('  --Open AI--  ')).toBe('open-ai')
    expect(sanitizeRouteId('a//b')).toBe('a-b')
  })
})

describe('initial draft', () => {
  it('fills every catalog default and keeps the secret fields empty', () => {
    const summary = provider({
      id: 'kimi-for-coding',
      name: 'Kimi for coding',
      npm: '@ai-sdk/anthropic',
      api: 'https://api.example/v1',
      env: ['KIMI_API_KEY', 'FALLBACK_KEY'],
    })

    expect(defaultDraft(summary)).toEqual({
      routeId: 'kimi-for-coding',
      displayName: 'Kimi for coding',
      api: 'anthropic-messages',
      baseURL: 'https://api.example/v1',
      apiKeyEnv: 'KIMI_API_KEY',
      apiKey: '',
      headersText: '',
      bodyText: '',
      modelMode: 'all',
      modelIds: [],
    })
  })

  it('falls back to the id, an empty endpoint, and no key reference', () => {
    expect(defaultDraft({ id: 'Bare Provider', modelCount: 0 })).toEqual({
      routeId: 'bare-provider',
      displayName: 'Bare Provider',
      api: '',
      baseURL: '',
      apiKeyEnv: '',
      apiKey: '',
      headersText: '',
      bodyText: '',
      modelMode: 'all',
      modelIds: [],
    })
  })
})

describe('JSON object text fields', () => {
  it('treats empty and blank text as absent', () => {
    expect(parseJsonObjectField('')).toBeUndefined()
    expect(parseJsonObjectField('   \n\t ')).toBeUndefined()
  })

  it('parses an object and ignores surrounding whitespace', () => {
    expect(parseJsonObjectField('  {"a":1,"b":[2]}  ')).toEqual({ a: 1, b: [2] })
  })

  it('rejects text that is not a JSON object', () => {
    expect(() => parseJsonObjectField('[1,2]')).toThrow('not an object')
    expect(() => parseJsonObjectField('null')).toThrow('not an object')
    expect(() => parseJsonObjectField('"text"')).toThrow('not an object')
    expect(() => parseJsonObjectField('{bad}')).toThrow()
  })
})

describe('applying draft fields', () => {
  it('writes trimmed values and parsed object fields', () => {
    const route: Record<string, never> = {}
    applyDraftFields(route, {
      displayName: '  Shown  ',
      baseURL: '  https://api.example/v1  ',
      apiKeyEnv: '  KEY  ',
      headersText: '{"x-extra":"1"}',
      bodyText: '{"top":true}',
    })

    expect(route).toEqual({
      displayName: 'Shown',
      baseURL: 'https://api.example/v1',
      apiKeyEnv: 'KEY',
      headers: { 'x-extra': '1' },
      body: { top: true },
    })
  })

  it('leaves every empty field absent so schema defaults apply', () => {
    const route: Record<string, never> = {}
    applyDraftFields(route, {
      displayName: '   ',
      baseURL: '',
      apiKeyEnv: ' ',
      headersText: '',
      bodyText: '  ',
    })

    expect(route).toEqual({})
  })
})

describe('materialized route', () => {
  const models: CatalogModelSummary[] = [
    { id: 'model-a', name: 'Model A', contextWindow: 128000, maxTokens: 8192, inputModalities: ['text', 'image'], reasoning: true },
    { id: 'model-b' },
    { id: 'model-c', name: 'Model C' },
  ]

  it('keeps the catalog model table in all mode', () => {
    const route = materializeRoute('deepseek', draft({ displayName: 'Shown', modelMode: 'all', modelIds: ['model-a'] }), models)

    expect(route).toEqual({ api: '', catalog: 'models-dev:deepseek', displayName: 'Shown' })
  })

  it('materializes only the checked models in subset mode, carrying the optional fields present', () => {
    const route = materializeRoute('deepseek', draft({ modelMode: 'subset', modelIds: ['model-a', 'model-b'] }), models)

    // model-b carries no optional catalog fields: those keys stay absent.
    expect(route).toEqual({
      api: '',
      catalog: 'models-dev:deepseek',
      displayName: 'deepseek',
      models: [{ id: 'model-a', name: 'Model A', contextWindow: 128000, maxTokens: 8192, input: ['text', 'image'] }, { id: 'model-b' }],
    })
  })

  it('keeps the catalog table when subset mode has nothing checked', () => {
    const route = materializeRoute('deepseek', draft({ modelMode: 'subset', modelIds: [] }), models)

    expect(route).not.toHaveProperty('models')
  })
})

describe('draft validation', () => {
  it('reports the protocol before the text fields', () => {
    expect(draftError(draft({ api: '' }))).toBe('protocol')
  })

  it('reports malformed headers, then malformed body fields', () => {
    expect(draftError(draft({ api: 'openai-completions', headersText: '[1]' }))).toBe('headers')
    expect(draftError(draft({ api: 'openai-completions', bodyText: 'nope' }))).toBe('body')
  })

  it('accepts a draft whose text fields are empty', () => {
    expect(draftError(draft({ api: 'openai-completions' }))).toBeUndefined()
  })
})
