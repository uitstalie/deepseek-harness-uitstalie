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
 * @module @deepseek-ai/dsh-workspace-tools/workspace-storage
 */

import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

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

/** Legacy unit version the migration reads. */
const LEGACY_UNIT_VERSION = 2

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

/** The archive index: Sessions the user hid, kept apart from the registry. */
export interface ArchiveIndex {
  readonly unit: { readonly name: string; readonly version: number }
  readonly archivedSessionIds: readonly string[]
}

/** Migration state, written once per home so a second run is a no-op. */
export interface MigrationState {
  readonly unit: { readonly name: string; readonly version: number }
  readonly migratedAt: string
  readonly source: { readonly path: string; readonly name: string; readonly version: number }
  readonly records: { readonly root: string; readonly copied: number; readonly present: number }
}

/** One workspace record as the legacy unit stores it. */
interface LegacyRecord {
  readonly path?: unknown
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
  return JSON.parse(await readFile(path, 'utf8')) as unknown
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
 * Parse the legacy `workspace` unit at version 2.
 * @param value - parsed JSON document.
 * @returns its order, archive set, default Workspace, and records.
 * @throws when the document is not the expected unit.
 */
export function parseLegacyRegistry(value: unknown): LegacyRegistry {
  const document = value as {
    unit?: { name?: unknown; version?: unknown }
    global?: { workspaceIds?: unknown; archivedSessionIds?: unknown; defaultWorkspaceId?: unknown }
    tables?: { workspaces?: Record<string, LegacyRecord> }
  }
  if (document.unit?.name !== LEGACY_UNIT_NAME || document.unit.version !== LEGACY_UNIT_VERSION) {
    throw new Error(`expected unit ${LEGACY_UNIT_NAME} v${String(LEGACY_UNIT_VERSION)}, got ${JSON.stringify(document.unit)}`)
  }
  const order = Array.isArray(document.global?.workspaceIds) ? document.global.workspaceIds.map(String) : []
  const archived = Array.isArray(document.global?.archivedSessionIds) ? document.global.archivedSessionIds.map(String) : []
  return {
    order,
    archivedSessionIds: archived,
    ...typeof document.global?.defaultWorkspaceId === 'string' ? { defaultWorkspaceId: document.global.defaultWorkspaceId } : {},
    workspaces: new Map(Object.entries(document.tables?.workspaces ?? {})),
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
 * Build the archive index from the registry's archive set.
 * @param archivedSessionIds - Sessions the user hid.
 * @returns the archive index.
 */
export function makeArchiveIndex(archivedSessionIds: readonly string[]): ArchiveIndex {
  return {
    unit: { name: ARCHIVE_UNIT.name, version: ARCHIVE_UNIT.version },
    archivedSessionIds: [...archivedSessionIds],
  }
}

/**
 * Build the archive index from a legacy registry.
 * @param legacy - parsed legacy unit.
 * @returns the archive index.
 */
export function buildArchiveIndex(legacy: LegacyRegistry): ArchiveIndex {
  return makeArchiveIndex(legacy.archivedSessionIds)
}

/**
 * Parse a registry index, rejecting any other unit identity.
 * @param value - parsed JSON document.
 * @returns the index.
 */
export function parseRegistryIndex(value: unknown): RegistryIndex {
  const unit = (value as { unit?: { name?: unknown; version?: unknown } }).unit
  if (unit === undefined || unit.name !== REGISTRY_UNIT.name || unit.version !== REGISTRY_UNIT.version) {
    throw new Error(`expected unit ${REGISTRY_UNIT.name} v${String(REGISTRY_UNIT.version)}`)
  }
  const document = value as { workspaces?: unknown; order?: unknown }
  if (!Array.isArray(document.workspaces) || !Array.isArray(document.order)) {
    throw new Error('registry index is missing its workspaces or order array')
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
    throw new Error(`expected unit ${ARCHIVE_UNIT.name} v${String(ARCHIVE_UNIT.version)}`)
  }
  const document = value as { archivedSessionIds?: unknown }
  if (!Array.isArray(document.archivedSessionIds)) throw new Error('archive index is missing its archivedSessionIds array')
  return value as ArchiveIndex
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
  return differences
}

/** Result of one migrate or rollback run. */
export interface StorageMigrationResult {
  readonly status: 'migrated' | 'already-migrated' | 'rolled-back' | 'not-migrated'
  readonly registryPath?: string
  readonly archivePath?: string
  readonly migratedRecords: number
  readonly presentRecords: number
}

/** Options one migration run accepts. */
export interface MigrationOptions {
  /** Harness home; defaults to none, the caller resolves it. */
  readonly home: string
  /** Clock used for the state file; tests pass a fixed value. */
  readonly now?: () => Date
}

/** Absolute path of a home-relative entry. */
export function homePath(home: string, relative: string): string {
  return join(home, ...relative.split('/'))
}

/**
 * Whether a directory exists.
 * @param path - absolute path.
 * @returns true when it is a directory.
 */
async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch (error: unknown) {
    if ((error as { code?: unknown }).code === 'ENOENT') return false
    throw error
  }
}

/**
 * Copy each workspace's records from the legacy root into the current root.
 *
 * Copies are per workspace and never overwrite an existing target, so a run
 * interrupted halfway resumes: workspaces already present count as `present`
 * and are left alone. The legacy directory is never removed.
 * @param home - harness home.
 * @returns the number of roots copied and the number already present.
 */
export async function copyWorkspaceRecords(home: string): Promise<{ copied: number; present: number }> {
  const legacyRoot = homePath(home, LEGACY_RECORDS_ROOT)
  if (!await isDirectory(legacyRoot)) return { copied: 0, present: 0 }
  const currentRoot = homePath(home, WORKSPACE_RECORDS_ROOT)
  await mkdir(currentRoot, { recursive: true })
  let copied = 0
  let present = 0
  for (const entry of await readdir(legacyRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const target = join(currentRoot, entry.name)
    if (await isDirectory(target)) {
      present += 1
      continue
    }
    await cp(join(legacyRoot, entry.name), target, { recursive: true, errorOnExist: false, force: false, preserveTimestamps: true })
    copied += 1
  }
  return { copied, present }
}

/**
 * Migrate one harness home.
 *
 * Idempotent: a second run against a home that already has the state file
 * returns `already-migrated` without rewriting the indexes or the records.
 * Neither the legacy unit nor the legacy record directories are modified.
 * @param options - home and clock.
 * @returns what the run did.
 */
export async function migrateWorkspaceStorage(options: MigrationOptions): Promise<StorageMigrationResult> {
  const { home } = options
  const statePath = homePath(home, MIGRATION_STATE_PATH)
  if (await isDirectory(dirname(statePath))) {
    try {
      await readJson(statePath)
      return { status: 'already-migrated', migratedRecords: 0, presentRecords: 0 }
    } catch (error: unknown) {
      if ((error as { code?: unknown }).code !== 'ENOENT') throw error
    }
  }
  const legacy = parseLegacyRegistry(await readJson(homePath(home, LEGACY_REGISTRY_PATH)))
  const registry = buildRegistryIndex(legacy)
  const archive = buildArchiveIndex(legacy)
  await writeIndexes(home, registry, archive)
  const records = await copyWorkspaceRecords(home)
  const state: MigrationState = {
    unit: { name: 'workspace-storage-migration', version: 1 },
    migratedAt: (options.now?.() ?? new Date()).toISOString(),
    source: { path: LEGACY_REGISTRY_PATH, name: LEGACY_UNIT_NAME, version: LEGACY_UNIT_VERSION },
    records: { root: WORKSPACE_RECORDS_ROOT, copied: records.copied, present: records.present },
  }
  await writeJsonAtomic(statePath, state)
  return {
    status: 'migrated',
    registryPath: homePath(home, REGISTRY_INDEX_PATH),
    archivePath: homePath(home, ARCHIVE_INDEX_PATH),
    migratedRecords: records.copied,
    presentRecords: records.present,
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
  legacyDocument.global = { ...legacyDocument.global, archivedSessionIds: archive.archivedSessionIds }
  await writeJsonAtomic(legacyPath, legacyDocument)
  // The counters belong to the window the rollback ends: a later attempt must
  // start its own read-hit and verify history instead of inheriting this one's.
  for (const relative of [REGISTRY_INDEX_PATH, ARCHIVE_INDEX_PATH, MIGRATION_STATE_PATH, DUAL_WRITE_COUNTER_PATH]) {
    await rm(homePath(home, relative), { force: true })
  }
  return { status: 'rolled-back', migratedRecords: 0, presentRecords: 0 }
}
