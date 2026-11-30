/**
 * The static workspace directory the workspace toolset contributes to every
 * agent's system prompt.
 *
 * It lists registry identity only: title, id, and directory. No status, no
 * memory, and no task data appears, so the text is the same on every request
 * and the prompt prefix stays cacheable. The same list is registered for every
 * agent, ordinary or super: a query still has to name a workspace explicitly to
 * leave the caller's own scope.
 * @module @deepseek-ai/dsh-workspace-tools/prompt
 */

import type { Context } from '@deepseek-ai/cordis'
import { WORKSPACE_DISPATCH_CONTEXT_GATE_PERCENT } from './sessions.ts'

/** Registry name of the workspace directory section. */
export const WORKSPACE_DIRECTORY_SECTION_NAME = 'workspace-directory'

/** Section order: before the role-specific super-agent instructions (702). */
export const WORKSPACE_DIRECTORY_SECTION_ORDER = 700

/** Registry name of the workspace-request routing section. */
export const WORKSPACE_ROUTING_SECTION_NAME = 'workspace-routing'

/** Section order: right after the workspace directory. */
export const WORKSPACE_ROUTING_SECTION_ORDER = 701

/** Opening line that names the list's authority and the subdirectory rule. */
export const WORKSPACE_DIRECTORY_TITLE = 'Registered workspaces (the only workspaces; a subdirectory is not a workspace).'

/**
 * Render the registered workspace directory.
 *
 * Sorted by id so the text is stable across registry iteration order. A title
 * equal to the directory's basename is still written once as the title; the
 * line format is `- <title> (<id>) · <directory>`.
 * @param ctx - context that may carry the workspace registry.
 * @returns the section text, or `''` when no registry or no workspace is mounted.
 */
export function workspaceDirectoryText(ctx: Context): string {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined) return ''
  const rows = [...registry.list()].sort((left, right) => {
    const a = String(left.id)
    const b = String(right.id)
    return a < b ? -1 : a > b ? 1 : 0
  })
  if (rows.length === 0) return ''
  return `${WORKSPACE_DIRECTORY_TITLE}\n`
    + rows.map(workspace => `- ${workspace.title} (${String(workspace.id)}) · ${workspace.path}`).join('\n')
}

/**
 * Render the workspace-request routing rules.
 *
 * Static text: no session or task data, so the prompt prefix stays cacheable.
 * It names only the rules an agent cannot infer from a tool schema: how to read
 * a sender header, how a dispatched Session routes a question, how many
 * replies a request gets, and the context gate that can refuse a dispatch.
 * @returns the section text.
 */
export function workspaceRoutingText(): string {
  return [
    'Workspace requests and dispatch:',
    '- A request from another agent starts with a `[workspace_message]` or `[workspace_session]` header naming the sender, its role, and the Session to reply to. Reply to that Session with `workspace_message.send`; a task-bound header also names the task.',
    '- Do not call `ask_user_question` or `ask_user_question_plus` for a decision inside a request that came from another agent. Send the question to the super agent, the dispatcher named in the header, with `workspace_message.send`; the super agent is the only party that talks to the person and relays the question. The super agent itself always reaches the person.',
    '- Reply at most once per request: conclusion, evidence, next step. Do not keep the thread going just to reply.',
    '- After a dispatch or a question, end your turn: the reply is queued for your next turn and opens it. Do not sleep, do not poll `workspace_sessions get`, and do not loop waiting for a message.',
    `- Dispatch reuses a Session before it starts one: read \`workspace_sessions.list\`/\`get\`, then call \`workspace_sessions.run\`, which continues the existing Session and starts a new one only when the workspace has none. When the person explicitly asks for a new or isolated conversation, call \`run\` with \`new_session: true\`; do not reuse their Session then. A target whose \`contextUsage.percent\` is ${String(WORKSPACE_DISPATCH_CONTEXT_GATE_PERCENT)}% or more is refused before delivery (\`WORKSPACE_SESSION_CONTEXT_GATE\`): the tool throws with a \`remedy\` naming the exact calls to make (compact it, and stop it first when its turn is running), then retry. A compaction rejected with \`code=summary\` (\`WORKSPACE_SESSION_COMPACT_NO_REDUCTION\`, \`manual compaction could not produce a smaller summary\`) or reporting \`compacted: false\` cannot shrink it, so do not retry the compaction: start a new Session with \`run\` plus \`new_session: true\` (or \`start\`), whose first task is a handover recording what was done, the current state, key file paths, and the next step. A \`code=busy\` compaction rejection means its turn is still running or another compaction holds the lock. A target the host cannot measure is delivered and marked \`unmeasured\`. When the target is mid-turn, wait for that turn to end instead of interrupting it.`,
  ].join('\n')
}
