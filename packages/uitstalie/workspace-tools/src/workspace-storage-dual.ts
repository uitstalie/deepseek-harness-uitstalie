/**
 * The dual-write window over the two workspace storage representations.
 *
 * The runtime keeps writing the v2 unit (`storages/workspace.json`) through the
 * workspace domain, and the branch mirrors every committed state into
 * `workspace/registry.json` and `workspace/archived.json`. This module owns the
 * three things that window needs besides the mirror itself: the mode switch,
 * the read-side decision between the two representations, and the counters that
 * decide when the v2 unit may stop being written.
 *
 * Read rule, identical in every mode that reads a mirror: the index answers
 * first; an absent index falls back to the v2 unit; two representations that
 * disagree throw `WORKSPACE_STORAGE_DIVERGED` instead of picking one.
 *
 * @module @deepseek-ai/dsh-workspace-tools/workspace-storage-dual
 */

import { stat } from 'node:fs/promises'
import { WorkspaceStorageError } from './errors.ts'
import {
  ARCHIVE_INDEX_PATH,
  DUAL_WRITE_COUNTER_PATH,
  LEGACY_STORAGE_ROOT,
  LEGACY_REGISTRY_PATH,
  REGISTRY_INDEX_PATH,
  UNIFIED_STORAGE_ROOT,
  buildArchiveIndex,
  buildRegistryIndex,
  compareIndexes,
  homePath,
  parseArchiveIndex,
  parseLegacyRegistry,
  parseRegistryIndex,
  readOptionalText,
  writeIndexes,
  writeJsonAtomic,
} from './workspace-storage.ts'
import type { ArchiveIndex, LegacyRegistry, RegistryIndex } from './workspace-storage.ts'

/** Write mode of the workspace storage paths. */
export const WORKSPACE_STORAGE_MODES = ['legacy', 'dual', 'unified'] as const

/** One write mode: `legacy` writes only the v2 unit, `dual` also mirrors the indexes, `unified` reads the indexes only. */
export type WorkspaceStorageMode = typeof WORKSPACE_STORAGE_MODES[number]

/** Environment variable selecting the write mode. */
export const WORKSPACE_STORAGE_MODE_ENV = 'DSH_WORKSPACE_STORAGE'

export { DUAL_WRITE_COUNTER_PATH }

/** Unit identity of the counter file. */
export const DUAL_WRITE_UNIT = Object.freeze({ name: 'workspace-dual-write', version: 1 })

/**
 * Resolve the write mode from the environment.
 *
 * An absent or empty value selects `legacy`, which is the behavior that
 * predates the mirror: a machine that sets nothing keeps reading and writing
 * the v2 unit alone. An unrecognized value throws rather than falling back,
 * because a typo must not silently pick a storage layout.
 * @param env - environment to read; defaults to `process.env`.
 * @returns the selected mode.
 */
export function resolveWorkspaceStorageMode(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WorkspaceStorageMode {
  const raw = env[WORKSPACE_STORAGE_MODE_ENV]
  if (raw === undefined || raw === '') return 'legacy'
  const match = WORKSPACE_STORAGE_MODES.find(candidate => candidate === raw)
  if (match === undefined) {
    throw new WorkspaceStorageError(
      `${WORKSPACE_STORAGE_MODE_ENV} must be one of ${WORKSPACE_STORAGE_MODES.join(', ')}, got ${JSON.stringify(raw)}`,
      'WORKSPACE_STORAGE_MODE_INVALID',
    )
  }
  return match
}

/** One recorded verify outcome. */
export interface VerifyRecord {
  /** ISO-8601 instant of the verify. */
  readonly at: string
  /** Whether the two representations agreed. */
  readonly ok: boolean
  /** Differences the verify found; empty exactly when `ok`. */
  readonly differences: readonly string[]
  /**
   * Mode the verifying process ran with. This is the checker's environment,
   * not the writer's: a shell without the variable verifies `legacy` while the
   * running app may be `dual`.
   */
  readonly mode?: WorkspaceStorageMode
}

/** One recorded mirror write. */
export interface MirrorRecord {
  /** ISO-8601 instant of the write. */
  readonly at: string
  /** Whether the indexes were written. */
  readonly ok: boolean
  /** Why the write was refused; present exactly when `ok` is false. */
  readonly error?: string
}

/**
 * Counters of the dual-write window, kept at
 * {@link DUAL_WRITE_COUNTER_PATH}.
 *
 * `legacyReadHits` counts reads that had to fall back to the v2 unit because
 * the index was absent, and is what the "no old-path read for seven days"
 * condition reads. Its increment is a read-modify-write without cross-process
 * locking, so two processes counting at the same instant can lose one: the
 * count can only undercount, and the dated `lastVerify` rows stay the
 * authoritative window evidence. `lastVerify` is written by both the mirror's
 * post-write self-check and an explicit verify, so its `at` dates the most
 * recent agreement check.
 *
 * `mode` belongs to the writer and only a mirror write sets it: it is the mode
 * of the process that actually projects the index. A diagnostic reading the
 * same home must never overwrite it, because a shell's environment says
 * nothing about the running app — that is what `lastVerify.mode` records.
 */
export interface DualWriteCounters {
  readonly unit: { readonly name: string; readonly version: number }
  /** Mode of the process that last ran the mirror; absent until it has run. */
  readonly mode?: WorkspaceStorageMode
  readonly legacyReadHits: number
  readonly lastVerify?: VerifyRecord
  readonly lastMirror?: MirrorRecord
}

/** Fields one counter update sets; omitted fields keep their stored value. */
export interface DualWriteCounterPatch {
  /** Set only by the mirror: the writer's mode. */
  readonly mode?: WorkspaceStorageMode
  readonly legacyReadHits?: number
  readonly lastVerify?: VerifyRecord
  readonly lastMirror?: MirrorRecord
}

/** Clock used by every record this module writes. */
export type Clock = () => Date

/**
 * Read the dual-write counters.
 * @param home - harness home.
 * @returns the counters, or `undefined` when no counter file exists yet.
 * @throws WorkspaceStorageError when the file exists but is not a counter
 * document: a present-but-broken counter must not read as "no hits yet".
 */
export async function readDualWriteCounters(home: string): Promise<DualWriteCounters | undefined> {
  const path = homePath(home, DUAL_WRITE_COUNTER_PATH)
  const text = await readOptionalText(path)
  if (text === undefined) return undefined
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error: unknown) {
    throw new WorkspaceStorageError(
      `${DUAL_WRITE_COUNTER_PATH} is not valid JSON: ${String(error)}`,
      'WORKSPACE_STORAGE_COUNTER_CORRUPT',
    )
  }
  const document = raw as Partial<DualWriteCounters>
  if (document.unit?.name !== DUAL_WRITE_UNIT.name || document.unit.version !== DUAL_WRITE_UNIT.version
    || (document.mode !== undefined && !WORKSPACE_STORAGE_MODES.includes(document.mode))
    || typeof document.legacyReadHits !== 'number') {
    throw new WorkspaceStorageError(
      `${DUAL_WRITE_COUNTER_PATH} is not a ${DUAL_WRITE_UNIT.name} v${String(DUAL_WRITE_UNIT.version)} counter document`,
      'WORKSPACE_STORAGE_COUNTER_CORRUPT',
    )
  }
  return document as DualWriteCounters
}

/**
 * Merge one patch into the counters and write them back.
 *
 * `mode` is a field of the patch rather than an argument so that only the
 * mirror, which is the writer, can set it; a verify or a read counting a
 * fallback leaves the writer's mode alone.
 * @param home - harness home.
 * @param patch - the fields to set.
 * @returns the counters as written.
 */
export async function updateDualWriteCounters(
  home: string,
  patch: DualWriteCounterPatch,
): Promise<DualWriteCounters> {
  const current = await readDualWriteCounters(home)
  const next: DualWriteCounters = {
    unit: { name: DUAL_WRITE_UNIT.name, version: DUAL_WRITE_UNIT.version },
    ...pick('mode', patch.mode ?? current?.mode),
    legacyReadHits: patch.legacyReadHits ?? current?.legacyReadHits ?? 0,
    ...pick('lastVerify', patch.lastVerify ?? current?.lastVerify),
    ...pick('lastMirror', patch.lastMirror ?? current?.lastMirror),
  }
  await writeJsonAtomic(homePath(home, DUAL_WRITE_COUNTER_PATH), next)
  return next
}

/**
 * Keep one optional counter field out of the document when it is absent.
 * @param key - field name.
 * @param value - field value.
 * @returns an object holding the field, or nothing.
 */
function pick<K extends 'mode' | 'lastVerify' | 'lastMirror'>(
  key: K,
  value: DualWriteCounters[K],
): Partial<Pick<DualWriteCounters, K>> {
  return value === undefined ? {} : { [key]: value } as Pick<DualWriteCounters, K>
}

/** Which representation answered one read. */
export type WorkspaceIndexSource = 'registry' | 'legacy' | 'none'

/** Unit document the mode writes and reads; the route and every read consult it. */
export interface StorageUnitLocation {
  /** Home-relative path of the unit's document. */
  readonly path: string
  /** Home-relative root directory holding it. */
  readonly root: string
}

/**
 * Unit location for one mode.
 *
 * `unified` serves the workspace domain from `storages-v3/`, so its reads must
 * name that document; every other mode reads the v2 unit it still writes.
 * @param mode - active storage mode.
 * @returns the root directory and document path for that mode.
 */
export function storageUnitLocation(mode: WorkspaceStorageMode): StorageUnitLocation {
  const root = mode === 'unified' ? UNIFIED_STORAGE_ROOT : LEGACY_STORAGE_ROOT
  return { path: `${root}/workspace.json`, root }
}

/** One read of the workspace storage paths. */
export interface WorkspaceIndexRead {
  /** Representation that answered: the new indexes, the v2 unit, or neither. */
  readonly source: WorkspaceIndexSource
  readonly mode: WorkspaceStorageMode
  readonly registry?: RegistryIndex
  readonly archive?: ArchiveIndex
  readonly legacy?: LegacyRegistry
  /** Differences between the two representations; empty unless both exist and disagree. */
  readonly differences: readonly string[]
}

/** Options one read accepts. */
export interface WorkspaceIndexReadOptions {
  /** Harness home. */
  readonly home: string
  /** Mode deciding which representations are readable. */
  readonly mode: WorkspaceStorageMode
  /** Clock for the counter records; tests pass a fixed value. */
  readonly now?: Clock
}

/**
 * Read the workspace storage representation the current mode allows.
 *
 * `legacy` reads the v2 unit alone and never opens the indexes, so an index
 * written by a later attempt cannot make a legacy home fail. `dual` prefers the
 * index, falls back to the v2 unit when no index exists (counting the fallback),
 * and refuses to answer when the two disagree. `unified` reads the index only:
 * a v2 unit without an index is an unmigrated home, and reading it would serve a
 * representation this mode has retired.
 * @param options - home, mode, and clock.
 * @returns which representation answered, with both when both were read.
 * @throws WorkspaceStorageError on a corrupt, missing, or diverged representation.
 */
export async function readWorkspaceIndexes(options: WorkspaceIndexReadOptions): Promise<WorkspaceIndexRead> {
  const { home, mode } = options
  const indexes = await readIndexes(home)
  const unitPath = storageUnitLocation(mode).path
  const legacy = await readLegacyUnit(home, mode)
  switch (mode) {
    case 'legacy':
      return { source: legacy === undefined ? 'none' : 'legacy', mode, differences: [], ...spread('legacy', legacy) }
    case 'unified':
      if (indexes === undefined) {
        // A home that has never carried a workspace registry has nothing to
        // migrate. Once either location holds a unit, the index is required:
        // the v2 unit is this mode's seed source, so it counts as unmigrated
        // input rather than as a retired representation to fall back to.
        const seededFrom = legacy === undefined && !(await unitFileExists(home, LEGACY_REGISTRY_PATH))
          ? undefined
          : legacy === undefined ? LEGACY_REGISTRY_PATH : unitPath
        if (seededFrom === undefined) return { source: 'none', mode, differences: [] }
        throw new WorkspaceStorageError(
          `${REGISTRY_INDEX_PATH} is absent while ${seededFrom} exists; `
          + 'mode unified reads the index only, so run workspace-storage-migrate.ts migrate first',
          'WORKSPACE_STORAGE_INDEX_MISSING',
        )
      }
      return {
        source: 'registry', mode, registry: indexes.registry, archive: indexes.archive, differences: [], ...spread('legacy', legacy),
      }
    case 'dual': {
      if (indexes === undefined) {
        if (legacy === undefined) return { source: 'none', mode, differences: [] }
        const current = await readDualWriteCounters(home)
        await updateDualWriteCounters(home, { legacyReadHits: (current?.legacyReadHits ?? 0) + 1 })
        return { source: 'legacy', mode, legacy, differences: [] }
      }
      const differences = legacy === undefined ? [] : compareIndexes(legacy, indexes.registry, indexes.archive)
      const at = (options.now?.() ?? new Date()).toISOString()
      if (differences.length > 0) {
        await updateDualWriteCounters(home, { lastVerify: { at, ok: false, differences, mode } })
        throw new WorkspaceStorageError(
          `${REGISTRY_INDEX_PATH} and ${LEGACY_REGISTRY_PATH} disagree (${differences.join('; ')}); `
          + 'refusing to pick one — rebuild the index with workspace-storage-migrate.ts migrate',
          'WORKSPACE_STORAGE_DIVERGED',
        )
      }
      await updateDualWriteCounters(home, { lastVerify: { at, ok: true, differences: [], mode } })
      return { source: 'registry', mode, registry: indexes.registry, archive: indexes.archive, ...spread('legacy', legacy), differences }
    }
  }
}

/** Result of one explicit verify. */
export interface WorkspaceStorageVerifyResult {
  readonly home: string
  readonly workspaces: number
  readonly archivedSessionIds: number
  readonly differences: readonly string[]
}

/**
 * Compare the two representations and record the outcome in the counters.
 *
 * This is the daily check of the dual-write window: it always reads both
 * representations, so it also fails on a home where only one exists.
 * The recorded `mode` is the one in force, not the mode this check would
 * belong to this process, so it goes into `lastVerify.mode` and never into the
 * writer's `mode`: whichever shell runs a diagnostic, the mode of the process
 * that actually projects the index must survive.
 * @param options - home, clock, and the mode this check ran with.
 * @returns the counts a person reads and the differences found.
 * @throws WorkspaceStorageError when a representation is absent or corrupt.
 */
export async function verifyWorkspaceStorage(
  options: { readonly home: string; readonly now?: Clock; readonly mode?: WorkspaceStorageMode },
): Promise<WorkspaceStorageVerifyResult> {
  const { home } = options
  const mode = options.mode ?? resolveWorkspaceStorageMode()
  const legacy = await readRequiredLegacyUnit(home, mode)
  const indexes = await readIndexes(home)
  if (indexes === undefined) {
    const location = storageUnitLocation(mode)
    throw new WorkspaceStorageError(
      `${REGISTRY_INDEX_PATH} is absent; there is nothing to compare with ${location.path}`,
      'WORKSPACE_STORAGE_INDEX_MISSING',
    )
  }
  const differences = compareIndexes(legacy, indexes.registry, indexes.archive)
  await updateDualWriteCounters(home, {
    lastVerify: {
      at: (options.now?.() ?? new Date()).toISOString(),
      ok: differences.length === 0,
      differences,
      mode,
    },
  })
  return {
    home,
    workspaces: legacy.workspaces.size,
    archivedSessionIds: legacy.archivedSessionIds.length,
    differences,
  }
}

/** The two index documents, read together. */
export interface WorkspaceIndexes {
  readonly registry: RegistryIndex
  readonly archive: ArchiveIndex
}

/**
 * Project one registry state onto the two index documents.
 *
 * The migration, the mount-time adoption, and the mirror all come through here,
 * so no writer can produce a third layout.
 * @param registry - the registry in the v2 unit's shape.
 * @returns the two index documents.
 */
export function projectIndexes(registry: LegacyRegistry): WorkspaceIndexes {
  return { registry: buildRegistryIndex(registry), archive: buildArchiveIndex(registry) }
}

/**
 * Write both indexes for one registry state.
 * @param home - harness home.
 * @param indexes - the two documents to write.
 */
export async function writeWorkspaceIndexes(home: string, indexes: WorkspaceIndexes): Promise<void> {
  await writeIndexes(home, indexes.registry, indexes.archive)
}

/**
 * Read both indexes, requiring them as a pair.
 * @param home - harness home.
 * @returns the two indexes, or `undefined` when neither exists.
 * @throws WorkspaceStorageError when only one exists or either is unreadable.
 */
export async function readIndexes(home: string): Promise<WorkspaceIndexes | undefined> {
  const registryText = await readOptionalText(homePath(home, REGISTRY_INDEX_PATH))
  const archiveText = await readOptionalText(homePath(home, ARCHIVE_INDEX_PATH))
  if (registryText === undefined && archiveText === undefined) return undefined
  if (registryText === undefined || archiveText === undefined) {
    const absent = registryText === undefined ? REGISTRY_INDEX_PATH : ARCHIVE_INDEX_PATH
    throw new WorkspaceStorageError(
      `${absent} is absent while its sibling index exists; both indexes are written as a pair`,
      'WORKSPACE_STORAGE_INDEX_MISSING',
    )
  }
  return {
    registry: parseObject(REGISTRY_INDEX_PATH, registryText, parseRegistryIndex),
    archive: parseObject(ARCHIVE_INDEX_PATH, archiveText, parseArchiveIndex),
  }
}

/**
 * Read the v2 unit.
 * @param home - harness home.
 * @returns the parsed unit, or `undefined` when the medium holds none yet.
 * @throws WorkspaceStorageError when the unit exists but is not a v2 unit.
 */
export async function readLegacyUnit(
  home: string,
  mode: WorkspaceStorageMode = 'legacy',
): Promise<LegacyRegistry | undefined> {
  const location = storageUnitLocation(mode)
  const text = await readOptionalText(homePath(home, location.path))
  return text === undefined ? undefined : parseObject(location.path, text, parseLegacyRegistry)
}

/**
 * Whether a home carries a unit document at one path.
 *
 * Existence only: the caller needs to tell "never migrated" from "nothing to
 * migrate", not to parse the document, and a present-but-broken unit must not
 * read as absent.
 * @param home - harness home.
 * @param relative - home-relative document path.
 * @returns true when a file exists there.
 * @throws the underlying error for anything but a missing path.
 */
async function unitFileExists(home: string, relative: string): Promise<boolean> {
  try {
    return (await stat(homePath(home, relative))).isFile()
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/**
 * Read the unit the mode serves, requiring it.
 * @param home - harness home.
 * @param mode - active storage mode, naming the document to read.
 * @returns the parsed unit.
 * @throws WorkspaceStorageError when the unit is absent or is not a registry unit.
 */
export async function readRequiredLegacyUnit(
  home: string,
  mode: WorkspaceStorageMode = 'legacy',
): Promise<LegacyRegistry> {
  const legacy = await readLegacyUnit(home, mode)
  if (legacy === undefined) {
    const location = storageUnitLocation(mode)
    throw new WorkspaceStorageError(
      `${location.path} is absent; nothing to read or compare`,
      'WORKSPACE_STORAGE_INDEX_MISSING',
    )
  }
  return legacy
}

/** Result of one mount-time adoption. */
export interface WorkspaceStorageAdoption {
  /** Whether an index was written; false when the home has no v2 unit yet. */
  readonly adopted: boolean
  /** Workspaces the adoption wrote, `0` when it wrote nothing. */
  readonly workspaces: number
}

/**
 * Adopt the v2 unit as the index baseline.
 *
 * A home that changed while the mirror was off carries an index that no longer
 * matches its unit; the mirror adopts on mount so its first self-check starts
 * from agreement instead of from a difference the person cannot act on. A home
 * with no v2 unit is left alone: its first write creates both.
 * @param home - harness home.
 * @returns whether an index was written and how many workspaces it holds.
 */
export async function adoptWorkspaceStorageIndexes(
  home: string,
  mode: WorkspaceStorageMode = 'legacy',
): Promise<WorkspaceStorageAdoption> {
  const legacy = await readLegacyUnit(home, mode)
  if (legacy === undefined) return { adopted: false, workspaces: 0 }
  await writeWorkspaceIndexes(home, projectIndexes(legacy))
  return { adopted: true, workspaces: legacy.workspaces.size }
}

/**
 * Parse one file's text and require it to be a unit document.
 * @param relative - home-relative path, used in the failure message.
 * @param text - the file's text.
 * @param parse - the unit's parser.
 * @returns the parsed document.
 */
function parseObject<T>(relative: string, text: string, parse: (value: unknown) => T): T {
  try {
    return parse(JSON.parse(text))
  } catch (error: unknown) {
    throw new WorkspaceStorageError(
      `${relative} is not a valid document: ${String(error)}`,
      'WORKSPACE_STORAGE_STATE_CORRUPT',
    )
  }
}

/**
 * Spread one optional read field, so an absent value stays absent instead of
 * appearing as `undefined`.
 * @param key - read field name.
 * @param value - field value.
 * @returns an object holding the field, or nothing.
 */
function spread<K extends 'legacy'>(key: K, value: WorkspaceIndexRead[K]): Partial<WorkspaceIndexRead> {
  return value === undefined ? {} : { [key]: value }
}
