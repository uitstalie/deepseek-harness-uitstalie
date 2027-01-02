/** Resolve read_inputs workspace scope from registry membership or session cwd. */
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import { realpathNormalize } from '@deepseek-ai/dsh-workspace'
import { WorkspaceFileError } from './errors.ts'
import { workspaceMainDirectory } from './workspace-root.ts'

/** Resolved workspace and whether it differs from the caller's workspace. */
export interface WorkspaceScope {
  readonly workspace: Workspace
  readonly crossWorkspace: boolean
}

/**
 * Resolve the workspace addressed by read_inputs.
 * @param ctx - context carrying the workspace registry and logger.
 * @param session - caller session.
 * @param requested - optional workspace identity.
 * @returns the resolved workspace and cross-workspace fact.
 * @throws WorkspaceFileError when no matching registered workspace exists.
 */
export async function resolveWorkspace(ctx: Context, session: Session, requested?: string): Promise<WorkspaceScope> {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined) throw new WorkspaceFileError('read_inputs requires workspaceRegistry', 'WORKSPACE_FILE_WORKSPACE_UNAVAILABLE')
  const workspaces = registry.list()
  const caller = workspaces.find(workspace => workspace.sessionIds.includes(session.id))
    ?? await workspaceByCwd(ctx, workspaces, session)
  const id = requested?.trim()
  if (id !== undefined && id !== '') {
    const workspace = workspaces.find(candidate => String(candidate.id) === id)
    if (workspace === undefined) throw new WorkspaceFileError(`workspace ${JSON.stringify(id)} is not registered`, 'WORKSPACE_FILE_WORKSPACE_UNAVAILABLE')
    const crossWorkspace = caller?.id !== workspace.id
    if (crossWorkspace) ctx.logger.info('workspace-file: cross-workspace read_inputs from session %s into workspace %s', String(session.id), String(workspace.id))
    return { workspace, crossWorkspace }
  }
  if (caller === undefined) throw new WorkspaceFileError(`session ${String(session.id)} belongs to no registered workspace`, 'WORKSPACE_FILE_WORKSPACE_UNAVAILABLE')
  return { workspace: caller, crossWorkspace: false }
}

/** Find a workspace by canonical session working directory. */
async function workspaceByCwd(ctx: Context, workspaces: readonly Workspace[], session: Session): Promise<Workspace | undefined> {
  const cwd = session.header.cwd
  if (cwd === undefined) return undefined
  try {
    const canonical = await realpathNormalize(cwd)
    return workspaces.find(workspace => workspaceMainDirectory(ctx, workspace) === canonical)
  } catch (error: unknown) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
    return undefined
  }
}
