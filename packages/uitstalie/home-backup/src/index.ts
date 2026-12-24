/**
 * Public entry of the home-backup package: the Cordis plugin (`name`, `Config`, `apply`), the stable code
 * atoms for snapshots, listing, verification, restore planning/execution, and the shared destination and
 * ownership checks used by the host uninstall cleanup.
 * @module @deepseek-ai/dsh-home-backup
 */

export {
  apply, Config, DEFAULT_HOME_PATHS, DEFAULT_INITIAL_DELAY_MS, DEFAULT_INTERVAL_MS, DEFAULT_RETAIN, defaultDestination,
  name,
} from './api.ts'
export type { Config as HomeBackupConfig } from './api.ts'
export {
  backupNow, CREDENTIALS_FILENAME, MANIFEST_FILENAME, PROFILE_CONFIG_FILES, pruneSnapshots, readLatestSnapshotInventory,
  runBackup, SNAPSHOT_FORMAT, SNAPSHOT_PREFIX, snapshot, snapshotName,
} from './backup.ts'
export type {
  BackupRequest, BackupResult, BackupSelection, BackupSnapshot, EntrySize, HomeEntry, PruneRequest,
} from './backup.ts'
export {
  assertSafeBackupDestination, canonicalizeBackupPath, isUnsafeBackupDestination, joinWithinRoot, pathKey,
} from './destination.ts'
export { HomeBackupError } from './errors.ts'
export type { HomeBackupErrorCode, RollbackFailureDetail } from './errors.ts'
export {
  acquireHomeInstanceLease, probeHomeUsage, withOfflineHomeLock,
} from './home-lease.ts'
export type { HomeUsageProbe } from './home-lease.ts'
export {
  inspectSnapshotDirectory, isOwnedSnapshotDirectory, scanOwnedSnapshots, scanSnapshotCandidates,
} from './ownership.ts'
export type { OwnedSnapshot, SnapshotOwnership, SnapshotScanOptions } from './ownership.ts'
export {
  executeOfflineRestore, executeRestore, executeRestoreWithDigest, planRestore,
} from './restore.ts'
export { homeBackupTool, HOME_BACKUP_TOOL_NAME } from './tools.ts'
export type { HomeBackupToolSettings } from './tools.ts'
export type {
  ManifestFilename, RestoreConflict, RestoreExecuteOptions, RestoreFileOperation, RestorePlan, RestoreRequest,
  RestoreResult, SnapshotFileRecord, SnapshotFileRole, SnapshotIntegrity, SnapshotListItem, SnapshotListResult,
  SnapshotManifest, SnapshotManifestV1, SnapshotManifestV2, SnapshotPrefix, SnapshotProblem, SnapshotRequest,
  SnapshotVerification,
} from './types.ts'
export { listSnapshots, verifySnapshot } from './verify.ts'
