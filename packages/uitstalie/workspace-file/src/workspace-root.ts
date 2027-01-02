/** Resolve a registered workspace's default-environment root for reads. */
import type { Context } from '@deepseek-ai/cordis'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import { WorkspaceFileError } from './errors.ts'

/**
 * Resolve the directory new Sessions of one workspace start in.
 * @param ctx - context carrying the workspace registry.
 * @param workspace - workspace from that registry.
 * @returns the workspace's physical root.
 */
export function workspaceMainDirectory(ctx: Context, workspace: Workspace): string {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined) throw new WorkspaceFileError('workspace registry is unavailable', 'WORKSPACE_FILE_WORKSPACE_UNAVAILABLE')
  return registry.environments.mainDirectory(workspace.defaultEnvironmentId)
}
