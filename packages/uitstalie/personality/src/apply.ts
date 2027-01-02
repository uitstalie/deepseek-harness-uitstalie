/**
 * Commit one user-approved personality proposal: re-verify every evidence excerpt against the
 * allowed session records, then upsert the whole batch in one version-guarded write.
 *
 * The batch is all-or-nothing. `personality_apply` only prepares pending proposals from
 * server-issued candidate ids and reads their status; only a user-controlled command or UI
 * surface calls the approval path.
 * @module @deepseek-ai/dsh-personality/apply
 */

import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionResultFilter } from '@deepseek-ai/dsh-session-query'
import {
  applyPersonalityEntryBatch,
  globalPersonalityPath,
} from './global-store.ts'
import type { PersonalityProposal, PersonalityProposalStore, PersonalityProposalView, PersonalityApprovalRecord } from './proposals.ts'

/** Typed invalid candidate or evidence state. */
export class ApplyError extends HarnessError {
  /**
   * @param message - reason naming the invalid evidence or candidate.
   */
  constructor(message: string) {
    super(message, 'PERSONALITY_APPLY_INVALID')
  }
}

/** Actor and channel committing one approved proposal. */
export interface PersonalityApprovalActor {
  /** Approval channel; only user-controlled surfaces invoke the commit. */
  readonly channel: 'slash-command' | 'settings-ui'
  /** Local user identity. */
  readonly userId: string
  /** Session that owns the proposal and approved it. */
  readonly sessionId: string
}

/**
 * Re-check every evidence excerpt in the proposal against current session records and the
 * analysis scope that issued it.
 * @param ctx - plugin context carrying the session query service.
 * @param proposal - approved proposal with full server snapshots.
 * @param signal - cancellation for the session reads.
 * @throws ApplyError when an evidence session is out of scope or unreadable, the event is
 *   missing or not a user message, the excerpt or turn differs, or a candidate is identity.
 */
export async function verifyProposalEvidence(
  ctx: Context,
  proposal: PersonalityProposal,
  signal: AbortSignal,
): Promise<void> {
  const cache = new Map<string, readonly SessionEvent[]>()
  for (const candidate of proposal.candidates) {
    if ((candidate.kind as string) === 'identity') {
      throw new ApplyError('identity entries are manual-only and cannot be applied from a proposal')
    }
    if (candidate.evidence.length === 0) {
      throw new ApplyError(`candidate ${candidate.kind}.${candidate.name} has no evidence`)
    }
    for (const ref of candidate.evidence) {
      if (!Number.isSafeInteger(ref.seq) || ref.seq < 1) {
        throw new ApplyError(`evidence for ${candidate.name} has an invalid seq`)
      }
      const allowed = await allowedSessions(ctx, candidate, signal)
      if (!allowed.has(ref.sessionId)) {
        throw new ApplyError(`evidence session ${ref.sessionId} is outside the analysis scope bound to this candidate`)
      }
      let events = cache.get(ref.sessionId)
      if (events === undefined) {
        try {
          using observation = await ctx.sessionQuery.observeSession(SessionId(ref.sessionId), { signal, projectionMode: 'none' })
          events = await observation.data.readEvents()
        } catch (error: unknown) {
          throw new ApplyError(`evidence session ${ref.sessionId} could not be read: ${error instanceof Error ? error.message : String(error)}`)
        }
        cache.set(ref.sessionId, events)
      }
      const verified = verifyEvidenceRef(events, ref, candidate.text, candidate.name)
      if (verified !== undefined) throw new ApplyError(verified)
    }
  }
  // One candidate may repeat the same excerpt; cache bounds reads to distinct sessions.
  void proposal.sessionId
}

/**
 * Approve a pending proposal from a user-controlled surface and attempt its guarded commit.
 * @param ctx - plugin context carrying the personality proposal store and session query service.
 * @param store - server-owned proposal store.
 * @param proposalId - pending proposal id.
 * @param actor - user channel, local user identity, and owning session.
 * @param signal - cancellation for evidence verification and the guarded write.
 * @returns the final view: applied, or failed with the actual error and no entry written.
 * @throws PersonalityProposalError when the proposal is unknown, mismatched, expired, already decided, or tampered.
 */
export async function approveAndApplyPersonalityProposal(
  ctx: Context,
  store: PersonalityProposalStore,
  proposalId: string,
  actor: PersonalityApprovalActor,
  signal: AbortSignal,
): Promise<PersonalityProposalView> {
  store.approve({ proposalId, channel: actor.channel, userId: actor.userId, sessionId: actor.sessionId })
  return await commitPersonalityProposal(ctx, store, proposalId, actor, signal)
}

/**
 * Commit an already-approved proposal. Consumes the approval before the first await, so a replay
 * or concurrent second commit fails; a failed verification or stale write records `failed` with
 * nothing written.
 * @param ctx - plugin context carrying the personality proposal store and session query service.
 * @param store - server-owned proposal store.
 * @param proposalId - approved proposal id.
 * @param actor - user channel, local user identity, and owning session.
 * @param signal - cancellation for evidence verification and the guarded write.
 * @returns the final proposal view.
 * @throws PersonalityProposalError when there is no usable approval or the digest does not match.
 */
export async function commitPersonalityProposal(
  ctx: Context,
  store: PersonalityProposalStore,
  proposalId: string,
  actor: PersonalityApprovalActor,
  signal: AbortSignal,
): Promise<PersonalityProposalView> {
  const proposal = store.beginApply({
    proposalId,
    channel: actor.channel,
    userId: actor.userId,
    sessionId: actor.sessionId,
  })
  const approval = proposal.approval
  if (approval === undefined) {
    throw new ApplyError('approved proposal has no approval record')
  }
  try {
    await verifyProposalEvidence(ctx, proposal, signal)
    const result = await applyPersonalityEntryBatch(ctx, proposal.candidates.map(candidate => ({
      kind: candidate.kind,
      name: candidate.name,
      text: candidate.text,
    })), signal)
    return store.markApplied(proposalId, receiptOf(
      true,
      result.path,
      result.revision,
      result.entries.map(entry => entry.id),
      proposal.digest,
      approval,
    ))
  } catch (error: unknown) {
    return store.markFailed(proposalId, receiptOf(
      false,
      globalPersonalityPath(ctx.systemEnvironment),
      0,
      [],
      proposal.digest,
      approval,
      error instanceof Error ? error.message : String(error),
    ))
  }
}

/**
 * Reject or cancel a proposal on behalf of the user without writing the profile.
 * @param store - server-owned proposal store.
 * @param proposalId - proposal id.
 * @param actor - user channel, local user identity, and owning session.
 * @param cancel - record `cancelled` instead of `rejected`.
 * @returns the decided proposal view.
 */
export function rejectPersonalityProposal(
  store: PersonalityProposalStore,
  proposalId: string,
  actor: PersonalityApprovalActor,
  cancel = false,
): PersonalityProposalView {
  return store.reject({
    proposalId,
    channel: actor.channel,
    userId: actor.userId,
    sessionId: actor.sessionId,
    cancel,
  })
}

/** Build one receipt. */
function receiptOf(
  ok: boolean,
  path: string,
  revision: number,
  applied: readonly string[],
  digest: string,
  approval: PersonalityApprovalRecord,
  error?: string,
): import('./proposals.ts').PersonalityProposalReceipt {
  return {
    ok,
    outcome: ok ? 'applied' : 'failed',
    applied,
    path,
    revision,
    ...error === undefined ? {} : { error },
    digest,
    approval,
    appliedAt: new Date().toISOString(),
  }
}

/** Sessions the candidate's analysis scope allowed when it was issued. */
async function allowedSessions(
  ctx: Context,
  candidate: PersonalityProposal['candidates'][number],
  signal: AbortSignal,
): Promise<ReadonlySet<string>> {
  const scope = candidate.scope
  if (scope.kind === 'current') return new Set([candidate.callerSessionId])
  if (scope.kind === 'session') {
    if (scope.sessionId === candidate.callerSessionId) return new Set([scope.sessionId])
    if (candidate.callerCwd === undefined) {
      throw new ApplyError('the analysis had no cwd, so another session was never in scope')
    }
    const filters: readonly SessionResultFilter[] = [
      { kind: 'id', values: [SessionId(scope.sessionId)] },
      { kind: 'cwd', values: [candidate.callerCwd] },
    ]
    const records = await ctx.sessionQuery.filterSessions(filters, signal)
    return new Set(records.length === 1 ? [scope.sessionId] : [])
  }
  const limit = scope.limit
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) {
    throw new ApplyError('the analysis scope has an invalid recent limit')
  }
  if (candidate.callerCwd === undefined) return new Set([candidate.callerSessionId])
  const records = await ctx.sessionQuery.filterSessions([{ kind: 'cwd', values: [candidate.callerCwd] }], signal)
  return new Set(records.slice(0, limit).map(record => String(record.header.id)))
}

/** Check one evidence reference against the session events; return a failure message or undefined. */
function verifyEvidenceRef(
  events: readonly SessionEvent[],
  ref: { readonly sessionId: string; readonly seq: number; readonly quote: string; readonly turn?: number },
  candidateText: string,
  candidateName: string,
): string | undefined {
  let turn: number | undefined
  let found: SessionEvent | undefined
  for (const event of events) {
    if (event.type === 'turn/start') turn = event.data.turn
    if (event.seq === ref.seq) {
      found = event
      if (ref.turn !== undefined && event.type === 'user/message' && turn !== ref.turn) {
        return `evidence ${ref.sessionId}#${String(ref.seq)} is in turn ${String(turn ?? 'unknown')}, not ${String(ref.turn)}`
      }
      break
    }
  }
  if (found === undefined) {
    return `evidence ${ref.sessionId}#${String(ref.seq)} is not present in the session log anymore`
  }
  if (found.type !== 'user/message') {
    return `evidence ${ref.sessionId}#${String(ref.seq)} is a ${found.type} event, not a user message`
  }
  if (found.data.source.kind !== 'user') {
    return `evidence ${ref.sessionId}#${String(ref.seq)} is not a user-authored message`
  }
  const text = found.data.content
    .flatMap(block => block.type === 'text' ? [block.text] : [])
    .join('\n')
    .trim()
  if (text !== ref.quote) {
    return `evidence ${ref.sessionId}#${String(ref.seq)} no longer matches its exact excerpt for ${candidateName}`
  }
  if (candidateText !== ref.quote) {
    return `candidate ${candidateName} text no longer matches its exact evidence excerpt`
  }
  return undefined
}
