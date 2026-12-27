/**
 * Shared snapshot-directory safety and ownership checks for the native host
 * uninstall cleanup and the home-backup capability. One implementation keeps
 * the cleanup scan and retention pruning on the same rule.
 *
 * @module @deepseek-ai/dsh-bundled-plugins/snapshot-ownership
 */

import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'

/** Directory-name prefix that identifies a snapshot candidate by default. */
export const DEFAULT_SNAPSHOT_PREFIX = 'snapshot-'

/** Manifest file name directly inside a snapshot directory by default. */
export const DEFAULT_SNAPSHOT_MANIFEST = 'manifest.json'

/** One problem found while checking a snapshot manifest or its content. */
export interface SnapshotProblem {
  /** Machine-routable problem kind. */
  readonly kind: string
  /** Snapshot-relative path the problem concerns, when it concerns one file or directory. */
  readonly path?: string
  /** Actionable description without file content. */
  readonly detail: string
}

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

/** Failure resolving a snapshot path or reading a destination during an ownership scan. */
export class SnapshotPathError extends HarnessError {
  /**
   * @param code - `SNAPSHOT_PATH_UNRESOLVED` or `SNAPSHOT_SCAN_FAILED`.
   * @param message - actionable diagnostic.
   * @param options - optional cause.
   */
  constructor(code: 'SNAPSHOT_PATH_UNRESOLVED' | 'SNAPSHOT_SCAN_FAILED', message: string, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'SnapshotPathError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Case-folded path comparison key matching the platform filesystem default.
 * @param path - the path to canonicalize.
 * @returns the resolved key, lower-cased on case-folding platforms.
 */
export function pathKey(path: string): string {
  const normalized = resolve(path)
  /* v8 ignore next -- Windows and macOS fold case; Linux lanes cover the case-sensitive arm */
  return process.platform === 'win32' || process.platform === 'darwin' ? normalized.toLowerCase() : normalized
}

/** Whether `candidate` is `root` itself or a descendant of it under the same path semantics. */
function isWithinOrEqual(candidate: string, root: string): boolean {
  const relation = relative(pathKey(root), pathKey(candidate))
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation))
}

/**
 * Resolve a path whose final components may not exist by passing its nearest existing ancestor through
 * `realpathSync`. Symbolic links, junctions, and short-name aliases in existing ancestors resolve before
 * containment is judged. Unresolvable ancestors fail closed.
 * @param path - absolute or relative path to canonicalize.
 * @returns the canonical path with the missing suffix restored.
 * @throws SnapshotPathError when an existing ancestor cannot be resolved for a reason other than absence.
 */
export function canonicalizeSnapshotPath(path: string): string {
  let current = resolve(path)
  const missing: string[] = []
  while (true) {
    try {
      const canonical = realpathSync(current)
      return missing.length === 0 ? canonical : join(canonical, ...missing.reverse())
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw new SnapshotPathError('SNAPSHOT_PATH_UNRESOLVED',
          `cannot resolve ${JSON.stringify(path)} for the snapshot destination safety check: ${code ?? 'unknown error'}`,
          { cause: error })
      }
      const parent = dirname(current)
      if (parent === current) {
        throw new SnapshotPathError('SNAPSHOT_PATH_UNRESOLVED',
          `cannot resolve ${JSON.stringify(path)} for the snapshot destination safety check`, { cause: error })
      }
      missing.push(basename(current))
      current = parent
    }
  }
}

/**
 * Decide whether a snapshot destination is unsafe relative to one Harness home.
 * A destination must be absolute, free of `..`, and neither equal to, inside, nor containing the home under
 * either its resolved or its canonical spelling. Unsafe or unresolvable paths return true.
 * @param destination - candidate destination directory.
 * @param home - Harness home that must stay outside the destination.
 * @returns true when the destination must not be used for snapshots or cleanup.
 */
export function isUnsafeSnapshotDestination(destination: string, home: string): boolean {
  if (typeof destination !== 'string' || destination.trim() === '' || destination.includes('\0')) return true
  if (typeof home !== 'string' || home.trim() === '' || home.includes('\0')) return true
  if (!isAbsolute(destination) || !isAbsolute(home)) return true
  if (/(?:^|[\\/])\.\.(?:$|[\\/])/u.test(destination) || /(?:^|[\\/])\.\.(?:$|[\\/])/u.test(home)) return true
  const lexicalDestination = resolve(destination)
  const lexicalHome = resolve(home)
  if (isWithinOrEqual(lexicalDestination, lexicalHome) || isWithinOrEqual(lexicalHome, lexicalDestination)) return true
  let canonicalDestination: string
  let canonicalHome: string
  try {
    canonicalDestination = canonicalizeSnapshotPath(destination)
    canonicalHome = canonicalizeSnapshotPath(home)
  } catch (_unresolved) {
    // An alias that cannot be resolved cannot be proven outside the home.
    return true
  }
  return isWithinOrEqual(canonicalDestination, canonicalHome) || isWithinOrEqual(canonicalHome, canonicalDestination)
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
  const prefix = options.prefix ?? DEFAULT_SNAPSHOT_PREFIX
  const manifestFile = options.manifest ?? DEFAULT_SNAPSHOT_MANIFEST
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
    manifestHomeKey = pathKey(canonicalizeSnapshotPath(parsed.home))
    currentHomeKey = pathKey(canonicalizeSnapshotPath(home))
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
 * @throws SnapshotPathError when the destination exists but cannot be listed.
 */
export function scanSnapshotCandidates(
  destination: string,
  home: string,
  options: SnapshotScanOptions = {},
): SnapshotOwnership[] {
  const prefix = options.prefix ?? DEFAULT_SNAPSHOT_PREFIX
  let children
  try {
    children = readdirSync(destination, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new SnapshotPathError('SNAPSHOT_SCAN_FAILED',
      `cannot read snapshot destination: ${String((error as NodeJS.ErrnoException).code ?? error)}`, { cause: error })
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
