/**
 * Read-only workspace/project views and owner-registered project validation.
 * @module @deepseek-ai/dsh-workspace-file
 */
import type { Context } from '@deepseek-ai/cordis'
import { join } from 'node:path'
import type { Session } from '@deepseek-ai/dsh-session'
import { runWorkspaceProjectIndexCheck } from '@deepseek-ai/dsh-tool-dsh-store'
import { readProjectDocument, type ProjectReadResult } from './projects.ts'
import { resolveWorkspace } from './scope.ts'
import { workspaceMainDirectory } from './workspace-root.ts'
import type { Contribution } from '@deepseek-ai/dsh-dafeiyu'
import { WorkspaceFileError } from './errors.ts'
import { projectIndexItem } from './project-index.ts'
import { readInputsTool } from './read-inputs.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Workspace registry, document and index reads. */
    workspaceFile: ReturnType<typeof views>
  }
}

function views(ctx: Context) {
  return {
    overview: () => ctx.workspaceRegistry.list().map(workspace => ({
      id: workspace.id, title: workspace.title, role: workspace.role,
      root: workspaceMainDirectory(ctx, workspace), members: [...workspace.sessionIds],
    })),
    async layout(session: Session) {
      const { workspace } = await resolveWorkspace(ctx, session)
      return join(workspaceMainDirectory(ctx, workspace), '.dsh', 'projects')
    },
    async read(session: Session, file: ProjectReadResult['file'], signal: AbortSignal) {
      const { workspace } = await resolveWorkspace(ctx, session)
      return readProjectDocument(ctx, workspace, file, signal)
    },
    check: (session: Session, signal: AbortSignal) => runWorkspaceProjectIndexCheck({ ctx, store: ctx.dshStore }, session, signal),
  }
}

export const name = 'workspace-file'
/** Services consumed by read-only project views and registered validation. */
export const inject = ['dafeiyu', 'tools', 'fs', 'dshStore', 'workspaceRegistry']

/**
 * Register read-only file-domain tools and the project-index validation item.
 * @param ctx - context providing the workspace registry, tools, filesystem, and refresh service.
 */
export function apply(ctx: Context): void {
  const refresh = ctx.get('refresh', false)
  if (refresh === undefined) throw new WorkspaceFileError('workspace-file requires the refresh plugin; mount @deepseek-ai/dsh-refresh first', 'WORKSPACE_FILE_REFRESH_UNAVAILABLE')

  ctx.effect(() => refresh.register(projectIndexItem(ctx)), 'workspace-file.project_index')
  ctx.provide('workspaceFile', views(ctx))
  ctx.effect(() => ctx.dafeiyu.register({
    id: 'workspace-file',
    create: (): Contribution => ({
      scope: 'all',
      tools: () => [{ ...readInputsTool(ctx), minRole: 'super' }],
    }),
  }), 'workspace-file.register()')
}
