/** The read-only project index validator registered by workspace-file. */
import type { Context } from '@deepseek-ai/cordis'
import { runWorkspaceProjectIndexCheck } from '@deepseek-ai/dsh-tool-dsh-store'
import type { RefreshItemRegistration, RefreshValidationResult } from '@deepseek-ai/dsh-refresh'
import { RefreshToolError } from '@deepseek-ai/dsh-refresh'

/** Stable refresh item name for existing project index and structure checks. */
export const PROJECT_INDEX_ITEM = 'project_index'

/**
 * Build the no-parameter read-only project index item.
 * @param ctx - context carrying filesystem and workspace registry.
 * @returns the existing check rules exposed through refresh's validation result.
 */
export function projectIndexItem(ctx: Context): RefreshItemRegistration {
  return {
    name: PROJECT_INDEX_ITEM,
    owner: 'workspace-file',
    description: 'Check the existing global project index and indexed structure documents without changing files.',
    execute: async (invocation) => {
      if (invocation.params !== undefined) throw new RefreshToolError('project_index takes no parameters', 'REFRESH_REGISTRATION_INVALID')
      const session = invocation.session
      const value = await runWorkspaceProjectIndexCheck({ ctx, store: ctx.dshStore }, session, invocation.signal)
      const result: RefreshValidationResult = {
        status: value.ok ? 'ok' : 'needs_changes',
        message: value.ok
          ? 'project_index passed: .dsh/projects/index.md and indexed structure files comply with the existing checks.'
          : ['project_index needs changes:', ...value.problems.map(problem => `- ${problem.code} ${problem.path}${problem.line === undefined ? '' : `:${String(problem.line)}`}: ${problem.message}`)].join('\n'),
      }
      return result
    },
  }
}
