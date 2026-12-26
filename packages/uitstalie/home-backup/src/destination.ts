/**
 * Destination safety for every home-backup write. A destination is accepted
 * only when its lexical path and its canonical path (nearest existing ancestor
 * passed through `realpath`, which resolves symbolic links and Windows
 * junctions) lie outside the Harness home and do not contain it.
 * @module @deepseek-ai/dsh-home-backup/destination
 */

import { statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import {
  canonicalizeSnapshotPath, isUnsafeSnapshotDestination, pathKey, SnapshotPathError,
} from '@deepseek-ai/dsh-bundled-plugins'
import { HomeBackupError } from './errors.ts'

export { pathKey } from '@deepseek-ai/dsh-bundled-plugins'

/** Whether `candidate` is `root` itself or a descendant of it under the same path semantics. */
function isWithinOrEqual(candidate: string, root: string): boolean {
  const relation = relative(pathKey(root), pathKey(candidate))
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation))
}

/**
 * Resolve a path whose final components may not exist yet by passing its nearest existing ancestor through
 * `realpathSync`. Symbolic links, junctions, and short-name aliases in existing ancestors are thereby resolved
 * before containment is judged. Unresolvable ancestors fail closed.
 * @param path - absolute or relative path to canonicalize.
 * @returns the canonical path with the missing suffix restored.
 * @throws HomeBackupError when an existing ancestor cannot be resolved for a reason other than absence.
 */
export function canonicalizeBackupPath(path: string): string {
  try {
    return canonicalizeSnapshotPath(path)
  } catch (error) {
    if (error instanceof SnapshotPathError) {
      throw new HomeBackupError('HOME_BACKUP_DESTINATION_UNRESOLVED', error.message, { cause: error })
    }
    throw error
  }
}

/**
 * Decide whether a backup destination is unsafe relative to one Harness home.
 *
 * The destination must be an absolute path without `..` segments, and neither its resolved spelling nor its
 * canonical spelling may equal, lie inside, or contain the home. Unsafe or unresolvable paths return true.
 * @param destination - candidate destination directory.
 * @param home - Harness home that must stay outside the destination.
 * @returns true when the destination must not be used for backups or cleanup.
 */
export function isUnsafeBackupDestination(destination: string, home: string): boolean {
  return isUnsafeSnapshotDestination(destination, home)
}

/**
 * Reject an unsafe backup destination before any create, copy, rename, or delete executes.
 * @param destination - destination directory about to be written or cleaned.
 * @param home - Harness home the destination must stay outside of.
 * @throws HomeBackupError `HOME_BACKUP_UNSAFE_DESTINATION` when inside/equal/containing the home or aliased into it,
 *   or when an existing destination path is not a directory.
 */
export function assertSafeBackupDestination(destination: string, home: string): void {
  if (isUnsafeBackupDestination(destination, home)) {
    throw new HomeBackupError('HOME_BACKUP_UNSAFE_DESTINATION',
      `home-backup: refusing destination ${JSON.stringify(destination)}: it must be an absolute directory outside the harness home and must not contain it`)
  }
  let info
  try {
    info = statSync(resolve(destination))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return
    throw new HomeBackupError('HOME_BACKUP_UNSAFE_DESTINATION',
      `home-backup: cannot inspect destination ${JSON.stringify(destination)}: ${code ?? 'unknown error'}`, { cause: error })
  }
  if (!info.isDirectory()) {
    throw new HomeBackupError('HOME_BACKUP_UNSAFE_DESTINATION',
      `home-backup: destination ${JSON.stringify(destination)} exists but is not a directory`)
  }
}

/**
 * Join a validated home-relative path below a root and prove the result stays inside it.
 * @param root - absolute root directory.
 * @param relativePath - slash-separated relative path with no empty, `.`, or `..` segments.
 * @returns the absolute joined path.
 * @throws HomeBackupError when the joined path escapes the root.
 */
export function joinWithinRoot(root: string, relativePath: string): string {
  const target = resolve(root, ...relativePath.split('/'))
  if (!isWithinOrEqual(target, root)) {
    throw new HomeBackupError('HOME_BACKUP_UNSAFE_DESTINATION',
      `home-backup: path ${JSON.stringify(relativePath)} escapes ${JSON.stringify(root)}`)
  }
  return target
}
