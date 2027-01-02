/**
 * Loader entry of the lock-free workspace task manager.
 * @module @deepseek-ai/dsh-workspace-taskmanager/index
 */

export { apply, Config, inject, name } from './api.ts'
export type * from './api.ts'
export type * from './records.ts'
export type { CancelDispatchTaskInput, WorkspaceTasksService } from './service.ts'
export type { DispatchTaskIdentity, DispatchTaskInput } from './tasks.ts'
