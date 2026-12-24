/**
 * Deterministic restore planning and transactional execution. A plan is
 * read-only and bound to a digest of the verified snapshot and the observed
 * target state. Execution recomputes that plan under an exclusive offline home
 * lock, saves every file it will overwrite, writes new files only with atomic
 * no-replace operations, verifies replacements against the plan, and rolls
 * back on any mid-flight failure while reporting explicit state when rollback
 * cannot be confirmed.
 * @module @deepseek-ai/dsh-home-backup/restore
 */

import { createHash, randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { copyFile, link, lstat, mkdir, mkdtemp, rename, rm, rmdir, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { assertSafeBackupDestination } from './destination.ts'
import { HomeBackupError, type HomeBackupErrorCode, type RollbackFailureDetail } from './errors.ts'
import { hashFile } from './integrity.ts'
import { withOfflineHomeLock } from './home-lease.ts'
import { canonicalJson, isSafeSelectionPath, isSafeSnapshotRelativePath, MANIFEST_FILENAME } from './manifest.ts'
import { resolveInsideRoot } from './manifest.ts'
import { verifySnapshot } from './verify.ts'
import type {
  RestoreConflict, RestoreExecuteOptions, RestoreFileOperation, RestorePlan, RestoreRequest, RestoreResult,
  SnapshotFileRecord, SnapshotVerification,
} from './types.ts'

type ValidVerification = Extract<SnapshotVerification, { status: 'valid' }>

function depthOf(relative: string): number {
  return relative.split('/').length
}

function sortByPath<T extends { readonly path: string }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
}

function sortDirectories(directories: readonly string[]): string[] {
  return [...directories].sort((left, right) => {
    const depth = depthOf(left) - depthOf(right)
    if (depth !== 0) return depth
    return left < right ? -1 : left > right ? 1 : 0
  })
}

function sha256Text(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

async function lstatOrUndefined(path: string): Promise<Awaited<ReturnType<typeof lstat>> | undefined> {
  try {
    return await lstat(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
    throw error
  }
}

async function verifiedValidSnapshot(request: RestoreRequest): Promise<ValidVerification> {
  const verification = await verifySnapshot({ home: request.home, destination: request.destination, snapshot: request.snapshot })
  if (verification.status === 'valid') return verification
  if (verification.status === 'unverified-legacy') {
    throw new HomeBackupError('HOME_BACKUP_SNAPSHOT_UNVERIFIED',
      `home-backup: snapshot ${JSON.stringify(request.snapshot)} is a legacy format-1 snapshot without integrity metadata; it cannot be verified or restored`)
  }
  if (verification.status === 'foreign-home') {
    throw new HomeBackupError('HOME_BACKUP_SNAPSHOT_FOREIGN',
      `home-backup: snapshot ${JSON.stringify(request.snapshot)} belongs to a different harness home and cannot be restored`)
  }
  if (verification.status === 'missing') {
    throw new HomeBackupError('HOME_BACKUP_SNAPSHOT_NOT_FOUND',
      `home-backup: snapshot ${JSON.stringify(request.snapshot)} does not exist in ${JSON.stringify(request.destination)}`)
  }
  const first = verification.problems[0]
  throw new HomeBackupError('HOME_BACKUP_SNAPSHOT_CORRUPT',
    `home-backup: snapshot ${JSON.stringify(request.snapshot)} failed verification: ${first === undefined ? 'unknown corruption' : first.detail}`,
    { details: { problems: verification.problems } })
}

function selectFiles(
  verification: ValidVerification, selectedPaths: readonly string[], profileConfig: boolean, credentials: boolean,
): SnapshotFileRecord[] {
  const selected: SnapshotFileRecord[] = []
  for (const record of verification.integrityFiles) {
    if (record.path === MANIFEST_FILENAME) continue
    if (record.role === 'entry') {
      if (selectedPaths.some(entryPath => record.path === entryPath || record.path.startsWith(`${entryPath}/`))) selected.push(record)
    } else if (record.role === 'profile-config') {
      if (profileConfig) selected.push(record)
    } else if (credentials) {
      selected.push(record)
    }
  }
  return sortByPath(selected)
}

function selectDirectories(verification: ValidVerification, selectedPaths: readonly string[], profileConfig: boolean): string[] {
  const selected: string[] = []
  for (const directory of verification.directories) {
    const underEntry = selectedPaths.some(entryPath => directory === entryPath || directory.startsWith(`${entryPath}/`))
    const underProfiles = profileConfig && (directory === 'profiles' || directory.startsWith('profiles/'))
    if (underEntry || underProfiles) selected.push(directory)
  }
  return sortDirectories(selected)
}

/** Inspect one prospective directory target, proving every existing ancestor is a real directory. */
async function inspectDirectoryTarget(
  home: string,
  homeExists: boolean,
  relative: string,
): Promise<{ readonly exists: boolean; readonly conflict?: RestoreConflict }> {
  if (!homeExists) return { exists: false }
  const segments = relative.split('/')
  let current = home
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] ?? ''
    current = join(current, segment)
    const info = await lstatOrUndefined(current)
    if (info === undefined) return { exists: false }
    const final = index === segments.length - 1
    const shown = segments.slice(0, index + 1).join('/')
    if (info.isSymbolicLink()) {
      return {
        exists: true,
        conflict: {
          path: relative,
          reason: final ? 'target-symlink' : 'parent-symlink',
          detail: `${final ? 'target directory' : 'parent directory'} component ${JSON.stringify(shown)} is a symbolic link or junction`,
        },
      }
    }
    if (!info.isDirectory()) {
      return {
        exists: true,
        conflict: {
          path: relative,
          reason: final ? 'target-not-directory' : 'parent-not-directory',
          detail: `${JSON.stringify(shown)} exists but is not a directory`,
        },
      }
    }
  }
  return { exists: true }
}

/** Inspect one prospective file target and classify it as add, overwrite, or conflict. */
async function inspectFileTarget(
  home: string,
  homeExists: boolean,
  record: SnapshotFileRecord,
): Promise<{ readonly operation?: RestoreFileOperation; readonly conflict?: RestoreConflict }> {
  if (!homeExists) {
    return { operation: { path: record.path, action: 'add', size: record.size, sha256: record.sha256, role: record.role } }
  }
  const segments = record.path.split('/')
  let current = home
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index] ?? ''
    current = join(current, segment)
    const info = await lstatOrUndefined(current)
    if (info === undefined) {
      return { operation: { path: record.path, action: 'add', size: record.size, sha256: record.sha256, role: record.role } }
    }
    const shown = segments.slice(0, index + 1).join('/')
    if (info.isSymbolicLink()) {
      return { conflict: { path: record.path, reason: 'parent-symlink', detail: `parent directory component ${JSON.stringify(shown)} is a symbolic link or junction` } }
    }
    if (!info.isDirectory()) {
      return { conflict: { path: record.path, reason: 'parent-not-directory', detail: `${JSON.stringify(shown)} exists but is not a directory` } }
    }
  }
  const target = join(current, segments[segments.length - 1] ?? '')
  const info = await lstatOrUndefined(target)
  if (info === undefined) {
    return { operation: { path: record.path, action: 'add', size: record.size, sha256: record.sha256, role: record.role } }
  }
  if (info.isSymbolicLink()) {
    return { conflict: { path: record.path, reason: 'target-symlink', detail: 'target exists as a symbolic link or junction' } }
  }
  if (!info.isFile()) {
    return { conflict: { path: record.path, reason: 'target-not-file', detail: 'target exists but is not a regular file' } }
  }
  const currentDigest = await hashFile(target)
  return {
    operation: {
      path: record.path, action: 'overwrite', size: record.size, sha256: record.sha256, role: record.role,
      targetSize: currentDigest.size, targetSha256: currentDigest.sha256,
    },
  }
}

async function buildRestorePlan(request: RestoreRequest): Promise<RestorePlan> {
  assertSafeBackupDestination(request.destination, request.home)
  const home = resolve(request.home)
  const destination = resolve(request.destination)
  const verification = await verifiedValidSnapshot({ ...request, home, destination })
  const manifestEntryPaths = new Set(verification.entries.map(entry => entry.path))
  let selectedPaths: string[]
  if (request.paths !== undefined) {
    const requested = [...new Set(request.paths)]
    for (const path of requested) {
      if (!isSafeSelectionPath(path) || !manifestEntryPaths.has(path)) {
        throw new HomeBackupError('HOME_BACKUP_SELECTION_INVALID',
          `home-backup: selected path ${JSON.stringify(path)} is not a copied entry of snapshot ${JSON.stringify(verification.name)}`)
      }
    }
    selectedPaths = requested.sort()
  } else {
    selectedPaths = [...manifestEntryPaths].sort()
  }
  const profileConfig = request.profileConfig ?? true
  const credentials = request.credentials ?? false
  if (credentials) {
    if (!verification.credentials || !verification.integrityFiles.some(record => record.role === 'credentials')) {
      throw new HomeBackupError('HOME_BACKUP_CREDENTIALS_UNAVAILABLE',
        `home-backup: snapshot ${JSON.stringify(verification.name)} does not contain a credentials file; it cannot be restored from this snapshot`)
    }
  }
  const files = selectFiles(verification, selectedPaths, profileConfig, credentials)
  const directories = selectDirectories(verification, selectedPaths, profileConfig)
  if (files.length === 0 && directories.length === 0) {
    throw new HomeBackupError('HOME_BACKUP_SELECTION_INVALID',
      `home-backup: the restore selection matches no files or directories in snapshot ${JSON.stringify(verification.name)}`)
  }
  const homeInfo = await lstatOrUndefined(home)
  if (homeInfo !== undefined && (homeInfo.isSymbolicLink() || !homeInfo.isDirectory())) {
    throw new HomeBackupError('HOME_BACKUP_TARGET_CONFLICT',
      `home-backup: target home ${JSON.stringify(home)} exists but is not a real directory`)
  }
  const homeExists = homeInfo !== undefined
  const conflicts: RestoreConflict[] = []
  const directoriesToCreate: string[] = []
  for (const directory of directories) {
    const inspected = await inspectDirectoryTarget(home, homeExists, directory)
    if (inspected.conflict !== undefined) conflicts.push(inspected.conflict)
    else if (!inspected.exists) directoriesToCreate.push(directory)
  }
  const operations: RestoreFileOperation[] = []
  for (const record of files) {
    if (!isSafeSnapshotRelativePath(record.path) || record.path === MANIFEST_FILENAME) {
      conflicts.push({ path: record.path, reason: 'manifest-path', detail: 'manifest or unsafe path is never restored' })
      continue
    }
    const inspected = await inspectFileTarget(home, homeExists, record)
    if (inspected.conflict !== undefined) conflicts.push(inspected.conflict)
    if (inspected.operation !== undefined) operations.push(inspected.operation)
  }
  const sortedOperations = sortByPath(operations)
  const sortedConflicts = [...conflicts].sort((left, right) => {
    const leftKey = `${left.path}\0${left.reason}`
    const rightKey = `${right.path}\0${right.reason}`
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0
  })
  const digestInput = {
    version: 1, home, destination, snapshot: verification.name,
    paths: selectedPaths, profileConfig, credentials, snapshotDigest: verification.snapshotDigest,
    operations: sortedOperations, directoriesToCreate, conflicts: sortedConflicts,
  }
  const planDigest = sha256Text(canonicalJson(digestInput))
  return {
    version: 1, home, destination, snapshot: verification.name,
    paths: selectedPaths, profileConfig, credentials, snapshotDigest: verification.snapshotDigest,
    operations: sortedOperations, directoriesToCreate, conflicts: sortedConflicts, planDigest,
  }
}

function requestFromPlan(plan: RestorePlan): RestoreRequest {
  return {
    home: plan.home, destination: plan.destination, snapshot: plan.snapshot,
    paths: plan.paths, profileConfig: plan.profileConfig, credentials: plan.credentials,
  }
}

function assertNoConflicts(plan: RestorePlan): void {
  if (plan.conflicts.length === 0) return
  const first = plan.conflicts[0]
  throw new HomeBackupError('HOME_BACKUP_TARGET_CONFLICT',
    `home-backup: restore plan has ${String(plan.conflicts.length)} conflict(s); resolve ${JSON.stringify(first?.path ?? '')} (${first?.detail ?? 'conflict'}) before executing`,
    { details: { conflicts: plan.conflicts } })
}

function assertSamePlan(plan: RestorePlan, expectedDigest: string): void {
  if (plan.planDigest !== expectedDigest) {
    throw new HomeBackupError('HOME_BACKUP_PLAN_STALE',
      'home-backup: restore plan is stale: the verified snapshot or target state changed after the plan was produced; produce a new plan and review it',
      { details: { expectedPlanDigest: expectedDigest, actualPlanDigest: plan.planDigest } })
  }
}

/**
 * Produce a read-only, deterministic restore plan. The snapshot is fully verified first; the plan lists exact
 * file additions and overwrites, directories to create, and every conflict. Nothing is written to the target.
 * @param request - target home, snapshot selection, and whether profile configuration or credentials are included.
 * @returns a plan bound by digest to the verified snapshot and observed target state.
 * @throws HomeBackupError when the destination is unsafe, the snapshot is missing, legacy, foreign, or corrupt,
 *   the selection is invalid or unavailable, or the target home is not a real directory.
 */
export async function planRestore(request: RestoreRequest): Promise<RestorePlan> {
  return buildRestorePlan(request)
}

interface RollbackBackup {
  readonly backupPath: string
  readonly size: number
  readonly sha256: string
}

async function inspectCurrentFile(target: string): Promise<{ size: number; sha256: string } | undefined> {
  const info = await lstatOrUndefined(target)
  if (info === undefined || info.isSymbolicLink() || !info.isFile()) return undefined
  return hashFile(target)
}

async function assertRealParents(home: string, relativePath: string): Promise<void> {
  const segments = relativePath.split('/')
  let current = home
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index] ?? ''
    current = join(current, segment)
    const info = await lstatOrUndefined(current)
    if (info === undefined || info.isSymbolicLink() || !info.isDirectory()) {
      throw new HomeBackupError('HOME_BACKUP_PLAN_STALE',
        `home-backup: target parent of ${JSON.stringify(relativePath)} changed after planning; produce a new plan`)
    }
  }
}

function originalErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function originalErrorCode(error: unknown): HomeBackupErrorCode {
  if (error instanceof HomeBackupError) return error.code as HomeBackupErrorCode
  return 'HOME_BACKUP_RESTORE_FAILED'
}

async function applyPlan(plan: RestorePlan, options: RestoreExecuteOptions): Promise<RestoreResult> {
  const token = randomUUID().replace(/-/gu, '')
  const snapshotDirectory = join(plan.destination, plan.snapshot)
  const rollbackDirectory = await mkdtemp(join(plan.destination, '.home-backup-rollback-'))
  const backups = new Map<string, RollbackBackup>()
  const applied: RestoreFileOperation[] = []
  const createdDirectories: string[] = []
  const tempPaths = new Set<string>()
  let failure: unknown
  try {
    // Phase 1: copy every file that will be overwritten before touching the target.
    for (const operation of plan.operations) {
      if (operation.action !== 'overwrite') continue
      const target = resolveInsideRoot(plan.home, operation.path)
      const current = await lstatOrUndefined(target)
      if (current === undefined || current.isSymbolicLink() || !current.isFile()) {
        throw new HomeBackupError('HOME_BACKUP_PLAN_STALE',
          `home-backup: target ${JSON.stringify(operation.path)} is no longer a regular file; produce a new plan`)
      }
      const backupPath = join(rollbackDirectory, ...operation.path.split('/'))
      await mkdir(dirname(backupPath), { recursive: true })
      await copyFile(target, backupPath, fsConstants.COPYFILE_EXCL)
      const digest = await hashFile(backupPath)
      if (operation.targetSize === undefined || operation.targetSha256 === undefined
        || digest.size !== operation.targetSize || digest.sha256 !== operation.targetSha256) {
        throw new HomeBackupError('HOME_BACKUP_PLAN_STALE',
          `home-backup: target ${JSON.stringify(operation.path)} changed while saving its rollback copy; produce a new plan`)
      }
      backups.set(operation.path, { backupPath, size: digest.size, sha256: digest.sha256 })
    }
    // Phase 2: create only planned missing directories, then apply each conditional file operation.
    for (const directory of plan.directoriesToCreate) {
      const target = resolveInsideRoot(plan.home, directory)
      if (await lstatOrUndefined(target) !== undefined) {
        throw new HomeBackupError('HOME_BACKUP_PLAN_STALE',
          `home-backup: directory ${JSON.stringify(directory)} appeared after planning; produce a new plan`)
      }
      await mkdir(target)
      createdDirectories.push(directory)
    }
    for (let index = 0; index < plan.operations.length; index += 1) {
      options.signal?.throwIfAborted()
      const operation = plan.operations[index]
      if (operation === undefined) continue
      await assertRealParents(plan.home, operation.path)
      const target = resolveInsideRoot(plan.home, operation.path)
      const source = resolveInsideRoot(snapshotDirectory, operation.path)
      const tempPath = join(dirname(target), `.home-backup-${token}-${String(index)}.tmp`)
      tempPaths.add(tempPath)
      await copyFile(source, tempPath, fsConstants.COPYFILE_EXCL)
      const copyDigest = await hashFile(tempPath)
      if (copyDigest.size !== operation.size || copyDigest.sha256 !== operation.sha256) {
        throw new HomeBackupError('HOME_BACKUP_SNAPSHOT_CORRUPT',
          `home-backup: snapshot file ${JSON.stringify(operation.path)} changed while restoring`)
      }
      if (operation.action === 'overwrite') {
        const current = await inspectCurrentFile(target)
        if (current === undefined || operation.targetSize === undefined || operation.targetSha256 === undefined
          || current.size !== operation.targetSize || current.sha256 !== operation.targetSha256) {
          throw new HomeBackupError('HOME_BACKUP_PLAN_STALE',
            `home-backup: target ${JSON.stringify(operation.path)} changed after planning; restore rolled back`)
        }
        await rename(tempPath, target)
        tempPaths.delete(tempPath)
        applied.push(operation)
      } else {
        try {
          // Hard-link creation is an atomic no-replace publish on the same directory.
          await link(tempPath, target)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
            throw new HomeBackupError('HOME_BACKUP_PLAN_STALE',
              `home-backup: new target ${JSON.stringify(operation.path)} appeared after planning; produce a new plan`, { cause: error })
          }
          throw error
        }
        applied.push(operation)
        await unlink(tempPath)
        tempPaths.delete(tempPath)
      }
    }
  } catch (error) {
    failure = error
  }
  if (failure !== undefined) {
    await rollbackRestore(plan, applied, backups, createdDirectories, tempPaths, rollbackDirectory, failure)
  }
  try {
    await rm(rollbackDirectory, { recursive: true, force: true })
  } catch (error) {
    throw new HomeBackupError('HOME_BACKUP_CLEANUP_FAILED',
      `home-backup: restore was applied but its rollback copy directory ${JSON.stringify(rollbackDirectory)} could not be removed; delete it manually`,
      { cause: error, details: { applied: true, rollbackDirectory } })
  }
  const added = plan.operations.filter(operation => operation.action === 'add').map(operation => operation.path)
  const overwritten = plan.operations.filter(operation => operation.action === 'overwrite').map(operation => operation.path)
  return {
    snapshot: plan.snapshot, planDigest: plan.planDigest, added, overwritten,
    directoriesCreated: [...createdDirectories], files: plan.operations.length,
    bytes: plan.operations.reduce((sum, operation) => sum + operation.size, 0),
  }
}

async function rollbackRestore(
  plan: RestorePlan,
  applied: readonly RestoreFileOperation[],
  backups: ReadonlyMap<string, RollbackBackup>,
  createdDirectories: readonly string[],
  tempPaths: Set<string>,
  rollbackDirectory: string,
  originalFailure: unknown,
): Promise<never> {
  const restored: string[] = []
  const failed: string[] = []
  for (const operation of [...applied].reverse()) {
    const target = resolveInsideRoot(plan.home, operation.path)
    try {
      if (operation.action === 'add') {
        const info = await lstatOrUndefined(target)
        if (info === undefined) {
          restored.push(operation.path)
          continue
        }
        if (info.isSymbolicLink() || !info.isFile()) {
          failed.push(`${operation.path}: new target is no longer a regular file`)
          continue
        }
        const digest = await hashFile(target)
        if (digest.size !== operation.size || digest.sha256 !== operation.sha256) {
          failed.push(`${operation.path}: new target content changed after restore`)
          continue
        }
        await unlink(target)
        restored.push(operation.path)
      } else {
        const backup = backups.get(operation.path)
        if (backup === undefined) {
          failed.push(`${operation.path}: rollback copy is missing`)
          continue
        }
        const current = await inspectCurrentFile(target)
        if (current === undefined) {
          failed.push(`${operation.path}: overwritten target is missing or not a regular file`)
          continue
        }
        if (current.size === backup.size && current.sha256 === backup.sha256) {
          restored.push(operation.path)
          continue
        }
        if (current.size !== operation.size || current.sha256 !== operation.sha256) {
          failed.push(`${operation.path}: target changed after restore; original rollback copy was not applied`)
          continue
        }
        const temp = join(dirname(target), `.home-backup-rollback-${randomUUID().replace(/-/gu, '')}.tmp`)
        tempPaths.add(temp)
        await copyFile(backup.backupPath, temp, fsConstants.COPYFILE_EXCL)
        const copyDigest = await hashFile(temp)
        if (copyDigest.size !== backup.size || copyDigest.sha256 !== backup.sha256) {
          failed.push(`${operation.path}: rollback copy failed hash verification`)
          continue
        }
        await rename(temp, target)
        tempPaths.delete(temp)
        const restoredDigest = await hashFile(target)
        if (restoredDigest.size !== backup.size || restoredDigest.sha256 !== backup.sha256) {
          failed.push(`${operation.path}: restored original failed hash verification`)
          continue
        }
        restored.push(operation.path)
      }
    } catch (error) {
      failed.push(`${operation.path}: rollback failed (${originalErrorMessage(error)})`)
    }
  }
  for (const temp of [...tempPaths]) {
    try {
      await unlink(temp)
      tempPaths.delete(temp)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failed.push(`${temp}: temporary file could not be removed`)
      else tempPaths.delete(temp)
    }
  }
  for (const directory of [...createdDirectories].reverse()) {
    try {
      await rmdir(resolveInsideRoot(plan.home, directory))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') failed.push(`${directory}: created directory could not be removed (${code ?? 'error'})`)
    }
  }
  const cause = originalErrorMessage(originalFailure)
  const originalCode = originalErrorCode(originalFailure)
  if (failed.length > 0) {
    const detail: RollbackFailureDetail = {
      rollbackDirectory, restored, failed, pending: [], cause,
    }
    throw new HomeBackupError('HOME_BACKUP_ROLLBACK_FAILED',
      `home-backup: restore failed (${cause}) and rollback could not be confirmed. Manual recovery material is kept at ${JSON.stringify(rollbackDirectory)}. Restored: ${restored.length === 0 ? 'none' : restored.join(', ')}. Failed: ${failed.join('; ')}.`,
      { cause: originalFailure, details: { ...detail } })
  }
  try {
    await rm(rollbackDirectory, { recursive: true, force: true })
  } catch (_cleanupFailed) {
    throw new HomeBackupError('HOME_BACKUP_CLEANUP_FAILED',
      `home-backup: restore failed (${cause}) and the target was rolled back, but rollback copies at ${JSON.stringify(rollbackDirectory)} could not be removed`,
      { cause, details: { rollback: 'complete', rollbackDirectory } })
  }
  throw new HomeBackupError(originalCode,
    `home-backup: restore failed (${cause}); the target was rolled back to its pre-restore state`,
    { cause: originalFailure, details: { rollback: 'complete' } })
}

async function runUnderOfflineLock(plan: RestorePlan, options: RestoreExecuteOptions): Promise<RestoreResult> {
  return withOfflineHomeLock(plan.home, async () => {
    // Re-verify the snapshot and target state after acquiring the lock; any change makes the plan stale.
    const lockedPlan = await buildRestorePlan(requestFromPlan(plan))
    assertSamePlan(lockedPlan, plan.planDigest)
    assertNoConflicts(lockedPlan)
    return applyPlan(lockedPlan, options)
  })
}

/**
 * Execute a previously produced restore plan. The plan digest, snapshot hashes, and target state are rechecked
 * under an exclusive offline home lock before any target change. Refuses while a live harness instance lease
 * exists for the target home (including the calling harness's own home), and points to the offline entry.
 * Existing files are replaced only after their rollback copy is saved and their current content matches the
 * plan; additions use atomic no-replace creation. A mid-flight failure rolls back and reports rollback failure
 * explicitly with the retained rollback directory.
 * @param plan - plan returned by {@link planRestore}.
 * @param options - optional cooperative cancellation.
 * @returns the restored, overwritten, and created paths and byte totals.
 * @throws HomeBackupError for stale plans, conflicts, active homes, verification failures, and rollback state.
 */
export async function executeRestore(plan: RestorePlan, options: RestoreExecuteOptions = {}): Promise<RestoreResult> {
  const current = await buildRestorePlan(requestFromPlan(plan))
  assertSamePlan(current, plan.planDigest)
  assertNoConflicts(current)
  return runUnderOfflineLock(current, options)
}

/**
 * Recompute a restore plan from its request and execute it only when its digest still equals the reviewed plan
 * digest. This is the entry used by the agent tool and other shells that pass back a plan digest instead of
 * the whole plan object.
 * @param request - the same restore request used to produce the plan.
 * @param expectedPlanDigest - digest of the reviewed plan.
 * @param options - optional cooperative cancellation.
 * @returns the restore result.
 * @throws HomeBackupError when the recomputed plan differs, has conflicts, the home is active, or restore fails.
 */
export async function executeRestoreWithDigest(
  request: RestoreRequest,
  expectedPlanDigest: string,
  options: RestoreExecuteOptions = {},
): Promise<RestoreResult> {
  const plan = await buildRestorePlan(request)
  assertSamePlan(plan, expectedPlanDigest)
  assertNoConflicts(plan)
  return runUnderOfflineLock(plan, options)
}

/**
 * Offline restore entry for a stopped Harness home: call from a separate Node process after every `dsh`
 * process using the target home has stopped. It uses the same verification, plan binding, offline lock,
 * conditional writes, and rollback as the in-process atoms, and refuses when a live instance lease still exists.
 * @param request - the restore request used to produce the plan.
 * @param expectedPlanDigest - digest of the reviewed plan.
 * @param options - optional cooperative cancellation.
 * @returns the restore result.
 */
export async function executeOfflineRestore(
  request: RestoreRequest,
  expectedPlanDigest: string,
  options: RestoreExecuteOptions = {},
): Promise<RestoreResult> {
  return executeRestoreWithDigest(request, expectedPlanDigest, options)
}
