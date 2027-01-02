/**
 * Typed refresh failures. Each failure is reported at the boundary that decided
 * it; callers never convert a failed read into an empty target list.
 * @module @deepseek-ai/dsh-refresh-core/errors
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable refresh failure codes. */
export type RefreshErrorCode =
  | 'REFRESH_INVALID_ARGUMENT'
  | 'REFRESH_WORKSPACE_UNAVAILABLE'
  | 'REFRESH_SESSION_UNAVAILABLE'
  | 'REFRESH_USER_UNAVAILABLE'
  | 'REFRESH_DOMAIN_UNAVAILABLE'
  | 'REFRESH_SESSION_QUERY_UNAVAILABLE'
  | 'REFRESH_EVIDENCE_INVALID'
  | 'REFRESH_EVIDENCE_NOT_FOUND'
  | 'REFRESH_EVIDENCE_READ_FAILED'
  | 'REFRESH_CANDIDATE_UNKNOWN'
  | 'REFRESH_CANDIDATE_EXPIRED'
  | 'REFRESH_CANDIDATE_USED'
  | 'REFRESH_CANDIDATE_BOUND'
  | 'REFRESH_CANDIDATE_DUPLICATE'
  | 'REFRESH_READ_ONLY'
  | 'REFRESH_ARCHIVE_FAILED'
  | 'REFRESH_AUDIT_FAILED'
  | 'REFRESH_STALE'

/** Refresh failure carrying an actionable message and stable code. */
export class RefreshError extends HarnessError {
  /**
   * @param message - readable diagnostic naming the rejected condition.
   * @param code - stable failure code.
   * @param options - original failure when translating another error.
   */
  constructor(message: string, override readonly code: RefreshErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'RefreshError'
  }
}

/**
 * Read the machine code from any thrown value.
 * @param error - thrown value.
 * @returns the string code when one is present.
 */
export function errorCodeOf(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return undefined
}

/**
 * Render one thrown value as a readable diagnostic.
 * @param error - thrown value.
 * @returns the error message or its string form.
 */
export function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
