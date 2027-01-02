/**
 * Resolve one Workspace's main directory through its default environment.
 * @param ctx - context carrying the workspace registry.
 * @param workspace - Workspace owned by that registry.
 * @returns the physical absolute path new Sessions of the Workspace start in.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Workspace } from '@deepseek-ai/dsh-workspace'

export function workspaceMainDirectory(ctx: Context, workspace: Workspace): string {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined) {
    throw /* plain-error: legacy */ new Error('workspace registry is not mounted')
  }
  return registry.environments.mainDirectory(workspace.defaultEnvironmentId)
}
