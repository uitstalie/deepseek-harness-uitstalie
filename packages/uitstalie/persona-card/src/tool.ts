/**
 * The `persona_cards` agent tool: list installed cards, preview V2/V3 imports and guarded deletes,
 * query proposals, install or delete only after a real user approval, and reload the provider.
 * The tool never accepts a self-supplied confirmation boolean and never approves a proposal.
 * @module @deepseek-ai/dsh-persona-card/tool
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { PersonaCardAdmin, PersonaCardProposalView, PersonaCardReloadView } from './admin.ts'

/** Actions accepted by the `persona_cards` tool. */
export type PersonaCardsAction =
  | 'list'
  | 'preview_import'
  | 'preview_delete'
  | 'status'
  | 'pending'
  | 'install'
  | 'delete'
  | 'reload'

/**
 * Build the persona card management tool bound to the host admin service.
 * @param admin - host-owned persona card admin service.
 * @returns the `persona_cards` tool definition.
 */
export function personaCardsTool(admin: PersonaCardAdmin): ToolDefinition {
  return defineTool({
    lease: 'exempt',
    name: 'persona_cards',
    description:
      'Manage Character Card V2/V3 persona cards through the host. Actions: list installed cards; '
      + 'preview_import with raw V2/V3 JSON (optional cardId/replaceExisting) to create a pending proposal '
      + 'without writing; preview_delete with cardId; status or pending to read proposal state; install to '
      + 'write or replace a proposal ONLY after the user approved it with /persona approve <proposalId> or the '
      + 'settings page Confirm button; delete to remove a card through an approved delete proposal; reload to '
      + 'reload the provider. This tool cannot approve: never set a confirm flag (none exists). Quarantined '
      + 'prompt overrides stay inert metadata and are never rendered.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['list', 'preview_import', 'preview_delete', 'status', 'pending', 'install', 'delete', 'reload'],
        description: 'Action to perform.',
      },
      json: {
        type: 'string',
        description: 'For preview_import: the complete Character Card V2/V3 JSON document as text.',
      },
      cardId: {
        type: 'string',
        description: 'For preview_import: optional desired card id. For preview_delete: the existing card id to delete.',
      },
      replaceExisting: {
        type: 'boolean',
        description: 'For preview_import with an existing cardId: explicitly preview replacing that observed card instead of reporting a collision.',
      },
      proposalId: {
        type: 'string',
        description: 'For status, install, or delete: the proposal id returned by a preview action.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args, exec) {
      const agent: Agent | undefined = exec.agent
      /* v8 ignore next -- the tool runtime always passes the owning agent. */
      if (agent === undefined) throw /* plain-error: legacy */ new Error('persona_cards requires an owning agent')
      const sessionId = String(agent.session.id)
      const action = args.action
      try {
        switch (action) {
          case 'list': {
            const listing = await admin.listCards()
            return { ok: true, text: renderListing(listing.directory, listing.cards, listing.invalid, listing.warnings) }
          }
          case 'preview_import': {
            if (typeof args.json !== 'string') return { ok: false, text: 'preview_import needs json: the complete Character Card V2/V3 JSON text.' }
            const view = await admin.previewImport({
              json: args.json,
              ...args.cardId === undefined ? {} : { cardId: args.cardId },
              ...args.replaceExisting === undefined ? {} : { replaceExisting: args.replaceExisting },
            }, { sessionId })
            return { ok: true, text: renderProposal(view) }
          }
          case 'preview_delete': {
            if (typeof args.cardId !== 'string' || args.cardId === '') return { ok: false, text: 'preview_delete needs cardId.' }
            const view = await admin.previewDelete({ cardId: args.cardId }, { sessionId })
            return { ok: true, text: renderProposal(view) }
          }
          case 'status': {
            if (typeof args.proposalId !== 'string' || args.proposalId === '') return { ok: false, text: 'status needs proposalId.' }
            return { ok: true, text: renderProposal(admin.getProposal(args.proposalId, { sessionId })) }
          }
          case 'pending': {
            const proposals = admin.listProposals({ sessionId }).filter(proposal => proposal.sessionId === sessionId)
            if (proposals.length === 0) return { ok: true, text: 'No persona card proposals for this session.' }
            const lines = [`Persona card proposals for this session (${String(proposals.length)}):`]
            for (const proposal of proposals) {
              lines.push(`- ${proposal.proposalId}: ${proposal.kind} ${proposal.cardId} — ${proposal.state}, expires ${proposal.expiresAt}, digest ${proposal.digest}`)
            }
            return { ok: true, text: lines.join('\n') }
          }
          case 'install': {
            if (typeof args.proposalId !== 'string' || args.proposalId === '') return { ok: false, text: 'install needs proposalId of a user-approved proposal.' }
            const view = await admin.install(args.proposalId, { sessionId })
            if (view.kind !== 'import') return { ok: false, text: `Proposal ${view.proposalId} is a delete proposal; use action "delete" after the user approves it.` }
            return { ok: view.receipt?.ok === true, text: renderProposal(view) }
          }
          case 'delete': {
            if (typeof args.proposalId !== 'string' || args.proposalId === '') return { ok: false, text: 'delete needs proposalId of a user-approved delete proposal.' }
            const view = await admin.install(args.proposalId, { sessionId })
            if (view.kind !== 'delete') return { ok: false, text: `Proposal ${view.proposalId} is an import proposal; use action "install" after the user approves it.` }
            return { ok: view.receipt?.ok === true, text: renderProposal(view) }
          }
          case 'reload': {
            const report = await admin.reload()
            return { ok: report.ok, text: renderReload(report) }
          }
          /* v8 ignore next 3 -- the schema enumerates every action. */
          default:
            return { ok: false, text: `Unknown persona_cards action ${JSON.stringify(action)}.` }
        }
      } catch (error: unknown) {
        return { ok: false, text: `persona_cards ${action} failed: ${error instanceof Error ? error.message : String(error)}` }
      }
    },
  })
}

/** Render one listing without leaking file contents. */
function renderListing(
  directory: string,
  cards: readonly {
    readonly id: string
    readonly name: string
    readonly origin: string
    readonly available: boolean
    readonly version: string
    readonly digest: string
  }[],
  invalid: readonly { readonly id: string; readonly path: string; readonly error: string }[],
  warnings: readonly string[],
): string {
  const lines = [`Persona cards in ${directory}: ${String(cards.length)} valid, ${String(invalid.length)} invalid.`]
  for (const card of cards) {
    lines.push(`- ${card.id}: ${JSON.stringify(card.name)} [${card.origin}] available=${String(card.available)} version=${card.version} digest=${card.digest}`)
  }
  for (const entry of invalid) lines.push(`- invalid ${entry.id} (${entry.path}): ${entry.error} (not deleted or overwritten)`)
  for (const warning of warnings) lines.push(`warning: ${warning}`)
  if (cards.length === 0) lines.push('(no valid cards installed)')
  return lines.join('\n')
}

/** Render one proposal for the model with its bounded summary, approval, and actual receipt. */
function renderProposal(view: PersonaCardProposalView): string {
  const lines = [
    `Proposal ${view.proposalId}: ${view.kind} card "${view.cardId}" (${JSON.stringify(view.cardName)}) — ${view.state}.`,
    `Proposal digest ${view.digest} (version ${String(view.version)}); created ${view.createdAt}; expires ${view.expiresAt}.`,
    `Content digest ${view.contentDigest}.`,
    `Target: ${view.target.exists ? `existing card, observed version ${view.target.expectedVersion ?? '?'}, observed digest ${view.target.expectedDigest ?? '?'}` : 'new card (createIfAbsent)'}${view.target.replace ? '; replace requested' : ''}.`,
    view.contentSummary,
  ]
  for (const warning of view.warnings) lines.push(`warning: ${warning}`)
  if (view.quarantined.length > 0) lines.push(`Quarantined metadata fields (never rendered): ${view.quarantined.join(', ')}`)
  if (view.approval !== undefined) {
    lines.push(`Approved via ${view.approval.channel} by ${view.approval.userId} in session ${view.approval.sessionId ?? '(settings page)'} at ${view.approval.approvedAt}; digest ${view.approval.digest}; version ${String(view.approval.version)}.`)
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
    lines.push('Nothing has been written. The user must review and confirm this proposal:')
    if (view.sessionId === null) lines.push('  In the settings page, click Confirm (or Cancel).')
    else {
      lines.push(`  /persona show ${view.proposalId}`)
      lines.push(`  /persona approve ${view.proposalId}`)
      lines.push(`  /persona reject ${view.proposalId}`)
    }
    lines.push('This tool cannot approve; no confirm parameter exists.')
  }
  if (view.state === 'approved') {
    lines.push(view.kind === 'import'
      ? `The user approved this proposal. Call persona_cards with action "install" and proposalId "${view.proposalId}".`
      : `The user approved this proposal. Call persona_cards with action "delete" and proposalId "${view.proposalId}".`)
  }
  if (view.state === 'expired') lines.push('The proposal expired; preview the card again to create a new proposal.')
  if (view.state === 'rejected' || view.state === 'cancelled') lines.push('The user cancelled this proposal; nothing was written.')
  return lines.join('\n')
}

/** Render the reload result. */
function renderReload(report: PersonaCardReloadView): string {
  const lines = [`Reload ${report.ok ? 'succeeded' : 'failed'}${report.error === undefined ? '' : `: ${report.error}`}.`, `Loaded cards: ${report.cards.join(', ') || '(none)'}.`]
  for (const entry of report.invalid) lines.push(`- invalid ${entry.id} (${entry.path}): ${entry.error}`)
  for (const warning of report.warnings) lines.push(`warning: ${warning}`)
  return lines.join('\n')
}
