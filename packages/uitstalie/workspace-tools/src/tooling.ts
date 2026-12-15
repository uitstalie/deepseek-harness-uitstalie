/**
 * Shared helpers of the workspace toolset's model-facing tools.
 * @module @deepseek-ai/dsh-workspace-tools/tooling
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'

/**
 * Require the calling agent's session, which scopes every tool in this package.
 * @param session - the calling agent's session, when one is attached.
 * @param tool - tool name used in the failure message.
 * @returns the calling session.
 * @throws ToolContextUnavailableError when the call has no owning agent session.
 */
export function requireCallerSession(session: Session | undefined, tool: string): Session {
  if (session === undefined) throw new ToolContextUnavailableError(`${tool} requires an owning agent session`)
  return session
}

/**
 * Collapse whitespace and bound one line of text for a summary.
 * @param text - source text.
 * @param max - maximum characters kept, ellipsis included.
 * @returns the collapsed line.
 */
export function oneLine(text: string, max: number): string {
  const collapsed = text.replace(/\s+/gu, ' ').trim()
  return collapsed.length <= max ? collapsed : `${collapsed.slice(0, Math.max(max - 1, 0))}…`
}

/**
 * Latest turn number recorded in one Session log.
 *
 * The turn a call belongs to is a fact of the log, not of the process: a
 * Session resumed from disk has no in-memory counter to read at the call site,
 * so the number comes from the last `turn/start` the log recorded.
 * @param ctx - context carrying session-query.
 * @param session - Session whose log is read.
 * @param signal - cancellation for the observation.
 * @returns the latest turn number, or undefined when the log records none.
 */
export async function currentTurnOf(
  ctx: Context,
  session: Session,
  signal?: AbortSignal,
): Promise<number | undefined> {
  using observation = await ctx.sessionQuery.observeSession(session.id, {
    projectionMode: 'none',
    ...signal === undefined ? {} : { signal },
  })
  let turn: number | undefined
  for (const event of await observation.data.readEvents()) {
    if (event.type === 'turn/start') turn = event.data.turn
  }
  return turn
}
