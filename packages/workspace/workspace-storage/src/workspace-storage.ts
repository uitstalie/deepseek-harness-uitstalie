/**
 * Workspace storage migration: the records root, the registry index, and the
 * archive index.
 *
 * Layout this module moves between:
 *
 * - legacy: `$DSH_HOME/workspaces/<id>/…` records,
 *   `$DSH_HOME/storages/workspace.json` unit `{ name: workspace, version: 2 }`.
 * - current: `$DSH_HOME/workspace/<id>/…` records,
 *   `$DSH_HOME/workspace/registry.json` unit `{ name: workspace-registry, version: 1 }`,
 *   `$DSH_HOME/workspace/archived.json` unit `{ name: workspace-archive, version: 1 }`.
 *
 * The legacy unit is read as the migration input and never touched by the
 * migration: it stays as the v2 fallback for a whole version cycle, so a
 * rollback only stops writing the new files and restores the archive set in
 * the legacy unit. Records are copied, not moved, for the same reason.
 *
 * @module @deepseek-ai/dsh-workspace-storage/workspace-storage
 */

import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { WorkspaceStorageError } from './error.ts'
import type { WorkspaceStorageMode } from './workspace-storage-dual.ts'

/** Root directory, under `$DSH_HOME`, that owns every workspace's durable state. */
export const WORKSPACE_RECORDS_ROOT = 'workspace'

/** Root directory the migration reads from and keeps readable. */
export const LEGACY_RECORDS_ROOT = 'workspaces'

/** Home-relative path of the registry index. */
export const REGISTRY_INDEX_PATH = 'workspace/registry.json'

/** Home-relative path of the archive index. */
export const ARCHIVE_INDEX_PATH = 'workspace/archived.json'

/** Home-relative path of the migration state it starts from and wrote. */
export const MIGRATION_STATE_PATH = 'workspace/migration.json'

/** Home-relative path of the dual-write counters; the mirror and the verify write it. */
export const DUAL_WRITE_COUNTER_PATH = 'workspace/.dual-write.json'

/** Home-relative path of the legacy registry unit. */
export const LEGACY_REGISTRY_PATH = 'storages/workspace.json'

/** Home-relative root holding the v2 units; the mode `unified` stops writing here. */
export const LEGACY_STORAGE_ROOT = 'storages'

/** Home-relative root holding the units the mode `unified` serves the workspace domain from. */
export const UNIFIED_STORAGE_ROOT = 'storages-v3'

/** Home-relative session log root recorded as a pointer, never copied. */
export const SESSIONS_POINTER = 'sessions'

/** Home-relative projection cache recorded as a pointer, never copied. */
export const PROJECTION_CACHE_POINTER = 'storages/session_projcache'

/** Unit identity of the registry index. */
export const REGISTRY_UNIT = Object.freeze({ name: 'workspace-registry', version: 1 })

/** Unit identity of the archive index. */
export const ARCHIVE_UNIT = Object.freeze({ name: 'workspace-archive', version: 1 })

/** Legacy unit name the migration reads. */
const LEGACY_UNIT_NAME = 'workspace'

/** Version of the frozen legacy unit the migration records as its source. */
const LEGACY_UNIT_VERSION = 2

/** Unit versions the migration reads: the frozen v2 layout and the current v3 layout. */
const LEGACY_UNIT_VERSIONS = [2, 3] as const

/** One workspace entry in the registry index. */
export interface RegistryEntry {
  readonly id: string
  readonly path: string
  readonly title: string
  /** Durable workspace role; an absent legacy role reads as `agent`. */
  readonly role: 'agent' | 'super'
  readonly createdAt: string
  readonly updatedAt: string
  /** Number of Sessions the legacy record accounts for; the index stores no Session ids. */
  readonly sessionCount: number
}

/** The registry index: workspace entries, display order, and home-level pointers. */
export interface RegistryIndex {
  readonly unit: { readonly name: string; readonly version: number }
  readonly pointers: { readonly sessions: string; readonly projectionCache: string }
  readonly defaultWorkspaceId?: string
  readonly order: readonly string[]
  readonly workspaces: readonly RegistryEntry[]
}

/**
 * The archive index: the registry-global Session sets the index carries beside
 * its workspace entries. Both sets are registry-wide rather than per-workspace,
 * so neither can live on an entry: `archivedSessionIds` are the Sessions the
 * user hid, and `pinnedSessionIds` the pin order (most recently pinned first).
 * A document written before pins were indexed parses with no pins.
 */
export interface ArchiveIndex {
  readonly unit: { readonly name: string; readonly version: number }
  readonly archivedSessionIds: readonly string[]
  readonly pinnedSessionIds: readonly string[]
}

/**
 * Migration state, written once per home per record copy.
 *
 * Version 2 records a file-level copy: `copied` and `present` count files, and
 * `digest` is the content hash of the current records root, which is what a
 * second run compares against instead of trusting the file's existence.
 */
export interface MigrationState {
  readonly unit: { readonly name: string; readonly version: number }
  readonly migratedAt: string
  readonly source: { readonly path: string; readonly name: string; readonly version: number }
  readonly records: {
    readonly root: string
    readonly copied: number
    readonly present: number
    readonly digest: string
  }
}

/** One workspace record as the legacy unit stores it. */
interface LegacyRecord {
  readonly path?: unknown
  readonly defaultEnvironmentId?: unknown
  readonly title?: unknown
  readonly role?: unknown
  readonly sessionIds?: unknown
  readonly createdAt?: unknown
  readonly updatedAt?: unknown
}

/** Parsed legacy unit. */
export interface LegacyRegistry {
  readonly order: readonly string[]
  readonly archivedSessionIds: readonly string[]
  readonly pinnedSessionIds: readonly string[]
  readonly defaultWorkspaceId?: string
  readonly workspaces: ReadonlyMap<string, LegacyRecord>
}

/**
 * Read one JSON file.
 * @param path - absolute path.
 * @returns the parsed value.
 * @throws when the file is missing or is not JSON.
 */
export async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'))
}

/**
 * Read one text file, treating an absent file as absent rather than as empty.
 * @param path - absolute path.
 * @returns the text, or `undefined` when no file exists at that path.
 */
export async function readOptionalText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error: unknown) {
    // Only an absent file is absence; a permission or handle failure is not.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * Write both indexes, registry first: a reader that finds the registry always
 * finds its archive sibling too.
 * @param home - harness home.
 * @param registry - the registry index.
 * @param archive - the archive index.
 * @returns the two absolute paths written.
 */
export async function writeIndexes(
  home: string,
  registry: RegistryIndex,
  archive: ArchiveIndex,
): Promise<{ readonly registryPath: string; readonly archivePath: string }> {
  const registryPath = homePath(home, REGISTRY_INDEX_PATH)
  const archivePath = homePath(home, ARCHIVE_INDEX_PATH)
  await writeJsonAtomic(registryPath, registry)
  await writeJsonAtomic(archivePath, archive)
  return { registryPath, archivePath }
}

/**
 * Write one JSON file through a same-directory temporary name, so a reader never
 * sees a half-written index.
 * @param path - absolute target path.
 * @param value - JSON-serializable value.
 */
export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.tmp-${process.pid}`
  await writeFile(temporary, `${JSON.stringify(value, undefined, 2)}\n`, 'utf8')
  await rename(temporary, path)
}

/**
 * Parse a `workspace` unit at version 2 or the current version 3.
 *
 * A version 3 record names a default environment instead of a directory; the
 * parser resolves that environment's main directory into the record's `path`
 * so every index projection reads one registry shape.
 * @param value - parsed JSON document.
 * @returns its order, archive set, default Workspace, and records.
 * @throws when the document is not the expected unit.
 */
export function parseLegacyRegistry(value: unknown): LegacyRegistry {
  const document = value as {
    unit?: { name?: unknown; version?: unknown }
    global?: {
      workspaceIds?: unknown
      archivedSessionIds?: unknown
      pinnedSessionIds?: unknown
      defaultWorkspaceId?: unknown
    }
    tables?: {
      workspaces?: Record<string, LegacyRecord>
      environments?: Record<string, { resources?: unknown }>
    }
  }
  if (document.unit?.name !== LEGACY_UNIT_NAME
    || typeof document.unit.version !== 'number'
    || !LEGACY_UNIT_VERSIONS.includes(document.unit.version as (typeof LEGACY_UNIT_VERSIONS)[number])) {
    throw /* plain-error: legacy */ new Error(
      `expected unit ${LEGACY_UNIT_NAME} v${LEGACY_UNIT_VERSIONS.join(' or v')}, got ${JSON.stringify(document.unit)}`,
    )
  }
  const order = Array.isArray(document.global?.workspaceIds) ? document.global.workspaceIds.map(String) : []
  const archived = Array.isArray(document.global?.archivedSessionIds) ? document.global.archivedSessionIds.map(String) : []
  const pinned = Array.isArray(document.global?.pinnedSessionIds) ? document.global.pinnedSessionIds.map(String) : []
  const environments = document.tables?.environments ?? {}
  const workspaces = new Map<string, LegacyRecord>()
  for (const [id, record] of Object.entries(document.tables?.workspaces ?? {})) {
    if (typeof record.path === 'string') {
      workspaces.set(id, record)
      continue
    }
    const environmentId = record.defaultEnvironmentId
    const environment = typeof environmentId === 'string' ? environments[environmentId] : undefined
    const resources = Array.isArray(environment?.resources) ? environment.resources : []
    const main = resources[0] as { path?: unknown } | undefined
    workspaces.set(id, typeof main?.path === 'string' ? { ...record, path: main.path } : record)
  }
  return {
    order,
    archivedSessionIds: archived,
    pinnedSessionIds: pinned,
    ...typeof document.global?.defaultWorkspaceId === 'string' ? { defaultWorkspaceId: document.global.defaultWorkspaceId } : {},
    workspaces,
  }
}

/**
 * Build a registry index from entries already in display order.
 *
 * The migration and the runtime writer both go through this function, so the
 * two cannot drift: the index a live registry change writes and the index a
 * migration writes are the same document.
 * @param entries - workspace entries in display order.
 * @param defaultWorkspaceId - first-use Workspace identity, when recorded.
 * @returns the registry index.
 */
export function makeRegistryIndex(
  entries: readonly RegistryEntry[],
  defaultWorkspaceId?: string,
): RegistryIndex {
  return {
    unit: { name: REGISTRY_UNIT.name, version: REGISTRY_UNIT.version },
    pointers: { sessions: SESSIONS_POINTER, projectionCache: PROJECTION_CACHE_POINTER },
    ...defaultWorkspaceId === undefined ? {} : { defaultWorkspaceId },
    order: entries.map(entry => entry.id),
    workspaces: entries,
  }
}

/**
 * Build the registry index from a legacy registry.
 *
 * The entry keeps the durable role: an absent role reads as `agent` in the
 * index, while the legacy record keeps its original value untouched. Session
 * ids are not copied; the entry records their count and the index points at the
 * session root.
 * @param legacy - parsed legacy unit.
 * @returns the registry index.
 */
export function buildRegistryIndex(legacy: LegacyRegistry): RegistryIndex {
  return makeRegistryIndex(
    orderedRecords(legacy).map(([id, record]) => ({
      id,
      path: recordText(record.path),
      title: recordText(record.title),
      role: record.role === 'super' ? 'super' as const : 'agent' as const,
      createdAt: recordText(record.createdAt),
      updatedAt: recordText(record.updatedAt),
      sessionCount: Array.isArray(record.sessionIds) ? record.sessionIds.length : 0,
    })),
    legacy.defaultWorkspaceId,
  )
}

/**
 * Coerce one legacy record field to text.
 *
 * This module reads raw JSON, so a field holds whatever the medium carries; a
 * value that is not a string reads as empty instead of as `[object Object]`.
 * @param value - stored field value.
 * @returns the stored text, or the empty string for any other value.
 */
function recordText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * Pair each stored record with its display position.
 *
 * A record the order array names comes first, in that order; a record it omits
 * follows, sorted by id. Iterating the record map means every position has a
 * record, so this cannot hand back a missing one.
 * @param legacy - parsed legacy unit.
 * @returns record pairs in display order.
 */
function orderedRecords(legacy: LegacyRegistry): readonly (readonly [string, LegacyRecord])[] {
  const position = new Map(legacy.order.map((id, index) => [id, index]))
  return [...legacy.workspaces.entries()].sort(([left], [right]) => {
    const leftPosition = position.get(left) ?? Number.POSITIVE_INFINITY
    const rightPosition = position.get(right) ?? Number.POSITIVE_INFINITY
    return leftPosition === rightPosition ? left.localeCompare(right) : leftPosition - rightPosition
  })
}

/**
 * Build the archive index from the registry-global Session sets.
 * @param archivedSessionIds - Sessions the user hid.
 * @param pinnedSessionIds - pinned Sessions in pin order; omitted means none.
 * @returns the archive index.
 */
export function makeArchiveIndex(
  archivedSessionIds: readonly string[],
  pinnedSessionIds: readonly string[] = [],
): ArchiveIndex {
  return {
    unit: { name: ARCHIVE_UNIT.name, version: ARCHIVE_UNIT.version },
    archivedSessionIds: [...archivedSessionIds],
    pinnedSessionIds: [...pinnedSessionIds],
  }
}

/**
 * Build the archive index from a legacy registry.
 * @param legacy - parsed legacy unit.
 * @returns the archive index.
 */
export function buildArchiveIndex(legacy: LegacyRegistry): ArchiveIndex {
  return makeArchiveIndex(legacy.archivedSessionIds, legacy.pinnedSessionIds)
}

/**
 * Parse a registry index, rejecting any other unit identity.
 * @param value - parsed JSON document.
 * @returns the index.
 */
export function parseRegistryIndex(value: unknown): RegistryIndex {
  const unit = (value as { unit?: { name?: unknown; version?: unknown } }).unit
  if (unit === undefined || unit.name !== REGISTRY_UNIT.name || unit.version !== REGISTRY_UNIT.version) {
    throw /* plain-error: legacy */ new Error(`expected unit ${REGISTRY_UNIT.name} v${String(REGISTRY_UNIT.version)}`)
  }
  const document = value as { workspaces?: unknown; order?: unknown }
  if (!Array.isArray(document.workspaces) || !Array.isArray(document.order)) {
    throw /* plain-error: legacy */ new Error('registry index is missing its workspaces or order array')
  }
  return value as RegistryIndex
}

/**
 * Parse an archive index, rejecting any other unit identity.
 * @param value - parsed JSON document.
 * @returns the index.
 */
export function parseArchiveIndex(value: unknown): ArchiveIndex {
  const unit = (value as { unit?: { name?: unknown; version?: unknown } }).unit
  if (unit === undefined || unit.name !== ARCHIVE_UNIT.name || unit.version !== ARCHIVE_UNIT.version) {
    throw /* plain-error: legacy */ new Error(`expected unit ${ARCHIVE_UNIT.name} v${String(ARCHIVE_UNIT.version)}`)
  }
  const document = value as { archivedSessionIds?: unknown; pinnedSessionIds?: unknown }
  if (!Array.isArray(document.archivedSessionIds)) throw /* plain-error: legacy */ new Error('archive index is missing its archivedSessionIds array')
  if (document.pinnedSessionIds !== undefined && !Array.isArray(document.pinnedSessionIds)) {
    throw /* plain-error: legacy */ new Error('archive index has a pinnedSessionIds field that is not an array')
  }
  return {
    ...value as ArchiveIndex,
    pinnedSessionIds: Array.isArray(document.pinnedSessionIds) ? document.pinnedSessionIds.map(String) : [],
  }
}

/**
 * Compare a legacy registry with the two indexes.
 * @param legacy - the migration input.
 * @param registry - the registry index.
 * @param archive - the archive index.
 * @returns the differences; empty when the indexes represent the legacy unit.
 */
export function compareIndexes(
  legacy: LegacyRegistry,
  registry: RegistryIndex,
  archive: ArchiveIndex,
): readonly string[] {
  const differences: string[] = []
  const expected = buildRegistryIndex(legacy)
  const byId = new Map(registry.workspaces.map(entry => [entry.id, entry]))
  for (const entry of expected.workspaces) {
    const actual = byId.get(entry.id)
    if (actual === undefined) {
      differences.push(`${entry.id}: missing from the registry index`)
      continue
    }
    if (actual.title !== entry.title) differences.push(`${entry.id}: title ${actual.title} != ${entry.title}`)
    if (actual.path !== entry.path) differences.push(`${entry.id}: path ${actual.path} != ${entry.path}`)
    if (actual.role !== entry.role) differences.push(`${entry.id}: role ${actual.role} != ${entry.role}`)
    if (actual.sessionCount !== entry.sessionCount) differences.push(`${entry.id}: sessionCount ${String(actual.sessionCount)} != ${String(entry.sessionCount)}`)
  }
  if (registry.order.join('\u0000') !== expected.order.join('\u0000')) differences.push('workspace order differs')
  if (registry.defaultWorkspaceId !== expected.defaultWorkspaceId) differences.push('default workspace differs')
  if (JSON.stringify(archive.archivedSessionIds) !== JSON.stringify(legacy.archivedSessionIds)) differences.push('archive set differs')
  if (JSON.stringify(archive.pinnedSessionIds) !== JSON.stringify(legacy.pinnedSessionIds)) differences.push('pin order differs')
  return differences
}

/** Result of one migrate or rollback run. */
export interface StorageMigrationResult {
  readonly status: 'migrated' | 'already-migrated' | 'rolled-back' | 'not-migrated'
  readonly registryPath?: string
  readonly archivePath?: string
  /** Files this run copied into the current records root. */
  readonly migratedRecords: number
  /** Files already present there. */
  readonly presentRecords: number
  /** Content digest of the current records root after the run. */
  readonly recordsDigest?: string
}

/** Options one migration run accepts. */
export interface MigrationOptions {
  /** Harness home; defaults to none, the caller resolves it. */
  readonly home: string
  /** Clock used for the state file; tests pass a fixed value. */
  readonly now?: () => Date
}

/**
 * Absolute path of a home-relative entry.
 * @param home - harness home.
 * @param relative - home-relative path.
 * @returns the absolute path of that entry under the home.
 */
export function homePath(home: string, relative: string): string {
  return join(home, ...relative.split('/'))
}

/**
 * Whether a path names an existing file.
 * @param path - absolute path.
 * @returns true when it is a file.
 * @throws the underlying error for anything but a missing path, so a permission
 * failure cannot read as "no file yet".
 */
async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch (error: unknown) {
    if ((error as { code?: unknown }).code === 'ENOENT') return false
    throw error
  }
}

/** What one record copy did, and the digest of the current records root. */
export interface RecordsCopyResult {
  /** Files copied into the current root. */
  readonly copied: number
  /** Files already present there and left alone. */
  readonly present: number
  /** Content digest of the current root: sorted relative paths and their SHA-256. */
  readonly digest: string
}

/**
 * List every file under one directory, relative to it.
 * @param root - absolute directory.
 * @returns the relative paths, sorted, or an empty list when the directory is absent.
 * @throws the underlying error for anything but a missing directory.
 */
async function listRecordFiles(root: string): Promise<readonly string[]> {
  let entries: string[]
  try {
    entries = await readdir(root, { recursive: true })
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const files: string[] = []
  for (const entry of entries) {
    const absolute = join(root, entry)
    if ((await stat(absolute)).isFile()) files.push(entry)
  }
  return files.sort()
}

/**
 * Digest the records of one root by relative path and content.
 *
 * Sorted paths and content hashes make the digest independent of copy order,
 * so two runs over the same tree produce the same value and a run that copied
 * nothing can be compared against the recorded digest instead of trusting that
 * the directory exists. Only files inside a workspace directory count: the root
 * also holds the index, migration, and counter documents, and a digest that
 * covered them would change every time one of those is written.
 * @param root - absolute records root.
 * @returns lowercase hex SHA-256, or the digest of an empty tree.
 */
export async function recordsDigest(root: string): Promise<string> {
  const hash = createHash('sha256')
  for (const relativePath of (await listRecordFiles(root)).filter(entry => entry.includes(sep))) {
    const content = createHash('sha256').update(await readFile(join(root, relativePath))).digest('hex')
    hash.update(`${relativePath}\u0000${content}\n`)
  }
  return hash.digest('hex')
}

/**
 * Copy each workspace's records from the legacy root into the current root.
 *
 * The copy is per file and never overwrites a target, so a run interrupted
 * halfway resumes, a file the unified runtime wrote after an earlier run
 * survives, and a re-run after a rollback window picks up the files the legacy
 * process wrote in between. The legacy directory is never modified.
 * @param home - harness home.
 * @returns the files copied, the files already present, and the resulting digest.
 */
export async function copyWorkspaceRecords(home: string): Promise<RecordsCopyResult> {
  const legacyRoot = homePath(home, LEGACY_RECORDS_ROOT)
  const currentRoot = homePath(home, WORKSPACE_RECORDS_ROOT)
  let copied = 0
  let present = 0
  // Only files inside a workspace directory are records; a stray file at the
  // legacy root belongs to no workspace and is left where it is.
  const files = (await listRecordFiles(legacyRoot)).filter(relativePath => relativePath.includes(sep))
  if (files.length > 0) await mkdir(currentRoot, { recursive: true })
  for (const relativePath of files) {
    const target = join(currentRoot, relativePath)
    if (await isFile(target)) {
      present += 1
      continue
    }
    await mkdir(dirname(target), { recursive: true })
    await copyFile(join(legacyRoot, relativePath), target)
    copied += 1
  }
  return { copied, present, digest: await recordsDigest(currentRoot) }
}

/** One file the migration plan reports as a conflict. */
export interface PlannedConflict {
  /** Store-relative path of the record. */
  readonly path: string
  /** Bytes the legacy copy holds. */
  readonly legacyBytes: number
  /** Bytes the current root already holds. */
  readonly targetBytes: number
}

/** One entry the migration plan cannot copy, with the reason. */
export interface PlannedSkip {
  /** Store-relative path of the entry. */
  readonly path: string
  /** Why the migration would not carry it. */
  readonly reason: string
}

/**
 * What one read-only migration run would do.
 *
 * The plan is the dry run: it reads the two trees and writes nothing, so a
 * person can see the copy's size, its target, the entries it would keep rather
 * than overwrite, and the entries it cannot carry before anything moves.
 */
export interface MigrationPlan {
  /** Harness home the plan describes. */
  readonly home: string
  /** Legacy root the plan reads. */
  readonly legacyRoot: string
  /** Current root the copy would write into. */
  readonly targetRoot: string
  /** Files the copy would create, and their bytes. */
  readonly toCopy: { readonly files: number; readonly bytes: number }
  /** Files already present at the target and left alone, and their bytes. */
  readonly present: { readonly files: number; readonly bytes: number }
  /**
   * Files present in both roots with different content: the copy keeps the
   * target's version, so the legacy bytes are not carried.
   */
  readonly conflicts: readonly PlannedConflict[]
  /** Entries the copy would not carry. */
  readonly skipped: readonly PlannedSkip[]
  /**
   * Estimated copy duration, from timing a read of a bounded sample: a copy
   * costs a read and a write, so the estimate is `bytes / (sampleRate / 2)`.
   */
  readonly estimate: { readonly seconds: number; readonly bytesPerSecond: number; readonly sampleBytes: number }
  /**
   * Digest of the plan's structural fields — the two roots, what would be
   * copied, what is present, the conflicts, and the skips — without the measured
   * timing, so two runs over an unchanged tree compare equal.
   */
  readonly digest: string
}

/** Bytes read to measure the copy rate; the sample is the plan's only read cost. */
const PLAN_SAMPLE_BYTES = 8 * 1024 * 1024

/**
 * Plan one migration without writing anything.
 *
 * Every directory the copy would create, every file it would write, and every
 * entry it would leave behind is reported, so the decision to migrate can be
 * made from the plan rather than from a copy's side effects. The estimate is
 * measured, not assumed: the run times a bounded read of the legacy tree and
 * doubles the cost for the write half of the copy.
 * @param home - harness home to plan for.
 * @param options - cancellation and clock for the sample timing.
 * @returns the plan; no file is created, modified, or removed.
 * @throws the underlying error for anything but a missing tree.
 */
export async function planWorkspaceMigration(
  home: string,
  options: { readonly signal?: AbortSignal } = {},
): Promise<MigrationPlan> {
  const legacyRoot = homePath(home, LEGACY_RECORDS_ROOT)
  const targetRoot = homePath(home, WORKSPACE_RECORDS_ROOT)
  const toCopy = { files: 0, bytes: 0 }
  const present = { files: 0, bytes: 0 }
  const conflicts: PlannedConflict[] = []
  const skipped: PlannedSkip[] = []
  let sampleBytes = 0
  const started = Date.now()
  const entries = await readdir(legacyRoot, { recursive: true, withFileTypes: true }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  })
  for (const entry of entries) {
    const relativePath = relative(legacyRoot, join(entry.parentPath, entry.name))
    const legacyPath = join(legacyRoot, relativePath)
    if (entry.isDirectory()) continue
    if (!relativePath.includes(sep)) {
      skipped.push({ path: relativePath, reason: 'not inside a workspace directory, so it belongs to no workspace' })
      continue
    }
    if (entry.isSymbolicLink()) {
      skipped.push({ path: relativePath, reason: 'symbolic link; the copy would follow it instead of keeping the link' })
      continue
    }
    if (!entry.isFile()) {
      skipped.push({ path: relativePath, reason: 'not a regular file' })
      continue
    }
    const bytes = (await stat(legacyPath)).size
    const target = join(targetRoot, relativePath)
    if (!await isFile(target)) {
      toCopy.files += 1
      toCopy.bytes += bytes
    } else {
      const targetBytes = (await stat(target)).size
      present.files += 1
      present.bytes += targetBytes
      if (targetBytes !== bytes || !(await sameContent(legacyPath, target))) {
        conflicts.push({ path: relativePath, legacyBytes: bytes, targetBytes })
      }
    }
    // Time a bounded read so the estimate has a measured rate behind it.
    if (sampleBytes < PLAN_SAMPLE_BYTES) {
      const read = await readFile(legacyPath, options.signal === undefined ? undefined : { signal: options.signal })
      sampleBytes += read.byteLength
    }
  }
  // A read of the sample is the only file read this plan does, and its timing
  // is what the estimate rests on; an empty tree cannot have a rate.
  const sampleMillis = Math.max(1, Date.now() - started)
  const bytesPerSecond = sampleBytes === 0 ? 0 : Math.round(sampleBytes / (sampleMillis / 1000))
  const digest = createHash('sha256')
    .update(JSON.stringify({ legacyRoot, targetRoot, toCopy, present, conflicts, skipped }))
    .digest('hex')
  return {
    home,
    legacyRoot,
    targetRoot,
    toCopy,
    present,
    conflicts,
    skipped,
    estimate: {
      seconds: bytesPerSecond === 0 ? 0 : Math.ceil(toCopy.bytes / (bytesPerSecond / 2)),
      bytesPerSecond,
      sampleBytes,
    },
    digest,
  }
}

/**
 * Compare two files byte for byte.
 * @param left - absolute path of the first file.
 * @param right - absolute path of the second file.
 * @returns whether their contents are identical.
 */
async function sameContent(left: string, right: string): Promise<boolean> {
  const [a, b] = await Promise.all([readFile(left), readFile(right)])
  return a.equals(b)
}

/** Whether one home's records were copied into the current root. */
export type RecordsMigrationState = 'migrated' | 'unmigrated' | 'nothing-to-migrate'

/**
 * Report whether one home's records live where the `unified` mode reads them.
 * @param home - harness home.
 * @returns `migrated` when a migration recorded the copy, `unmigrated` when the
 * legacy root holds workspaces without one, and `nothing-to-migrate` otherwise.
 * @throws the underlying error for anything but a missing directory, so a
 * permission failure cannot read as "no records".
 */
export async function recordsMigrationState(home: string): Promise<RecordsMigrationState> {
  if (await isFile(homePath(home, MIGRATION_STATE_PATH))) return 'migrated'
  let populated = false
  try {
    populated = (await readdir(homePath(home, LEGACY_RECORDS_ROOT), { withFileTypes: true }))
      .some(entry => entry.isDirectory())
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  return populated ? 'unmigrated' : 'nothing-to-migrate'
}

/**
 * Refuse the `unified` layout on a home whose records were never copied.
 *
 * The mode reads `workspace/<id>/` only, so a home that still holds its records
 * under `workspaces/<id>/` would answer every read with nothing — a failure
 * that looks like an empty workspace. A home with no legacy records has nothing
 * to copy and passes.
 * @param home - harness home.
 * @param mode - active storage mode; other modes are not checked.
 * @throws WorkspaceStorageError `WORKSPACE_STORAGE_RECORDS_UNMIGRATED` when the legacy root holds
 * workspaces and no migration state records their copy.
 */
export async function assertRecordsMigrated(home: string, mode: WorkspaceStorageMode): Promise<void> {
  if (mode !== 'unified') return
  if (await recordsMigrationState(home) === 'unmigrated') {
    throw new WorkspaceStorageError(
      `${LEGACY_RECORDS_ROOT}/ holds workspace records that were never copied into ${WORKSPACE_RECORDS_ROOT}/, and `
      + `mode ${mode} reads ${WORKSPACE_RECORDS_ROOT}/ only; run workspace-storage-migrate.ts migrate first`,
      'WORKSPACE_STORAGE_RECORDS_UNMIGRATED',
    )
  }
}

/**
 * Migrate one harness home.
 *
 * The index write and the record copy are separate steps: the copy is per file
 * and idempotent, so a second run copies nothing and reports
 * `already-migrated` only when the current root's digest still matches the
 * recorded one. Neither the legacy unit nor the legacy record directories are
 * modified.
 * @param options - home and clock.
 * @returns what the run did.
 * @throws WorkspaceStorageError `WORKSPACE_STORAGE_INDEX_MISSING` when the home carries no unit and no prior run.
 */
export async function migrateWorkspaceStorage(options: MigrationOptions): Promise<StorageMigrationResult> {
  const { home } = options
  const statePath = homePath(home, MIGRATION_STATE_PATH)
  const previous = await readMigrationState(statePath)
  const unitText = await readOptionalText(homePath(home, LEGACY_REGISTRY_PATH))
  if (unitText === undefined && previous === undefined) {
    throw new WorkspaceStorageError(
      `${LEGACY_REGISTRY_PATH} is absent; there is no workspace registry to migrate`,
      'WORKSPACE_STORAGE_INDEX_MISSING',
    )
  }
  const legacy = unitText === undefined ? undefined : parseLegacyRegistry(JSON.parse(unitText))
  const records = await copyWorkspaceRecords(home)
  if (previous !== undefined && records.copied === 0 && previous.records.digest === records.digest) {
    return {
      status: 'already-migrated',
      migratedRecords: 0,
      presentRecords: records.present,
      recordsDigest: records.digest,
    }
  }
  if (legacy === undefined) {
    throw new WorkspaceStorageError(
      `${LEGACY_REGISTRY_PATH} is absent, so the indexes cannot be rebuilt; restore the v2 unit or roll back`,
      'WORKSPACE_STORAGE_INDEX_MISSING',
    )
  }
  await writeIndexes(home, buildRegistryIndex(legacy), buildArchiveIndex(legacy))
  const state: MigrationState = {
    unit: { name: 'workspace-storage-migration', version: 2 },
    migratedAt: (options.now?.() ?? new Date()).toISOString(),
    source: { path: LEGACY_REGISTRY_PATH, name: LEGACY_UNIT_NAME, version: LEGACY_UNIT_VERSION },
    records: { root: WORKSPACE_RECORDS_ROOT, copied: records.copied, present: records.present, digest: records.digest },
  }
  await writeJsonAtomic(statePath, state)
  return {
    status: 'migrated',
    registryPath: homePath(home, REGISTRY_INDEX_PATH),
    archivePath: homePath(home, ARCHIVE_INDEX_PATH),
    migratedRecords: records.copied,
    presentRecords: records.present,
    recordsDigest: records.digest,
  }
}

/**
 * Read one migration state document.
 * @param path - absolute path of the state file.
 * @returns the recorded state, or undefined when no file exists.
 * @throws when the file exists but is not a migration state.
 */
async function readMigrationState(path: string): Promise<MigrationState | undefined> {
  const text = await readOptionalText(path)
  if (text === undefined) return undefined
  const document = JSON.parse(text) as Partial<MigrationState>
  if (document.unit?.name !== 'workspace-storage-migration' || typeof document.records?.digest !== 'string') {
    throw new WorkspaceStorageError(
      `${MIGRATION_STATE_PATH} is not a workspace-storage-migration state with a record digest`,
      'WORKSPACE_STORAGE_STATE_CORRUPT',
    )
  }
  return document as MigrationState
}

/** Result of one rollback drill. */
export interface RollbackDrillResult {
  /** Whether the drill reproduced a working rollback. */
  readonly ok: boolean
  /** Archive ids the drilled v2 unit carries. */
  readonly archiveSize: number
  /** Reason the drill failed, present exactly when it did not succeed. */
  readonly error?: string
}

/**
 * Rehearse one rollback on a copy of the current home.
 *
 * The drill never touches the home it reads: it copies the v2 unit, the two
 * indexes, and the migration state into a temporary directory and rolls that
 * copy back, so condition four of the dual-write window is evidence rather than
 * an assumption. A home missing any of those files cannot be drilled, which is
 * itself the finding the caller reports.
 * @param options - home and clock.
 * @returns whether the copy rolled back, with its archive size.
 */
export async function drillWorkspaceRollback(options: MigrationOptions): Promise<RollbackDrillResult> {
  const { home } = options
  const files = [LEGACY_REGISTRY_PATH, REGISTRY_INDEX_PATH, ARCHIVE_INDEX_PATH, MIGRATION_STATE_PATH]
  const scratch = await mkdtemp(join(tmpdir(), 'dsh-rollback-drill-'))
  try {
    for (const relativePath of files) {
      const source = homePath(home, relativePath)
      const text = await readOptionalText(source)
      if (text === undefined) {
        return { ok: false, archiveSize: 0, error: `${relativePath} is absent, so the drill has no ${relativePath} to roll back` }
      }
      const target = homePath(scratch, relativePath)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, text, 'utf8')
    }
    const archive = parseArchiveIndex(JSON.parse(await readFile(homePath(scratch, ARCHIVE_INDEX_PATH), 'utf8')))
    await rollbackWorkspaceStorage({ home: scratch, ...options.now === undefined ? {} : { now: options.now } })
    const restored = parseLegacyRegistry(JSON.parse(await readFile(homePath(scratch, LEGACY_REGISTRY_PATH), 'utf8')))
    const carried = JSON.stringify(restored.archivedSessionIds) === JSON.stringify(archive.archivedSessionIds)
      && JSON.stringify(restored.pinnedSessionIds) === JSON.stringify(archive.pinnedSessionIds)
    return carried
      ? { ok: true, archiveSize: archive.archivedSessionIds.length }
      : { ok: false, archiveSize: archive.archivedSessionIds.length, error: 'the rolled-back unit does not carry the index archive and pin sets' }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/**
 * Roll one harness home back to the legacy layout.
 *
 * Stops the new layout by removing its three files and restores the legacy
 * unit's archive set from `archived.json`, so the v2 unit is current again.
 * The legacy unit and legacy record directories are otherwise untouched: the
 * migration copied records instead of moving them.
 * @param options - home and clock.
 * @returns what the run did.
 */
export async function rollbackWorkspaceStorage(options: MigrationOptions): Promise<StorageMigrationResult> {
  const { home } = options
  const statePath = homePath(home, MIGRATION_STATE_PATH)
  try {
    await stat(statePath)
  } catch (error: unknown) {
    if ((error as { code?: unknown }).code === 'ENOENT') return { status: 'not-migrated', migratedRecords: 0, presentRecords: 0 }
    throw error
  }
  const archive = parseArchiveIndex(await readJson(homePath(home, ARCHIVE_INDEX_PATH)))
  const legacyPath = homePath(home, LEGACY_REGISTRY_PATH)
  const legacyDocument = await readJson(legacyPath) as { global?: Record<string, unknown> }
  legacyDocument.global = {
    ...legacyDocument.global,
    archivedSessionIds: archive.archivedSessionIds,
    pinnedSessionIds: archive.pinnedSessionIds,
  }
  await writeJsonAtomic(legacyPath, legacyDocument)
  // The counters belong to the window the rollback ends: a later attempt must
  // start its own read-hit and verify history instead of inheriting this one's.
  for (const relative of [REGISTRY_INDEX_PATH, ARCHIVE_INDEX_PATH, MIGRATION_STATE_PATH, DUAL_WRITE_COUNTER_PATH]) {
    await rm(homePath(home, relative), { force: true })
  }
  return { status: 'rolled-back', migratedRecords: 0, presentRecords: 0 }
}
