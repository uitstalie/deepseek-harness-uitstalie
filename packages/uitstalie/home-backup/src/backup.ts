/**
 * Snapshot creation, listing metadata helpers, and retention pruning. The
 * module owns no timer and no Cordis context, so callers decide when a snapshot
 * runs. Every write path validates its destination first, assembles the
 * snapshot in a unique sibling staging directory, records per-file integrity
 * metadata in format 2, refuses name collisions instead of replacing an
 * existing snapshot, and removes only owned snapshots during retention.
 * @module @deepseek-ai/dsh-home-backup/backup
 */

import { cp, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { assertSafeBackupDestination, pathKey } from './destination.ts'
import { HomeBackupError } from './errors.ts'
import { computeSnapshotIntegrity } from './integrity.ts'
import {
  CREDENTIALS_FILENAME, isSafeSelectionPath, MANIFEST_FILENAME, PROFILE_CONFIG_FILES, SNAPSHOT_FORMAT,
  SNAPSHOT_PREFIX,
} from './manifest.ts'
import { isOwnedSnapshotDirectory, scanOwnedSnapshots } from './ownership.ts'
import type {
  BackupRequest, BackupResult, BackupSelection, EntrySize, HomeEntry, PruneRequest, SnapshotManifestV2,
} from './types.ts'

export { CREDENTIALS_FILENAME, MANIFEST_FILENAME, PROFILE_CONFIG_FILES, SNAPSHOT_FORMAT, SNAPSHOT_PREFIX } from './manifest.ts'
export type { BackupRequest, BackupResult, BackupSelection, BackupSnapshot, EntrySize, HomeEntry, PruneRequest } from './types.ts'

/** Running totals for one directory tree. */
interface TreeSize {
  files: number
  bytes: number
}

/** Pending snapshot work per normalized destination; entries disappear once the queue drains. */
const destinationQueues = new Map<string, Promise<void>>()

/** Serialize snapshot/prune work for one destination inside this process. */
async function serializeDestination<T>(destination: string, task: () => Promise<T>): Promise<T> {
  const key = pathKey(destination)
  const previous = destinationQueues.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolveGate) => { release = resolveGate })
  const clean = previous.catch(() => undefined)
  const tail = clean.then(() => gate)
  destinationQueues.set(key, tail)
  await clean
  try {
    return await task()
  } finally {
    release()
    if (destinationQueues.get(key) === tail) destinationQueues.delete(key)
  }
}

/** Whether a path exists without following links; any failure other than absence propagates. */
async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/** Sum entries and bytes below one directory using `lstat`, so links count as link entries. */
async function measureTree(root: string): Promise<TreeSize> {
  const total: TreeSize = { files: 0, bytes: 0 }
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      const nested = await measureTree(path)
      total.files += nested.files
      total.bytes += nested.bytes
      continue
    }
    const info = await lstat(path)
    total.files += 1
    total.bytes += info.size
  }
  return total
}

/**
 * Snapshot directory name for one instant.
 * @param at - the instant the snapshot is named after.
 * @returns `snapshot-` followed by the UTC ISO timestamp with `:` and `.`
 *   replaced by `-`, so the name is a valid directory name on every platform
 *   and sorts chronologically.
 */
export function snapshotName(at: Date): string {
  return `${SNAPSHOT_PREFIX}${at.toISOString().replace(/[:.]/gu, '-')}`
}

function validateRetain(retain: number): void {
  if (!Number.isInteger(retain) || retain < 1) {
    throw new HomeBackupError('HOME_BACKUP_INVALID_REQUEST',
      `home-backup: retain must be a positive integer, received ${String(retain)}`)
  }
}

function validateSelection(selection: BackupSelection, home: string): void {
  if (selection.paths.length === 0) {
    throw new HomeBackupError('HOME_BACKUP_INVALID_REQUEST', 'home-backup: paths must name at least one home entry')
  }
  const seen = new Set<string>()
  for (const relative of selection.paths) {
    if (!isSafeSelectionPath(relative)) {
      throw new HomeBackupError('HOME_BACKUP_INVALID_REQUEST',
        `home-backup: selection path ${JSON.stringify(relative)} must be a safe home-relative path without links, drive, or traversal segments`)
    }
    if (seen.has(relative)) {
      throw new HomeBackupError('HOME_BACKUP_INVALID_REQUEST', `home-backup: selection path ${JSON.stringify(relative)} is listed more than once`)
    }
    seen.add(relative)
  }
  void home
}

/** Home entries the selection copies, recorded in the manifest inventory. */
function coveredNames(selection: BackupSelection): ReadonlySet<string> {
  const covered = new Set(selection.paths)
  if (selection.profileConfig) covered.add('profiles')
  if (selection.credentials) covered.add(CREDENTIALS_FILENAME)
  return covered
}

/** Record every top-level home entry and whether the selection copies it. */
async function homeInventory(home: string, covered: ReadonlySet<string>): Promise<HomeEntry[]> {
  const entries: HomeEntry[] = []
  for (const entry of await readdir(home, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isFile()) continue
    entries.push({ name: entry.name, covered: covered.has(entry.name) })
  }
  return entries.sort((left, right) => left.name.localeCompare(right.name))
}

async function copyProfileConfig(home: string, staging: string): Promise<void> {
  const profiles = join(home, 'profiles')
  if (!await pathExists(profiles)) return
  for (const entry of await readdir(profiles, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.')) continue
    for (const file of PROFILE_CONFIG_FILES) {
      const source = join(profiles, entry.name, file)
      if (!await pathExists(source)) continue
      const target = join(staging, 'profiles', entry.name, file)
      await mkdir(dirname(target), { recursive: true })
      await cp(source, target, { force: false, errorOnExist: true, preserveTimestamps: true })
    }
  }
}

/** Copy the credentials file when the caller opted in and the home has one. */
async function copyCredentials(home: string, staging: string): Promise<void> {
  const source = join(home, CREDENTIALS_FILENAME)
  if (!await pathExists(source)) return
  await cp(source, join(staging, CREDENTIALS_FILENAME), { force: false, errorOnExist: true, preserveTimestamps: true })
}

/**
 * Read the inventory recorded by the newest owned snapshot.
 *
 * An absent destination, or a snapshot written before the inventory existed,
 * reads as `undefined` so a first run stays quiet. When `home` is given, only
 * snapshots the shared ownership judgment assigns to this home are considered.
 * @param destination - directory holding the snapshots.
 * @param home - optional current Harness home for ownership filtering.
 * @returns the newest snapshot inventory, or undefined when none is recorded.
 */
export async function readLatestSnapshotInventory(destination: string, home?: string): Promise<readonly HomeEntry[] | undefined> {
  let names: string[]
  if (home !== undefined) {
    names = scanOwnedSnapshots(destination, home).map(snapshot => snapshot.name)
  } else {
    try {
      names = (await readdir(destination, { withFileTypes: true }))
        .filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && entry.name.startsWith(SNAPSHOT_PREFIX))
        .map(entry => entry.name)
        .sort()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }
  for (const name of [...names].reverse()) {
    let text: string
    try {
      text = await readFile(join(destination, name, MANIFEST_FILENAME), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (_corruptManifest) {
      continue
    }
    if (typeof parsed !== 'object' || parsed === null) continue
    const inventory = (parsed as { inventory?: unknown }).inventory
    if (!Array.isArray(inventory)) continue
    const entries: HomeEntry[] = []
    for (const value of inventory) {
      if (typeof value !== 'object' || value === null) continue
      const candidate = value as { name?: unknown; covered?: unknown }
      if (typeof candidate.name !== 'string' || typeof candidate.covered !== 'boolean') continue
      entries.push({ name: candidate.name, covered: candidate.covered })
    }
    return entries
  }
  return undefined
}

/** Remove owned snapshots beyond the retained count. Caller already holds the destination queue. */
async function pruneOwnedUnlocked(destination: string, home: string, retain: number): Promise<string[]> {
  const owned = scanOwnedSnapshots(destination, home)
  const excess = owned.slice(0, Math.max(0, owned.length - retain))
  const removed: string[] = []
  for (const snapshot of excess) {
    // Re-run the shared ownership judgment immediately before deletion so a swapped link or
    // foreign manifest cannot be removed on the strength of an earlier scan.
    if (!isOwnedSnapshotDirectory(destination, snapshot.name, home)) continue
    await rm(snapshot.path, { recursive: true, force: true })
    removed.push(snapshot.name)
  }
  return removed
}

/**
 * Remove owned snapshots beyond the retained count without touching foreign, corrupt, linked, staging, or
 * unrelated entries.
 * @param request - home, destination, and retain count.
 * @returns removed snapshot directory names, oldest first.
 * @throws HomeBackupError when the destination is unsafe or retain is not a positive integer.
 */
export async function pruneSnapshots(request: PruneRequest): Promise<string[]> {
  validateRetain(request.retain)
  assertSafeBackupDestination(request.destination, request.home)
  return serializeDestination(request.destination, async () => {
    assertSafeBackupDestination(request.destination, request.home)
    return pruneOwnedUnlocked(request.destination, request.home, request.retain)
  })
}

async function createSnapshot(request: BackupRequest): Promise<BackupResult> {
  validateRetain(request.retain)
  validateSelection(request.selection, request.home)
  assertSafeBackupDestination(request.destination, request.home)
  return serializeDestination(request.destination, async () => {
    assertSafeBackupDestination(request.destination, request.home)
    validateSelection(request.selection, request.home)
    const at = request.now()
    const name = snapshotName(at)
    const directory = join(request.destination, name)
    // Refuse an existing snapshot before creating any staging directory for it.
    if (await pathExists(directory)) {
      throw new HomeBackupError('HOME_BACKUP_SNAPSHOT_EXISTS',
        `home-backup: snapshot directory already exists and is never replaced: ${directory}`)
    }
    await mkdir(request.destination, { recursive: true })
    // A unique staging name keeps concurrent or failed runs from deleting another run's staging directory.
    const staging = await mkdtemp(join(request.destination, `.${name}.staging-`))
    try {
      for (const relative of request.selection.paths) {
        const source = join(request.home, ...relative.split('/'))
        if (!await pathExists(source)) {
          throw new HomeBackupError('HOME_BACKUP_INVALID_REQUEST',
            `home-backup: source ${JSON.stringify(relative)} does not exist under the harness home; fix the paths configuration or create the directory`)
        }
        await cp(source, join(staging, ...relative.split('/')), { recursive: true, force: false, errorOnExist: true, preserveTimestamps: true })
      }
      if (request.selection.profileConfig) await copyProfileConfig(request.home, staging)
      if (request.selection.credentials) await copyCredentials(request.home, staging)
      const integrity = await computeSnapshotIntegrity(staging, request.selection)
      const entries: EntrySize[] = request.selection.paths.map((relative) => {
        let files = 0
        let bytes = 0
        for (const record of integrity.files) {
          if (record.role === 'entry' && (record.path === relative || record.path.startsWith(`${relative}/`))) {
            files += 1
            bytes += record.size
          }
        }
        return { path: relative, files, bytes }
      })
      const manifest: SnapshotManifestV2 = {
        format: SNAPSHOT_FORMAT,
        name,
        createdAt: at.toISOString(),
        home: request.home,
        credentials: request.selection.credentials,
        entries,
        inventory: await homeInventory(request.home, coveredNames(request.selection)),
        integrity,
      }
      await writeFile(join(staging, MANIFEST_FILENAME), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
      const size = await measureTree(staging)
      if (await pathExists(directory)) {
        throw new HomeBackupError('HOME_BACKUP_SNAPSHOT_EXISTS',
          `home-backup: snapshot directory already exists and is never replaced: ${directory}`)
      }
      try {
        await rename(staging, directory)
      } catch (error) {
        if (await pathExists(directory)) {
          throw new HomeBackupError('HOME_BACKUP_SNAPSHOT_EXISTS',
            `home-backup: snapshot directory already exists and is never replaced: ${directory}`, { cause: error })
        }
        throw error
      }
      const pruned = await pruneOwnedUnlocked(request.destination, request.home, request.retain)
      return { snapshot: { name, directory, ...size }, pruned }
    } catch (error) {
      await rm(staging, { recursive: true, force: true })
      throw error
    }
  })
}

/**
 * Write one snapshot of the selected home entries and apply ownership-based retention.
 *
 * The destination is validated before any directory is created. The snapshot is assembled in a unique sibling
 * staging directory and renamed into place, so a destination never exposes a partly written snapshot; a failed
 * run removes only its own staging directory and leaves earlier snapshots untouched. An existing snapshot name
 * is refused and never replaced.
 * @param request - the home, destination, selection, retention, and clock.
 * @returns the new snapshot and the names retention removed.
 * @throws HomeBackupError when the destination is unsafe, a selection path is unsafe or missing, the target
 *   snapshot name already exists, retention is invalid, or the snapshot tree contains links; staging is
 *   removed before the error propagates.
 */
export async function runBackup(request: BackupRequest): Promise<BackupResult> {
  return createSnapshot(request)
}

/**
 * Create one snapshot now; same behavior as {@link runBackup}.
 * @param request - the home, destination, selection, retention, and clock.
 * @returns the new snapshot and the names retention removed.
 */
export async function snapshot(request: BackupRequest): Promise<BackupResult> {
  return createSnapshot(request)
}

/**
 * Manual immediate-backup entry sharing the scheduled snapshot implementation and destination queue.
 * @param request - the home, destination, selection, retention, and clock.
 * @returns the new snapshot and the names retention removed.
 */
export async function backupNow(request: BackupRequest): Promise<BackupResult> {
  return createSnapshot(request)
}
