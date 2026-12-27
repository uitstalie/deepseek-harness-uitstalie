/**
 * Loader entry of the home-backup plugin: the function plugin exports and its public types.
 * Snapshot, destination, ownership, restore, and verification helpers live in their own modules.
 * @module @deepseek-ai/dsh-home-backup
 */

export { apply, Config, name } from './api.ts'
export type { Config as HomeBackupConfig } from './api.ts'
export type {
  BackupRequest, BackupResult, BackupSelection, BackupSnapshot, EntrySize, HomeEntry, PruneRequest,
} from './backup.ts'
export { HomeBackupError } from './errors.ts'
export type { HomeBackupErrorCode, RollbackFailureDetail } from './errors.ts'
export type { HomeUsageProbe } from './home-lease.ts'
export type { OwnedSnapshot, SnapshotOwnership, SnapshotScanOptions } from './ownership.ts'
export type { HomeBackupToolSettings } from './tools.ts'
export type {
  ManifestFilename, RestoreConflict, RestoreExecuteOptions, RestoreFileOperation, RestorePlan, RestoreRequest,
  RestoreResult, SnapshotFileRecord, SnapshotFileRole, SnapshotIntegrity, SnapshotListItem, SnapshotListResult,
  SnapshotManifest, SnapshotManifestV1, SnapshotManifestV2, SnapshotPrefix, SnapshotProblem, SnapshotRequest,
  SnapshotVerification,
} from './types.ts'
