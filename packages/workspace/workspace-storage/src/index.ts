/**
 * Built-in workspace storage plugin: publishes the `workspace-route` backend,
 * mounts the dual-write mirror when the mode requires it, and registers the
 * active-work guard protecting removal of the external workspace plugin bundle.
 * @module @deepseek-ai/dsh-workspace-storage
 */

import type { Context } from '@deepseek-ai/cordis'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import { workspaceRemovalBlockers } from './removal-guard.ts'
import { resolveWorkspaceStorageMode } from './workspace-storage-dual.ts'
import { mountWorkspaceStorageMirror } from './workspace-storage-mirror.ts'
import { mountWorkspaceStorageRoute } from './workspace-storage-route.ts'

export * from './workspace-storage.ts'
export {
  DUAL_WRITE_UNIT,
  WINDOW_DAYS,
  WORKSPACE_STORAGE_MODES,
  WORKSPACE_STORAGE_MODE_ENV,
  adoptWorkspaceStorageIndexes,
  projectIndexes,
  readDualWriteCounters,
  readIndexes,
  readLegacyUnit,
  readRequiredLegacyUnit,
  readWorkspaceIndexes,
  recordRollbackDrill,
  resolveWorkspaceStorageMode,
  storageUnitLocation,
  updateDualWriteCounters,
  verifyWorkspaceStorage,
  windowMaturity,
  writeWorkspaceIndexes,
} from './workspace-storage-dual.ts'
export type {
  Clock,
  DrillRecord,
  DualWriteCounterPatch,
  DualWriteCounters,
  MirrorRecord,
  StorageUnitLocation,
  VerifyRecord,
  WindowCondition,
  WindowMaturity,
  WorkspaceIndexRead,
  WorkspaceIndexReadOptions,
  WorkspaceIndexSource,
  WorkspaceIndexes,
  WorkspaceStorageAdoption,
  WorkspaceStorageMode,
  WorkspaceStorageVerifyResult,
} from './workspace-storage-dual.ts'
export {
  WORKSPACE_STORAGE_ROUTE_BACKEND,
  WorkspaceStorageRouteBackend,
  mountWorkspaceStorageRoute,
  seedUnifiedUnit,
} from './workspace-storage-route.ts'
export type { WorkspaceStorageRouteOptions } from './workspace-storage-route.ts'
export {
  createWorkspaceStorageMirror,
  domainRegistry,
  mountWorkspaceStorageMirror,
} from './workspace-storage-mirror.ts'
export type { WorkspaceStorageMirrorOptions } from './workspace-storage-mirror.ts'
export { WorkspaceStorageError } from './error.ts'
export type { WorkspaceStorageCode } from './error.ts'

/** Plugin name in the base composition. */
export const name = 'workspace-storage'

/** The route registers on the storage hub and does not inject the workspace registry. */
export const inject = ['storage']

/** Plugin configuration. */
export interface Config {
  /**
   * Package name of the removable bundle whose removal the active-work guard
   * protects. Absent disables registering the removal guard, so a composition
   * without a removable workspace bundle does not claim one.
   */
  removableBundlePackage?: string
}

/** Runtime configuration schema for the workspace storage plugin. */
export const Config: z<Config> = z.object({
  removableBundlePackage: z.string(),
})

/**
 * Register the workspace storage route, mirror, and removal guard.
 * @param ctx - plugin context carrying the storage hub.
 * @param config - optional removable bundle package to guard.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const home = resolveDshHome()
  const mode = resolveWorkspaceStorageMode(process.env)
  mountWorkspaceStorageRoute(ctx, home)
  if (mode !== 'legacy') {
    ctx.inject(['storageDomain'], (scope) => {
      mountWorkspaceStorageMirror(scope, { home, mode })
    })
  }
  const removableBundlePackage = config.removableBundlePackage
  if (removableBundlePackage !== undefined) {
    ctx.inject(['pluginManager'], (scope) => {
      scope.effect(() => scope.pluginManager.registerRemovalGuard(removableBundlePackage,
        () => workspaceRemovalBlockers(scope, home)), 'workspace-storage.removalGuard')
    })
  }
}
