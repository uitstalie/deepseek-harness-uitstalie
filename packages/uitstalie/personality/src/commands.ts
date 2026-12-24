/**
 * The user-owned `/personality` command: inspect pending candidate proposals, approve one, or
 * reject/cancel it. The command is the only surface that turns a server proposal into a write.
 * @module @deepseek-ai/dsh-personality/commands
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { CommandDefinitionId } from '@deepseek-ai/dsh-commands/brand'
import type { CommandDefinition, CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { PersonalityProposalView } from './proposals.ts'
import { renderProposalView } from './proposal-render.ts'

/** Name of the user confirmation command. */
export const PERSONALITY_COMMAND_NAME = 'personality'

/** One-line grammar shown by every failure and advertised as the input hint. */
export const PERSONALITY_COMMAND_USAGE = 'Usage: /personality [list | show <proposalId> | approve <proposalId> | reject <proposalId> | cancel <proposalId>]'

/** What the command needs from the mounted personality provider. */
export interface PersonalityCommandTarget {
  /** Proposals owned by this session. */
  list(sessionId: string): readonly PersonalityProposalView[]
  /** One proposal owned by this session. */
  show(sessionId: string, proposalId: string): PersonalityProposalView
  /** Approve and commit one pending proposal; returns the final view with its receipt. */
  approve(agent: Agent, proposalId: string, signal: AbortSignal): Promise<PersonalityProposalView>
  /** Reject or cancel one proposal without writing. */
  reject(agent: Agent, proposalId: string, cancel: boolean): PersonalityProposalView
}

/**
 * Build the `/personality` command definition.
 * @param target - mounted provider callbacks.
 * @returns the definition to register with the command registry.
 */
export function personalityCommand(target: PersonalityCommandTarget): CommandDefinition {
  return {
    definitionId: CommandDefinitionId('@deepseek-ai/dsh-personality/proposal'),
    name: PERSONALITY_COMMAND_NAME,
    description: 'Inspect and confirm pending personality proposals; only the user can approve them',
    input: { hint: '[list | show <proposalId> | approve <proposalId> | reject <proposalId> | cancel <proposalId>]' },
    handler: invocation => execute(target, invocation),
  }
}

/**
 * Register `/personality` on a context that carries the command registry.
 * @param ctx - context carrying `commands`.
 * @param target - mounted provider callbacks.
 * @returns the registration disposer.
 */
export function registerPersonalityCommands(ctx: Context, target: PersonalityCommandTarget): () => void {
  return ctx.commands.register(personalityCommand(target))
}

/** Dispatch one `/personality` invocation. */
async function execute(target: PersonalityCommandTarget, invocation: CommandInvocation): Promise<CommandResult> {
  const input = invocation.rawInput.trim()
  const sessionId = String(invocation.agent.session.id)
  if (input === '' || /^list(?=\s|$)/iu.test(input)) {
    const proposals = target.list(sessionId)
    if (proposals.length === 0) return { kind: 'success', text: 'No personality proposals for this session. Use personality_analyze then personality_apply with server candidate ids to prepare one.' }
    const lines = [`Personality proposals for this session (${String(proposals.length)}):`]
    for (const proposal of proposals) {
      lines.push(`- ${proposal.proposalId}: ${proposal.state}, digest ${proposal.digest.slice(0, 16)}…, expires ${proposal.expiresAt}`)
    }
    lines.push(PERSONALITY_COMMAND_USAGE)
    return { kind: 'success', text: lines.join('\n') }
  }
  const show = /^(?:show|status)(?=\s|$)/iu.exec(input)
  if (show !== null) {
    const id = input.slice(show[0].length).trim()
    if (id === '') return { kind: 'error', text: `Show needs a proposal id. ${PERSONALITY_COMMAND_USAGE}` }
    try {
      return { kind: 'success', text: renderProposalView(target.show(sessionId, id)) }
    } catch (error: unknown) {
      return { kind: 'error', text: `${messageOf(error)}. ${PERSONALITY_COMMAND_USAGE}` }
    }
  }
  const approve = /^approve(?=\s|$)/iu.exec(input)
  if (approve !== null) {
    const id = input.slice(approve[0].length).trim()
    if (id === '') return { kind: 'error', text: `Approve needs a proposal id. ${PERSONALITY_COMMAND_USAGE}` }
    try {
      const view = await target.approve(invocation.agent, id, invocation.signal)
      const text = renderProposalView(view)
      return view.receipt?.ok === true ? { kind: 'success', text } : { kind: 'error', text }
    } catch (error: unknown) {
      return { kind: 'error', text: `${messageOf(error)}. ${PERSONALITY_COMMAND_USAGE}` }
    }
  }
  const reject = /^(reject|cancel)(?=\s|$)/iu.exec(input)
  if (reject !== null) {
    const cancel = reject[1]?.toLowerCase() === 'cancel'
    const id = input.slice(reject[0].length).trim()
    if (id === '') return { kind: 'error', text: `${cancel ? 'Cancel' : 'Reject'} needs a proposal id. ${PERSONALITY_COMMAND_USAGE}` }
    try {
      return { kind: 'success', text: renderProposalView(target.reject(invocation.agent, id, cancel)) }
    } catch (error: unknown) {
      return { kind: 'error', text: `${messageOf(error)}. ${PERSONALITY_COMMAND_USAGE}` }
    }
  }
  return { kind: 'error', text: `Unknown /personality form ${JSON.stringify(input)}. ${PERSONALITY_COMMAND_USAGE}` }
}

/** One-line message from an unknown failure. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
