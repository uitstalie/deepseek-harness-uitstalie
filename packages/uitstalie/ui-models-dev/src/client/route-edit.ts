/**
 * Draft shape and pure mapping functions for editing existing routes in the
 * "my routes" area. New-route defaults, validation, materialization, and
 * submission are owned by the host modelsDev route service; this module keeps
 * only the existing route edit surface.
 *
 * @module @deepseek-ai/dsh-client-ui-models-dev/route-edit
 */

import type { JsonValue } from '@deepseek-ai/dsh-models-dev'
import type { PiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'

/** Route edit draft (the complete carrier of the edit form; empty text field = absent). */
export interface RouteDraft {
  /** Display name. */
  displayName: string
  /** Wire protocol; empty keeps the installed catalog's protocol on a catalog route. */
  api: string
  /** baseURL (empty = the catalog endpoint). */
  baseURL: string
  /** Credential reference name (empty = no apiKeyEnv). */
  apiKeyEnv: string
  /** Extra request headers (JSON object text). */
  headersText: string
  /** Extra top-level request body fields (JSON object text). */
  bodyText: string
  /** Default max output tokens (empty = absent). */
  defaultMaxTokensText: string
}

/**
 * Parse a JSON object text field for the existing edit surface; empty text
 * returns undefined and a non-object throws.
 * @param text - JSON object text.
 * @returns the parsed object, or undefined for empty text.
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
 * Apply the edit-form fields to a route value; empty text fields stay absent.
 * @param route - route value being built.
 * @param draft - edit draft supplying the edited fields.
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
 * Route configuration → edit draft (models/catalog and other fields outside the v1 edit surface are kept as-is by the caller).
 * @param route - the current effective route configuration.
 * @param protocols - protocols accepted by the host, used to decide whether the existing api is offered by the edit form.
 * @returns the edit draft for that route.
 */
export function routeToDraft(route: PiAiProviderProfile, protocols: readonly string[] = []): RouteDraft {
  return {
    displayName: route.displayName ?? '',
    api: route.api !== undefined && protocols.includes(route.api) ? route.api : '',
    baseURL: route.baseURL ?? '',
    apiKeyEnv: route.apiKeyEnv ?? '',
    headersText: route.headers === undefined || Object.keys(route.headers).length === 0 ? '' : JSON.stringify(route.headers, null, 2),
    bodyText: route.body === undefined || Object.keys(route.body).length === 0 ? '' : JSON.stringify(route.body, null, 2),
    defaultMaxTokensText: route.defaultMaxTokens === undefined ? '' : String(route.defaultMaxTokens),
  }
}

/**
 * Draft validation: returns the location key of the first error; undefined when valid.
 * @param draft - the route draft being saved.
 * @returns the location key of the first invalid field; undefined when all fields are valid.
 */
export function routeDraftError(draft: RouteDraft): 'headers' | 'body' | 'maxTokens' | undefined {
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
  if (draft.defaultMaxTokensText.trim() !== '') {
    const value = Number(draft.defaultMaxTokensText)
    if (!Number.isInteger(value) || value <= 0) return 'maxTokens'
  }
  return undefined
}

/**
 * Materialize the draft into a route configuration. Fields outside the edit surface (models/catalog/
 * retryPolicy/compat/image limits) are carried back as-is from the original route by the caller (see the call site).
 * @param draft - the route draft in the edit form.
 * @returns the route value written into llm-pi-ai's providers dict.
 */
export function draftToRoute(draft: RouteDraft): Record<string, JsonValue> {
  const route: Record<string, JsonValue> = {}
  if (draft.api !== '') route.api = draft.api
  applyDraftFields(route, draft)
  if (draft.defaultMaxTokensText.trim() !== '') route.defaultMaxTokens = Number(draft.defaultMaxTokensText)
  return route
}
