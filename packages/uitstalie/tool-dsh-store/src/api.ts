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
import z from '@deepseek-ai/schemastery'
import type { Contribution } from '@deepseek-ai/dsh-dafeiyu'
import { defineRulesTool } from './rules.ts'
import { defineSkillsTool } from './skills.ts'
import StoreRulesRemote from './remote.ts'

export const name = 'tool-dsh-store'
/** The organizer, the store atom, the tool registry, and the filesystem. */
export const inject = ['dafeiyu', 'dshStore', 'tools', 'fs']

/** Tool configuration. */
export interface Config {}

/** Schemastery configuration for the domain tools and workspace-index root. */
export const Config: z<Config> = z.object({})

export { defineRulesTool } from './rules.ts'
export type { DomainToolOptions, ManageRulesValue, RuleEntry } from './rules.ts'
export { defineSkillsTool } from './skills.ts'
export type { ManageSkillsValue, SkillEntry } from './skills.ts'
export type * from './workspace-index-types.ts'
export { storeRelativePath, storeRootOfWorkspace, workspaceRootOf } from './remote.ts'
export type { StoreRuleEntry, StoreRulesListing, StoreRuleText } from './types.ts'

/**
 * Register the store capability and the read-only Remote namespace.
 * @param ctx - plugin context carrying the organizer and the store atom.
 */
export function apply(ctx: Context, _config: Config = {}): void {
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

  // The read-only Remote namespace the Web sidebar consumes. It waits for the
  // workspace registry on its own fiber, so a composition without one keeps the
  // tool and loses only the sidebar surface.
  void ctx.plugin(StoreRulesRemote)
}
