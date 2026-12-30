/** Bounded discovery and removal of plugin entries in a configuration-named directory outside the Harness home. */
import { rm } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import type { BundleExternalCleanupEntry } from '@deepseek-ai/dsh-bundled-plugins'
import {
  isOwnedSnapshotDirectory, isUnsafeSnapshotDestination, measureCleanupPath, pathKey as backupPathKey, scanOwnedSnapshots,
} from '@deepseek-ai/dsh-bundled-plugins'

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

/** Whether `candidate` is `root` itself or lies below it. */
function isWithinOrEqual(candidate: string, root: string): boolean {
  const left = backupPathKey(candidate)
  const right = backupPathKey(root)
  return left === right || left.startsWith(right.endsWith(sep) ? right : `${right}${sep}`)
}

/**
 * Whether a destination is unsafe to offer for cleanup. A destination inside or equal to the Harness home is
 * never treated as external, and a destination equal to or above the user home would expose the user profile.
 * The home containment check, including canonical alias detection, is the shared snapshot safety atom.
 * @param destination - Absolute resolved destination directory.
 * @param home - Harness home root.
 * @param userHome - Current user home directory.
 * @returns True when the destination must not be scanned or cleaned as an external plugin directory.
 */
export function unsafeExternalDestination(destination: string, home: string, userHome: string): boolean {
  return isUnsafeSnapshotDestination(destination, home) || isWithinOrEqual(userHome, destination)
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
    throw /* plain-error: legacy */ new Error(`plugin-manager: external cleanup field ${entry.rowId}.${entry.field} must be a string`)
  }
  const destination = value === undefined || value === ''
    ? options.joinUserHome(...entry.defaultDirectory.split('/'))
    : options.resolvePath(value)
  const normalized = resolve(destination)
  if (unsafeExternalDestination(normalized, options.home, options.userHome)) return undefined
  return normalized
}

/**
 * Scan a validated external destination for directories this plugin owns. Ownership uses the shared
 * snapshot ownership judgment: a real direct child directory whose name starts with the declared prefix and whose
 * regular manifest names the same entry, format, and normalized Harness home. Unrelated files, other homes'
 * snapshots, staging directories, and symlinks or junctions are never included.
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
  const owned = scanOwnedSnapshots(destination, home, { prefix: entry.entryPrefix, manifest: entry.entryManifest })
  const entries = owned.map(snapshot => ({ path: snapshot.path, bytes: measureCleanupPath(snapshot.path).bytes }))
  return {
    destination,
    entries,
    bytes: entries.reduce((sum, item) => sum + item.bytes, 0),
    exists: entries.length > 0,
  }
}

/**
 * Remove verified plugin entries from one explicitly selected external destination. The destination directory itself
 * and every unverified entry inside it remain untouched. Each directory is re-checked with the shared ownership
 * judgment immediately before deletion.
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
    throw /* plain-error: legacy */ new Error(`plugin-manager: refusing cleanup outside the verified external destination: ${destination}`)
  }
  const scan = scanExternalCleanup(entry, normalized, home)
  const removed: string[] = []
  for (const item of scan.entries) {
    const name = item.path.slice(normalized.length).replace(/^[\\/]+/u, '')
    if (!isOwnedSnapshotDirectory(normalized, name, home, { prefix: entry.entryPrefix, manifest: entry.entryManifest })) continue
    await rm(item.path, { recursive: true, force: true })
    removed.push(item.path)
  }
  return removed
}
