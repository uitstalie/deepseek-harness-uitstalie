/**
 * Draft shape and pure mapping functions for editing "my routes" (data/logic separation).
 * RouteDraft carries everything in the edit form; draftToRoute materializes it back into
 * the llm-pi-ai provider configuration (empty strings are always absent — schema defaults take over).
 *
 * @module @deepseek-ai/dsh-client-ui-models-dev/route-edit
 */

import type { JsonValue } from '@deepseek-ai/dsh-models-dev'
import type { PiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import { PROTOCOLS, applyDraftFields, parseJsonObjectField, type ProtocolName } from './draft.ts'

export { PROTOCOLS } from './draft.ts'

/** Route edit draft (the complete carrier of the edit form; empty text field = absent). */
export interface RouteDraft {
  /** Display name. */
  displayName: string
  /** Wire protocol; empty keeps the installed catalog's protocol on a catalog route. */
  api: ProtocolName | ''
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

/** Whether a string names one of the protocols the edit form offers. */
function isProtocol(value: string | undefined): value is ProtocolName {
  return value !== undefined && (PROTOCOLS as readonly string[]).includes(value)
}

/**
 * Route configuration → edit draft (models/catalog and other fields outside the v1 edit surface are kept as-is by the caller).
 * @param route - the current effective route configuration.
 * @returns the edit draft for that route.
 */
export function routeToDraft(route: PiAiProviderProfile): RouteDraft {
  return {
    displayName: route.displayName ?? '',
    api: isProtocol(route.api) ? route.api : '',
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
