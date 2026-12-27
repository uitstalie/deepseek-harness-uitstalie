/**
 * Library operations of the home-backup package.
 *
 * The plugin entry keeps only the Loader fields, its error class, and public
 * types; other shells call the snapshot, restore, and verification operations
 * through this subpath without mounting the plugin.
 * @module @deepseek-ai/dsh-home-backup/operations
 */

export {
  DEFAULT_HOME_PATHS, DEFAULT_INITIAL_DELAY_MS, DEFAULT_INTERVAL_MS, DEFAULT_RETAIN, defaultDestination,
} from './api.ts'
export {
  backupNow, CREDENTIALS_FILENAME, MANIFEST_FILENAME, PROFILE_CONFIG_FILES, pruneSnapshots, readLatestSnapshotInventory,
  runBackup, SNAPSHOT_FORMAT, SNAPSHOT_PREFIX, snapshot, snapshotName,
} from './backup.ts'
export {
  assertSafeBackupDestination, canonicalizeBackupPath, isUnsafeBackupDestination, joinWithinRoot, pathKey,
} from './destination.ts'
export { HomeBackupError } from './errors.ts'
export { acquireHomeInstanceLease, probeHomeUsage, withOfflineHomeLock } from './home-lease.ts'
export {
  inspectSnapshotDirectory, isOwnedSnapshotDirectory, scanOwnedSnapshots, scanSnapshotCandidates,
} from './ownership.ts'
export { executeOfflineRestore, executeRestore, executeRestoreWithDigest, planRestore } from './restore.ts'
export { homeBackupTool, HOME_BACKUP_TOOL_NAME } from './tools.ts'
export { listSnapshots, verifySnapshot } from './verify.ts'
