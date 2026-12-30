/**
 * Typed failures for the FWK refresh shell and its project_overview item.
 * @module @deepseek-ai/dsh-refresh/errors
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable refresh failure codes reported at the deciding boundary. */
export type RefreshToolErrorCode =
  | 'REFRESH_SESSION_UNAVAILABLE'
  | 'REFRESH_WORKSPACE_UNAVAILABLE'
  | 'REFRESH_ITEM_UNKNOWN'
  | 'REFRESH_FS_UNAVAILABLE'
  | 'REFRESH_TARGET_INVALID'
  | 'REFRESH_STATE_INVALID'
  | 'REFRESH_STATE_WRITE_FAILED'
  | 'REFRESH_REGISTRATION_INVALID'

/** Refresh failure carrying an actionable message and stable code. */
export class RefreshToolError extends HarnessError {
  /**
   * @param message - readable diagnostic naming the rejected condition.
   * @param code - stable failure code.
   */
  constructor(message: string, override readonly code: RefreshToolErrorCode) {
    super(message, code)
    this.name = 'RefreshToolError'
  }
}
