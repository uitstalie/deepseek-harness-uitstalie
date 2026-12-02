/**
 * Restrict a preset's model-visible tools to the face it declares.
 *
 * The preset's `allow` list plus {@link ALWAYS_VISIBLE} is the whole face; every
 * consumer computes it through {@link presetToolFace}.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { RUN_CODE_NAME } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'

/** Plugin name used by Loader diagnostics. */
export const name = 'agent-preset-tool-face'

/** The preset scope must expose the tool registry. */
export const inject = ['tools']

/** Tool-face configuration: the tool names a preset keeps visible. */
export interface Config {
  /** Tool names to keep; every other tool visible to the preset scope is denied. */
  allow: string[]
}

/** Loader schema for the allow list. */
export const Config: z<Config> = z.object({
  allow: z.array(z.string()).required(),
})

/**
 * Tools every preset keeps visible regardless of its allow list.
 *
 * `writing_lint` is a general-purpose read-only check whose usefulness does
 * not depend on the preset's role. `workspace_message` is the reply channel a
 * dispatched preset needs to report back to its dispatcher; it stays visible
 * because it is a harness communication capability, not a file permission.
 * Listing both here instead of in each preset's `allow` keeps a new preset
 * from silently losing them.
 */
export const ALWAYS_VISIBLE: readonly string[] = ['writing_lint', 'workspace_message']

/**
 * Compute one preset's complete model-visible tool face.
 *
 * This function is the only place the always-visible baseline is applied: the
 * mounted face, the preset-face gate, and the wire-face test all call it, so a
 * second table of the same face cannot drift.
 *
 * @param allow - tool names the preset declares.
 * @returns the declared names plus {@link ALWAYS_VISIBLE}.
 * @throws Error when `allow` is empty, or when it restates an always-visible
 *   name; both mean the preset's declaration disagrees with the face it gets.
 */
export function presetToolFace(allow: readonly string[]): ReadonlySet<string> {
  if (allow.length === 0) throw new Error('agent-preset tool-face: `allow` must name at least one tool')
  const restated = allow.filter(name => ALWAYS_VISIBLE.includes(name))
  if (restated.length > 0) {
    throw new Error('agent-preset tool-face: `allow` restates always-visible tool(s) '
      + `${restated.join(', ')}; the face adds them already`)
  }
  return new Set([...allow, ...ALWAYS_VISIBLE])
}

/**
 * Deny every tool outside `allow` for the preset's Agent scope.
 *
 * The restriction runs once when the preset mounts and again on each
 * `tools/change`, so a tool a later row registers is denied too. The face
 * {@link presetToolFace} computes is the complete model-visible tool set:
 * tools the preset's own rows register are denied as well when outside it,
 * because the preset's rows register on the preset scope and its Agents see
 * them as inherited tools. `run_code` is a registry root rather than an
 * inherited tool and is left alone.
 *
 * @param ctx - preset scope, which must be a scoped Agent-preset context.
 * @param config - tool names that stay visible.
 * @throws Error when `allow` is empty; a no-op filter is always a config bug.
 */
export function apply(ctx: Context, config: Config): void {
  const allow = presetToolFace(config.allow)
  const denied = new Set<string>()
  const disposers: (() => void)[] = []
  const sync = (): void => {
    // Enumerate through the preset scope: an unscoped read sees only the
    // global layer, so the preset's own row registrations were never denied.
    const extra = ctx.tools.getAll(scopeOf(ctx))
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
