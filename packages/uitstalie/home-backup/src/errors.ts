/**
 * Typed failures of the home-backup capability. Codes are stable identifiers
 * for hosts, tools, and tests; messages never contain credential file content.
 * @module @deepseek-ai/dsh-home-backup/errors
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Machine-routable failure codes raised by home-backup atoms. */
export type HomeBackupErrorCode =
  | 'HOME_BACKUP_UNSAFE_DESTINATION'
  | 'HOME_BACKUP_DESTINATION_UNRESOLVED'
  | 'HOME_BACKUP_INVALID_REQUEST'
  | 'HOME_BACKUP_INVALID_SNAPSHOT_NAME'
  | 'HOME_BACKUP_SNAPSHOT_EXISTS'
  | 'HOME_BACKUP_SNAPSHOT_NOT_FOUND'
  | 'HOME_BACKUP_SNAPSHOT_CORRUPT'
  | 'HOME_BACKUP_SNAPSHOT_FOREIGN'
  | 'HOME_BACKUP_SNAPSHOT_UNVERIFIED'
  | 'HOME_BACKUP_SELECTION_INVALID'
  | 'HOME_BACKUP_CREDENTIALS_UNAVAILABLE'
  | 'HOME_BACKUP_PLAN_STALE'
  | 'HOME_BACKUP_TARGET_CONFLICT'
  | 'HOME_BACKUP_HOME_ACTIVE'
  | 'HOME_BACKUP_HOME_BUSY'
  | 'HOME_BACKUP_RESTORE_FAILED'
  | 'HOME_BACKUP_ROLLBACK_FAILED'
  | 'HOME_BACKUP_CLEANUP_FAILED'
  | 'HOME_BACKUP_UNSUPPORTED_LINK'

/** Structured detail of a restore rollback that could not confirm the original target. */
export interface RollbackFailureDetail {
  /** Rollback copy directory retained for manual recovery. */
  readonly rollbackDirectory: string
  /** Files whose original content was restored and verified. */
  readonly restored: readonly string[]
  /** Files or directories whose rollback action failed or could not be confirmed. */
  readonly failed: readonly string[]
  /** Applied files that were not attempted after a failure. */
  readonly pending: readonly string[]
  /** Failure reported by the original restore operation. */
  readonly cause: string
}

/** One failure class for every home-backup atom, carrying a stable code and optional structured details. */
export class HomeBackupError extends HarnessError {
  /** Machine-readable details that callers may inspect without parsing the message. */
  readonly details: Readonly<Record<string, unknown>> | undefined

  /**
   * @param code - stable failure code.
   * @param message - actionable description without secret content.
   * @param options - optional cause and structured details.
   */
  constructor(
    code: HomeBackupErrorCode,
    message: string,
    options?: ErrorOptions & { readonly details?: Readonly<Record<string, unknown>> },
  ) {
    super(message, code, options)
    this.name = 'HomeBackupError'
    this.details = options?.details
  }
}
