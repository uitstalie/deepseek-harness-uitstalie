/**
 * The "my routes" edit layer: a route configuration projects into an editable
 * draft, the draft validates headers, body, and max output tokens, and
 * materializes back into a route value with empty text fields absent.
 */
import { describe, expect, it } from 'vitest'
import type { RouteConfig } from '@deepseek-ai/dsh-llm-plus'
import {
  OAUTH_FLOW_CHOICES,
  PROTOCOLS,
  draftToRoute,
  routeDraftError,
  routeToDraft,
} from '@deepseek-ai/dsh-client-ui-models-dev/src/client/route-edit.ts'
import type { RouteDraft } from '@deepseek-ai/dsh-client-ui-models-dev/src/client/route-edit.ts'

/**
 * Build one route edit draft.
 * @param overrides - fields the case varies.
 * @returns a complete draft.
 */
function draft(overrides: Partial<RouteDraft> = {}): RouteDraft {
  return {
    displayName: 'My route',
    protocol: 'openai-completions',
    baseURL: '',
    apiKeyRef: '',
    oauth: '',
    headersText: '',
    bodyText: '',
    defaultMaxTokensText: '',
    ...overrides,
  }
}

describe('route draft projection', () => {
  it('carries every editable route field, formatting non-empty objects', () => {
    const route: RouteConfig = {
      protocol: 'anthropic-messages',
      displayName: 'Claude',
      baseURL: 'https://api.example.test',
      apiKeyRef: 'CLAUDE_KEY',
      oauth: 'anthropic',
      headers: { 'x-team': 'alpha' },
      body: { temperature: 0.5 },
      defaultMaxTokens: 4096,
    }
    expect(routeToDraft(route)).toEqual({
      displayName: 'Claude',
      protocol: 'anthropic-messages',
      baseURL: 'https://api.example.test',
      apiKeyRef: 'CLAUDE_KEY',
      oauth: 'anthropic',
      headersText: JSON.stringify({ 'x-team': 'alpha' }, null, 2),
      bodyText: JSON.stringify({ temperature: 0.5 }, null, 2),
      defaultMaxTokensText: '4096',
    })
  })

  it('leaves absent and empty route fields as empty draft text', () => {
    const route: RouteConfig = { protocol: 'gemini', headers: {}, body: {} }
    expect(routeToDraft(route)).toEqual({
      displayName: '',
      protocol: 'gemini',
      baseURL: '',
      apiKeyRef: '',
      oauth: '',
      headersText: '',
      bodyText: '',
      defaultMaxTokensText: '',
    })
  })

  it('lists the four protocols and six OAuth flows in dropdown order', () => {
    expect(PROTOCOLS).toEqual(['openai-completions', 'openai-responses', 'anthropic-messages', 'gemini'])
    expect(OAUTH_FLOW_CHOICES).toEqual(['anthropic', 'openai-codex', 'github-copilot', 'openrouter', 'kimi-coding', 'xai'])
  })
})

describe('route draft validation', () => {
  it('reports the first invalid structured field in header, body, token order', () => {
    expect(routeDraftError(draft({ headersText: '{bad', bodyText: 'also bad' }))).toBe('headers')
    expect(routeDraftError(draft({ bodyText: '[]' }))).toBe('body')
    expect(routeDraftError(draft({ defaultMaxTokensText: '0' }))).toBe('maxTokens')
    expect(routeDraftError(draft({ defaultMaxTokensText: '1.5' }))).toBe('maxTokens')
    expect(routeDraftError(draft({ defaultMaxTokensText: 'many' }))).toBe('maxTokens')
  })

  it('accepts empty text fields and a positive integer token cap', () => {
    expect(routeDraftError(draft())).toBeUndefined()
    expect(routeDraftError(draft({ headersText: '{"x":1}', bodyText: '{"y":2}', defaultMaxTokensText: ' 64 ' })))
      .toBeUndefined()
  })
})

describe('route draft materialization', () => {
  it('writes only non-empty draft fields and the token cap when supplied', () => {
    const route = draftToRoute(draft({
      displayName: '  Trimmed  ',
      protocol: 'openai-responses',
      baseURL: ' https://api.example.test/ ',
      apiKeyRef: ' KEY ',
      oauth: 'openai-codex',
      headersText: '{"x-extra":"1"}',
      bodyText: '{"seed":3}',
      defaultMaxTokensText: '1024',
    }))
    expect(route).toEqual({
      protocol: 'openai-responses',
      displayName: 'Trimmed',
      baseURL: 'https://api.example.test/',
      apiKeyRef: 'KEY',
      oauth: 'openai-codex',
      headers: { 'x-extra': '1' },
      body: { seed: 3 },
      defaultMaxTokens: 1024,
    })
  })

  it('omits every field an empty draft leaves to the schema defaults', () => {
    expect(draftToRoute(draft({ displayName: '   ', baseURL: ' ', apiKeyRef: ' ' }))).toEqual({
      protocol: 'openai-completions',
    })
  })
})
