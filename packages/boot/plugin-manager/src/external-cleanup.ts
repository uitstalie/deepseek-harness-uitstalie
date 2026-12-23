/** Bounded discovery and removal of plugin entries in a configuration-named directory outside the Harness home. */
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import type { BundleExternalCleanupEntry } from '@deepseek-ai/dsh-bundled-plugins'
import { measureCleanupPath } from '@deepseek-ai/dsh-bundled-plugins'

/** One verified plugin-owned external directory and the entries currently removable inside it. */
export interface ExternalCleanupScan {
  /** Absolute normalized destination directory. */
  readonly destination: string
  /** Absolute verified entry directories belonging to this plugin and Harness home. */
  readonly entries: readonly { readonly path: string; readonly bytes: number }[]
  /** Measured bytes across the verified entries. */
  readonly bytes: number
  /** Whether at least one verified removable entry exists. */
  readonly exists: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function pathKey(path: string): string {
  const resolved = resolve(path)
  /* v8 ignore next -- Windows folds path case; POSIX lanes cover the case-sensitive arm */
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Whether `candidate` is `root` itself or lies below it. */
function isWithinOrEqual(candidate: string, root: string): boolean {
  const left = pathKey(candidate)
  const right = pathKey(root)
  return left === right || left.startsWith(right.endsWith(sep) ? right : `${right}${sep}`)
}

/**
 * Whether a destination is unsafe to offer for cleanup. A destination inside or equal to the Harness home is
 * never treated as external, and a destination equal to or above the user home would expose the user profile.
 * @param destination - Absolute resolved destination directory.
 * @param home - Harness home root.
 * @param userHome - Current user home directory.
 * @returns True when the destination must not be scanned or cleaned as an external plugin directory.
 */
export function unsafeExternalDestination(destination: string, home: string, userHome: string): boolean {
  return isWithinOrEqual(destination, home) || isWithinOrEqual(userHome, destination)
}

/**
 * Resolve the destination configured for one external cleanup declaration.
 * @param entry - Validated external cleanup declaration.
 * @param rowConfig - Effective config of the declared composition row.
 * @param options - Harness home, user home, and path resolvers matching the plugin's runtime resolution.
 * @returns Absolute normalized destination, or undefined when the resolved directory is unsafe to offer for cleanup.
 * @throws When the configured field is present but not a string.
 */
export function resolveExternalCleanupDestination(
  entry: BundleExternalCleanupEntry,
  rowConfig: unknown,
  options: {
    readonly home: string
    readonly userHome: string
    readonly resolvePath: (value: string) => string
    readonly joinUserHome: (...parts: string[]) => string
  },
): string | undefined {
  const value = isRecord(rowConfig) ? rowConfig[entry.field] : undefined
  if (value !== undefined && typeof value !== 'string') {
    throw new Error(`plugin-manager: external cleanup field ${entry.rowId}.${entry.field} must be a string`)
  }
  const destination = value === undefined || value === ''
    ? options.joinUserHome(...entry.defaultDirectory.split('/'))
    : options.resolvePath(value)
  const normalized = resolve(destination)
  if (unsafeExternalDestination(normalized, options.home, options.userHome)) return undefined
  return normalized
}

/** Whether one snapshot directory carries this plugin's manifest for this Harness home. */
function verifiedEntry(destination: string, name: string, entry: BundleExternalCleanupEntry, home: string): boolean {
  const directory = join(destination, name)
  const manifestPath = join(directory, entry.entryManifest)
  try {
    const manifestInfo = lstatSync(manifestPath)
    if (!manifestInfo.isFile()) return false
    const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'))
    return isRecord(parsed) && parsed.format === 1 && parsed.name === name
      && typeof parsed.home === 'string' && pathKey(parsed.home) === pathKey(home)
  } catch (_error) {
    // A missing, unreadable, or malformed manifest is not proof that this plugin wrote the directory.
    return false
  }
}

/**
 * Scan a validated external destination for directories this plugin owns. Only direct child directories whose name
 * starts with the declared prefix and whose manifest names the same entry and Harness home qualify; unrelated files,
 * other homes' snapshots, staging directories, and symlinks are never included.
 * @param entry - Validated external cleanup declaration.
 * @param destination - Absolute resolved destination directory.
 * @param home - Harness home recorded by this plugin's manifests.
 * @returns The verified removable entries and their measured bytes.
 */
export function scanExternalCleanup(
  entry: BundleExternalCleanupEntry,
  destination: string,
  home: string,
): ExternalCleanupScan {
  let children
  try {
    children = readdirSync(destination, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { destination, entries: [], bytes: 0, exists: false }
    throw error
  }
  const entries: { readonly path: string; readonly bytes: number }[] = []
  for (const child of [...children].sort((left, right) => left.name.localeCompare(right.name))) {
    if (!child.isDirectory() || !child.name.startsWith(entry.entryPrefix) || child.name.length <= entry.entryPrefix.length) continue
    if (!verifiedEntry(destination, child.name, entry, home)) continue
    const path = join(destination, child.name)
    entries.push({ path, bytes: measureCleanupPath(path).bytes })
  }
  return {
    destination,
    entries,
    bytes: entries.reduce((sum, item) => sum + item.bytes, 0),
    exists: entries.length > 0,
  }
}

/**
 * Remove verified plugin entries from one explicitly selected external destination. The destination directory itself
 * and every unverified entry inside it remain untouched.
 * @param entry - Validated external cleanup declaration.
 * @param destination - Absolute destination selected by the person.
 * @param home - Harness home recorded by this plugin's manifests.
 * @param userHome - Current user home used for the final safety check.
 * @returns Absolute paths removed.
 * @throws When the destination has become unsafe or an entry cannot be removed.
 */
export async function removeExternalCleanup(
  entry: BundleExternalCleanupEntry,
  destination: string,
  home: string,
  userHome: string,
): Promise<readonly string[]> {
  const normalized = resolve(destination)
  if (unsafeExternalDestination(normalized, home, userHome)) {
    throw new Error(`plugin-manager: refusing cleanup outside the verified external destination: ${destination}`)
  }
  const scan = scanExternalCleanup(entry, normalized, home)
  const removed: string[] = []
  for (const item of scan.entries) {
    await rm(item.path, { recursive: true, force: true })
    removed.push(item.path)
  }
  return removed
}
