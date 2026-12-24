/**
 * Destination safety for every home-backup write. A destination is accepted
 * only when its lexical path and its canonical path (nearest existing ancestor
 * passed through `realpath`, which resolves symbolic links and Windows
 * junctions) lie outside the Harness home and do not contain it.
 * @module @deepseek-ai/dsh-home-backup/destination
 */

import { realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { HomeBackupError } from './errors.ts'

/** Case-folded path comparison key matching the platform filesystem default. */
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
 * Resolve a path whose final components may not exist yet by passing its nearest existing ancestor through
 * `realpathSync`. Symbolic links, junctions, and short-name aliases in existing ancestors are thereby resolved
 * before containment is judged. Unresolvable ancestors fail closed.
 * @param path - absolute or relative path to canonicalize.
 * @returns the canonical path with the missing suffix restored.
 * @throws HomeBackupError when an existing ancestor cannot be resolved for a reason other than absence.
 */
export function canonicalizeBackupPath(path: string): string {
  let current = resolve(path)
  const missing: string[] = []
  while (true) {
    try {
      const canonical = realpathSync(current)
      return missing.length === 0 ? canonical : join(canonical, ...missing.reverse())
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw new HomeBackupError('HOME_BACKUP_DESTINATION_UNRESOLVED',
          `home-backup: cannot resolve ${JSON.stringify(path)} for the destination safety check: ${code ?? 'unknown error'}`,
          { cause: error })
      }
      const parent = dirname(current)
      if (parent === current) throw new HomeBackupError('HOME_BACKUP_DESTINATION_UNRESOLVED',
        `home-backup: cannot resolve ${JSON.stringify(path)} for the destination safety check`, { cause: error })
      missing.push(basename(current))
      current = parent
    }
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
    canonicalDestination = canonicalizeBackupPath(destination)
    canonicalHome = canonicalizeBackupPath(home)
  } catch (_unresolved) {
    // An alias that cannot be resolved cannot be proven outside the home.
    return true
  }
  return isWithinOrEqual(canonicalDestination, canonicalHome) || isWithinOrEqual(canonicalHome, canonicalDestination)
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
