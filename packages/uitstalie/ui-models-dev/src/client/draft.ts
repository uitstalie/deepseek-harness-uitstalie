/**
 * Draft data shapes and pure materialization functions for the models.dev settings page.
 *
 * Data/logic separation: this file holds only named pure data interfaces and pure functions —
 * ProviderDraft (everything the user edits on the page) → materializeRoute (produces the
 * finished configuration written to the llm-pi-ai providers namespace). Components and the store only read and write this data.
 *
 * @module @deepseek-ai/dsh-client-ui-models-dev/draft
 */

import type { CatalogModelSummary, CatalogProviderSummary } from '@deepseek-ai/dsh-models-dev/types'
import type { JsonValue } from '@deepseek-ai/dsh-models-dev'

/** The four wire protocols a llm-pi-ai provider route may name (this order is the dropdown order). */
export const PROTOCOLS = ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai'] as const

/** One llm-pi-ai wire protocol name. */
export type ProtocolName = typeof PROTOCOLS[number]

/** Model subset mode: all = routes follow the catalog (no manual models table); subset = materialize the checked subset. */
export type ModelMode = 'all' | 'subset'

/**
 * The materialized draft for one provider (the complete carrier of the page editing state).
 * String fields may be empty — an empty value is treated as "absent" during materialization (schema defaults take over).
 */
export interface ProviderDraft {
  /** Route id (the value of GenerateOptions.provider); sanitized from the provider id by default. */
  routeId: string
  /** Display name; defaults to the catalog name ?? id. */
  displayName: string
  /** Wire protocol; '' = not selected (the user picks it manually when the catalog dialect cannot be mapped). */
  api: ProtocolName | ''
  /** baseURL; defaults to the catalog api field; empty = use the protocol default endpoint. */
  baseURL: string
  /** Credential reference name; defaults to the catalog env[0]; empty = an unauthenticated route. */
  apiKeyEnv: string
  /** One-time secret: written to the credentials store via credentials.set on confirm; this field is not persisted. */
  apiKey: string
  /** Extra request headers (JSON object text; '' = none). */
  headersText: string
  /** Extra top-level request body fields (JSON object text; '' = none). */
  bodyText: string
  /** Model subset mode. */
  modelMode: ModelMode
  /** Model ids checked in subset mode (all selected by default). */
  modelIds: readonly string[]
}

/**
 * models.dev npm dialect → llm-pi-ai api (returns '' when it cannot be mapped, so the user picks).
 * @param npm - the provider's npm package name in the catalog.
 * @returns the recognized wire protocol; '' when it cannot be mapped.
 */
export function defaultProtocol(npm: string | undefined): ProtocolName | '' {
  if (npm === undefined) return ''
  if (npm.includes('anthropic')) return 'anthropic-messages'
  if (npm.includes('google')) return 'google-generative-ai'
  // openai-compatible (about 80%) and openai both follow the Chat Completions dialect
  if (npm.includes('openai')) return 'openai-completions'
  return ''
}

/**
 * Route id sanitization: lowercase letters/digits/hyphens, everything else collapsed to a hyphen (POSIX identifier style).
 * @param raw - candidate route id (usually the catalog provider id).
 * @returns the sanitized route id.
 */
export function sanitizeRouteId(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/**
 * Build the initial draft for one provider (all defaults in place; the user only checks it and fills in the key).
 * @param provider - the provider summary from the catalog.
 * @returns the complete initial draft for that provider.
 */
export function defaultDraft(provider: CatalogProviderSummary): ProviderDraft {
  return {
    routeId: sanitizeRouteId(provider.id),
    displayName: provider.name ?? provider.id,
    api: defaultProtocol(provider.npm),
    baseURL: provider.api ?? '',
    apiKeyEnv: provider.env?.[0] ?? '',
    apiKey: '',
    headersText: '',
    bodyText: '',
    modelMode: 'all',
    modelIds: [],
  }
}

/**
 * Parse a JSON object text field; empty text returns undefined, a non-object throws (the caller normalizes the copy).
 * @param text - the user-entered JSON object text.
 * @returns the parsed object; undefined for empty text.
 * @throws {Error} the text is not JSON or is not an object.
 */
export function parseJsonObjectField(text: string): Record<string, JsonValue> | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const value: unknown = JSON.parse(trimmed)
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw /* plain-error: legacy */ new Error('not an object')
  }
  return value as Record<string, JsonValue>
}

/**
 * Apply the field values every route draft carries; empty text fields stay absent so schema defaults apply.
 * @param route - route value being built.
 * @param draft - the draft supplying display name, endpoint, key reference, headers, and body.
 */
export function applyDraftFields(
  route: Record<string, JsonValue>,
  draft: {
    readonly displayName: string
    readonly baseURL: string
    readonly apiKeyEnv: string
    readonly headersText: string
    readonly bodyText: string
  },
): void {
  if (draft.displayName.trim() !== '') route.displayName = draft.displayName.trim()
  if (draft.baseURL.trim() !== '') route.baseURL = draft.baseURL.trim()
  if (draft.apiKeyEnv.trim() !== '') route.apiKeyEnv = draft.apiKeyEnv.trim()
  const headers = parseJsonObjectField(draft.headersText)
  if (headers !== undefined) route.headers = headers
  const body = parseJsonObjectField(draft.bodyText)
  if (body !== undefined) route.body = body
}

/**
 * Materialize one route configuration (the value written into llm-pi-ai's providers.<routeId>).
 * Empty string fields are always absent — the route schema defaults take over;
 * subset mode materializes the checked catalog models into a manual models table (fully overriding catalog data).
 * @param providerId - catalog provider id (the catalog reference's provider part: the link between route and catalog).
 * @param draft - the provider draft on the page.
 * @param models - the catalog models materializable for this provider.
 * @returns the route value written into llm-pi-ai's providers dict.
 */
export function materializeRoute(
  providerId: string,
  draft: ProviderDraft,
  models: readonly CatalogModelSummary[],
): JsonValue {
  const route: Record<string, JsonValue> = {
    api: draft.api,
    catalog: `models-dev:${providerId}`,
  }
  applyDraftFields(route, draft)
  if (draft.modelMode === 'subset' && draft.modelIds.length > 0) {
    route.models = models
      .filter(model => draft.modelIds.includes(model.id))
      .map(model => ({
        id: model.id,
        ...(model.name === undefined ? {} : { name: model.name }),
        ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
        ...(model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens }),
        ...(model.inputModalities === undefined ? {} : { input: model.inputModalities }),
      }))
  }
  return route
}

/**
 * Draft validation: returns the location key of the first error (the caller maps it to copy); undefined when valid.
 * @param draft - the provider draft being submitted.
 * @returns the location key of the first invalid field; undefined when all fields are valid.
 */
export function draftError(draft: ProviderDraft): 'protocol' | 'headers' | 'body' | undefined {
  if (draft.api === '') return 'protocol'
  try {
    parseJsonObjectField(draft.headersText)
  } catch {
    return 'headers'
  }
  try {
    parseJsonObjectField(draft.bodyText)
  } catch {
    return 'body'
  }
  return undefined
}
