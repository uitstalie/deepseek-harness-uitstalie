/**
 * Stable failure codes of the built-in workspace storage component.
 * @module @deepseek-ai/dsh-workspace-storage/error
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Code of a workspace storage refusal. */
export type WorkspaceStorageCode =
  | 'WORKSPACE_STORAGE_MODE_INVALID'
  | 'WORKSPACE_STORAGE_FACILITY_MISSING'
  | 'WORKSPACE_STORAGE_INDEX_MISSING'
  | 'WORKSPACE_STORAGE_STATE_CORRUPT'
  | 'WORKSPACE_STORAGE_DIVERGED'
  | 'WORKSPACE_STORAGE_COUNTER_CORRUPT'
  | 'WORKSPACE_STORAGE_ROUTE_UNSUPPORTED'
  | 'WORKSPACE_STORAGE_RECORDS_UNMIGRATED'

/**
 * The two workspace storage representations could not be used together: an
 * unusable mode, a missing or corrupt representation, a backend the route
 * cannot serve units from, or two representations that disagree.
 */
export class WorkspaceStorageError extends HarnessError {
  /**
   * @param message - the path, mode value, or difference that failed.
   * @param code - which storage rule refused the call.
   */
  constructor(message: string, code: WorkspaceStorageCode) {
    super(message, code)
    this.name = 'WorkspaceStorageError'
  }
}
