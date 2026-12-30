/**
 * Shared types for the refresh shell, item registration, and project_overview validation.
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

/** Execution context passed to one registered item. */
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

/** One registered sub-maintenance item owned by a subplugin. */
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
  /** Workspace-relative paths or patterns exclusively owned by this item. */
  readonly ownedPaths?: readonly string[]
  /** Validate the item's own parameters and perform the item operation. */
  execute(invocation: RefreshItemInvocation): Promise<JsonValue>
  /** Optional pure text renderer for the item result. */
  render?(result: JsonValue): string
}

/** Registration surface provided as `ctx.refresh`. */
export interface RefreshService {
  /**
   * Register one sub-maintenance item while the owner is mounted.
   * @param item - item definition, parameters, writing rules, and operation.
   * @returns disposer that removes the registration.
   */
  register(item: RefreshItemRegistration): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Refresh sub-maintenance item registration surface. */
    refresh: RefreshService
  }
}
