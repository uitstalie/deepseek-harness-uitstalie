/** Typed failures of read-only workspace-file operations. */
import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable codes reported by workspace-file at the deciding boundary. */
export type WorkspaceFileErrorCode = 'WORKSPACE_FILE_REFRESH_UNAVAILABLE' | 'WORKSPACE_FILE_WORKSPACE_UNAVAILABLE' | 'WORKSPACE_FILE_RECORD_CORRUPT'

/** A read-only workspace-file operation failed or lacks a required service. */
export class WorkspaceFileError extends HarnessError {
  /**
   * @param message - readable diagnostic naming the missing or invalid object.
   * @param code - stable failure code.
   */
  constructor(message: string, override readonly code: WorkspaceFileErrorCode) {
    super(message, code)
    this.name = 'WorkspaceFileError'
  }
}
