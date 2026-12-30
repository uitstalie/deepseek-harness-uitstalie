/**
 * Server-owned analysis candidates and user-confirmed personality proposals.
 *
 * `personality_analyze` issues opaque candidate tokens bound to the local owner, the calling
 * session, the analysis scope, and the exact candidate snapshot. `personality_apply` can only
 * prepare a pending proposal from those tokens and read its status; the user's slash command
 * approves and commits the batch through the version guard.
 * @module @deepseek-ai/dsh-personality/proposals
 */

import { createHash, randomUUID } from 'node:crypto'
import type { EvidenceRef, AnalysisScope, PersonalityCandidate } from './analyze.ts'
import type { PersonalityEntryKind } from './global-store.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Server-owned personality candidate and proposal store for this plugin instance. */
    personalityProposals: PersonalityProposalStore
  }
}

/** The single local user identity recorded on candidates, approvals, and receipts. */
export const PERSONALITY_USER_ID = 'owner'

/** Candidate tokens stay valid for this long before a new analysis is required. */
export const PERSONALITY_CANDIDATE_TTL_MS = 30 * 60 * 1000

/** A pending proposal expires after this long unless the user approves it. */
export const PERSONALITY_PROPOSAL_TTL_MS = 15 * 60 * 1000

/** One candidate snapshot held by the server. */
export interface CandidateSnapshot {
  /** Non-identity entry kind. */
  readonly kind: Exclude<PersonalityEntryKind, 'identity'>
  /** Lower-kebab proposed name. */
  readonly name: string
  /** Proposed entry text. */
  readonly text: string
  /** Evidence excerpts captured at analysis time. */
  readonly evidence: readonly EvidenceRef[]
  /** Matching user-message count. */
  readonly occurrences: number
  /** Repetition-based confidence label. */
  readonly confidence: 'high' | 'medium'
}

/** One candidate bound to its issuance scope and opaque token. */
export interface ProposalCandidate extends CandidateSnapshot {
  /** Opaque token issued by the analysis. */
  readonly candidateId: string
  /** Scope the analysis ran under. */
  readonly scope: AnalysisScope
  /** Canonical scope text used in the proposal digest. */
  readonly scopeKey: string
  /** Session whose cwd bounded the analysis. */
  readonly callerSessionId: string
  /** Caller cwd when the analysis ran; absent for a session without cwd. */
  readonly callerCwd?: string
}

/** One issued analysis candidate record. */
interface CandidateRecord {
  readonly token: string
  readonly analysisId: string
  readonly userId: string
  readonly sessionId: string
  readonly scope: AnalysisScope
  readonly scopeKey: string
  readonly callerSessionId: string
  readonly callerCwd?: string
  readonly candidate: CandidateSnapshot
  readonly issuedAt: number
  readonly expiresAt: number
  state: 'active' | 'consumed' | 'expired'
}

/** Auditable user approval bound to one proposal version and digest. */
export interface PersonalityApprovalRecord {
  /** Surface that produced the approval. */
  readonly channel: 'slash-command' | 'settings-ui'
  /** Local user identity. */
  readonly userId: string
  /** Session that owns the proposal and approved it. */
  readonly sessionId: string
  /** Approved proposal id. */
  readonly proposalId: string
  /** Immutable proposal digest the approval covers. */
  readonly digest: string
  /** Proposal version; the current proposal format is version 1. */
  readonly version: 1
  /** UTC time the user approved. */
  readonly approvedAt: string
}

/** Outcome recorded once the approved batch was attempted. */
export interface PersonalityProposalReceipt {
  /** Whether the guarded batch write succeeded. */
  readonly ok: boolean
  /** `applied` for a committed batch, `failed` for a conflict or verification failure. */
  readonly outcome: 'applied' | 'failed'
  /** Entry ids written; empty on failure because the batch is all-or-nothing. */
  readonly applied: readonly string[]
  /** Profile path the batch targeted. */
  readonly path: string
  /** Resulting document revision, or 0 when nothing was written. */
  readonly revision: number
  /** Failure detail when `ok` is false. */
  readonly error?: string
  /** Proposal digest the receipt covers. */
  readonly digest: string
  /** Approval record consumed by this attempt. */
  readonly approval: PersonalityApprovalRecord
  /** UTC time the attempt settled. */
  readonly appliedAt: string
}

/** Proposal lifecycle states. */
export type PersonalityProposalState =
  | 'pending'
  | 'approved'
  | 'applying'
  | 'rejected'
  | 'cancelled'
  | 'expired'
  | 'applied'
  | 'failed'

/** One server-owned proposal. */
export interface PersonalityProposal {
  /** Opaque proposal id. */
  readonly id: string
  /** Local user identity the proposal belongs to. */
  readonly userId: string
  /** Session that owns the proposal. */
  readonly sessionId: string
  /** Creation time in epoch milliseconds. */
  readonly createdAt: number
  /** Expiry time in epoch milliseconds. */
  readonly expiresAt: number
  /** Immutable digest of the exact candidate batch and scope binding. */
  readonly digest: string
  /** Exact candidates selected from server snapshots. */
  readonly candidates: readonly ProposalCandidate[]
  /** Opaque candidate tokens consumed by this proposal. */
  readonly candidateIds: readonly string[]
  /** Version of the proposal format. */
  readonly version: 1
  /** Current lifecycle state. */
  state: PersonalityProposalState
  /** User approval record, when approved. */
  approval?: PersonalityApprovalRecord
  /** Commit attempt receipt, when attempted. */
  receipt?: PersonalityProposalReceipt
  /** Settlement time for a decision or commit attempt. */
  decidedAt?: string
}

/** Model- and UI-facing proposal view. */
export interface PersonalityProposalView {
  /** Opaque proposal id. */
  readonly proposalId: string
  /** Current lifecycle state. */
  readonly state: PersonalityProposalState
  /** Immutable proposal digest. */
  readonly digest: string
  /** Proposal format version. */
  readonly version: 1
  /** UTC creation time. */
  readonly createdAt: string
  /** UTC expiry time. */
  readonly expiresAt: string
  /** Exact candidates bound to the proposal. */
  readonly candidates: readonly ProposalCandidate[]
  /** Server-issued candidate tokens. */
  readonly candidateIds: readonly string[]
  /** User approval record. */
  readonly approval?: PersonalityApprovalRecord
  /** Commit result, when attempted. */
  readonly receipt?: PersonalityProposalReceipt
  /** Where the user confirms or rejects the proposal. */
  readonly confirmWith: string
}

/** Stable failure codes for candidate and proposal operations. */
export type PersonalityProposalErrorCode =
  | 'PERSONALITY_CANDIDATE_INVALID'
  | 'PERSONALITY_CANDIDATE_EXPIRED'
  | 'PERSONALITY_CANDIDATE_USED'
  | 'PERSONALITY_PROPOSAL_INVALID'
  | 'PERSONALITY_PROPOSAL_SESSION_MISMATCH'
  | 'PERSONALITY_PROPOSAL_EXPIRED'
  | 'PERSONALITY_PROPOSAL_NOT_PENDING'
  | 'PERSONALITY_APPROVAL_REQUIRED'
  | 'PERSONALITY_APPROVAL_CONSUMED'
  | 'PERSONALITY_PROPOSAL_DIGEST_MISMATCH'
  | 'PERSONALITY_PROPOSAL_BATCH_CONFLICT'

/** Typed proposal failure. */
export class PersonalityProposalError extends /* plain-error: legacy */ Error {
  /**
   * @param message - actionable failure detail.
   * @param code - stable failure kind.
   */
  constructor(message: string, readonly code: PersonalityProposalErrorCode) {
    super(message)
    this.name = 'PersonalityProposalError'
  }
}

/** Options for deterministic tests. */
export interface PersonalityProposalStoreOptions {
  /** Clock returning epoch milliseconds; defaults to `Date.now`. */
  readonly now?: () => number
  /** Candidate token lifetime; defaults to {@link PERSONALITY_CANDIDATE_TTL_MS}. */
  readonly candidateTtlMs?: number
  /** Pending proposal lifetime; defaults to {@link PERSONALITY_PROPOSAL_TTL_MS}. */
  readonly proposalTtlMs?: number
}

/** One issued analysis result. */
export interface IssuedAnalysis {
  /** Candidates with server-issued opaque tokens. */
  readonly candidates: readonly PersonalityCandidate[]
  /** Identifier shared by the issued candidates. */
  readonly analysisId: string
  /** UTC expiry time of the issued tokens. */
  readonly expiresAt: string
}

/**
 * In-memory owner of issued candidate tokens, pending proposals, approval records, and receipts.
 * The store never writes the personality file; the commit path performs the guarded write.
 */
export class PersonalityProposalStore {
  private readonly candidates = new Map<string, CandidateRecord>()
  private readonly proposals = new Map<string, PersonalityProposal>()
  private readonly now: () => number
  private readonly candidateTtlMs: number
  private readonly proposalTtlMs: number

  /**
   * @param options - clock and lifetime overrides for tests.
   */
  constructor(options: PersonalityProposalStoreOptions = {}) {
    this.now = options.now ?? (() => Date.now())
    this.candidateTtlMs = options.candidateTtlMs ?? PERSONALITY_CANDIDATE_TTL_MS
    this.proposalTtlMs = options.proposalTtlMs ?? PERSONALITY_PROPOSAL_TTL_MS
  }

  /**
   * Store full candidate snapshots and return copies carrying opaque server tokens.
   * @param input - owner, session, analysis scope, caller cwd, and candidates from `analyzePersonality`.
   * @returns issued candidates whose `candidateId` is an opaque token, not a content hash.
   */
  issueAnalysis(input: {
    readonly userId: string
    readonly sessionId: string
    readonly scope: AnalysisScope
    readonly callerCwd?: string
    readonly candidates: readonly PersonalityCandidate[]
  }): IssuedAnalysis {
    this.prune()
    const now = this.now()
    const analysisId = `pa_${randomUUID()}`
    const expiresAt = now + this.candidateTtlMs
    const scopeKey = scopeKeyOf(input.scope)
    const candidates: PersonalityCandidate[] = []
    for (const candidate of input.candidates) {
      if ((candidate.kind as string) === 'identity') {
        throw new PersonalityProposalError('identity candidates are manual-only', 'PERSONALITY_CANDIDATE_INVALID')
      }
      const token = `pc_${randomUUID()}`
      const snapshot: CandidateSnapshot = {
        kind: candidate.kind,
        name: candidate.name,
        text: candidate.text,
        evidence: candidate.evidence.map(ref => ({ ...ref })),
        occurrences: candidate.occurrences,
        confidence: candidate.confidence,
      }
      this.candidates.set(token, {
        token,
        analysisId,
        userId: input.userId,
        sessionId: input.sessionId,
        scope: input.scope,
        scopeKey,
        callerSessionId: input.sessionId,
        ...input.callerCwd === undefined ? {} : { callerCwd: input.callerCwd },
        candidate: snapshot,
        issuedAt: now,
        expiresAt,
        state: 'active',
      })
      candidates.push({ ...snapshot, candidateId: token })
    }
    return { candidates, analysisId, expiresAt: new Date(expiresAt).toISOString() }
  }

  /**
   * Turn server-issued candidate tokens into one pending proposal. No personality file is written.
   * @param input - owner, owning session, and selected candidate tokens.
   * @returns the new pending proposal view.
   * @throws PersonalityProposalError for forged, expired, used, cross-session, duplicate, or identity candidates.
   */
  prepareCandidates(input: {
    readonly userId: string
    readonly sessionId: string
    readonly candidateIds: readonly string[]
  }): PersonalityProposalView {
    const ids = input.candidateIds
    if (ids.length < 1 || ids.length > 20) {
      throw new PersonalityProposalError('candidates must contain 1 to 20 server-issued candidate ids', 'PERSONALITY_CANDIDATE_INVALID')
    }
    if (new Set(ids).size !== ids.length) {
      throw new PersonalityProposalError('candidateIds contains a duplicate target', 'PERSONALITY_PROPOSAL_BATCH_CONFLICT')
    }
    const now = this.now()
    const selected: ProposalCandidate[] = []
    for (const id of ids) {
      if (typeof id !== 'string' || !id.startsWith('pc_')) {
        throw new PersonalityProposalError(`unknown candidate id ${JSON.stringify(id)}; re-run personality_analyze and use its candidateId`, 'PERSONALITY_CANDIDATE_INVALID')
      }
      const record = this.candidates.get(id)
      if (record === undefined) {
        throw new PersonalityProposalError(`unknown candidate id ${JSON.stringify(id)}; it was not issued by personality_analyze in this process`, 'PERSONALITY_CANDIDATE_INVALID')
      }
      if (record.state === 'expired' || now > record.expiresAt) {
        record.state = 'expired'
        throw new PersonalityProposalError(`candidate ${JSON.stringify(id)} expired; re-run personality_analyze`, 'PERSONALITY_CANDIDATE_EXPIRED')
      }
      if (record.state === 'consumed') {
        throw new PersonalityProposalError(`candidate ${JSON.stringify(id)} was already used by an earlier proposal`, 'PERSONALITY_CANDIDATE_USED')
      }
      if (record.userId !== input.userId || record.sessionId !== input.sessionId) {
        throw new PersonalityProposalError(`candidate ${JSON.stringify(id)} belongs to a different user or session`, 'PERSONALITY_PROPOSAL_SESSION_MISMATCH')
      }
      selected.push({
        ...record.candidate,
        candidateId: record.token,
        scope: record.scope,
        scopeKey: record.scopeKey,
        callerSessionId: record.callerSessionId,
        ...record.callerCwd === undefined ? {} : { callerCwd: record.callerCwd },
      })
    }
    const id = `pp_${randomUUID()}`
    const digest = digestOfProposal(input.userId, input.sessionId, ids, selected)
    const proposal: PersonalityProposal = {
      id,
      userId: input.userId,
      sessionId: input.sessionId,
      createdAt: now,
      expiresAt: now + this.proposalTtlMs,
      digest,
      candidates: selected,
      candidateIds: [...ids],
      version: 1,
      state: 'pending',
    }
    // Consume only after every candidate validated, so a rejected batch changes nothing.
    for (const id of ids) {
      const record = this.candidates.get(id)
      if (record !== undefined) record.state = 'consumed'
    }
    this.proposals.set(id, proposal)
    return this.view(proposal)
  }

  /**
   * List proposals owned by one user and session, newest first.
   * @param userId - local user identity.
   * @param sessionId - owning session id.
   * @returns proposal views after lazy expiry.
   */
  listForSession(userId: string, sessionId: string): readonly PersonalityProposalView[] {
    const now = this.now()
    return [...this.proposals.values()]
      .filter(proposal => proposal.userId === userId && proposal.sessionId === sessionId)
      .map((proposal) => { this.refresh(proposal, now); return this.view(proposal) })
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  /**
   * Read one proposal bound to its exact user and session.
   * @param userId - local user identity.
   * @param sessionId - owning session id.
   * @param proposalId - opaque proposal id.
   * @returns proposal view after lazy expiry.
   * @throws PersonalityProposalError for an unknown id or a different user/session.
   */
  getForSession(userId: string, sessionId: string, proposalId: string): PersonalityProposalView {
    const proposal = this.requireProposal(proposalId)
    if (proposal.userId !== userId || proposal.sessionId !== sessionId) {
      throw new PersonalityProposalError('proposal belongs to a different user or session', 'PERSONALITY_PROPOSAL_SESSION_MISMATCH')
    }
    this.refresh(proposal, this.now())
    return this.view(proposal)
  }

  /**
   * Record the user's approval for one pending proposal. Only user-controlled surfaces call this.
   * @param input - proposal id, channel, user identity, and the approving session.
   * @returns the approved proposal view.
   * @throws PersonalityProposalError when the proposal is unknown, mismatched, expired, already decided, or tampered.
   */
  approve(input: {
    readonly proposalId: string
    readonly channel: 'slash-command' | 'settings-ui'
    readonly userId: string
    readonly sessionId: string
  }): PersonalityProposalView {
    const proposal = this.requireProposal(input.proposalId)
    const now = this.now()
    this.refresh(proposal, now)
    if (proposal.userId !== input.userId || proposal.sessionId !== input.sessionId) {
      throw new PersonalityProposalError('approval must come from the proposal owner in the same session', 'PERSONALITY_PROPOSAL_SESSION_MISMATCH')
    }
    if (proposal.state === 'expired') {
      throw new PersonalityProposalError('the proposal expired; re-run personality_analyze and prepare a new proposal', 'PERSONALITY_PROPOSAL_EXPIRED')
    }
    if (proposal.state !== 'pending') {
      throw new PersonalityProposalError(`the proposal is ${proposal.state}, not pending; a decision or approval cannot be replayed`, 'PERSONALITY_PROPOSAL_NOT_PENDING')
    }
    this.assertDigest(proposal)
    proposal.state = 'approved'
    proposal.decidedAt = new Date(now).toISOString()
    proposal.approval = {
      channel: input.channel,
      userId: input.userId,
      sessionId: input.sessionId,
      proposalId: proposal.id,
      digest: proposal.digest,
      version: 1,
      approvedAt: new Date(now).toISOString(),
    }
    return this.view(proposal)
  }

  /**
   * Record a user rejection or cancellation for a pending or approved proposal.
   * @param input - proposal id, channel, user identity, session, and whether this is a cancel.
   * @returns the decided proposal view.
   * @throws PersonalityProposalError when the proposal cannot be decided.
   */
  reject(input: {
    readonly proposalId: string
    readonly channel: 'slash-command' | 'settings-ui'
    readonly userId: string
    readonly sessionId: string
    readonly cancel?: boolean
  }): PersonalityProposalView {
    void input.channel
    const proposal = this.requireProposal(input.proposalId)
    const now = this.now()
    this.refresh(proposal, now)
    if (proposal.userId !== input.userId || proposal.sessionId !== input.sessionId) {
      throw new PersonalityProposalError('only the proposal owner in the same session can reject it', 'PERSONALITY_PROPOSAL_SESSION_MISMATCH')
    }
    if (proposal.state !== 'pending' && proposal.state !== 'approved') {
      throw new PersonalityProposalError(`the proposal is ${proposal.state} and can no longer be cancelled`, 'PERSONALITY_PROPOSAL_NOT_PENDING')
    }
    proposal.state = input.cancel === true ? 'cancelled' : 'rejected'
    proposal.decidedAt = new Date(now).toISOString()
    return this.view(proposal)
  }

  /**
   * Start the single commit attempt for an approved proposal, consuming its approval.
   * @param input - proposal id, channel, user identity, and session performing the commit.
   * @returns the approved proposal whose payload must be committed.
   * @throws PersonalityProposalError when approval is missing, mismatched, expired, replayed, or the digest changed.
   */
  beginApply(input: {
    readonly proposalId: string
    readonly channel: 'slash-command' | 'settings-ui'
    readonly userId: string
    readonly sessionId: string
  }): PersonalityProposal {
    const proposal = this.requireProposal(input.proposalId)
    const now = this.now()
    this.refresh(proposal, now)
    if (proposal.userId !== input.userId || proposal.sessionId !== input.sessionId) {
      throw new PersonalityProposalError('the approval is bound to a different user or session', 'PERSONALITY_PROPOSAL_SESSION_MISMATCH')
    }
    if (proposal.state === 'expired') {
      throw new PersonalityProposalError('the approved proposal expired before it was applied', 'PERSONALITY_PROPOSAL_EXPIRED')
    }
    if (proposal.approval === undefined || proposal.state !== 'approved') {
      throw new PersonalityProposalError('the proposal has no usable user approval; ask the user to run /personality approve <id>', 'PERSONALITY_APPROVAL_REQUIRED')
    }
    const approval = proposal.approval
    const expectedDigest = digestOfProposal(proposal.userId, proposal.sessionId, proposal.candidateIds, proposal.candidates)
    if (approval.digest !== proposal.digest || proposal.digest !== expectedDigest) {
      throw new PersonalityProposalError('the approval digest does not match the current proposal', 'PERSONALITY_PROPOSAL_DIGEST_MISMATCH')
    }
    if (approval.proposalId !== proposal.id || (approval.version as number) !== proposal.version
      || approval.userId !== input.userId || approval.sessionId !== input.sessionId
      || approval.channel !== input.channel) {
      throw new PersonalityProposalError('the approval record does not cover this proposal version, user, session, and channel', 'PERSONALITY_PROPOSAL_DIGEST_MISMATCH')
    }
    // Consume before the first await so a replay or concurrent second commit refuses.
    proposal.state = 'applying'
    return proposal
  }

  /**
   * Record a committed batch and its receipt.
   * @param proposalId - proposal being applied.
   * @param receipt - successful batch receipt.
   * @returns the final proposal view.
   */
  markApplied(proposalId: string, receipt: PersonalityProposalReceipt): PersonalityProposalView {
    const proposal = this.requireProposal(proposalId)
    proposal.receipt = receipt
    proposal.state = 'applied'
    proposal.decidedAt = receipt.appliedAt
    return this.view(proposal)
  }

  /**
   * Record a failed commit attempt. The batch is all-or-nothing, so nothing was written.
   * @param proposalId - proposal whose attempt failed.
   * @param receipt - failed receipt naming the actual outcome.
   * @returns the final proposal view.
   */
  markFailed(proposalId: string, receipt: PersonalityProposalReceipt): PersonalityProposalView {
    const proposal = this.requireProposal(proposalId)
    proposal.receipt = receipt
    proposal.state = 'failed'
    proposal.decidedAt = receipt.appliedAt
    return this.view(proposal)
  }

  /**
   * Public view of one proposal.
   * @param proposal - stored proposal.
   * @returns a view with ISO times and the confirmation command hint.
   */
  view(proposal: PersonalityProposal): PersonalityProposalView {
    return {
      proposalId: proposal.id,
      state: proposal.state,
      digest: proposal.digest,
      version: proposal.version,
      createdAt: new Date(proposal.createdAt).toISOString(),
      expiresAt: new Date(proposal.expiresAt).toISOString(),
      candidates: proposal.candidates,
      candidateIds: proposal.candidateIds,
      ...proposal.approval === undefined ? {} : { approval: proposal.approval },
      ...proposal.receipt === undefined ? {} : { receipt: proposal.receipt },
      confirmWith: `/personality approve ${proposal.id}`,
    }
  }

  /**
   * Throwing lookup of a proposal.
   * @param proposalId - opaque proposal id.
   * @returns the stored proposal.
   */
  requireProposal(proposalId: string): PersonalityProposal {
    const proposal = this.proposals.get(proposalId)
    if (proposal === undefined) {
      throw new PersonalityProposalError(`unknown proposal ${JSON.stringify(proposalId)}; it was never issued in this process`, 'PERSONALITY_PROPOSAL_INVALID')
    }
    return proposal
  }

  /** Verify the stored payload still matches its digest. */
  private assertDigest(proposal: PersonalityProposal): void {
    const expected = digestOfProposal(proposal.userId, proposal.sessionId, proposal.candidateIds, proposal.candidates)
    if (expected !== proposal.digest) {
      throw new PersonalityProposalError('the proposal digest does not match its stored candidate snapshot', 'PERSONALITY_PROPOSAL_DIGEST_MISMATCH')
    }
  }

  /** Move a pending or approved proposal past its expiry to `expired`, never back. */
  private refresh(proposal: PersonalityProposal, now: number): void {
    const state = proposal.state
    if ((state === 'pending' || state === 'approved' || state === 'applying') && now > proposal.expiresAt) {
      proposal.state = 'expired'
      proposal.decidedAt = new Date(now).toISOString()
    }
  }

  /** Drop expired candidate records and finished proposals older than two lifetimes to bound memory. */
  private prune(): void {
    const now = this.now()
    for (const [token, record] of this.candidates) {
      if (record.state !== 'active' && now > record.expiresAt + this.candidateTtlMs) this.candidates.delete(token)
      else if (record.state === 'active' && now > record.expiresAt) record.state = 'expired'
    }
    for (const [id, proposal] of this.proposals) {
      const terminal = proposal.state === 'applied' || proposal.state === 'failed'
        || proposal.state === 'rejected' || proposal.state === 'cancelled' || proposal.state === 'expired'
      if (terminal && now > proposal.expiresAt + this.proposalTtlMs) this.proposals.delete(id)
    }
  }
}

/** Canonical identity of one analysis scope. */
function scopeKeyOf(scope: AnalysisScope): string {
  switch (scope.kind) {
    case 'current': return 'current'
    case 'session': return `session:${scope.sessionId}`
    case 'recent': return `recent:${String(scope.limit)}`
  }
}

/** Digest over the owner, session, candidate tokens, full candidate snapshots, and scope bindings. */
function digestOfProposal(
  userId: string,
  sessionId: string,
  candidateIds: readonly string[],
  candidates: readonly ProposalCandidate[],
): string {
  const payload = {
    version: 1,
    userId,
    sessionId,
    candidateIds,
    candidates: candidates.map(candidate => ({
      candidateId: candidate.candidateId,
      kind: candidate.kind,
      name: candidate.name,
      text: candidate.text,
      occurrences: candidate.occurrences,
      confidence: candidate.confidence,
      scopeKey: candidate.scopeKey,
      callerSessionId: candidate.callerSessionId,
      callerCwd: candidate.callerCwd ?? null,
      evidence: candidate.evidence.map(ref => ({
        sessionId: ref.sessionId,
        seq: ref.seq,
        quote: ref.quote,
        turn: ref.turn ?? null,
      })),
    })),
  }
  return createHash('sha256').update(canonicalJson(payload)).digest('hex')
}

/** Deterministic JSON for hashing objects with stable key order. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Readonly<Record<string, unknown>>
  const keys = Object.keys(record).filter(key => record[key] !== undefined).sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}
