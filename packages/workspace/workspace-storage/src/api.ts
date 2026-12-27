/**
 * Runtime helpers and types of the workspace storage package.
 *
 * The plugin entry keeps only the Loader fields; callers that use the storage
 * migration, route, or mirror helpers import them from this module.
 * @module @deepseek-ai/dsh-workspace-storage/api
 */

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
