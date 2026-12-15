/**
 * Register the default `{{name}}` prompt variable for compositions whose preset
 * templates use the deployment identity line without mounting the full
 * personality capability.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { DEFAULT_AGENT_NAME } from './name-default.ts'

/** Plugin name registered with Cordis. */
export const name = 'personality-name'

/** Prompt registry required by the variable registration. */
export const inject = ['systemPrompt']

/**
 * Register the deployment identity subject.
 * @param ctx - plugin context carrying the prompt registry.
 */
export function apply(ctx: Context): void {
  ctx.systemPrompt.variable('name', () => DEFAULT_AGENT_NAME)
}
