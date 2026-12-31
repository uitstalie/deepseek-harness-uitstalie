/**
 * FWK refresh plugin: registers the single `refresh` model tool master shell
 * and the built-in validation-only `project_overview` sub-maintenance item.
 * @module @deepseek-ai/dsh-refresh
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Contribution } from '@deepseek-ai/dsh-dafeiyu'
import type {} from '@deepseek-ai/dsh-fs'
import { RefreshItemRegistry } from './registry.ts'
import { createRefreshTool } from './tool.ts'
import { createProjectOverviewItem } from './project-overview.ts'
import type { RefreshService } from './types.ts'

export const name = 'refresh'

/** Organizer registers the tool; the filesystem is read per item call and its absence is an explicit failure. */
export const inject = ['dafeiyu', 'tools']

export { REFRESH_DESCRIPTION } from './tool.ts'
export {
  PROJECT_OVERVIEW_DESCRIPTION,
  PROJECT_OVERVIEW_ITEM,
  PROJECT_OVERVIEW_OWNER,
  PROJECT_OVERVIEW_PATHS,
  PROJECT_OVERVIEW_WRITING_RULES,
  renderProjectOverviewResult,
} from './project-overview.ts'
export type {
  ProjectOverviewDiagnostic,
  ProjectOverviewResult,
  ProjectOverviewStateResult,
  ProjectOverviewTargetResult,
} from './project-overview.ts'
export { lintDocument } from './lint.ts'
export type { LintDiagnostic, LintInput, LintRuleId, ProjectOverviewPath } from './lint.ts'
export { STATE_PATH } from './state.ts'
export type { StateComparison, StateEntry } from './state.ts'
export type {
  RefreshItemInvocation,
  RefreshItemParameter,
  RefreshItemRegistration,
  RefreshService,
  RefreshWorkspace,
} from './types.ts'
export { RefreshToolError } from './errors.ts'
export type { RefreshToolErrorCode } from './errors.ts'

/**
 * Register the refresh shell tool, its item registration service, and the
 * built-in project_overview item.
 * @param ctx - plugin context carrying organizer, tools, and filesystem.
 */
export function apply(ctx: Context): void {
  const registry = new RefreshItemRegistry()
  const service: RefreshService = { register: item => registry.register(item) }
  ctx.provide('refresh', service)
  const disposeBuiltin = registry.register(createProjectOverviewItem(ctx))
  const tool = createRefreshTool(ctx, registry)
  const registration = ctx.dafeiyu.register({
    id: 'refresh',
    create: (): Contribution => ({
      tools: () => [{ ...tool, minRole: 'agent' }],
    }),
  })
  // The registry spans this plugin instance: dafeiyu rebuilds the contribution on a
  // config reload, while the host tool and item registrations stay owned by this effect.
  ctx.effect(() => () => {
    disposeBuiltin()
    registration()
    registry.dispose()
  }, 'refresh.items()')
}
