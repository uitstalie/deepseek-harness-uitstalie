/**
 * One shared ownership judgment and scan for home-backup snapshots. Retention
 * pruning, the public prune atom, the host uninstall cleanup, and snapshot
 * listing all call this module, so the rules that decide whether a directory
 * belongs to this plugin and this Harness home cannot drift apart.
 * @module @deepseek-ai/dsh-home-backup/ownership
 */

import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { canonicalizeBackupPath, pathKey } from './destination.ts'
import { HomeBackupError } from './errors.ts'
import { isRecord, MANIFEST_FILENAME, SNAPSHOT_PREFIX } from './manifest.ts'
import type { SnapshotProblem } from './types.ts'

/** Options naming the entry prefix and manifest file checked by ownership scans. */
export interface SnapshotScanOptions {
  /** Directory-name prefix that identifies a snapshot candidate; default `snapshot-`. */
  readonly prefix?: string
  /** Manifest file name directly inside the snapshot directory; default `manifest.json`. */
  readonly manifest?: string
}

/** Ownership result for one candidate directory inside a destination. */
export interface SnapshotOwnership {
  /** Directory name inside the destination. */
  readonly name: string
  /** Absolute candidate path. */
  readonly path: string
  /** Whether the candidate is a real directory carrying this plugin's manifest for this home. */
  readonly owned: boolean
  /** Supported manifest format when readable and supported. */
  readonly format?: 1 | 2
  /** Manifest creation instant when present as a string. */
  readonly createdAt?: string
  /** Ownership status; only `owned` is eligible for deletion. */
  readonly status: 'owned' | 'foreign-home' | 'corrupt' | 'missing'
  /** Explanation for a non-owned status. */
  readonly problem?: SnapshotProblem
}

/** One owned snapshot reference returned by the shared scan. */
export interface OwnedSnapshot {
  /** Snapshot directory name. */
  readonly name: string
  /** Absolute snapshot directory path. */
  readonly path: string
  /** Manifest format; format 1 is owned but content-unverified, format 2 carries integrity metadata. */
  readonly format: 1 | 2
}

function corrupt(
  name: string, path: string, kind: string, detail: string, extra?: { format: 1 | 2; createdAt?: string },
): SnapshotOwnership {
  return {
    name, path, owned: false, status: 'corrupt', ...extra ?? {},
    problem: { kind, detail },
  }
}

/**
 * Inspect one candidate directory: real directory, regular manifest file, parseable manifest with a supported
 * format, matching directory name, and a home that canonicalizes to the current home. Symlinks or junctions in
 * the directory position, at the manifest, or in the recorded home never establish ownership.
 * @param destination - directory holding snapshot candidates.
 * @param name - direct child name.
 * @param home - current Harness home the manifest must belong to.
 * @param options - optional prefix and manifest file name overrides.
 * @returns the ownership judgment and the reason when it is not owned.
 */
export function inspectSnapshotDirectory(
  destination: string,
  name: string,
  home: string,
  options: SnapshotScanOptions = {},
): SnapshotOwnership {
  const prefix = options.prefix ?? SNAPSHOT_PREFIX
  const manifestFile = options.manifest ?? MANIFEST_FILENAME
  const directory = join(destination, name)
  if (!name.startsWith(prefix) || name.length <= prefix.length || name.includes('/') || name.includes('\\')) {
    return corrupt(name, directory, 'not-snapshot', `entry ${JSON.stringify(name)} is not a ${JSON.stringify(prefix)} snapshot candidate`)
  }
  let directoryInfo
  try {
    directoryInfo = lstatSync(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { name, path: directory, owned: false, status: 'missing', problem: { kind: 'missing', detail: 'snapshot directory does not exist' } }
    }
    return corrupt(name, directory, 'directory-unreadable', `snapshot directory cannot be inspected: ${String((error as NodeJS.ErrnoException).code ?? error)}`)
  }
  if (directoryInfo.isSymbolicLink()) {
    return corrupt(name, directory, 'directory-link', 'snapshot directory is a symbolic link or junction, not a real directory')
  }
  if (!directoryInfo.isDirectory()) {
    return corrupt(name, directory, 'directory-not-real', 'snapshot candidate is not a directory')
  }
  const manifestPath = join(directory, manifestFile)
  let manifestInfo
  try {
    manifestInfo = lstatSync(manifestPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return corrupt(name, directory, 'manifest-missing', `manifest ${JSON.stringify(manifestFile)} is missing`)
    }
    return corrupt(name, directory, 'manifest-unreadable', `manifest cannot be inspected: ${String((error as NodeJS.ErrnoException).code ?? error)}`)
  }
  if (manifestInfo.isSymbolicLink() || !manifestInfo.isFile()) {
    return corrupt(name, directory, 'manifest-not-regular', `manifest ${JSON.stringify(manifestFile)} is not a regular file`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    return corrupt(name, directory, 'manifest-unparseable', `manifest is not readable JSON: ${error instanceof Error ? error.name : 'unreadable'}`)
  }
  if (!isRecord(parsed)) return corrupt(name, directory, 'manifest-invalid', 'manifest is not a JSON object')
  const format = parsed.format
  if (format !== 1 && format !== 2) {
    return corrupt(name, directory, 'manifest-format', `manifest format ${JSON.stringify(format)} is not supported (expected 1 or 2)`)
  }
  const createdAt = typeof parsed.createdAt === 'string' ? parsed.createdAt : undefined
  const extra: { format: 1 | 2; createdAt?: string } = { format, ...(createdAt === undefined ? {} : { createdAt }) }
  if (parsed.name !== name) {
    return corrupt(name, directory, 'manifest-name-mismatch', `manifest name ${JSON.stringify(parsed.name)} does not match directory ${JSON.stringify(name)}`, extra)
  }
  if (typeof parsed.home !== 'string' || parsed.home.trim() === '') {
    return corrupt(name, directory, 'manifest-home-invalid', 'manifest does not record a source home string', extra)
  }
  let manifestHomeKey: string
  let currentHomeKey: string
  try {
    manifestHomeKey = pathKey(canonicalizeBackupPath(parsed.home))
    currentHomeKey = pathKey(canonicalizeBackupPath(home))
  } catch (_unresolvedHome) {
    // An unresolvable recorded home cannot be proven to belong to this harness home.
    return corrupt(name, directory, 'manifest-home-invalid', 'manifest home cannot be resolved to a filesystem path', extra)
  }
  if (manifestHomeKey !== currentHomeKey) {
    return {
      name, path: directory, owned: false, status: 'foreign-home', ...extra,
      problem: { kind: 'foreign-home', detail: 'snapshot manifest belongs to a different harness home' },
    }
  }
  return { name, path: directory, owned: true, status: 'owned', ...extra }
}

/**
 * Scan every direct child whose name starts with the snapshot prefix and judge ownership with the shared rule.
 * Unrelated files and directories are not returned. A missing destination is an empty scan; any other read
 * failure is explicit.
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
  const prefix = options.prefix ?? SNAPSHOT_PREFIX
  let children
  try {
    children = readdirSync(destination, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new HomeBackupError('HOME_BACKUP_INVALID_REQUEST',
      `home-backup: cannot read snapshot destination: ${String((error as NodeJS.ErrnoException).code ?? error)}`, { cause: error })
  }
  const names = children
    .map(child => child.name)
    .filter(name => name.startsWith(prefix) && name.length > prefix.length)
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
  return names.map(name => inspectSnapshotDirectory(destination, name, home, options))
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
  return scanSnapshotCandidates(destination, home, options)
    .filter((candidate): candidate is SnapshotOwnership & { format: 1 | 2 } => candidate.owned && candidate.format !== undefined)
    .map(candidate => ({ name: candidate.name, path: candidate.path, format: candidate.format }))
}

/**
 * Re-check one directory with the shared ownership judgment immediately before deleting it.
 * @param destination - directory holding snapshots.
 * @param name - snapshot directory name.
 * @param home - current Harness home.
 * @param options - optional prefix and manifest file name overrides.
 * @returns true only when the directory is currently owned.
 */
export function isOwnedSnapshotDirectory(
  destination: string,
  name: string,
  home: string,
  options: SnapshotScanOptions = {},
): boolean {
  return inspectSnapshotDirectory(destination, name, home, options).owned
}
