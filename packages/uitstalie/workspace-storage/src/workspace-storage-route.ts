/**
 * Storage route that stops writing the v2 unit once the mode is `unified`.
 *
 * The workspace registry is the only writer of its domain and writes through
 * `ctx.storageDomain`, whose medium is chosen by that facility's `routes`
 * config. This module supplies the backend that route names for the
 * `workspace` domain, so the switch lives in one place instead of in the
 * registry:
 *
 * - `legacy` and `dual` forward every unit open to the v2 backend unchanged,
 *   so the dual-write window keeps writing `storages/workspace.json`.
 * - `unified` serves the domain from `storages-v3/`, seeding that directory
 *   from the v2 unit the first time it opens after the switch. The v2 unit is
 *   then never written again: it stays on the medium as the rollback copy, and
 *   every read path still parses it.
 *
 * The move changes a location, not a format. The seeded document keeps its
 * name, version, and schemas, so no reader migration is involved and a rollback
 * is putting the v2 unit back rather than converting anything.
 *
 * @module @deepseek-ai/dsh-workspace-storage/workspace-storage-route
 */

import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import { storageBackendServiceKey } from '@deepseek-ai/dsh-storage'
import type { KvFacet, KvUnitDescriptor, StorageBackend } from '@deepseek-ai/dsh-storage'
import { WorkspaceStorageError } from './error.ts'
import { LEGACY_STORAGE_ROOT, UNIFIED_STORAGE_ROOT, homePath } from './workspace-storage.ts'
import { resolveWorkspaceStorageMode, storageUnitLocation } from './workspace-storage-dual.ts'
import type { WorkspaceStorageMode } from './workspace-storage-dual.ts'

/**
 * Backend name the `workspace` domain routes to. The base bundle's
 * `storage-domain` routes entry names it, so it is a composition-level
 * constant rather than a local choice.
 */
export const WORKSPACE_STORAGE_ROUTE_BACKEND = 'workspace-route'

/** Options of one routed open, kept as data so tests can swap the medium. */
export interface WorkspaceStorageRouteOptions {
  /**
   * The backend serving the v2 unit, resolved per open. Resolving here rather
   * than at mount keeps a missing v2 backend a failure of the domain open that
   * needs it, where the backend name is still in scope.
   */
  readonly legacy: () => StorageBackend
  /** Backend serving the unified location. */
  readonly unified: StorageBackend
  /** Harness home owning both locations. */
  readonly home: string
  /** Environment to read the mode from; tests pass a fixed value. */
  readonly env?: Readonly<Record<string, string | undefined>>
}

/**
 * The backend registered for the `workspace` domain's storage route.
 *
 * Every open resolves the mode again rather than capturing it at construction:
 * a process that set the variable before the registry opened decides, and a
 * later decision to switch modes cannot be served from a stale route.
 */
export class WorkspaceStorageRouteBackend implements StorageBackend {
  /**
   * @param options - both backends, the home, and the environment to read.
   */
  constructor(private readonly options: WorkspaceStorageRouteOptions) {}

  readonly kv: KvFacet = {
    open: async (descriptor: KvUnitDescriptor) => {
      const mode = resolveWorkspaceStorageMode(this.options.env ?? process.env)
      const legacy = requireKv(this.options.legacy(), 'the v2 backend')
      if (mode !== 'unified') return legacy.open(descriptor)
      await seedUnifiedUnit(this.options.home, descriptor, mode)
      return requireKv(this.options.unified, 'the unified backend').open(descriptor)
    },
  }

  /**
   * Release both media. The legacy backend belongs to the composition, so only
   * the unified backend this route owns is closed here.
   * @returns resolution after the unified backend is closed.
   */
  async close(): Promise<void> {
    await this.options.unified.close()
  }
}

/**
 * Require the kv facet a route step needs.
 * @param backend - the backend being asked.
 * @param role - which side of the route it plays, for the failure message.
 * @returns the backend's kv facet.
 * @throws WorkspaceStorageError when the backend cannot serve units at all.
 */
function requireKv(backend: StorageBackend, role: string): KvFacet {
  if (backend.kv === undefined) {
    throw new WorkspaceStorageError(
      `${role} has no kv facet, so the workspace domain cannot be opened through it`,
      'WORKSPACE_STORAGE_ROUTE_UNSUPPORTED',
    )
  }
  return backend.kv
}

/**
 * Put the v2 unit's document in the unified location, once.
 *
 * A home that has never written a v2 unit is left alone: the unified backend
 * materializes the empty unit on its own first write. A document that exists
 * in both places is not touched either — the unified location is authoritative
 * once the switch happens, and copying over it would discard the writes made
 * after the switch.
 * @param home - harness home.
 * @param descriptor - the unit being opened.
 * @param mode - active mode, naming the unified location.
 * @returns whether a document was copied.
 * @throws WorkspaceStorageError when the source cannot be read or copied.
 */
export async function seedUnifiedUnit(
  home: string,
  descriptor: KvUnitDescriptor,
  mode: WorkspaceStorageMode,
): Promise<boolean> {
  const source = homePath(home, `${LEGACY_STORAGE_ROOT}/${descriptor.name}.json`)
  const target = homePath(home, `${storageUnitLocation(mode).root}/${descriptor.name}.json`)
  if (await exists(target)) return false
  const sourceExists = await exists(source)
  if (!sourceExists) return false
  if (descriptor.layout === 'per-record') {
    throw new WorkspaceStorageError(
      `${descriptor.name} is a per-record unit; the route seeds only whole-unit documents, `
      + `so ${storageUnitLocation(mode).root}/ cannot be created from ${LEGACY_STORAGE_ROOT}/`,
      'WORKSPACE_STORAGE_ROUTE_UNSUPPORTED',
    )
  }
  await mkdir(homePath(home, storageUnitLocation(mode).root), { recursive: true })
  const temporary = `${target}.tmp-${process.pid}`
  await writeFile(temporary, await readFile(source, 'utf8'), 'utf8')
  await rename(temporary, target)
  return true
}

/**
 * Whether a path names an existing file.
 * @param path - absolute path to test.
 * @returns true when it is a file.
 * @throws the underlying error for anything but a missing path, so a permission
 * failure cannot read as "no unit yet".
 */
async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/**
 * Register the route backend for the `workspace` domain.
 *
 * Registered in every mode: the `storage-domain` route naming this backend is
 * static composition, so a mode that did not register it would fail the
 * domain open instead of forwarding. An assembly without the storage hub
 * registers nothing: it has no domains to route, and a composition that named
 * this backend anyway fails at the open that needs it with `backend-not-found`,
 * which is the failure that names the missing backend.
 * @param ctx - plugin context carrying the storage hub.
 * @param home - harness home owning both locations.
 */
export function mountWorkspaceStorageRoute(ctx: Context, home: string): void {
  const storage = ctx.get('storage')
  if (storage === undefined) return
  const unified = new JsonStorageBackend(homePath(home, UNIFIED_STORAGE_ROOT))
  const route = new WorkspaceStorageRouteBackend({
    legacy: () => storage.backend.get('json'),
    unified,
    home,
  })
  ctx.effect(() => {
    // `storage-domain` injects one service key per configured backend name, so
    // the route must publish the key its own name resolves to, not just the
    // registry entry.
    ctx.provide(storageBackendServiceKey(WORKSPACE_STORAGE_ROUTE_BACKEND), route)
    const unregister = storage.backend.register(WORKSPACE_STORAGE_ROUTE_BACKEND, route)
    return async () => {
      unregister()
      await route.close()
    }
  }, 'workspace-storage.workspaceStorageRoute')
}
