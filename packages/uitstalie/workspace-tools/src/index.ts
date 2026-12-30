/**
 * Loader entry of the workspace toolset: loader values and public types only.
 * @module @deepseek-ai/dsh-workspace-tools/index
 */

export { apply, Config, inject, name } from './api.ts'
export type { LeaseClass, LeaseGuardOptions, WorkspaceLeaseGuard } from './lease.ts'
export type * from './api.ts'
export type * from './records.ts'
export type { CancelDispatchTaskInput, WorkspaceTasksService } from './service.ts'
export type {
  WorkspaceTermRetireInput,
  WorkspaceTermRetireResult,
  WorkspaceTermState,
  WorkspaceTermsService,
  WorkspaceTermsSnapshot,
} from './terms-service.ts'
export type { DispatchTaskIdentity, DispatchTaskInput } from './tasks.ts'
