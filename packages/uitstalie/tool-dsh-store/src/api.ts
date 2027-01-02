/**
 * Workspace rules and skills use separate namespaces on `ctx.dshStore`.
 * @module @deepseek-ai/dsh-tool-dsh-store
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Contribution } from '@deepseek-ai/dsh-dafeiyu'
import { defineRulesTool } from './rules.ts'
import { defineSkillsTool } from './skills.ts'

export const name = 'tool-dsh-store'
/** The organizer, the store atom, the tool registry, and the filesystem. */
export const inject = ['dafeiyu', 'dshStore', 'tools', 'fs']

/** Tool configuration. */
export interface Config {}

/** Schemastery configuration for the domain tools. */
export const Config: z<Config> = z.object({})

export { defineRulesTool } from './rules.ts'
export type { DomainToolOptions, ManageRulesValue, RuleEntry } from './rules.ts'
export { defineSkillsTool } from './skills.ts'
export type { ManageSkillsValue, SkillEntry } from './skills.ts'
export type * from './workspace-index-types.ts'

/**
 * Register the rule and skill tools with the contribution organizer.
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
}
