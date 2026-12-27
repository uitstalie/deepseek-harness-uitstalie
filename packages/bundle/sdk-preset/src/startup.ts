/**
 * SDK preset bundle startup: register the default `{{name}}` prompt variable
 * the preset templates use. Desktop gets the same variable from the optional
 * personality capability; the SDK profile carries its own provider so the
 * preset bundle no longer depends on a self-developed package.
 * @module @deepseek-ai/dsh-sdk-preset/startup
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { DEFAULT_AGENT_NAME } from '@deepseek-ai/dsh-feature/constant'

/** Stable Cordis plugin name. */
export const name = 'sdk-preset-startup'

/** Prompt registry required by the variable registration. */
export const inject = ['systemPrompt']

/**
 * Register the default deployment identity subject.
 * @param ctx - plugin context carrying the prompt registry.
 */
export function apply(ctx: Context): void {
  ctx.systemPrompt.variable('name', () => DEFAULT_AGENT_NAME)
}
