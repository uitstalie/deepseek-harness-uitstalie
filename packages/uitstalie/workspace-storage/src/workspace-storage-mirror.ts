/**
 * The branch-side half of the workspace storage dual write.
 *
 * The workspace registry is the only writer of its domain, and it writes
 * through `ctx.storageDomain`, so no consumer can wrap the write itself. The
 * core domain therefore exposes a per-domain mirror hook
 * (`DomainFacility.registerMirror`, run after each committed write), and this
 * module supplies the mirror: after every committed registry state it rewrites
 * `workspace/registry.json` and `workspace/archived.json` from that state.
 *
 * Order inside one mirror run is the reason the seam exists:
 *
 * 1. project the committed state onto the two index documents;
 * 2. compare them with the v2 unit the domain just wrote — a difference means
 *    the projection does not represent the unit, so the index write is refused
 *    and `WORKSPACE_STORAGE_DIVERGED` is recorded instead of overwritten;
 * 3. write both indexes and record the outcome in `workspace/.dual-write.json`.
 *
 * The v2 write is never touched: it is the authoritative representation for the
 * whole dual-write window, and a mirror failure is a projection failure, not a
 * write failure.
 *
 * @module @deepseek-ai/dsh-workspace-storage/workspace-storage-mirror
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Domain, DomainMirror } from '@deepseek-ai/dsh-storage-domain'
import { workspaceDomainSpec } from '@deepseek-ai/dsh-workspace'
import type { WorkspaceDomainState } from '@deepseek-ai/dsh-workspace'
import { WorkspaceStorageError } from './error.ts'
import {
  adoptWorkspaceStorageIndexes,
  projectIndexes,
  readDualWriteCounters,
  readLegacyUnit,
  storageUnitLocation,
  updateDualWriteCounters,
  writeWorkspaceIndexes,
} from './workspace-storage-dual.ts'
import type { Clock, WorkspaceStorageMode } from './workspace-storage-dual.ts'
import { assertRecordsMigrated, compareIndexes } from './workspace-storage.ts'
import type { LegacyRegistry } from './workspace-storage.ts'

/** Options the mirror and its mount accept. */
export interface WorkspaceStorageMirrorOptions {
  /** Harness home owning both representations. */
  readonly home: string
  /** Write mode; the mirror only exists for `dual` and `unified`. */
  readonly mode: WorkspaceStorageMode
  /** Clock for the counter records; tests pass a fixed value. */
  readonly now?: Clock
}

/**
 * Represent one live registry in the v2 unit's shape.
 *
 * Both the mirror and the migration build the indexes from this shape through
 * `projectIndexes`, so the runtime index and the migrated index are the same
 * document for the same state.
 * @param domain - the opened workspace domain.
 * @returns the registry as the migration reads it from the medium.
 */
export function domainRegistry(domain: Domain<typeof workspaceDomainSpec>): LegacyRegistry {
  // The handle's type is the union of the stored schema and the spec's initial
  // literal; the declared state type is the one both sides satisfy.
  const state: WorkspaceDomainState = domain.global.get()
  const environmentRoots = new Map<string, string>()
  for (const [id, environment] of domain.table('environments').entries()) {
    const main = environment.resources[0]?.path
    if (main !== undefined) environmentRoots.set(String(id), main)
  }
  const workspaces = new Map<string, {
    path?: unknown
    title?: unknown
    role?: unknown
    sessionIds?: unknown
    createdAt?: unknown
    updatedAt?: unknown
  }>()
  for (const [id, record] of domain.table('workspaces').entries()) {
    if ('path' in record) {
      workspaces.set(String(id), {
        path: record.path, title: record.title, sessionIds: record.sessionIds,
        createdAt: record.createdAt, updatedAt: record.updatedAt,
      })
      continue
    }
    const path = environmentRoots.get(String(record.defaultEnvironmentId))
    if (path === undefined) {
      throw /* plain-error: a current workspace always names a stored environment */ new Error(
        `workspace '${String(id)}' names missing environment '${String(record.defaultEnvironmentId)}'`,
      )
    }
    workspaces.set(String(id), {
      path, title: record.title, role: record.role, sessionIds: record.sessionIds,
      createdAt: record.createdAt, updatedAt: record.updatedAt,
    })
  }
  return {
    order: state.workspaceIds.map(String),
    archivedSessionIds: state.archivedSessionIds.map(String),
    pinnedSessionIds: state.pinnedSessionIds.map(String),
    ...state.defaultWorkspaceId === undefined ? {} : { defaultWorkspaceId: String(state.defaultWorkspaceId) },
    workspaces,
  }
}

/**
 * Build the mirror of the workspace domain.
 * @param options - home, mode, and clock.
 * @param ready - resolution of the mount-time adoption this mirror must not
 * overtake; the first write waits for it so the mirrored state is never older
 * than the index on the medium.
 * @returns the mirror to register on the domain facility.
 */
export function createWorkspaceStorageMirror(
  options: WorkspaceStorageMirrorOptions,
  ready: Promise<unknown>,
): DomainMirror<typeof workspaceDomainSpec> {
  return {
    async mirror(domain) {
      await ready
      const indexes = projectIndexes(domainRegistry(domain))
      const at = (options.now?.() ?? new Date()).toISOString()
      const legacy = await readLegacyUnit(options.home, options.mode)
      const differences = legacy === undefined ? [] : compareIndexes(legacy, indexes.registry, indexes.archive)
      const current = await readDualWriteCounters(options.home)
      const modeSince = current?.mode === options.mode && current.modeSince !== undefined ? current.modeSince : at
      if (differences.length > 0) {
        const error = new WorkspaceStorageError(
          `the committed registry projects to an index that does not match ${storageUnitLocation(options.mode).path} `
          + `(${differences.join('; ')}); the index write was refused`,
          'WORKSPACE_STORAGE_DIVERGED',
        )
        await updateDualWriteCounters(options.home, {
          mode: options.mode,
          modeSince,
          lastVerify: { at, ok: false, differences, mode: options.mode },
          lastMirror: { at, ok: false, error: error.message },
        })
        throw error
      }
      await writeWorkspaceIndexes(options.home, indexes)
      await updateDualWriteCounters(options.home, {
        mode: options.mode,
        modeSince,
        lastVerify: { at, ok: true, differences: [], mode: options.mode },
        lastMirror: { at, ok: true },
      })
    },
  }
}

/**
 * Register the dual-write mirror when the mode asks for one.
 *
 * Nothing is registered in `legacy` mode, which is the default: the domain then
 * behaves exactly as it did before this seam existed. In the other modes the
 * v2 unit on the medium is adopted as the baseline first — a home that changed
 * while the mirror was off would otherwise start the window in divergence —
 * and the mirror waits for that adoption before its first write.
 * @param ctx - plugin context carrying the domain facility and the logger.
 * @param options - home, mode, and clock.
 */
export function mountWorkspaceStorageMirror(ctx: Context, options: WorkspaceStorageMirrorOptions): void {
  if (options.mode === 'legacy') return
  // Optional by design: `legacy` needs no facility, so the service is read
  // through `ctx.get` instead of being an injection that would gate the whole
  // toolset on it. A non-legacy mode without the facility fails loud here.
  const facility = ctx.get('storageDomain')
  if (facility === undefined) {
    throw new WorkspaceStorageError(
      `${options.mode} mode mirrors the workspace registry into the unified layout, but no storageDomain service is mounted`,
      'WORKSPACE_STORAGE_FACILITY_MISSING',
    )
  }
  // A `unified` home whose records were never copied would answer every read
  // with nothing; assert the precondition before adopting the index, so the
  // first mirrored write fails with that refusal instead of the window
  // starting on a home that cannot serve its records.
  const adoption = assertRecordsMigrated(options.home, options.mode)
    .then(() => adoptWorkspaceStorageIndexes(options.home, options.mode))
  // The first mirrored write awaits `adoption` and reports its failure; this
  // handler only keeps a mount-time rejection from going unhandled.
  adoption.catch((error: unknown) => {
    ctx.logger.error(`workspace-storage: workspace storage adoption failed: ${String(error)}`)
  })
  const mirror = createWorkspaceStorageMirror(options, adoption)
  ctx.effect(() => facility.registerMirror(workspaceDomainSpec, mirror), 'workspace-storage.workspaceStorageMirror')
}
