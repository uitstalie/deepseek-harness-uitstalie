/** Restrict a preset's inherited tools to one declared allow list. @module */
import type { Context } from '@deepseek-ai/cordis'
import { RUN_CODE_NAME } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'

/** Plugin name used by Loader diagnostics. */
export const name = 'agent-preset-tool-face'

/** The preset scope must expose the tool registry. */
export const inject = ['tools']

/** Tool-face configuration: the inherited tool names a preset keeps visible. */
export interface Config {
  /** Inherited tool names to keep; every other visible inherited tool is denied. */
  allow: string[]
}

/** Loader schema for the allow list. */
export const Config: z<Config> = z.object({
  allow: z.array(z.string()).required(),
})

/**
 * Deny every inherited tool outside `allow` for the preset's Agent scope.
 *
 * The restriction runs once when the preset mounts and again on each
 * `tools/change`, so a tool a later row registers is denied too. Tools the
 * preset itself registers stay visible: a scope's own registrations are exempt
 * from its restrictions, so a preset that offers a tool must not list it as a
 * stripped capability. `run_code` is a registry root rather than an inherited
 * tool and is left alone.
 *
 * @param ctx - preset scope, which must be a scoped Agent-preset context.
 * @param config - inherited tool names that stay visible.
 * @throws Error when `allow` is empty; a no-op filter is always a config bug.
 */
export function apply(ctx: Context, config: Config): void {
  const allow = new Set(config.allow)
  if (allow.size === 0) throw new Error('agent-preset tool-face: `allow` must name at least one tool')
  const denied = new Set<string>()
  const disposers: (() => void)[] = []
  const sync = (): void => {
    const extra = ctx.tools.getAll()
      .map(tool => tool.name)
      .filter(tool => tool !== RUN_CODE_NAME && !allow.has(tool) && !denied.has(tool))
    if (extra.length === 0) return
    for (const tool of extra) denied.add(tool)
    disposers.push(ctx.tools.restrict({ deny: extra }))
  }
  sync()
  ctx.on('tools/change', sync)
  ctx.effect(() => () => {
    for (const dispose of disposers) dispose()
    disposers.length = 0
  })
}
