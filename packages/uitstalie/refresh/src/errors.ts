/**
 * Typed failures reported by the FWK refresh tool before a file is written.
 * @module @deepseek-ai/dsh-refresh/errors
 */

/** Stable failure codes of a refused refresh operation. */
export type RefreshErrorCode =
  | 'REFRESH_WORKSPACE_UNAVAILABLE'
  | 'REFRESH_OWNER_INVALID'
  | 'REFRESH_OWNER_CONFLICT'
  | 'REFRESH_PATH_REJECTED'

/** A refresh operation refused before changing the workspace. */
export class RefreshError extends Error {
  /**
   * @param code - stable failure code.
   * @param message - diagnostic naming the refused owner, path, or workspace.
   */
  constructor(readonly code: RefreshErrorCode, message: string) {
    super(message)
    this.name = 'RefreshError'
  }
}
