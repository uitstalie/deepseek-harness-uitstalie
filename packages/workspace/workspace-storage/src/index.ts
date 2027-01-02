/**
 * Built-in workspace storage plugin: publishes the `workspace-route` backend,
 * mounts the dual-write mirror when the mode requires it.
 * @module @deepseek-ai/dsh-workspace-storage
 */

import type { Context } from '@deepseek-ai/cordis'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { resolveWorkspaceStorageMode } from './workspace-storage-dual.ts'
import { mountWorkspaceStorageMirror } from './workspace-storage-mirror.ts'
import { mountWorkspaceStorageRoute } from './workspace-storage-route.ts'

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
export type { WorkspaceStorageRouteOptions } from './workspace-storage-route.ts'
export type { WorkspaceStorageMirrorOptions } from './workspace-storage-mirror.ts'
export { WorkspaceStorageError } from './error.ts'
export type { WorkspaceStorageCode } from './error.ts'

/** Plugin name in the base composition. */
export const name = 'workspace-storage'

/** The route registers on the storage hub and does not inject the workspace registry. */
export const inject = ['storage']

/**
 * Register the workspace storage route and mirror.
 * @param ctx - plugin context carrying the storage hub.
 */
export function apply(ctx: Context): void {
  const home = resolveDshHome()
  const mode = resolveWorkspaceStorageMode(process.env)
  mountWorkspaceStorageRoute(ctx, home)
  if (mode !== 'legacy') {
    ctx.inject(['storageDomain'], (scope) => {
      mountWorkspaceStorageMirror(scope, { home, mode })
    })
  }
}
