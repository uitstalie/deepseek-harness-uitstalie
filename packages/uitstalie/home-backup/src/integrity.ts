/**
 * Walking, hashing, and integrity metadata for format-2 snapshots.
 * @module @deepseek-ai/dsh-home-backup/integrity
 */

import { createHash } from 'node:crypto'
import { createReadStream, lstatSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { HomeBackupError } from './errors.ts'
import { CREDENTIALS_FILENAME, MANIFEST_FILENAME, PROFILE_CONFIG_FILES } from './manifest.ts'
import type { BackupSelection, SnapshotFileRecord, SnapshotFileRole, SnapshotIntegrity } from './types.ts'

/** One entry observed while walking a directory tree without following links. */
export interface WalkedEntry {
  /** Slash-separated path relative to the walked root. */
  readonly path: string
  /** Absolute path on disk. */
  readonly absolute: string
  /** Entry kind from `lstat`. */
  readonly kind: 'file' | 'directory' | 'symlink' | 'other'
  /** Byte length for regular files. */
  readonly size: number
}

/** Complete walk result for one directory tree. */
export interface WalkedTree {
  /** Regular files sorted by path. */
  readonly files: readonly WalkedEntry[]
  /** Directories sorted by path, excluding the root itself. */
  readonly directories: readonly string[]
  /** Symbolic links and special files sorted by path. */
  readonly unsupported: readonly WalkedEntry[]
}

/**
 * Walk a directory tree without following symbolic links or junctions.
 * @param root - absolute directory to walk.
 * @returns sorted files, directories, and unsupported entries.
 * @throws HomeBackupError when the root or a directory cannot be read.
 */
export async function walkTree(root: string): Promise<WalkedTree> {
  const files: WalkedEntry[] = []
  const directories: string[] = []
  const unsupported: WalkedEntry[] = []
  const visit = async (absoluteDir: string, relativeDir: string): Promise<void> => {
    let names: string[]
    try {
      names = await readdir(absoluteDir)
    } catch (error) {
      throw new HomeBackupError('HOME_BACKUP_INVALID_REQUEST',
        `home-backup: cannot read directory ${JSON.stringify(relativeDir === '' ? '.' : relativeDir)}: ${String((error as NodeJS.ErrnoException).code ?? error)}`,
        { cause: error })
    }
    names.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    for (const name of names) {
      const absolute = join(absoluteDir, name)
      const relative = relativeDir === '' ? name : `${relativeDir}/${name}`
      const info = lstatSync(absolute)
      if (info.isSymbolicLink()) {
        unsupported.push({ path: relative, absolute, kind: 'symlink', size: info.size })
      } else if (info.isDirectory()) {
        directories.push(relative)
        await visit(absolute, relative)
      } else if (info.isFile()) {
        files.push({ path: relative, absolute, kind: 'file', size: info.size })
      } else {
        unsupported.push({ path: relative, absolute, kind: 'other', size: info.size })
      }
    }
  }
  const rootInfo = lstatSync(root)
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    throw new HomeBackupError('HOME_BACKUP_UNSUPPORTED_LINK', `home-backup: ${JSON.stringify(root)} is not a real directory`)
  }
  await visit(root, '')
  return { files, directories, unsupported }
}

/**
 * Stream one file through SHA-256 and return its byte length and lowercase hex digest.
 * @param absolute - absolute file path.
 * @returns byte length and SHA-256 digest.
 */
export function hashFile(absolute: string): Promise<{ readonly size: number; readonly sha256: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const hash = createHash('sha256')
    let size = 0
    const stream = createReadStream(absolute)
    stream.on('data', (chunk) => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      size += buffer.length
      hash.update(buffer)
    })
    stream.on('error', rejectPromise)
    stream.on('end', () => { resolvePromise({ size, sha256: hash.digest('hex') }) })
  })
}

function roleOf(
  relativePath: string,
  entryPaths: ReadonlySet<string>,
  selection: BackupSelection,
): SnapshotFileRole | undefined {
  if (relativePath === CREDENTIALS_FILENAME) return selection.credentials ? 'credentials' : undefined
  for (const entryPath of entryPaths) {
    if (relativePath === entryPath || relativePath.startsWith(`${entryPath}/`)) return 'entry'
  }
  if (relativePath.startsWith('profiles/')) {
    const segments = relativePath.split('/')
    if (segments.length === 3 && PROFILE_CONFIG_FILES.includes(segments[2] ?? '')) return 'profile-config'
  }
  return undefined
}

/**
 * Compute the complete integrity metadata of a staging snapshot tree and reject links or unclassified files.
 * @param root - staging snapshot directory.
 * @param selection - the backup selection that produced the tree.
 * @returns files with sizes, hashes, roles and all directories, both sorted.
 * @throws HomeBackupError when the tree contains a symbolic link, a special file, or a file outside the selection.
 */
export async function computeSnapshotIntegrity(root: string, selection: BackupSelection): Promise<SnapshotIntegrity> {
  const tree = await walkTree(root)
  if (tree.unsupported.length > 0) {
    const first = tree.unsupported[0]
    throw new HomeBackupError('HOME_BACKUP_UNSUPPORTED_LINK',
      `home-backup: refusing to snapshot unsupported link or special entry ${JSON.stringify(first?.path ?? '')}; snapshots contain only real directories and regular files`)
  }
  const entryPaths = new Set(selection.paths)
  const records: SnapshotFileRecord[] = []
  for (const file of tree.files) {
    if (file.path === MANIFEST_FILENAME) continue
    const role = roleOf(file.path, entryPaths, selection)
    if (role === undefined) {
      throw new HomeBackupError('HOME_BACKUP_INVALID_REQUEST',
        `home-backup: copied file ${JSON.stringify(file.path)} is not covered by the backup selection`)
    }
    const digest = await hashFile(file.absolute)
    records.push({ path: file.path, size: digest.size, sha256: digest.sha256, role })
  }
  records.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
  return {
    algorithm: 'sha256',
    files: records,
    directories: [...tree.directories].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
  }
}
