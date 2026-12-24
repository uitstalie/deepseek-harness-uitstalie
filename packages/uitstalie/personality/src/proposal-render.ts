/**
 * Human- and model-facing rendering of a server-owned personality proposal.
 * @module @deepseek-ai/dsh-personality/proposal-render
 */

import type { EvidenceRef } from './analyze.ts'
import type { PersonalityProposalState } from './proposals.ts'

/** Approval fields accepted from either the host store or the tool output schema. */
export interface RenderableApproval {
  readonly channel: 'slash-command' | 'settings-ui'
  readonly userId: string
  readonly sessionId: string
  readonly proposalId: string
  readonly digest: string
  readonly version: number
  readonly approvedAt: string
}

/** Receipt fields accepted from either the host store or the tool output schema. */
export interface RenderableReceipt {
  readonly ok: boolean
  readonly outcome: 'applied' | 'failed'
  readonly applied: readonly string[]
  readonly path: string
  readonly revision: number
  readonly error?: string
  readonly digest: string
  readonly approval?: RenderableApproval
  readonly appliedAt: string
}

/** Fields shared by the host view and the tool output schema. */
export interface RenderableProposal {
  readonly proposalId: string
  readonly state: PersonalityProposalState
  readonly version: number
  readonly digest: string
  readonly createdAt: string
  readonly expiresAt: string
  readonly candidateIds: readonly string[]
  readonly candidates: readonly {
    readonly kind: string
    readonly name: string
    readonly text: string
    readonly evidence: readonly EvidenceRef[]
  }[]
  readonly approval?: RenderableApproval
  readonly receipt?: RenderableReceipt
  readonly confirmWith: string
}

/**
 * Render one proposal with its exact server snapshot, approval record, and receipt.
 * @param view - proposal view returned by the store or projected by the tool.
 * @returns a multi-line report naming the candidates, evidence, state, and user confirmation command.
 */
export function renderProposalView(view: RenderableProposal): string {
  const lines = [
    `Proposal ${view.proposalId}: ${view.state} (version ${String(view.version)}, digest ${view.digest})`,
    `Created ${view.createdAt}; expires ${view.expiresAt}.`,
  ]
  for (const candidate of view.candidates) {
    lines.push(`- ${candidate.kind}.${candidate.name}: ${candidate.text}`)
    for (const ref of candidate.evidence) {
      lines.push(`  evidence ${ref.sessionId}#${String(ref.seq)}${ref.turn === undefined ? '' : ` (turn ${String(ref.turn)})`}: ${JSON.stringify(ref.quote)}`)
    }
  }
  if (view.approval !== undefined) {
    lines.push(`Approved via ${view.approval.channel} by ${view.approval.userId} in session ${view.approval.sessionId} at ${view.approval.approvedAt} for digest ${view.approval.digest} (version ${String(view.approval.version)}).`)
  }
  if (view.receipt !== undefined) {
    const receipt = view.receipt
    lines.push(`Receipt: ${receipt.outcome}; applied ${String(receipt.applied.length)} entr${receipt.applied.length === 1 ? 'y' : 'ies'} to ${receipt.path} (revision ${String(receipt.revision)}) at ${receipt.appliedAt}.`)
    for (const id of receipt.applied) lines.push(`  - ${id}`)
    if (receipt.error !== undefined) lines.push(`  failure: ${receipt.error}`)
  }
  if (view.state === 'pending') {
    lines.push('No personality file has been written. Ask the user to review and confirm, or reject this proposal:')
    lines.push(`  /personality show ${view.proposalId}`)
    lines.push(`  /personality approve ${view.proposalId}`)
    lines.push(`  /personality reject ${view.proposalId}`)
    lines.push('Only the user can run these commands; this tool cannot approve or apply the proposal.')
  }
  if (view.state === 'approved') {
    lines.push('The user approved this proposal, but it has not been applied yet.')
  }
  return lines.join('\n')
}
