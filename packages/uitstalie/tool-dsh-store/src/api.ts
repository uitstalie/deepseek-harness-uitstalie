/**
 * The `.dsh` domain tools and the read-only sidebar Remote over the store atom's
 * `ctx.dshStore` service.
 *
 * The store implementation (path confinement, store operations, namespace
 * authoring checks, and the session policy gate) lives in
 * `@deepseek-ai/dsh-store-atom`; this package consumes it.
 *
 * The model face registers three generic dafeiyu contributions: `store.rules` exposes
 * `manage_rules`, `store.skills` exposes `manage_skills`, and `store.index`
 * exposes `workspace_index`, all enabled by default. Each tool owns its own
 * namespace or generated index files over the shared store; there is no
 * cross-namespace `.dsh` tool. The read-only Remote stays a separate surface
 * on its own fiber.
 * @module @deepseek-ai/dsh-tool-dsh-store
 */

import type { Context } from '@deepseek-ai/cordis'
import { resolve } from 'node:path'
import z from '@deepseek-ai/schemastery'
import type { Contribution } from '@deepseek-ai/dsh-dafeiyu'
import { defineRulesTool } from './rules.ts'
import { defineSkillsTool } from './skills.ts'
import { defineWorkspaceIndexTool } from './index-tool.ts'
import StoreRulesRemote from './remote.ts'

export const name = 'tool-dsh-store'
/** The organizer, the store atom, the tool registry, and the filesystem. */
export const inject = ['dafeiyu', 'dshStore', 'tools', 'fs']

/** Tool configuration. */
export interface Config {
  /** Root holding generated `projects/` files; empty uses `$DSH_HOME`. */
  indexRoot?: string
}

/** Schemastery configuration for the domain tools and workspace-index root. */
export const Config: z<Config> = z.object({
  indexRoot: z.string().default(''),
})

export { defineRulesTool } from './rules.ts'
export type { DomainToolOptions, ManageRulesValue, RuleEntry } from './rules.ts'
export { defineSkillsTool } from './skills.ts'
export type { ManageSkillsValue, SkillEntry } from './skills.ts'
export { defineWorkspaceIndexTool } from './index-tool.ts'
export type { WorkspaceIndexToolOptions, WorkspaceIndexToolParameters } from './index-tool.ts'
export type * from './workspace-index-types.ts'
export { storeRelativePath, storeRootOfWorkspace, workspaceRootOf } from './remote.ts'
export type { StoreRuleEntry, StoreRulesListing, StoreRuleText } from './types.ts'

/**
 * Register the store capability and the read-only Remote namespace.
 * @param ctx - plugin context carrying the organizer and the store atom.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const indexRoot = config.indexRoot === undefined || config.indexRoot.trim() === ''
    ? undefined
    : resolve(config.indexRoot)
  const rulesRegistration = ctx.dafeiyu.register({
    id: 'store.rules',
    create: (): Contribution => ({
      tools: () => [{ ...defineRulesTool({ store: ctx.dshStore }), minRole: 'agent' }],
    }),
  })
  ctx.effect(() => rulesRegistration, 'tool-dsh-store.registerRules()')

  const skillsRegistration = ctx.dafeiyu.register({
    id: 'store.skills',
    create: (): Contribution => ({
      tools: () => [{ ...defineSkillsTool({ store: ctx.dshStore }), minRole: 'agent' }],
    }),
  })
  ctx.effect(() => skillsRegistration, 'tool-dsh-store.registerSkills()')

  const indexRegistration = ctx.dafeiyu.register({
    id: 'store.index',
    create: (): Contribution => ({
      tools: () => [{
        ...defineWorkspaceIndexTool({
          ctx,
          store: ctx.dshStore,
          ...(indexRoot === undefined ? {} : { indexRoot }),
        }),
        minRole: 'agent',
      }],
    }),
  })
  ctx.effect(() => indexRegistration, 'tool-dsh-store.registerIndex()')

  // The read-only Remote namespace the Web sidebar consumes. It waits for the
  // workspace registry on its own fiber, so a composition without one keeps the
  // tool and loses only the sidebar surface.
  void ctx.plugin(StoreRulesRemote)
}
