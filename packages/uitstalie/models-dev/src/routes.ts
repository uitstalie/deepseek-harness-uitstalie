/**
 * Host-owned route draft defaults, validation, and materialization for the
 * models.dev catalog. The settings page, agent tool, and RPC methods all call
 * these functions through the modelsDev service; no browser module owns a
 * second copy of the defaults or materialization rules.
 *
 * @module @deepseek-ai/dsh-models-dev/routes
 */

import { isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import type { JsonValue } from './catalog.ts'
import type {
  CatalogModelSummary,
  CatalogProviderSummary,
  ModelMode,
  ProtocolName,
  ProviderDraft,
  RouteIssue,
} from './types.ts'

/** Wire protocols accepted for a new route, in dropdown order. */
export const ROUTE_PROTOCOLS = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
] as const satisfies readonly ProtocolName[]

/** Route id grammar: lowercase ASCII letters/digits separated by single hyphens. */
export const ROUTE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Whether a value is a plain JSON-style object. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Map a models.dev npm dialect to an llm-pi-ai protocol, or `''` when the
 * dialect cannot be mapped and the user must choose.
 * @param npm - the provider's npm package name in the catalog.
 * @returns the protocol name, or `''` when it cannot be mapped.
 */
export function defaultProtocol(npm: string | undefined): ProtocolName | '' {
  if (npm === undefined) return ''
  if (npm.includes('anthropic')) return 'anthropic-messages'
  if (npm.includes('google')) return 'google-generative-ai'
  if (npm.includes('openai')) return 'openai-completions'
  return ''
}

/**
 * Sanitize a catalog provider id into the default route id: lowercase
 * letters/digits with every other run collapsed to one hyphen.
 * @param raw - candidate route id (usually the catalog provider id).
 * @returns the sanitized route id, possibly empty when the input has no usable characters.
 */
export function sanitizeRouteId(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/**
 * Build the host-owned initial draft for one catalog provider.
 * @param provider - provider summary read from the host catalog.
 * @returns the complete initial draft with catalog defaults in place.
 */
export function buildDefaultDraft(provider: CatalogProviderSummary): ProviderDraft {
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

/** One normalized, validated draft ready for materialization; never includes the secret in public fields. */
export interface PreparedRouteDraft {
  /** Catalog provider key supplied by the batch. */
  readonly providerId: string
  /** Validated target route id. */
  readonly routeId: string
  /** Validated protocol. */
  readonly api: ProtocolName
  /** Trimmed display name; empty means omit. */
  readonly displayName: string
  /** Trimmed endpoint; empty means omit. */
  readonly baseURL: string
  /** Trimmed credential reference; empty means omit. */
  readonly apiKeyEnv: string
  /** Parsed header object, present when non-blank text was supplied. */
  readonly headers: Record<string, string> | undefined
  /** Parsed request-body object, present when non-blank text was supplied. */
  readonly body: Record<string, JsonValue> | undefined
  /** Model subset mode. */
  readonly modelMode: ModelMode
  /** Selected catalog model ids. */
  readonly modelIds: readonly string[]
  /** Credential creation plan; the value is used only for the credentials write and rollback. */
  readonly credential: { readonly ref: string; readonly value: string } | undefined
}

/** Result of normalizing and validating one raw draft. */
export interface PreparedDraftResult {
  /** Present only when the draft has no validation issue. */
  readonly prepared?: PreparedRouteDraft
  /** Every field-level issue found; never contains a secret value. */
  readonly issues: readonly RouteIssue[]
}

function issue(providerId: string, field: string, code: string, message: string): RouteIssue {
  return { providerId, field, code, message }
}

/**
 * Parse JSON object text without exposing parser text that could quote a
 * secret. Blank text is absent.
 */
function parseObjectText(
  providerId: string,
  field: 'headers' | 'body',
  text: string,
  issues: RouteIssue[],
): Record<string, unknown> | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  let value: unknown
  try {
    value = JSON.parse(trimmed)
  } catch {
    issues.push(issue(providerId, field, 'invalid-json', `${field} must be valid JSON object text`))
    return undefined
  }
  if (!isPlainObject(value)) {
    issues.push(issue(providerId, field, 'not-object', `${field} must be a JSON object`))
    return undefined
  }
  return value
}

/** Validate every member of a request-body JSON object and report a path without its value. */
function validateJsonValue(providerId: string, value: unknown, path: string, issues: RouteIssue[]): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return
    issues.push(issue(providerId, 'body', 'invalid-json-value', `body.${path} must be a finite JSON number`))
    return
  }
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) validateJsonValue(providerId, entry, `${path}[${String(index)}]`, issues)
    return
  }
  if (isPlainObject(value)) {
    for (const [key, entry] of Object.entries(value)) validateJsonValue(providerId, entry, path === '' ? key : `${path}.${key}`, issues)
    return
  }
  issues.push(issue(providerId, 'body', 'invalid-json-value', `body.${path} must be a JSON value`))
}

/**
 * Normalize and validate one draft against host catalog data. Missing fields
 * inherit the host default draft; explicitly blank or invalid values fail.
 * @param providerId - catalog provider key the draft is submitted under.
 * @param raw - untrusted draft value from a wire/tool boundary.
 * @param defaults - host default draft for the provider.
 * @param models - host catalog model summaries for the provider.
 * @returns the prepared draft when valid, and every issue found.
 */
export function prepareDraft(
  providerId: string,
  raw: unknown,
  defaults: ProviderDraft,
  models: readonly CatalogModelSummary[],
): PreparedDraftResult {
  const issues: RouteIssue[] = []
  if (!isPlainObject(raw)) {
    issues.push(issue(providerId, 'drafts', 'invalid-draft', 'draft must be a JSON object'))
    return { issues }
  }
  const readString = (field: keyof ProviderDraft, fallback: string): string => {
    const value = raw[field]
    if (value === undefined) return fallback
    if (typeof value !== 'string') {
      issues.push(issue(providerId, field, 'invalid-type', `${field} must be a string`))
      return fallback
    }
    return value
  }
  const routeIdRaw = readString('routeId', defaults.routeId)
  const displayNameRaw = readString('displayName', defaults.displayName)
  const apiRaw = readString('api', defaults.api)
  const baseURLRaw = readString('baseURL', defaults.baseURL)
  const apiKeyEnvRaw = readString('apiKeyEnv', defaults.apiKeyEnv)
  const apiKeyRaw = readString('apiKey', defaults.apiKey)
  const headersText = readString('headersText', defaults.headersText)
  const bodyText = readString('bodyText', defaults.bodyText)

  let modelMode: ModelMode = defaults.modelMode
  const rawModelMode = raw['modelMode']
  if (rawModelMode !== undefined) {
    if (rawModelMode === 'all' || rawModelMode === 'subset') modelMode = rawModelMode
    else issues.push(issue(providerId, 'modelMode', 'invalid-model-mode', 'modelMode must be "all" or "subset"'))
  }
  let modelIds: readonly string[] = defaults.modelIds
  const rawModelIds = raw['modelIds']
  if (rawModelIds !== undefined) {
    if (!Array.isArray(rawModelIds) || rawModelIds.some(id => typeof id !== 'string')) {
      issues.push(issue(providerId, 'modelIds', 'invalid-model-ids', 'modelIds must be an array of strings'))
      modelIds = []
    } else {
      modelIds = rawModelIds as string[]
    }
  }

  const routeId = routeIdRaw.trim()
  if (routeId === '') {
    issues.push(issue(providerId, 'routeId', 'route-id-required', 'routeId is required and cannot be blank'))
  } else if (!ROUTE_ID_PATTERN.test(routeId)) {
    issues.push(issue(
      providerId, 'routeId', 'route-id-invalid',
      `routeId ${JSON.stringify(routeId)} is invalid; use lowercase letters, digits, and single hyphens between segments`,
    ))
  }

  if (apiRaw === '') {
    issues.push(issue(providerId, 'api', 'protocol-required', 'api protocol is required'))
  } else if (!(ROUTE_PROTOCOLS as readonly string[]).includes(apiRaw)) {
    issues.push(issue(providerId, 'api', 'protocol-invalid', `api protocol ${JSON.stringify(apiRaw)} is not supported`))
  }

  const apiKeyEnv = apiKeyEnvRaw.trim()
  if (apiKeyEnv !== '' && !isCredentialRefName(apiKeyEnv)) {
    issues.push(issue(providerId, 'apiKeyEnv', 'invalid-credential-ref', `apiKeyEnv ${JSON.stringify(apiKeyEnv)} is not a valid credential reference`))
  }

  let headers: Record<string, string> | undefined
  const parsedHeaders = parseObjectText(providerId, 'headers', headersText, issues)
  if (parsedHeaders !== undefined) {
    headers = {}
    for (const [name, value] of Object.entries(parsedHeaders)) {
      if (typeof value !== 'string') {
        issues.push(issue(providerId, 'headers', 'header-value-not-string', `headers[${JSON.stringify(name)}] must be a string`))
        continue
      }
      try {
        new Headers([[name, value]])
      } catch {
        issues.push(issue(
          providerId, 'headers', 'invalid-header',
          `headers[${JSON.stringify(name)}] is not a valid HTTP header name or value`,
        ))
        continue
      }
      headers[name] = value
    }
  }

  let body: Record<string, JsonValue> | undefined
  const parsedBody = parseObjectText(providerId, 'body', bodyText, issues)
  if (parsedBody !== undefined) {
    validateJsonValue(providerId, parsedBody, '', issues)
    body = parsedBody as Record<string, JsonValue>
  }

  if (modelMode === 'subset' && modelIds.length > 0) {
    const known = new Set(models.map(model => model.id))
    const reported = new Set<string>()
    for (const modelId of modelIds) {
      if (known.has(modelId) || reported.has(modelId)) continue
      reported.add(modelId)
      issues.push(issue(
        providerId, 'modelIds', 'unknown-model',
        `model ${JSON.stringify(modelId)} is not in catalog provider ${JSON.stringify(providerId)}`,
      ))
    }
  }

  const apiKey = apiKeyRaw.trim()
  let credential: { readonly ref: string; readonly value: string } | undefined
  if (apiKey !== '') {
    if (apiKeyEnv === '') {
      issues.push(issue(providerId, 'apiKey', 'api-key-requires-ref', 'apiKey requires a non-empty apiKeyEnv credential reference'))
    } else if (isCredentialRefName(apiKeyEnv)) {
      credential = { ref: apiKeyEnv, value: apiKey }
    }
  }

  if (issues.length > 0) return { issues }
  return {
    prepared: {
      providerId,
      routeId,
      api: apiRaw as ProtocolName,
      displayName: displayNameRaw.trim(),
      baseURL: baseURLRaw.trim(),
      apiKeyEnv,
      headers,
      body,
      modelMode,
      modelIds: [...modelIds],
      credential,
    },
    issues,
  }
}

/**
 * Materialize one validated draft into the value written at
 * `llm-pi-ai.providers.<routeId>`. The model table comes only from the host
 * catalog summaries passed by the service, never from caller-submitted data.
 * @param prepared - validated route draft.
 * @param models - host catalog model summaries for the provider.
 * @returns the route configuration value without any one-time secret.
 */
export function materializeRoute(
  prepared: PreparedRouteDraft,
  models: readonly CatalogModelSummary[],
): Record<string, JsonValue> {
  const route: Record<string, JsonValue> = {
    api: prepared.api,
    catalog: `models-dev:${prepared.providerId}`,
  }
  if (prepared.displayName !== '') route.displayName = prepared.displayName
  if (prepared.baseURL !== '') route.baseURL = prepared.baseURL
  if (prepared.apiKeyEnv !== '') route.apiKeyEnv = prepared.apiKeyEnv
  if (prepared.headers !== undefined) route.headers = prepared.headers
  if (prepared.body !== undefined) route.body = prepared.body
  if (prepared.modelMode === 'subset' && prepared.modelIds.length > 0) {
    const chosen = new Set(prepared.modelIds)
    route.models = models
      .filter(model => chosen.has(model.id))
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
 * Replace every occurrence of a secret value in a diagnostic with a marker so
 * provider or service errors cannot echo the one-time API key.
 * @param message - diagnostic text from an untrusted failure path.
 * @param secrets - secret values supplied in the current batch.
 * @returns the sanitized diagnostic.
 */
export function redactSecretValues(message: string, secrets: readonly string[]): string {
  let result = message
  for (const secret of secrets) {
    if (secret.length > 0) result = result.split(secret).join('[redacted]')
  }
  return result
}
