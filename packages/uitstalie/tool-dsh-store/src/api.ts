/**
 * The `.dsh` store plugin: the model-facing `tool-dsh-store` capability and the
 * read-only sidebar Remote over the store atom's `ctx.dshStore` service.
 *
 * The store implementation (path confinement, store operations, namespace
 * authoring checks, and the session policy gate) lives in
 * `@deepseek-ai/dsh-store-atom`; this package consumes it.
 *
 * The model face is three dafeiyu capabilities. `store.rules` and `store.skills`
 * are enabled by default and expose the domain tools `manage_rules` and
 * `manage_skills`; the legacy `store` capability carries the generic
 * `tool-dsh-store` tool and is disabled by default, so
 * `capabilities.store.enabled=true` restores the full generic surface as an
 * escape hatch. The read-only Remote stays a separate surface on its own fiber.
 * @module @deepseek-ai/dsh-tool-dsh-store
 */

import type { Context } from '@deepseek-ai/cordis'
import type { CapabilityContribution } from '@deepseek-ai/dsh-dafeiyu'
import { defineRulesTool } from './rules.ts'
import { defineSkillsTool } from './skills.ts'
import { defineStoreTool } from './tool.ts'
import StoreRulesRemote from './remote.ts'

export const name = 'tool-dsh-store'
/** The organizer, the store atom, and the tool registry the organizer wires. */
export const inject = ['dafeiyu', 'dshStore', 'tools']

/** Legacy capability id carrying the generic `tool-dsh-store`; disabled by default. */
export const STORE_CAPABILITY_ID = 'store'
/** Display name of the legacy generic store capability. */
export const STORE_CAPABILITY_LABEL = '.dsh store'
/** One sentence the legacy capability list renders. */
export const STORE_CAPABILITY_DESCRIPTION =
  'Read, create, and delete files under the workspace .dsh store (rules, skills, runtime snapshots).'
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

export { defineStoreTool } from './tool.ts'
export type { StoreToolOptions, StoreToolValue } from './tool.ts'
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

  const registration = ctx.dafeiyu.register({
    id: STORE_CAPABILITY_ID,
    contractVersion: 2,
    label: STORE_CAPABILITY_LABEL,
    description: STORE_CAPABILITY_DESCRIPTION,
    enabledByDefault: false,
    config: Object.freeze({}),
    create: (): CapabilityContribution => ({
      tools: () => [{ ...defineStoreTool(ctx, { store: ctx.dshStore }), minRole: 'agent' }],
    }),
  })
  ctx.effect(() => registration, 'tool-dsh-store.register()')

  // The read-only Remote namespace the Web sidebar consumes. It waits for the
  // workspace registry on its own fiber, so a composition without one keeps the
  // tool and loses only the sidebar surface.
  void ctx.plugin(StoreRulesRemote)
}
