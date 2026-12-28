/** Current agent-preset identity shared by prompt and agent-loop consumers. */
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'

/** Structural view of the optional agent-preset registry service. */
interface AgentPresetLookup {
  presetForSession(session: Session): string | null
}

/**
 * Read the current agent-preset id for a Session.
 *
 * When the `agentPresets` service is mounted, its live Session projection is
 * authoritative and a null result means no preset is recorded. Without that
 * service, the creation-time Session header is the only recorded source.
 * @param ctx - context that may provide the `agentPresets` service.
 * @param session - Session whose current preset is read.
 * @returns the current preset id, or undefined when none is recorded.
 */
export function currentPresetId(ctx: Context, session: Session): string | undefined {
  const presets = ctx.get('agentPresets') as AgentPresetLookup | undefined
  if (presets === undefined) return session.header.agentPreset
  return presets.presetForSession(session) ?? undefined
}
