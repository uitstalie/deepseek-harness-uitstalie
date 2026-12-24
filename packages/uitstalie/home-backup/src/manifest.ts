/**
 * Snapshot format constants and shared path validation for manifests,
 * integrity records, and restore selections.
 * @module @deepseek-ai/dsh-home-backup/manifest
 */

import { isAbsolute, resolve, sep } from 'node:path'
import { pathKey } from './destination.ts'
import { HomeBackupError } from './errors.ts'

/** Prefix of every snapshot directory this package writes. */
export const SNAPSHOT_PREFIX = 'snapshot-'

/** Manifest file name inside a snapshot; it is not part of the copied home. */
export const MANIFEST_FILENAME = 'manifest.json'

/** Profile files copied when a backup selection includes profile configuration. */
export const PROFILE_CONFIG_FILES = Object.freeze(['package.json', 'pnpm-workspace.yaml', 'cordis.yml', 'cordis.patch.yml'])

/** The credentials file copied when a backup selection includes credentials. */
export const CREDENTIALS_FILENAME = '.credentials.yaml'

/** Current manifest format written by new snapshots. */
export const SNAPSHOT_FORMAT = 2 as const

/** Whether a value is a plain JSON object record. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Validate a snapshot-relative path recorded in a manifest or an integrity file list.
 * @param path - candidate slash-separated relative path.
 * @returns true when the path has only non-empty, non-dot segments and no drive, separator, or NUL alias.
 */
export function isSafeSnapshotRelativePath(path: string): boolean {
  if (typeof path !== 'string' || path.length === 0 || path.includes('\0')) return false
  if (path.includes('\\') || path.startsWith('/') || isAbsolute(path)) return false
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return false
    if (segment.includes(':')) return false
  }
  return path !== MANIFEST_FILENAME
}

/**
 * Validate one configured home-relative selection path.
 * @param path - candidate relative entry path.
 * @returns true when the path is safe and names an entry other than the manifest.
 */
export function isSafeSelectionPath(path: string): boolean {
  return isSafeSnapshotRelativePath(path)
}

/**
 * Resolve the target path of a validated relative path below one root and prove containment.
 * @param root - absolute target root.
 * @param relativePath - validated slash-separated path.
 * @returns absolute path inside the root.
 * @throws HomeBackupError when the path is invalid or escapes the root.
 */
export function resolveInsideRoot(root: string, relativePath: string): string {
  if (!isSafeSnapshotRelativePath(relativePath)) {
    throw new HomeBackupError('HOME_BACKUP_INVALID_REQUEST',
      `home-backup: refusing unsafe relative path ${JSON.stringify(relativePath)}`)
  }
  const target = resolve(root, ...relativePath.split('/'))
  const rootKey = pathKey(root)
  const targetKey = pathKey(target)
  const prefix = rootKey.endsWith(sep) ? rootKey : `${rootKey}${sep}`
  if (targetKey !== rootKey && !targetKey.startsWith(prefix)) {
    throw new HomeBackupError('HOME_BACKUP_UNSAFE_DESTINATION',
      `home-backup: path ${JSON.stringify(relativePath)} escapes ${JSON.stringify(root)}`)
  }
  return target
}

/**
 * Validate a snapshot directory name as a direct child of a destination.
 * @param name - candidate snapshot name.
 * @returns true when the name is non-empty, has no path separators, is not dot segments, and starts with the prefix.
 */
export function isSnapshotName(name: string): boolean {
  return typeof name === 'string' && name.startsWith(SNAPSHOT_PREFIX) && name.length > SNAPSHOT_PREFIX.length
    && !name.includes('/') && !name.includes('\\') && !name.includes('\0') && !name.includes(':')
    && name !== '.' && name !== '..' && name !== MANIFEST_FILENAME
}

/**
 * Produce a stable JSON spelling with object keys sorted recursively, used for digest inputs.
 * @param value - JSON-compatible value.
 * @returns canonical JSON text.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}
