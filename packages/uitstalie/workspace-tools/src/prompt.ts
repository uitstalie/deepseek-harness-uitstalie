/**
 * The workspace-directory section the workspace toolset contributes to every
 * agent's system prompt.
 *
 * The section is a static pointer, not the registry list: it names the
 * `list_workspaces` action that returns the index on demand. Listing identity
 * in the prompt costs a line per workspace on every request; the action reads
 * the same registry only when an agent is about to dispatch. The text depends
 * only on the workspace count, so the prompt prefix stays cacheable.
 * @module @deepseek-ai/dsh-workspace-tools/prompt
 */

import type { Context } from '@deepseek-ai/cordis'
import { WORKSPACE_DISPATCH_CONTEXT_GATE_PERCENT, WORKSPACE_SESSION_REUSE_TURN_LIMIT } from './sessions.ts'

/** Registry name of the workspace directory section. */
export const WORKSPACE_DIRECTORY_SECTION_NAME = 'workspace-directory'

/** Section order: before the role-specific super-agent instructions (702). */
export const WORKSPACE_DIRECTORY_SECTION_ORDER = 700

/** Registry name of the workspace-request routing section. */
export const WORKSPACE_ROUTING_SECTION_NAME = 'workspace-routing'

/** Section order: right after the workspace directory. */
export const WORKSPACE_ROUTING_SECTION_ORDER = 701

/**
 * Render the workspace-directory pointer.
 *
 * @param ctx - context that may carry the workspace registry.
 * @returns the section text, or `''` when no registry or no workspace is mounted.
 */
export function workspaceDirectoryText(ctx: Context): string {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined) return ''
  const count = registry.list().length
  if (count === 0) return ''
  return `${String(count)} registered workspace${count === 1 ? '' : 's'} (the only workspaces; a subdirectory is not a workspace). `
    + 'Call `workspace_sessions_list_workspaces` for id, title, role, and session count before the first dispatch.'
}

/**
 * Render the workspace-request routing rules.
 *
 * Static text: no session or task data, so the prompt prefix stays cacheable.
 * It names only the rules an agent cannot infer from a tool schema: how to read
 * a sender header, how a dispatched Session routes a question, how many
 * replies a request gets, and the reuse rules (turn limit and context gate)
 * that decide whether a target is reused or replaced.
 * @returns the section text.
 */
export function workspaceRoutingText(): string {
  return [
    'Workspace requests and dispatch:',
    '- Tool names below are the fine-grained projections a restricted face exposes. On a face that offers the composite tools instead, call the composite with `action` set to the name suffix (for example `workspace_sessions` with `action: "get"` for `workspace_sessions_get`).',
    '- A request from another agent starts with a `[workspace_message]` or `[workspace_session]` header naming the sender, its role, and the Session to reply to. Reply to that Session with `workspace_message_send`; a task-bound header also names the task.',
    '- Do not call `ask_user_question` or `ask_user_question_plus` for a decision inside a request that came from another agent. Send the question to the super agent, the dispatcher named in the header, with `workspace_message_send`; the super agent is the only party that talks to the person and relays the question. The super agent itself always reaches the person.',
    '- Reply at most once per request: conclusion, evidence, next step. Do not keep the thread going just to reply.',
    '- After a dispatch or a question, end your turn: the reply is queued for your next turn and opens it. Do not sleep, do not poll `workspace_sessions_get`, and do not loop waiting for a message.',
    `- Dispatch starts a new Session by default: call \`workspace_sessions_run\` without \`sessionId\`. Pass \`sessionId\` only to reuse an existing Session, and read \`workspace_sessions_get\` first: a reused target with more than ${String(WORKSPACE_SESSION_REUSE_TURN_LIMIT)} turns is refused before delivery (\`WORKSPACE_SESSION_TURN_LIMIT\`); do not reuse it — start a new Session with \`workspace_sessions_run\` without \`sessionId\` (or \`workspace_sessions_start\`) and pass the structured \`handover\` object (\`oldSessionId\`, \`whatToCheck\`, \`completed\`, \`state\`, \`keyPaths\`, \`nextStep\`) so the first task names the old sessionId and what to check there. A reused target whose \`contextUsage.percent\` is ${String(WORKSPACE_DISPATCH_CONTEXT_GATE_PERCENT)}% or more is compacted first when idle and then reused; when the target is running it is refused (\`WORKSPACE_SESSION_CONTEXT_GATE\`) with a \`remedy\` to stop it first and retry. A compaction rejected with \`code=summary\` (\`WORKSPACE_SESSION_COMPACT_NO_REDUCTION\`, \`manual compaction could not produce a smaller summary\`) or reporting \`compacted: false\` cannot shrink it, so do not retry the compaction: start a new Session with \`workspace_sessions_run\` without \`sessionId\` (or \`workspace_sessions_start\`) with a structured \`handover\` naming the old sessionId and what to check there. A \`code=busy\` compaction rejection means its turn is still running or another compaction holds the lock. A target the host cannot measure is delivered and marked \`unmeasured\`. When the target is mid-turn and the message only adds information or a follow-up that does not change the current step, wait for that turn to end instead of interrupting it.`,
    '- When the message would change what the target is doing in its current step, interrupt it first with `workspace_sessions_stop` (or `workspace_sessions_abort` to stop and deliver the new instruction); do not use a queued message as a substitute for an interrupt.',
    '- Busy target routes: `workspace_sessions_abort` cancels the running turn and then delivers new text; `mode: "steer"` cancels the target\'s current step and injects input for the next step (neither the user nor an agent can retract or overwrite a steered input); `mode: "queue"` adds input for the next turn. Only your own still-pending next-turn queued `workspace_message` can be retracted with `workspace_message_retract` or rewritten with `workspace_message_edit`; steered messages, steer fallbacks, digest-merged messages, expired messages, and already consumed messages are refused.',
    '- A queued message is only for additions that do not change the target\'s current step; `admitted` and `accepted` mean the host accepted the delivery, not that the target read it.',
    '- When the user does not name a workspace: automatically recommend suitable existing workspace(s) or the option to create a new workspace. If information is insufficient or you are not certain, show the candidates to the user and confirm before dispatching or creating; never silently default to a workspace.',
    '- A decision you made without dispatching — you started on your own, or you decided not to dispatch — is recorded with `workspace_judgment`: question, conclusion, reason. Write one when a later reader would otherwise have to guess why; do not record every passing consideration.',
    '- Dispatch and supervision discipline: before dispatching, and before answering what is running or what is missing, call `workspace_overview`; do not guess from memory. `run`, `start`, `append`, and `prompt` require an explicit `access` of `"read"` or `"write"`; a write dispatch acquires the workspace-root write reservation before delivery. On `WORKSPACE_WRITE_RESERVED`, do not start another writer: report the holder and choose waiting for its report or completion notice, stopping it, or asking the user. After an executor report or a completion notice, refresh `workspace_overview`, update the task, and then decide the next step; an executor receipt is evidence, not proof that overall delivery is complete. Before announcing completion, check the user\'s long-term delivery requirements, such as commits pushed and a clean worktree, using the overview\'s delivery facts. After a dispatch or a question, end the turn; do not sleep or poll for messages, and expect no per-turn status injection.',
  ].join('\n')
}
