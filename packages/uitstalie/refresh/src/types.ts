/**
 * Shared types for the refresh validation shell, item registration, and project_overview checks.
 * @module @deepseek-ai/dsh-refresh/types
 */

import type { Session } from '@deepseek-ai/dsh-session'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** Registered workspace identity bound to one refresh call. */
export interface RefreshWorkspace {
  /** Registered workspace id. */
  readonly id: string
  /** Workspace root path. */
  readonly path: string
}

/** One item-defined parameter description returned by refresh help. */
export interface RefreshItemParameter {
  /** Parameter name. */
  readonly name: string
  /** Parameter JSON type name. */
  readonly type: string
  /** Whether the item requires this parameter. */
  readonly required: boolean
  /** Parameter meaning and accepted values. */
  readonly description: string
}

/** Execution context passed to one registered validation item. */
export interface RefreshItemInvocation {
  /** Raw item-defined parameters; the shell passes them through unchanged. */
  readonly params: JsonValue | undefined
  /** Caller's registered workspace. */
  readonly workspace: RefreshWorkspace
  /** Calling session. */
  readonly session: Session
  /** Cancellation signal for the call. */
  readonly signal: AbortSignal
}

/** Outcome of one validation-item call. */
export type RefreshValidationStatus = 'ok' | 'needs_changes'

/** Fixed result returned by a validation item. */
export interface RefreshValidationResult {
  /** `ok` when all checks pass; `needs_changes` when a target is missing or violates a rule. */
  readonly status: RefreshValidationStatus
  /** Complete caller-facing result text: pass notice or per-violation fixes. */
  readonly message: string
}

/** One registered validation item owned by a subplugin. */
export interface RefreshItemRegistration {
  /** Registered item name used to select the item. */
  readonly name: string
  /** Owner that defines the item. */
  readonly owner: string
  /** Short description shown by list and help. */
  readonly description: string
  /** Item-defined parameters returned by help; omit when the item takes none. */
  readonly parameters?: readonly RefreshItemParameter[]
  /** Content and organization writing rules shown by help. */
  readonly writingRules?: readonly string[]
  /** Validate the item and return its overall status and message; read failures and internal errors are thrown. */
  execute(invocation: RefreshItemInvocation): Promise<RefreshValidationResult>
}

/** Registration surface provided as `ctx.refresh`. */
export interface RefreshService {
  /**
   * Register one validation item while the owner is mounted.
   * @param item - item definition, parameters, writing rules, and validation operation.
   * @returns disposer that removes the registration.
   */
  register(item: RefreshItemRegistration): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Refresh validation item registration surface. */
    refresh: RefreshService
  }
}
