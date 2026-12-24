/**
 * The `/persona` command: list installed cards, select one for this session, turn the persona
 * off, and inspect or confirm persona card import/delete proposals. Only a user-typed command or
 * a real settings-page click approves a proposal; the agent tool cannot approve one.
 *
 * The command is a human surface, not a model capability: `/persona use` changes which card the
 * next assembly renders and never writes a card or session log. Import/delete proposals write
 * only after user confirmation and guarded install.
 * @module @deepseek-ai/dsh-persona-card/commands
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { CommandDefinitionId } from '@deepseek-ai/dsh-commands/brand'
import type { CommandDefinition, CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { DIRECTOR_NOTE_MAX_BYTES, normalizeDirectorNote } from './director.ts'
import type { PersonaCardAdmin, PersonaCardProposalView } from './admin.ts'

/** Name of the persona-card selection and proposal command; `use`, `off`, `list`, and proposal forms ride its raw input. */
export const PERSONA_COMMAND_NAME = 'persona'

/** One-line grammar shown by every failure and advertised as the input hint. */
export const PERSONA_COMMAND_USAGE = 'Usage: /persona [list | use <id> | off | pending | show <proposalId> | approve <proposalId> | reject <proposalId> | cancel <proposalId>]'

/** Name of the session director-note command. */
export const DIRECTOR_COMMAND_NAME = 'director'

/** One-line grammar shown by every `/director` failure. */
export const DIRECTOR_COMMAND_USAGE = 'Usage: /director [show | set <text> | clear]'

/**
 * What the command needs from the mounted provider.
 *
 * `selectionOf` distinguishes "this session chose nothing" (`undefined`, the row's `active` card
 * applies) from "this session turned the persona off" (`null`).
 */
export interface PersonaCommandTarget {
  /** Directory the provider reads cards from, rendered in list and failure output. */
  readonly directory: string
  /** Loaded card ids, sorted. */
  cards(): readonly string[]
  /** Warnings from the latest load, including corrupt or symlinked cards. */
  warnings?(): readonly string[]
  /** This session's explicit selection; `undefined` means the row default still applies. */
  selectionOf(sessionId: string): string | null | undefined
  /** The card the next assembly for this session renders; empty when the section is off. */
  effectiveOf(sessionId: string): string
  /** Proposal confirmation service; when absent only selection commands are available. */
  readonly admin?: PersonaCardAdmin
  /** Set (`id`) or clear (`null`) this session's selection. */
  select(sessionId: string, selection: string | null): void
}

/**
 * Build the one `/persona` command definition.
 * @param target - the mounted provider's card view and selection store.
 * @returns the definition to register with the command registry.
 */
export function personaCommand(target: PersonaCommandTarget): CommandDefinition {
  return {
    definitionId: CommandDefinitionId('@deepseek-ai/dsh-persona-card'),
    name: PERSONA_COMMAND_NAME,
    description: 'List persona cards, use one for this session, turn the persona off, or confirm a card import/delete proposal',
    input: { hint: '[list | use <id> | off | pending | show <proposalId> | approve <proposalId> | reject <proposalId> | cancel <proposalId>]' },
    handler: invocation => execute(target, invocation),
  }
}

/**
 * Register `/persona` on a context that carries the command registry.
 * @param ctx - context carrying `commands`.
 * @param target - the mounted provider's card view and selection store.
 * @returns the registration disposer.
 */
export function registerPersonaCommands(ctx: Context, target: PersonaCommandTarget): () => void {
  return ctx.commands.register(personaCommand(target))
}

/** What the `/director` command needs from the mounted provider. */
export interface DirectorCommandTarget {
  /** This session's note, or undefined when none is set. */
  textOf(sessionId: string): string | undefined
  /** Store and publish a note for this agent's session. */
  set(agent: Agent, note: string): void
  /** Drop the note and leave the cleared placeholder. */
  clear(agent: Agent): void
}

/**
 * Build the one `/director` command definition.
 * @param target - the mounted provider's note store and surface writer.
 * @returns the definition to register with the command registry.
 */
export function directorCommand(target: DirectorCommandTarget): CommandDefinition {
  return {
    definitionId: CommandDefinitionId('@deepseek-ai/dsh-persona-card/director'),
    name: DIRECTOR_COMMAND_NAME,
    description: 'Show, set, or clear this session\'s short director note',
    input: { hint: '[show | set <text> | clear]' },
    handler: invocation => executeDirector(target, invocation),
  }
}

/**
 * Register `/director` on a context that carries the command registry.
 * @param ctx - context carrying `commands`.
 * @param target - the mounted provider's note store and surface writer.
 * @returns the registration disposer.
 */
export function registerDirectorCommand(ctx: Context, target: DirectorCommandTarget): () => void {
  return ctx.commands.register(directorCommand(target))
}

/** Dispatch one `/director` invocation; no input and `show` render the same view. */
function executeDirector(target: DirectorCommandTarget, invocation: CommandInvocation): CommandResult {
  const input = invocation.rawInput.trim()
  const sessionId = String(invocation.agent.session.id)
  if (input === '' || /^show(?=\s|$)/iu.test(input)) {
    const note = target.textOf(sessionId)
    return {
      kind: 'success',
      text: note === undefined
        ? `No director note is set for this session. ${DIRECTOR_COMMAND_USAGE}`
        : `Director note: ${note}`,
    }
  }
  const set = /^set(?=\s|$)/iu.exec(input)
  if (set !== null) {
    const raw = input.slice(set[0].length).trim()
    let note: string
    try {
      note = normalizeDirectorNote(raw)
    } catch (error: unknown) {
      return { kind: 'error', text: `${error instanceof Error ? error.message : String(error)}. ${DIRECTOR_COMMAND_USAGE}` }
    }
    target.set(invocation.agent, note)
    return { kind: 'success', text: `Director note set for this session (at most ${String(DIRECTOR_NOTE_MAX_BYTES)} bytes); the next request reads it at depth 0.` }
  }
  const clear = /^(clear|off)(?=\s|$)/iu.exec(input)
  if (clear !== null && input.slice(clear[0].length).trim() === '') {
    target.clear(invocation.agent)
    return { kind: 'success', text: 'Director note cleared for this session.' }
  }
  return {
    kind: 'error',
    text: `Unknown /director form ${JSON.stringify(input)}. ${DIRECTOR_COMMAND_USAGE}`,
  }
}

/** Dispatch one invocation: no input and `list` render the same view. */
async function execute(target: PersonaCommandTarget, invocation: CommandInvocation): Promise<CommandResult> {
  const sessionId = String(invocation.agent.session.id)
  const input = invocation.rawInput.trim()
  if (input === '' || /^list(?=\s|$)/iu.test(input)) return { kind: 'success', text: renderList(target, sessionId) }
  const use = /^use(?=\s|$)/iu.exec(input)
  if (use !== null) return useCard(target, sessionId, input.slice(use[0].length).trim())
  if (/^off(?=\s|$)/iu.test(input) && input.slice('off'.length).trim() === '') {
    target.select(sessionId, null)
    return { kind: 'success', text: 'Persona off for this session; the next assembly drops the section.' }
  }
  if (/^pending(?=\s|$)/iu.test(input) && input.slice('pending'.length).trim() === '') {
    if (target.admin === undefined) return { kind: 'error', text: 'Persona card proposals are unavailable in this composition.' }
    const proposals = target.admin.listProposals({ sessionId }).filter(proposal => proposal.sessionId === sessionId)
    if (proposals.length === 0) return { kind: 'success', text: 'No persona card proposals for this session.' }
    const lines = [`Persona card proposals for this session (${String(proposals.length)}):`]
    for (const proposal of proposals) {
      lines.push(`- ${proposal.proposalId}: ${proposal.kind} ${proposal.cardId} — ${proposal.state}, digest ${proposal.digest.slice(0, 16)}…, expires ${proposal.expiresAt}`)
    }
    lines.push(PERSONA_COMMAND_USAGE)
    return { kind: 'success', text: lines.join('\n') }
  }
  const show = /^show(?=\s|$)/iu.exec(input)
  if (show !== null) {
    const id = input.slice(show[0].length).trim()
    if (id === '') return { kind: 'error', text: `Show needs a proposal id. ${PERSONA_COMMAND_USAGE}` }
    if (target.admin === undefined) return { kind: 'error', text: 'Persona card proposals are unavailable in this composition.' }
    try {
      return { kind: 'success', text: renderProposal(target.admin.getProposal(id, { sessionId })) }
    } catch (error: unknown) {
      return { kind: 'error', text: `${messageOf(error)}. ${PERSONA_COMMAND_USAGE}` }
    }
  }
  const approve = /^approve(?=\s|$)/iu.exec(input)
  if (approve !== null) {
    const id = input.slice(approve[0].length).trim()
    if (id === '') return { kind: 'error', text: `Approve needs a proposal id. ${PERSONA_COMMAND_USAGE}` }
    if (target.admin === undefined) return { kind: 'error', text: 'Persona card proposals are unavailable in this composition.' }
    try {
      target.admin.approve(id, { channel: 'slash-command', sessionId })
      const view = await target.admin.install(id, { sessionId })
      const text = renderProposal(view)
      return view.receipt?.ok === true ? { kind: 'success', text } : { kind: 'error', text }
    } catch (error: unknown) {
      return { kind: 'error', text: `${messageOf(error)}. ${PERSONA_COMMAND_USAGE}` }
    }
  }
  const reject = /^(reject|cancel)(?=\s|$)/iu.exec(input)
  if (reject !== null) {
    const cancel = reject[1]?.toLowerCase() === 'cancel'
    const id = input.slice(reject[0].length).trim()
    if (id === '') return { kind: 'error', text: `${cancel ? 'Cancel' : 'Reject'} needs a proposal id. ${PERSONA_COMMAND_USAGE}` }
    if (target.admin === undefined) return { kind: 'error', text: 'Persona card proposals are unavailable in this composition.' }
    try {
      const view = target.admin.reject(id, { channel: 'slash-command', sessionId, cancel })
      return { kind: 'success', text: renderProposal(view) }
    } catch (error: unknown) {
      return { kind: 'error', text: `${messageOf(error)}. ${PERSONA_COMMAND_USAGE}` }
    }
  }
  return {
    kind: 'error',
    text: `Unknown /persona form ${JSON.stringify(input)}. ${PERSONA_COMMAND_USAGE}`,
  }
}

/** Select one loaded card for the invoking session, naming the alternatives when it is missing. */
function useCard(target: PersonaCommandTarget, sessionId: string, id: string): CommandResult {
  if (id === '') return { kind: 'error', text: `Use needs a card id. ${PERSONA_COMMAND_USAGE}` }
  const known = target.cards()
  if (!known.includes(id)) {
    const installed = known.length === 0
      ? `No persona cards are installed in ${target.directory}.`
      : `Known cards: ${known.join(', ')}.`
    return { kind: 'error', text: `No persona card "${id}" in ${target.directory}. ${installed}` }
  }
  target.select(sessionId, id)
  return { kind: 'success', text: `Session persona set to "${id}"; the next assembly uses it.` }
}

/** Render every card, marking the one the next assembly uses, plus where the choice came from. */
function renderList(target: PersonaCommandTarget, sessionId: string): string {
  const known = target.cards()
  const effective = target.effectiveOf(sessionId)
  const selection = target.selectionOf(sessionId)
  const lines = [`Persona cards (${String(known.length)}) in ${target.directory}:`]
  if (known.length === 0) {
    lines.push('  (none)')
  } else {
    for (const id of known) lines.push(`  - ${id}${id === effective ? ' (current)' : ''}`)
  }
  if (selection === null) {
    lines.push('Current: off (this session turned the persona section off).')
  } else if (selection === undefined) {
    lines.push(effective === ''
      ? 'Current: none (the row\'s `active` card is empty).'
      : `Current: ${effective} (from the row\'s \`active\` card).`)
  } else {
    lines.push(`Current: ${effective} (selected for this session).`)
  }
  if (effective !== '' && !known.includes(effective)) {
    lines.push(`Current card "${effective}" is unavailable (removed, corrupt, or not loaded); no persona is rendered until another card is selected or installed.`)
  }
  const warnings = target.warnings?.() ?? []
  for (const warning of warnings) lines.push(`warning: ${warning}`)
  lines.push(PERSONA_COMMAND_USAGE)
  return lines.join('\n')
}

/** Render one proposal with its bounded summary, approval record, and actual receipt. */
function renderProposal(view: PersonaCardProposalView): string {
  const lines = [
    `Persona card proposal ${view.proposalId}: ${view.kind} "${view.cardId}" — ${view.state}`,
    `Proposal digest ${view.digest} (version ${String(view.version)}); created ${view.createdAt}; expires ${view.expiresAt}.`,
    `Content digest ${view.contentDigest}.`,
    view.contentSummary,
  ]
  if (view.warnings.length > 0) {
    lines.push(`Warnings: ${view.warnings.join(' | ')}`)
  }
  if (view.quarantined.length > 0) {
    lines.push(`Quarantined metadata fields (never rendered): ${view.quarantined.join(', ')}`)
  }
  if (view.approval !== undefined) {
    lines.push(`Approved via ${view.approval.channel} by ${view.approval.userId} for session ${view.approval.sessionId ?? '(settings page)'} at ${view.approval.approvedAt}; digest ${view.approval.digest}; version ${String(view.approval.version)}.`)
  }
  if (view.receipt !== undefined) {
    const receipt = view.receipt
    lines.push(`Receipt: ${receipt.outcome}; ok=${String(receipt.ok)}; fileWritten=${String(receipt.fileWritten)}; fileDeleted=${String(receipt.fileDeleted)}; available=${String(receipt.available)}; reloaded=${String(receipt.reloaded)}; fileState=${receipt.fileState}.`)
    if (receipt.path !== undefined) lines.push(`  path: ${receipt.path}`)
    if (receipt.error !== undefined) lines.push(`  error: ${receipt.error}`)
    if (receipt.reloadError !== undefined) lines.push(`  reload error: ${receipt.reloadError}`)
    if (receipt.currentCardRemoved !== undefined) {
      lines.push(`  currentCardRemoved=${String(receipt.currentCardRemoved)}; selectedSessions=${(receipt.selectedSessions ?? []).join(', ') || '(none)'}`)
    }
  }
  if (view.state === 'pending') {
    lines.push('Nothing has been written. Review the summary above and confirm or cancel:')
    lines.push(view.sessionId === null ? '  Use the settings page Confirm or Cancel buttons.' : `  /persona approve ${view.proposalId}`)
    lines.push(`  /persona reject ${view.proposalId}`)
    lines.push(`  /persona cancel ${view.proposalId}`)
  }
  return lines.join('\n')
}

/** One-line message from an unknown failure. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
