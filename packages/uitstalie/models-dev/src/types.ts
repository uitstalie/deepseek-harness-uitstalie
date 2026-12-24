/**
 * models-dev 的 Remote 边界类型（@Remote 方法的 wire 载荷）。
 * Typert 契约：边界类型必须从一个公开的非根 type 子路径导出
 * （dsh-llm 的 ./types 同款）；本文件只放类型，不放运行时代码。
 *
 * @module @deepseek-ai/dsh-models-dev/types
 */

import type { JsonValue } from './catalog.ts'
export type { JsonValue } from './catalog.ts'

/** One wire protocol an llm-pi-ai provider route can name. */
export type ProtocolName = 'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'google-generative-ai'

/** Model subset mode: all = follow the catalog; subset = materialize the chosen catalog models. */
export type ModelMode = 'all' | 'subset'

/**
 * 目录提供商摘要（@Remote 查询面；models.dev 设置页的列表行）。
 * 字段全部是 JSON 纯数据，协议方言（npm）与端点（api）是物化路由时的
 * 默认协议与默认 baseURL 来源。
 */
export interface CatalogProviderSummary {
  /** models.dev provider id（如 "deepseek"）。 */
  id: string
  /** 显示名。 */
  name?: string
  /** 协议方言（AI SDK 包名，如 "@ai-sdk/openai-compatible"）。 */
  npm?: string
  /** 目录给的 baseURL（可含 ${ENV_VAR} 插值）。 */
  api?: string
  /** 认证所需的环境变量名数组（目录自报；apiKeyRef 的默认值来源）。 */
  env?: string[]
  /** 该提供商的模型数。 */
  modelCount: number
}

/**
 * 目录模型摘要（@Remote 查询面；设置页的模型子集勾选行）。
 */
export interface CatalogModelSummary {
  /** 模型 id。 */
  id: string
  /** 显示名。 */
  name?: string
  /** 上下文窗口（token）。 */
  contextWindow?: number
  /** 最大输出 token。 */
  maxTokens?: number
  /** 输入模态（如 ["text","image"]）。 */
  inputModalities?: string[]
  /** 是否支持思考。 */
  reasoning?: boolean
}

/**
 * One editable route draft. The host owns the defaults, validation, and
 * materialization; callers only send the fields the user edited.
 */
export type ProviderDraft = {
  /** Target route id in `llm-pi-ai.providers`; blank or invalid ids are rejected. */
  routeId: string
  /** Display name; blank omits the field and keeps the route id fallback. */
  displayName: string
  /** Wire protocol; blank is rejected when saving. */
  api: ProtocolName | ''
  /** Endpoint; blank omits the field and uses the protocol/catalog default. */
  baseURL: string
  /** Credential reference name; blank keeps the route unauthenticated. */
  apiKeyEnv: string
  /** One-time secret sent only to the credentials service; never stored in settings or returned. */
  apiKey: string
  /** Extra request headers as a JSON object text field; blank means none. */
  headersText: string
  /** Extra top-level request body fields as a JSON object text field; blank means none. */
  bodyText: string
  /** Model subset mode. */
  modelMode: ModelMode
  /** Catalog model ids selected in subset mode. */
  modelIds: string[]
}

/** Editor metadata owned by the host: the protocols its validator accepts. */
export interface RouteEditorMeta {
  /** Accepted wire protocol names in dropdown order. */
  readonly protocols: readonly ProtocolName[]
}

/** One field-level validation or conflict finding for a draft. */
export interface RouteIssue {
  /** Catalog provider key the draft was submitted under. */
  readonly providerId: string
  /** Field path (`routeId`, `api`, `headers`, `apiKeyEnv`, ...); `drafts` for batch-level findings. */
  readonly field: string
  /** Stable machine code for this finding. */
  readonly code: string
  /** Human diagnostic that never contains a secret value. */
  readonly message: string
}

/** Read-only result of validating and materializing a batch; contains no API-key value. */
export interface RouteBatchPreview {
  /** Settings namespace the batch targets. */
  readonly settingsNamespace: 'llm-pi-ai'
  /** Revision read for this preview; the commit reads a fresh revision and writes conditionally. */
  readonly expectedRevision: number
  /** Materialized route values keyed by target route id; never carries `apiKey`. */
  readonly routes: Readonly<Record<string, JsonValue>>
  /** Credentials that the commit will create; secret values are not included. */
  readonly credentials: readonly RouteCredentialPlan[]
}

/** One credential creation planned by a route batch (reference only, no secret). */
export interface RouteCredentialPlan {
  /** Catalog provider key. */
  readonly providerId: string
  /** Target route id. */
  readonly routeId: string
  /** Credential reference name to create. */
  readonly ref: string
}

/** Successful batch receipt: created route ids and credential references, never values. */
export interface RouteBatchReceipt {
  /** Settings namespace written. */
  readonly settingsNamespace: 'llm-pi-ai'
  /** Route ids created by this commit. */
  readonly routeIds: readonly string[]
  /** Credential references created by this commit. */
  readonly credentialRefs: readonly string[]
  /** Settings revision after the commit. */
  readonly revision: number
}

/** Outcome of reverting one credential created by a failed batch. */
export interface CredentialRollbackReport {
  /** Credential reference name. */
  readonly ref: string
  /** `removed`/`absent` are clean; `changed`/`failed` mean another value was preserved and reported. */
  readonly outcome: 'removed' | 'absent' | 'changed' | 'failed'
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** A single catalog provider lookup named no known provider. */
    'modelsDev/provider-unknown': { readonly providerId: string }
    /** Draft validation or preflight conflicts; every finding names its field and contains no secret. */
    'modelsDev/route-invalid': { readonly issues: readonly RouteIssue[] }
    /** The settings namespace revision changed before the conditional write or rollback. */
    'modelsDev/route-conflict': { readonly routeIds: readonly string[]; readonly reason: 'revision' }
    /** A required host service or the llm-pi-ai namespace is unavailable. */
    'modelsDev/service-unavailable': { readonly service: 'settings' | 'credentials'; readonly message: string }
    /** A credential write failed and the batch was completely rolled back. */
    'modelsDev/credential-failed': { readonly ref: string; readonly message: string }
    /** The settings write failed before any credential was written. */
    'modelsDev/commit-failed': { readonly message: string }
    /** A later credential step failed and rollback could not restore or confirm the prior state. */
    'modelsDev/rollback-failed': {
      readonly failedRef: string
      readonly message: string
      readonly settingsRestored: boolean
      readonly settingsRevision?: number
      readonly settingsError?: string
      readonly credentials: readonly CredentialRollbackReport[]
    }
  }
}
