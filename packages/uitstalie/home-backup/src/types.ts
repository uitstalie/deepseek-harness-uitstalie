/**
 * Shared data types of the home-backup snapshot format and its restore plans.
 * This module contains types only.
 * @module @deepseek-ai/dsh-home-backup/types
 */

/** Prefix of every snapshot directory this package writes. */
export type SnapshotPrefix = 'snapshot-'

/** Manifest file name inside a snapshot; it is not part of the copied home. */
export type ManifestFilename = 'manifest.json'

/** One top-level Harness home entry recorded with the snapshot, and whether the selection copied it. */
export interface HomeEntry {
  /** Entry name as it appears directly below the Harness home. */
  readonly name: string
  /** Whether this snapshot's selection copied the entry; `false` records data the snapshot cannot restore. */
  readonly covered: boolean
}

/** One copied tree's accounting, recorded per manifest entry. */
export interface EntrySize {
  /** Home-relative path the entry was copied from. */
  readonly path: string
  /** Files below the copied entry. */
  readonly files: number
  /** Bytes below the copied entry. */
  readonly bytes: number
}

/** How one integrity file participates in restore selection. */
export type SnapshotFileRole = 'entry' | 'profile-config' | 'credentials'

/** One regular file recorded with size and SHA-256 content hash. */
export interface SnapshotFileRecord {
  /** Snapshot-relative slash-separated path. */
  readonly path: string
  /** Exact byte length of the file. */
  readonly size: number
  /** Lowercase hexadecimal SHA-256 of the file content. */
  readonly sha256: string
  /** Restore category the file belongs to. */
  readonly role: SnapshotFileRole
}

/** Integrity metadata of a format-2 snapshot. */
export interface SnapshotIntegrity {
  /** Hash algorithm identifier; only `sha256` is accepted. */
  readonly algorithm: 'sha256'
  /** Every regular file in the snapshot except `manifest.json`, sorted by path. */
  readonly files: readonly SnapshotFileRecord[]
  /** Every directory in the snapshot except the snapshot root, sorted by path. */
  readonly directories: readonly string[]
}

/** Format-2 manifest carrying per-file integrity metadata. */
export interface SnapshotManifestV2 {
  /** Format version. */
  readonly format: 2
  /** Snapshot directory name. */
  readonly name: string
  /** Creating instant, ISO-8601. */
  readonly createdAt: string
  /** Source Harness home. */
  readonly home: string
  /** Whether the selection copied credentials. */
  readonly credentials: boolean
  /** Selected home entries with file and byte totals. */
  readonly entries: readonly EntrySize[]
  /** Top-level home inventory at snapshot time. */
  readonly inventory: readonly HomeEntry[]
  /** Integrity metadata covering every copied file and directory. */
  readonly integrity: SnapshotIntegrity
}

/** Format-1 manifest written before integrity metadata existed; ownership is verifiable but content is not. */
export interface SnapshotManifestV1 {
  /** Format version. */
  readonly format: 1
  /** Snapshot directory name. */
  readonly name: string
  /** Creating instant, ISO-8601. */
  readonly createdAt: string
  /** Source Harness home. */
  readonly home: string
  /** Whether the selection copied credentials. */
  readonly credentials: boolean
  /** Selected home entries. */
  readonly entries: readonly EntrySize[]
  /** Top-level home inventory when recorded. */
  readonly inventory?: readonly HomeEntry[]
}

/** Any supported manifest format. */
export type SnapshotManifest = SnapshotManifestV1 | SnapshotManifestV2

/** What a snapshot takes from the harness home. */
export interface BackupSelection {
  /** Home-relative paths copied whole, in the order recorded in the manifest. */
  readonly paths: readonly string[]
  /** Whether each `profiles/<name>` directory contributes profile configuration files. */
  readonly profileConfig: boolean
  /** Whether the credentials file is part of the snapshot. */
  readonly credentials: boolean
}

/** The inputs of one snapshot. */
export interface BackupRequest {
  /** Absolute harness home the snapshot reads. */
  readonly home: string
  /** Absolute directory that holds the snapshots. */
  readonly destination: string
  /** Snapshots kept after the run, including the new one. */
  readonly retain: number
  /** What to copy. */
  readonly selection: BackupSelection
  /** Clock for the snapshot name and the manifest timestamp. */
  readonly now: () => Date
}

/** One completed snapshot. */
export interface BackupSnapshot {
  /** Directory name inside the destination. */
  readonly name: string
  /** Absolute snapshot directory. */
  readonly directory: string
  /** Files in the finished snapshot, including the manifest. */
  readonly files: number
  /** Bytes in the finished snapshot, including the manifest. */
  readonly bytes: number
}

/** One finished run: the new snapshot and the older snapshots it removed. */
export interface BackupResult {
  /** The snapshot this run wrote. */
  readonly snapshot: BackupSnapshot
  /** Snapshot directory names removed by retention, oldest first. */
  readonly pruned: readonly string[]
}

/** One problem found while checking a snapshot manifest or its content. */
export interface SnapshotProblem {
  /** Machine-routable problem kind. */
  readonly kind: string
  /** Snapshot-relative path the problem concerns, when it concerns one file or directory. */
  readonly path?: string
  /** Actionable description without file content. */
  readonly detail: string
}

/** Result of verifying one snapshot directory. */
export type SnapshotVerification =
  | {
    readonly status: 'valid'
    readonly name: string
    readonly directory: string
    readonly format: 2
    readonly createdAt: string
    readonly home: string
    readonly credentials: boolean
    readonly entries: readonly EntrySize[]
    readonly inventory: readonly HomeEntry[]
    readonly integrityFiles: readonly SnapshotFileRecord[]
    readonly directories: readonly string[]
    readonly files: number
    readonly bytes: number
    readonly snapshotDigest: string
    readonly problems: readonly []
  }
  | {
    readonly status: 'unverified-legacy'
    readonly name: string
    readonly directory: string
    readonly format: 1
    readonly createdAt?: string
    readonly home?: string
    readonly problems: readonly SnapshotProblem[]
  }
  | {
    readonly status: 'foreign-home'
    readonly name: string
    readonly directory: string
    readonly problems: readonly SnapshotProblem[]
  }
  | {
    readonly status: 'corrupt'
    readonly name: string
    readonly directory: string
    readonly problems: readonly SnapshotProblem[]
  }
  | {
    readonly status: 'missing'
    readonly name: string
    readonly directory: string
    readonly problems: readonly SnapshotProblem[]
  }

/** One entry reported by snapshot listing. */
export interface SnapshotListItem {
  /** Entry name in the destination. */
  readonly name: string
  /** Absolute entry path in the destination. */
  readonly path: string
  /** Listing status; only `valid` is fully verified and restorable. */
  readonly status: 'valid' | 'legacy-unverified' | 'foreign-home' | 'corrupt'
  /** Manifest format when a readable manifest declares a supported one. */
  readonly format?: number
  /** Manifest creation instant when readable. */
  readonly createdAt?: string
  /** File count including the manifest for verified snapshots. */
  readonly files?: number
  /** Byte count including the manifest for verified snapshots. */
  readonly bytes?: number
  /** Problems explaining any non-valid status. */
  readonly problems: readonly SnapshotProblem[]
}

/** One entry reported by listSnapshots. */
export interface SnapshotListResult {
  /** Validated destination directory. */
  readonly destination: string
  /** Home the snapshot ownership was checked against. */
  readonly home: string
  /** Snapshot candidates sorted by name, oldest first. */
  readonly entries: readonly SnapshotListItem[]
  /** Names of verified format-2 snapshots for this home. */
  readonly valid: readonly string[]
}

/** Request selecting one snapshot in a destination. */
export interface SnapshotRequest {
  /** Target/source Harness home used for ownership and safety checks. */
  readonly home: string
  /** Absolute directory holding snapshots. */
  readonly destination: string
  /** Snapshot directory name. */
  readonly snapshot: string
}

/** Request for a retention pass over one destination. */
export interface PruneRequest {
  /** Harness home the owned snapshots belong to. */
  readonly home: string
  /** Absolute directory holding snapshots. */
  readonly destination: string
  /** Number of newest owned snapshots to keep. */
  readonly retain: number
}

/** Request for a read-only restore plan. */
export interface RestoreRequest {
  /** Target Harness home. */
  readonly home: string
  /** Snapshot destination. */
  readonly destination: string
  /** Snapshot directory name. */
  readonly snapshot: string
  /** Selected copied entry paths; omitted restores every entry the snapshot copied. */
  readonly paths?: readonly string[]
  /** Whether to include snapshotted profile configuration files; default true. */
  readonly profileConfig?: boolean
  /** Whether to restore the credentials file; default false and allowed only when snapshotted. */
  readonly credentials?: boolean
}

/** One conflict that prevents a restore until resolved. */
export interface RestoreConflict {
  /** Home-relative path where the target conflicts. */
  readonly path: string
  /** Machine-routable conflict reason. */
  readonly reason: 'target-symlink' | 'target-not-directory' | 'target-not-file' | 'parent-not-directory' | 'parent-symlink' | 'manifest-path'
  /** Actionable description. */
  readonly detail: string
}

/** One verified file operation in a restore plan. */
export interface RestoreFileOperation {
  /** Home-relative slash-separated path. */
  readonly path: string
  /** Whether the target already holds a regular file that will be replaced or the file is new. */
  readonly action: 'overwrite' | 'add'
  /** Snapshot file byte length. */
  readonly size: number
  /** Snapshot file SHA-256. */
  readonly sha256: string
  /** Restore category. */
  readonly role: SnapshotFileRole
  /** Existing target size for overwrites; absent for additions. */
  readonly targetSize?: number
  /** Existing target SHA-256 for overwrites; absent for additions. */
  readonly targetSha256?: string
}

/** A deterministic, read-only restore plan bound to snapshot and target state. */
export interface RestorePlan {
  /** Plan format version. */
  readonly version: 1
  /** Resolved target home. */
  readonly home: string
  /** Resolved snapshot destination. */
  readonly destination: string
  /** Snapshot directory name. */
  readonly snapshot: string
  /** Selected entry paths, sorted. */
  readonly paths: readonly string[]
  /** Whether profile configuration is selected. */
  readonly profileConfig: boolean
  /** Whether credentials are selected. */
  readonly credentials: boolean
  /** Digest of the verified snapshot manifest and its integrity metadata. */
  readonly snapshotDigest: string
  /** Verified files to add or overwrite, sorted by path. */
  readonly operations: readonly RestoreFileOperation[]
  /** Target directories that do not exist yet and will be created. */
  readonly directoriesToCreate: readonly string[]
  /** Conflicts that make the plan non-executable. */
  readonly conflicts: readonly RestoreConflict[]
  /** Deterministic digest over the request, snapshot digest, operations, directories, and conflicts. */
  readonly planDigest: string
}

/** Result of a successful restore. */
export interface RestoreResult {
  /** Snapshot whose selected files were restored. */
  readonly snapshot: string
  /** Digest of the executed plan. */
  readonly planDigest: string
  /** Home-relative paths newly created by this restore. */
  readonly added: readonly string[]
  /** Home-relative paths replaced by this restore. */
  readonly overwritten: readonly string[]
  /** Home-relative directories created by this restore. */
  readonly directoriesCreated: readonly string[]
  /** Number of snapshot files restored. */
  readonly files: number
  /** Total bytes written. */
  readonly bytes: number
}

/** Options shared by restore execution atoms. */
export interface RestoreExecuteOptions {
  /** Cooperative cancellation checked between operations; cancellation triggers rollback. */
  readonly signal?: AbortSignal
}
