/**
 * The `.dsh` domain tools and the read-only sidebar Remote over the store atom's
 * `ctx.dshStore` service.
 *
 * The store implementation (path confinement, store operations, namespace
 * authoring checks, and the session policy gate) lives in
 * `@deepseek-ai/dsh-store-atom`; this package consumes it.
 *
 * The model face is two dafeiyu capabilities: `store.rules` exposes
 * `manage_rules` and `store.skills` exposes `manage_skills`, both enabled by
 * default. Each tool confines itself to its own namespace (`rules/**` or
 * `skills/**`) over the shared store; there is no cross-namespace `.dsh` tool.
 * The read-only Remote stays a separate surface on its own fiber.
 * @module @deepseek-ai/dsh-tool-dsh-store
 */

import type { Context } from '@deepseek-ai/cordis'
import type { CapabilityContribution } from '@deepseek-ai/dsh-dafeiyu'
import { defineRulesTool } from './rules.ts'
import { defineSkillsTool } from './skills.ts'
import StoreRulesRemote from './remote.ts'

export const name = 'tool-dsh-store'
/** The organizer, the store atom, and the tool registry the organizer wires. */
export const inject = ['dafeiyu', 'dshStore', 'tools']

/** Capability id of the rules domain tool. */
export const STORE_RULES_CAPABILITY_ID = 'store.rules'
/** Display name of the rules domain capability. */
export const STORE_RULES_CAPABILITY_LABEL = '.dsh rules'
/** Description of the rules domain capability. */
export const STORE_RULES_CAPABILITY_DESCRIPTION =
  'List, read, write, and delete workspace rules under .dsh/rules.'
/** Capability id of the skills domain tool. */
export const STORE_SKILLS_CAPABILITY_ID = 'store.skills'
/** Display name of the skills domain capability. */
export const STORE_SKILLS_CAPABILITY_LABEL = '.dsh skills'
/** Description of the skills domain capability. */
export const STORE_SKILLS_CAPABILITY_DESCRIPTION =
  'List, read, write, and delete workspace skills under .dsh/skills.'

export { defineRulesTool } from './rules.ts'
export type { DomainToolOptions, ManageRulesValue, RuleEntry } from './rules.ts'
export { defineSkillsTool } from './skills.ts'
export type { ManageSkillsValue, SkillEntry } from './skills.ts'
export { storeRelativePath, storeRootOfWorkspace, workspaceRootOf } from './remote.ts'
export type { StoreRuleEntry, StoreRulesListing, StoreRuleText } from './types.ts'

/**
 * Register the store capability and the read-only Remote namespace.
 * @param ctx - plugin context carrying the organizer and the store atom.
 */
export function apply(ctx: Context): void {
  const rulesRegistration = ctx.dafeiyu.register({
    id: STORE_RULES_CAPABILITY_ID,
    contractVersion: 2,
    label: STORE_RULES_CAPABILITY_LABEL,
    description: STORE_RULES_CAPABILITY_DESCRIPTION,
    enabledByDefault: true,
    config: Object.freeze({}),
    create: (): CapabilityContribution => ({
      tools: () => [{ ...defineRulesTool({ store: ctx.dshStore }), minRole: 'agent' }],
    }),
  })
  ctx.effect(() => rulesRegistration, 'tool-dsh-store.registerRules()')

  const skillsRegistration = ctx.dafeiyu.register({
    id: STORE_SKILLS_CAPABILITY_ID,
    contractVersion: 2,
    label: STORE_SKILLS_CAPABILITY_LABEL,
    description: STORE_SKILLS_CAPABILITY_DESCRIPTION,
    enabledByDefault: true,
    config: Object.freeze({}),
    create: (): CapabilityContribution => ({
      tools: () => [{ ...defineSkillsTool({ store: ctx.dshStore }), minRole: 'agent' }],
    }),
  })
  ctx.effect(() => skillsRegistration, 'tool-dsh-store.registerSkills()')

  // The read-only Remote namespace the Web sidebar consumes. It waits for the
  // workspace registry on its own fiber, so a composition without one keeps the
  // tool and loses only the sidebar surface.
  void ctx.plugin(StoreRulesRemote)
}
