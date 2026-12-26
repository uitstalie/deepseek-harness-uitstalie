/**
 * Ownership judgment for snapshot directories, shared with the native host
 * uninstall cleanup. Wrappers here map the shared path errors to this
 * package's stable error codes.
 * @module @deepseek-ai/dsh-home-backup/ownership
 */

import {
  inspectSnapshotDirectory, isOwnedSnapshotDirectory, scanOwnedSnapshots as sharedScanOwnedSnapshots,
  scanSnapshotCandidates as sharedScanSnapshotCandidates, SnapshotPathError,
} from '@deepseek-ai/dsh-bundled-plugins'
import type { OwnedSnapshot, SnapshotOwnership, SnapshotScanOptions } from '@deepseek-ai/dsh-bundled-plugins'
import { HomeBackupError } from './errors.ts'

export { inspectSnapshotDirectory, isOwnedSnapshotDirectory }
export type { OwnedSnapshot, SnapshotOwnership, SnapshotScanOptions }

/**
 * Scan every direct child whose name starts with the snapshot prefix and judge ownership with the shared rule.
 * @param destination - directory holding snapshots.
 * @param home - current Harness home.
 * @param options - optional prefix and manifest file name overrides.
 * @returns candidate judgments sorted by name, oldest first.
 * @throws HomeBackupError when the destination exists but cannot be listed.
 */
export function scanSnapshotCandidates(
  destination: string,
  home: string,
  options: SnapshotScanOptions = {},
): SnapshotOwnership[] {
  try {
    return sharedScanSnapshotCandidates(destination, home, options)
  } catch (error) {
    if (error instanceof SnapshotPathError) {
      throw new HomeBackupError('HOME_BACKUP_INVALID_REQUEST', error.message, { cause: error })
    }
    throw error
  }
}

/**
 * Return owned snapshots for this plugin and home using the shared ownership judgment. Format-1 manifests are
 * owned but content-unverified; format-2 manifests are owned and can be verified separately.
 * @param destination - directory holding snapshots.
 * @param home - current Harness home.
 * @param options - optional prefix and manifest file name overrides.
 * @returns owned snapshot references sorted by name, oldest first.
 */
export function scanOwnedSnapshots(
  destination: string,
  home: string,
  options: SnapshotScanOptions = {},
): OwnedSnapshot[] {
  try {
    return sharedScanOwnedSnapshots(destination, home, options)
  } catch (error) {
    if (error instanceof SnapshotPathError) {
      throw new HomeBackupError('HOME_BACKUP_INVALID_REQUEST', error.message, { cause: error })
    }
    throw error
  }
}
