/** Request deferred definition loading for a preset's low-frequency tools. @module */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'

/** Plugin name used by Loader diagnostics. */
export const name = 'agent-preset-tool-defer'

/** The preset scope must expose the tool registry. */
export const inject = ['tools']

/** Tool-defer configuration: the tool names a preset declares deferred. */
export interface Config {
  /**
   * Tool names whose definitions the model should not load on the first
   * request. A name nothing offers is accepted so a preset can defer a tool
   * another deployment's host face supplies.
   */
  defer: string[]
}

/** Loader schema for the deferred name list. */
export const Config: z<Config> = z.object({
  defer: z.array(z.string()).required(),
})

/**
 * Mark inherited tools for deferred definition loading in the preset's Agent
 * scope. Only the model-facing schema projection changes: visibility,
 * permission, dispatch, and the registered definitions stay as they are.
 *
 * @param ctx - preset scope, which must be a scoped Agent-preset context.
 * @param config - tool names to defer.
 * @throws Error when `defer` is empty; an empty deferral is always a config bug.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.defer.length === 0) throw /* plain-error: legacy */ new Error('agent-preset tool-defer: `defer` must name at least one tool')
  ctx.effect(() => ctx.tools.defer(config.defer))
}
