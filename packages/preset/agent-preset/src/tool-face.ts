/**
 * Restrict a preset's model-visible tools to the face it declares.
 *
 * The preset's `allow` list plus {@link ALWAYS_VISIBLE} is the whole face; every
 * consumer computes it through {@link presetToolFace}. `allow` is a filter, not a
 * dependency: a name owned by an optional bundle the profile did not select keeps
 * nothing out, so the face omits it and a warning names the bundle a person can
 * enable. Taking the whole preset away over one absent optional tool would turn a
 * composition choice into a broken preset.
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
 * not depend on the preset's role. `workspace_message_send`,
 * `workspace_message_edit`, and `workspace_message_retract` are the reply and
 * pending-next-turn queue channels a dispatched preset needs to report back
 * and to withdraw or rewrite its own still-pending queued message; they stay
 * visible because they are harness communication capabilities, not file
 * permissions. Listing them here instead of in each preset's `allow` keeps a
 * new preset from silently losing them.
 */
export const ALWAYS_VISIBLE: readonly string[] = [
  'writing_lint', 'workspace_message_send', 'workspace_message_edit', 'workspace_message_retract',
]

/**
 * Optional bundles whose rows own the only way a deployment registers a tool.
 *
 * Diagnostic only: a missing allowed name from this table reports the bundle a
 * person can enable. Visibility, permission, and dispatch never read it.
 */
export const OPTIONAL_TOOL_BUNDLES: readonly { readonly bundle: string; readonly tools: readonly string[] }[] = [
  {
    bundle: '@deepseek-ai/dsh-experimental-session-search',
    tools: ['session_search', 'session_event_search', 'session_trace', 'session_event_trace', 'session_event_read'],
  },
]

/**
 * The optional bundle that owns one tool name.
 * @param name - a preset allow-list entry.
 * @returns the bundle to enable, or undefined when no optional bundle owns it.
 */
export function optionalBundleFor(name: string): string | undefined {
  return OPTIONAL_TOOL_BUNDLES.find(entry => entry.tools.includes(name))?.bundle
}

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
  if (allow.length === 0) throw /* plain-error: legacy */ new Error('agent-preset tool-face: `allow` must name at least one tool')
  const restated = allow.filter(name => ALWAYS_VISIBLE.includes(name))
  if (restated.length > 0) {
    throw /* plain-error: legacy */ new Error('agent-preset tool-face: `allow` restates always-visible tool(s) '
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
export async function apply(ctx: Context, config: Config): Promise<void> {
  const allow = presetToolFace(config.allow)
  const scope = scopeOf(ctx)
  if (scope === undefined) throw /* plain-error: legacy */ new Error('agent-preset tool-face: mounting requires a preset scope')
  // A declared face is the preset's complete model-visible set: lift a
  // definition's own deferred marker (action projections) for this face so an
  // allowed projection is loaded like any other allowed tool. An explicit
  // scope-level `tool-defer` entry still defers it.
  ctx.effect(() => ctx.tools.activate([...allow]))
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
  await settleSiblingRows(ctx)
  const visible = new Set(ctx.tools.getAll(scope).map(tool => tool.name))
  // A name an optional bundle owns that no row registered is absent, not fatal:
  // `allow` filters, so a profile that did not select the bundle simply keeps
  // nothing under that name. The warning names the entry and the bundle, which
  // is where an operator fixes the composition.
  const missing = config.allow.filter(name => optionalBundleFor(name) !== undefined && !visible.has(name))
  for (const entry of missing) {
    ctx.logger.warn('agent-preset tool-face: `allow` names tool(s) whose optional bundle is not selected: '
      + `${entry} (enable ${String(optionalBundleFor(entry))}, which owns it)`)
  }
}

/**
 * Wait until the other rows of the preset's Loader tree finish activating.
 *
 * The rows of one preset tree mount concurrently, so the row that registers a
 * tool the face allows may start after this one. A directly mounted plugin (a
 * unit fixture) has no Loader entry and is checked as it stands.
 * @param ctx - the tool-face row's context.
 */
async function settleSiblingRows(ctx: Context): Promise<void> {
  const entry = ctx.fiber.entry
  const tree = entry?.parent.tree
  if (entry === undefined || tree === undefined) return
  await Promise.allSettled([...tree.entries()]
    .filter(row => row !== entry)
    .map(async (row) => { await row.fiber?.await() }))
}
