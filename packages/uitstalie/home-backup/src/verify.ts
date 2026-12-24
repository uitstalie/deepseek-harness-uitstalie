/**
 * Snapshot listing and content verification. Verification hashes every recorded
 * file, compares size and SHA-256 against the manifest, checks directory
 * membership, rejects extra or link entries, and reports legacy format-1
 * snapshots as unverified rather than healthy.
 * @module @deepseek-ai/dsh-home-backup/verify
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assertSafeBackupDestination, joinWithinRoot } from './destination.ts'
import { HomeBackupError } from './errors.ts'
import { hashFile, walkTree } from './integrity.ts'
import { canonicalJson, CREDENTIALS_FILENAME, isRecord, isSafeSelectionPath, isSafeSnapshotRelativePath, MANIFEST_FILENAME, PROFILE_CONFIG_FILES, SNAPSHOT_PREFIX } from './manifest.ts'
import { inspectSnapshotDirectory, scanSnapshotCandidates, type SnapshotOwnership } from './ownership.ts'
import type {
  EntrySize, HomeEntry, SnapshotFileRecord, SnapshotFileRole, SnapshotIntegrity, SnapshotListItem, SnapshotListResult,
  SnapshotManifestV2, SnapshotProblem, SnapshotRequest, SnapshotVerification,
} from './types.ts'

function sortedProblems(problems: SnapshotProblem[]): SnapshotProblem[] {
  return problems.sort((left, right) => {
    const leftKey = `${left.path ?? ''}\0${left.kind}\0${left.detail}`
    const rightKey = `${right.path ?? ''}\0${right.kind}\0${right.detail}`
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0
  })
}

function parseEntries(value: unknown, problems: SnapshotProblem[]): EntrySize[] | undefined {
  if (!Array.isArray(value)) {
    problems.push({ kind: 'manifest-invalid', detail: 'manifest entries must be an array' })
    return undefined
  }
  const entries: EntrySize[] = []
  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.path !== 'string' || !isSafeSelectionPath(raw.path)
      || typeof raw.files !== 'number' || !Number.isInteger(raw.files) || raw.files < 0
      || typeof raw.bytes !== 'number' || !Number.isInteger(raw.bytes) || raw.bytes < 0) {
      problems.push({ kind: 'manifest-invalid', detail: 'manifest entry has an invalid path, file count, or byte count' })
      return undefined
    }
    entries.push({ path: raw.path, files: raw.files, bytes: raw.bytes })
  }
  return entries
}

function parseInventory(value: unknown, problems: SnapshotProblem[]): HomeEntry[] | undefined {
  if (!Array.isArray(value)) {
    problems.push({ kind: 'manifest-invalid', detail: 'manifest inventory must be an array' })
    return undefined
  }
  const inventory: HomeEntry[] = []
  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.name !== 'string' || raw.name === '' || typeof raw.covered !== 'boolean') {
      problems.push({ kind: 'manifest-invalid', detail: 'manifest inventory item has an invalid name or covered flag' })
      return undefined
    }
    inventory.push({ name: raw.name, covered: raw.covered })
  }
  return inventory
}

function isRole(value: unknown): value is SnapshotFileRole {
  return value === 'entry' || value === 'profile-config' || value === 'credentials'
}

function parseIntegrity(value: unknown, problems: SnapshotProblem[]): SnapshotIntegrity | undefined {
  if (!isRecord(value) || value.algorithm !== 'sha256' || !Array.isArray(value.files) || !Array.isArray(value.directories)) {
    problems.push({ kind: 'manifest-invalid', detail: 'manifest integrity must declare algorithm "sha256" with files and directories arrays' })
    return undefined
  }
  const files: SnapshotFileRecord[] = []
  const seen = new Set<string>()
  for (const raw of value.files) {
    if (!isRecord(raw) || typeof raw.path !== 'string' || !isSafeSnapshotRelativePath(raw.path)
      || typeof raw.size !== 'number' || !Number.isInteger(raw.size) || raw.size < 0
      || typeof raw.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(raw.sha256)
      || !isRole(raw.role)) {
      problems.push({
        kind: 'path-escape',
        ...(isRecord(raw) && typeof raw.path === 'string' ? { path: raw.path } : {}),
        detail: 'integrity record has an unsafe path, invalid size, malformed SHA-256, or unknown role',
      })
      continue
    }
    if (seen.has(raw.path)) {
      problems.push({ kind: 'manifest-inconsistency', path: raw.path, detail: 'integrity lists a file more than once' })
      continue
    }
    seen.add(raw.path)
    files.push({ path: raw.path, size: raw.size, sha256: raw.sha256, role: raw.role })
  }
  const directories: string[] = []
  const seenDirectories = new Set<string>()
  for (const raw of value.directories) {
    if (typeof raw !== 'string' || !isSafeSnapshotRelativePath(raw)) {
      problems.push({
        kind: 'path-escape',
        ...(typeof raw === 'string' ? { path: raw } : {}),
        detail: 'integrity directory path is unsafe',
      })
      continue
    }
    if (seenDirectories.has(raw)) {
      problems.push({ kind: 'manifest-inconsistency', path: raw, detail: 'integrity lists a directory more than once' })
      continue
    }
    seenDirectories.add(raw)
    directories.push(raw)
  }
  return { algorithm: 'sha256', files, directories }
}

function checkRoleConsistency(
  record: SnapshotFileRecord,
  entryPaths: ReadonlySet<string>,
  manifestCredentials: boolean,
  problems: SnapshotProblem[],
): void {
  if (record.role === 'credentials') {
    if (record.path !== CREDENTIALS_FILENAME || !manifestCredentials) {
      problems.push({ kind: 'manifest-inconsistency', path: record.path, detail: 'credentials role does not match the manifest credentials flag or file name' })
    }
    return
  }
  if (record.role === 'profile-config') {
    const segments = record.path.split('/')
    if (segments.length !== 3 || segments[0] !== 'profiles' || !PROFILE_CONFIG_FILES.includes(segments[2] ?? '')) {
      problems.push({ kind: 'manifest-inconsistency', path: record.path, detail: 'profile-config role names a path outside the copied profile configuration files' })
    }
    return
  }
  let covered = false
  for (const entryPath of entryPaths) {
    if (record.path === entryPath || record.path.startsWith(`${entryPath}/`)) covered = true
  }
  if (!covered) {
    problems.push({ kind: 'manifest-inconsistency', path: record.path, detail: 'entry role is not below any manifest entry' })
  }
}

async function verifyOwnedFormat2(candidate: SnapshotOwnership, directory: string): Promise<SnapshotVerification> {
  const name = candidate.name
  const problems: SnapshotProblem[] = []
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(join(directory, MANIFEST_FILENAME), 'utf8'))
  } catch (_unreadableManifest) {
    return {
      status: 'corrupt', name, directory,
      problems: [{ kind: 'manifest-unparseable', detail: 'manifest could not be read as JSON' }],
    }
  }
  if (!isRecord(parsed)) {
    return { status: 'corrupt', name, directory, problems: [{ kind: 'manifest-invalid', detail: 'manifest is not a JSON object' }] }
  }
  const createdAt = parsed.createdAt
  const home = parsed.home
  const credentials = parsed.credentials
  if (parsed.format !== 2 || parsed.name !== name || typeof createdAt !== 'string' || typeof home !== 'string'
    || typeof credentials !== 'boolean') {
    return { status: 'corrupt', name, directory, problems: [{ kind: 'manifest-invalid', detail: 'manifest format, name, createdAt, home, or credentials field is invalid' }] }
  }
  const entries = parseEntries(parsed.entries, problems)
  const inventory = parseInventory(parsed.inventory, problems)
  const integrity = parseIntegrity(parsed.integrity, problems)
  if (entries === undefined || inventory === undefined || integrity === undefined) {
    return { status: 'corrupt', name, directory, problems: sortedProblems(problems) }
  }
  const entryPaths = new Set(entries.map(entry => entry.path))
  for (const entry of entries) {
    let fileCount = 0
    let byteCount = 0
    for (const record of integrity.files) {
      if (record.role === 'entry' && (record.path === entry.path || record.path.startsWith(`${entry.path}/`))) {
        fileCount += 1
        byteCount += record.size
      }
    }
    if (fileCount !== entry.files || byteCount !== entry.bytes) {
      problems.push({ kind: 'manifest-inconsistency', path: entry.path, detail: `manifest entry counts (${String(entry.files)} files, ${String(entry.bytes)} bytes) differ from integrity records (${String(fileCount)} files, ${String(byteCount)} bytes)` })
    }
  }
  for (const record of integrity.files) checkRoleConsistency(record, entryPaths, credentials, problems)
  if (!credentials && integrity.files.some(record => record.role === 'credentials')) {
    problems.push({ kind: 'manifest-inconsistency', path: CREDENTIALS_FILENAME, detail: 'manifest records a credentials file while credentials is false' })
  }
  let tree
  try {
    tree = await walkTree(directory)
  } catch (error) {
    return {
      status: 'corrupt', name, directory,
      problems: sortedProblems([...problems, { kind: 'snapshot-unreadable', detail: error instanceof Error ? error.message : 'snapshot directory cannot be walked' }]),
    }
  }
  for (const unsupported of tree.unsupported) {
    problems.push({ kind: unsupported.kind === 'symlink' ? 'symlink' : 'unsupported-entry', path: unsupported.path, detail: `snapshot contains ${unsupported.kind === 'symlink' ? 'a symbolic link' : 'a special entry'}` })
  }
  const actualFiles = new Map(tree.files.map(entry => [entry.path, entry]))
  const actualDirectories = new Set(tree.directories)
  const expectedFiles = new Map(integrity.files.map(record => [record.path, record]))
  for (const record of integrity.files) {
    const absolute = joinWithinRoot(directory, record.path)
    const actual = actualFiles.get(record.path)
    if (actual === undefined) {
      problems.push({ kind: 'missing-file', path: record.path, detail: 'file recorded in the manifest is missing from the snapshot' })
      continue
    }
    if (actual.size !== record.size) {
      problems.push({ kind: 'size-mismatch', path: record.path, detail: `file size ${String(actual.size)} differs from manifest size ${String(record.size)}` })
    }
    try {
      const digest = await hashFile(absolute)
      if (digest.sha256 !== record.sha256) {
        problems.push({ kind: 'hash-mismatch', path: record.path, detail: 'file content SHA-256 differs from the manifest' })
      }
    } catch (_unreadableFile) {
      problems.push({ kind: 'file-unreadable', path: record.path, detail: 'recorded file could not be read for hashing' })
    }
  }
  for (const actual of tree.files) {
    if (actual.path === MANIFEST_FILENAME) continue
    if (!expectedFiles.has(actual.path)) {
      problems.push({ kind: 'unexpected-file', path: actual.path, detail: 'snapshot contains a file not recorded in manifest integrity' })
    }
  }
  const expectedDirectories = new Set(integrity.directories)
  for (const directoryPath of integrity.directories) {
    if (!actualDirectories.has(directoryPath)) {
      problems.push({ kind: 'missing-directory', path: directoryPath, detail: 'directory recorded in the manifest is missing from the snapshot' })
    }
  }
  for (const actualDirectory of tree.directories) {
    if (!expectedDirectories.has(actualDirectory)) {
      problems.push({ kind: 'unexpected-directory', path: actualDirectory, detail: 'snapshot contains a directory not recorded in manifest integrity' })
    }
  }
  if (problems.length > 0) return { status: 'corrupt', name, directory, problems: sortedProblems(problems) }
  const manifest: SnapshotManifestV2 = {
    format: 2, name, createdAt, home, credentials,
    entries, inventory, integrity,
  }
  const snapshotDigest = createHash('sha256').update(canonicalJson(manifest)).digest('hex')
  const fileEntries = tree.files
  const totalFiles = fileEntries.length
  const totalBytes = fileEntries.reduce((sum, entry) => sum + entry.size, 0)
  return {
    status: 'valid', name, directory, format: 2, createdAt, home, credentials, entries, inventory,
    integrityFiles: integrity.files, directories: integrity.directories, files: totalFiles, bytes: totalBytes, snapshotDigest,
    problems: [],
  }
}

async function verifyCandidate(destination: string, home: string, candidate: SnapshotOwnership): Promise<SnapshotVerification> {
  if (candidate.status === 'missing') {
    return { status: 'missing', name: candidate.name, directory: candidate.path, problems: candidate.problem === undefined ? [] : [candidate.problem] }
  }
  if (candidate.status === 'foreign-home') {
    return { status: 'foreign-home', name: candidate.name, directory: candidate.path, problems: candidate.problem === undefined ? [] : [candidate.problem] }
  }
  if (candidate.status === 'corrupt') {
    return { status: 'corrupt', name: candidate.name, directory: candidate.path, problems: candidate.problem === undefined ? [] : [candidate.problem] }
  }
  if (candidate.format === 1) {
    return {
      status: 'unverified-legacy', name: candidate.name, directory: candidate.path, format: 1,
      ...(candidate.createdAt === undefined ? {} : { createdAt: candidate.createdAt }),
      problems: [{
        kind: 'legacy-format-unverified',
        detail: 'format 1 snapshots predate per-file integrity metadata; their content cannot be verified and restore is refused',
      }],
    }
  }
  void destination
  void home
  return verifyOwnedFormat2(candidate, candidate.path)
}

/**
 * Verify one snapshot directory: ownership, manifest fields and integrity metadata, per-file size and hash,
 * directory membership, and absence of extra files or links. Format-1 snapshots return `unverified-legacy`;
 * they are never reported healthy.
 * @param request - home, destination, and snapshot name.
 * @returns the verification result; content failures are returned as `corrupt` problems, not thrown.
 * @throws HomeBackupError when the destination is unsafe or the snapshot name is invalid.
 */
export async function verifySnapshot(request: SnapshotRequest): Promise<SnapshotVerification> {
  assertSafeBackupDestination(request.destination, request.home)
  if (!request.snapshot.startsWith(SNAPSHOT_PREFIX) || request.snapshot.length <= SNAPSHOT_PREFIX.length
    || request.snapshot.includes('/') || request.snapshot.includes('\\') || request.snapshot.includes('\0')
    || request.snapshot.includes(':') || request.snapshot === '.' || request.snapshot === '..') {
    throw new HomeBackupError('HOME_BACKUP_INVALID_SNAPSHOT_NAME',
      `home-backup: invalid snapshot name ${JSON.stringify(request.snapshot)}; expected a direct snapshot-* directory name`)
  }
  const candidate = inspectSnapshotDirectory(request.destination, request.snapshot, request.home)
  return verifyCandidate(request.destination, request.home, candidate)
}

/**
 * List every snapshot-prefixed candidate in a destination with a stable, explicit status. Valid entries are
 * fully content-verified format-2 snapshots for this home; legacy format-1 entries are listed as
 * `legacy-unverified`; other homes' snapshots, corrupt manifests or content, and non-directory or link entries
 * are listed as `foreign-home` or `corrupt`. Entries are sorted by name.
 * @param request - home and destination to inspect.
 * @returns the validated destination, sorted entries, and valid snapshot names.
 * @throws HomeBackupError when the destination is unsafe or cannot be listed.
 */
export async function listSnapshots(request: { readonly home: string; readonly destination: string }): Promise<SnapshotListResult> {
  assertSafeBackupDestination(request.destination, request.home)
  const candidates = scanSnapshotCandidates(request.destination, request.home)
  const entries: SnapshotListItem[] = []
  for (const candidate of candidates) {
    const verification = await verifyCandidate(request.destination, request.home, candidate)
    if (verification.status === 'valid') {
      entries.push({
        name: candidate.name, path: candidate.path, status: 'valid', format: 2, createdAt: verification.createdAt,
        files: verification.files, bytes: verification.bytes, problems: [],
      })
    } else if (verification.status === 'unverified-legacy') {
      entries.push({
        name: candidate.name, path: candidate.path, status: 'legacy-unverified', format: 1,
        ...(verification.createdAt === undefined ? {} : { createdAt: verification.createdAt }),
        problems: verification.problems,
      })
    } else {
      const status = verification.status === 'foreign-home' ? 'foreign-home' : 'corrupt'
      entries.push({
        name: candidate.name, path: candidate.path, status,
        ...(candidate.format === undefined ? {} : { format: candidate.format }),
        ...(candidate.createdAt === undefined ? {} : { createdAt: candidate.createdAt }),
        problems: verification.problems,
      })
    }
  }
  return {
    destination: request.destination,
    home: request.home,
    entries,
    valid: entries.filter(entry => entry.status === 'valid').map(entry => entry.name),
  }
}
