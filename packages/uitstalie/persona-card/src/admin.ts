/**
 * Host-owned persona card management: guarded listing, V2/V3 import preview, pending proposals,
 * user approval records, single-use guarded installation, guarded deletion, and provider reload.
 *
 * Proposals live only in memory. Nothing is written before a proposal is approved by a real user
 * surface and then installed; only bounded summaries, warnings, quarantine field names, and
 * digests are exposed to tools and UI. Quarantined prompt overrides are never rendered or logged.
 * @module @deepseek-ai/dsh-persona-card/admin
 */

import { createHash, randomUUID } from 'node:crypto'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { serializePersonaFile } from './serialize.ts'
import { importCharacterCard } from './import.ts'
import {
  PersonaCardFileError,
  assertSafePersonaCardId,
  digestOfText,
  personaCardIdFromName,
} from './files.ts'
import type {
  PersonaCardFileEntry,
  PersonaCardFileStore,
  PersonaCardInvalidEntry,
  PersonaCardListing,
} from './files.ts'
import type { PersonaCard } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Persona card management service provided by the mounted persona-card provider. */
    personaCardAdmin: PersonaCardAdmin
  }
}

/** The single local user identity recorded on proposals and approvals. */
export const PERSONA_CARD_USER_ID = 'owner'

/** Default lifetime of one pending or approved persona card proposal. */
export const PERSONA_CARD_PROPOSAL_TTL_MS = 15 * 60 * 1000

/** Stable failure codes for persona card administration. */
export type PersonaCardAdminErrorCode =
  | 'PERSONA_PROPOSAL_INVALID'
  | 'PERSONA_PROPOSAL_NOT_PENDING'
  | 'PERSONA_PROPOSAL_NOT_APPROVED'
  | 'PERSONA_PROPOSAL_APPROVAL_CONSUMED'
  | 'PERSONA_PROPOSAL_EXPIRED'
  | 'PERSONA_PROPOSAL_SESSION_MISMATCH'
  | 'PERSONA_PROPOSAL_DIGEST_MISMATCH'
  | 'PERSONA_CARD_IMPORT_INVALID'
  | 'PERSONA_CARD_INVALID_REQUEST'
  | 'PERSONA_CARD_EXISTS'

/** Typed persona card administration failure. */
export class PersonaCardAdminError extends HarnessError {
  /**
   * @param message - actionable failure detail.
   * @param code - stable failure kind.
   */
  constructor(message: string, override readonly code: PersonaCardAdminErrorCode) {
    super(message, code)
  }
}

/** One valid installed card summary exposed to UI and tools. */
export interface PersonaCardSummaryView {
  /** Card id. */
  readonly id: string
  /** Card display name. */
  readonly name: string
  /** Short description, when present. */
  readonly description?: string
  /** Opaque observed file version. */
  readonly version: string
  /** Observed SHA-256 file digest. */
  readonly digest: string
  /** `import` for imported cards, `manual` for hand-written cards. */
  readonly origin: 'manual' | 'import'
  /** Whether the live provider cache currently has this card loaded and usable. */
  readonly available: boolean
}

/** One invalid card file view. */
export interface PersonaCardInvalidView {
  /** Card id. */
  readonly id: string
  /** Absolute path. */
  readonly path: string
  /** Parse or read failure. */
  readonly error: string
}

/** Listing view for UI and tools. */
export interface PersonaCardListingView {
  /** Directory read. */
  readonly directory: string
  /** Valid installed cards. */
  readonly cards: readonly PersonaCardSummaryView[]
  /** Corrupt or unsafe entries reported explicitly. */
  readonly invalid: readonly PersonaCardInvalidView[]
  /** Warnings for skipped entries. */
  readonly warnings: readonly string[]
}

/** Structured result of one provider reload. */
export interface PersonaCardReloadReport {
  /** Whether the directory loaded successfully into the provider cache. */
  readonly ok: boolean
  /** Card ids now in the provider cache. */
  readonly cards: readonly string[]
  /** Loader warnings. */
  readonly warnings: readonly string[]
  /** Invalid entries observed during the reload. */
  readonly invalid: readonly PersonaCardInvalidEntry[]
  /** Reload failure when `ok` is false. */
  readonly error?: string
}

/** One import preview request. */
export interface PersonaCardImportRequest {
  /** Raw Character Card V2/V3 JSON text, pasted or read from a chosen file. */
  readonly json: string
  /** Optional desired card id; absent generates a safe id from the card name. */
  readonly cardId?: string
  /** For an existing cardId, replace that observed card instead of failing with a collision. */
  readonly replaceExisting?: boolean
}

/** One delete preview request. */
export interface PersonaCardDeleteRequest {
  /** Existing card id to delete after confirmation. */
  readonly cardId: string
}

/** Whether a proposal imports/replaces or deletes a card. */
export type PersonaCardProposalKind = 'import' | 'delete'

/** Proposal lifecycle state. */
export type PersonaCardProposalState =
  | 'pending'
  | 'approved'
  | 'applying'
  | 'rejected'
  | 'cancelled'
  | 'expired'
  | 'installed'
  | 'deleted'
  | 'failed'

/** Auditable user approval bound to one proposal digest and version. */
export interface PersonaCardApprovalRecord {
  /** User-controlled surface that approved the proposal. */
  readonly channel: 'settings-ui' | 'slash-command'
  /** Local user identity. */
  readonly userId: string
  /** Session recorded for the approval, or null for a settings-page proposal without a session. */
  readonly sessionId: string | null
  /** UTC approval time. */
  readonly approvedAt: string
  /** Approved proposal id. */
  readonly proposalId: string
  /** Immutable proposal digest the approval covers. */
  readonly digest: string
  /** Approval format version. */
  readonly version: 1
}

/** Actual outcome of one install/delete attempt. */
export interface PersonaCardInstallReceipt {
  /** `installed` or `deleted` only when the reload made the result available; otherwise the actual partial state. */
  readonly outcome: 'installed' | 'installed-not-reloaded' | 'deleted' | 'deleted-not-reloaded' | 'failed'
  /** True only for a completed installed/deleted outcome with a usable provider state. */
  readonly ok: boolean
  /** Whether the target file was written. */
  readonly fileWritten: boolean
  /** Whether the target file was deleted. */
  readonly fileDeleted: boolean
  /** Whether the card is available in the provider cache after the attempt. */
  readonly available: boolean
  /** Target card id. */
  readonly cardId: string
  /** Card file path when known. */
  readonly path?: string
  /** Observed new file version after a write. */
  readonly version?: string
  /** Written or observed file digest. */
  readonly digest?: string
  /** Failure detail. */
  readonly error?: string
  /** Stable failure code when known. */
  readonly code?: string
  /** Whether the provider reload succeeded. */
  readonly reloaded: boolean
  /** Reload failure detail. */
  readonly reloadError?: string
  /** True when the deleted card was the row default or selected by a session. */
  readonly currentCardRemoved?: boolean
  /** Sessions whose effective selection named the deleted card. */
  readonly selectedSessions?: readonly string[]
  /** Actual file state: written, deleted, unchanged, or unknown. */
  readonly fileState: 'written' | 'deleted' | 'unchanged' | 'unknown'
}

/** Model- and UI-facing proposal view with bounded content summary. */
export interface PersonaCardProposalView {
  /** Opaque proposal id. */
  readonly proposalId: string
  /** Import/replace or delete. */
  readonly kind: PersonaCardProposalKind
  /** Current lifecycle state. */
  readonly state: PersonaCardProposalState
  /** Which host surface created the proposal. */
  readonly origin: 'agent' | 'ui'
  /** Owning session for an agent proposal, or null for a settings-page proposal. */
  readonly sessionId: string | null
  /** UTC creation time. */
  readonly createdAt: string
  /** UTC expiry time. */
  readonly expiresAt: string
  /** Immutable SHA-256 digest of the exact proposal payload. */
  readonly digest: string
  /** Proposal format version. */
  readonly version: 1
  /** Target card id. */
  readonly cardId: string
  /** Card display name. */
  readonly cardName: string
  /** Importer or validation warnings that remain true after serialization. */
  readonly warnings: readonly string[]
  /** Quarantined field names; values are never included here. */
  readonly quarantined: readonly string[]
  /** SHA-256 of the exact normalized persona file that would be written or deleted. */
  readonly contentDigest: string
  /** Bounded description of what will be written or deleted, without quarantined values. */
  readonly contentSummary: string
  /** Target observation captured at preview time. */
  readonly target: {
    readonly exists: boolean
    readonly replace: boolean
    readonly expectedVersion?: string
    readonly expectedDigest?: string
  }
  /** User approval record, when approved. */
  readonly approval?: PersonaCardApprovalRecord
  /** Install/delete outcome receipt, when attempted. */
  readonly receipt?: PersonaCardInstallReceipt
  /** Slash command the user can type to approve this proposal, when it has an owning session. */
  readonly confirmWith: string
}

/** Result of a reload action. */
export interface PersonaCardReloadView {
  /** Whether the reload succeeded. */
  readonly ok: boolean
  /** Card ids now loaded. */
  readonly cards: readonly string[]
  /** Loader warnings. */
  readonly warnings: readonly string[]
  /** Invalid entries observed. */
  readonly invalid: readonly PersonaCardInvalidView[]
  /** Reload failure detail. */
  readonly error?: string
}

/** Options for {@link PersonaCardAdmin}. */
export interface PersonaCardAdminOptions {
  /** Guarded file store. */
  readonly files: PersonaCardFileStore
  /** Live injection budget. */
  readonly maxBytes: () => number
  /** Reload the provider cache and report its actual state. */
  readonly onReload: () => Promise<PersonaCardReloadReport>
  /** Evict one card from the provider cache immediately after a committed delete. */
  readonly onEvict: (id: string) => void
  /** Ids currently loaded by the provider. */
  readonly loadedIds: () => readonly string[]
  /** Whether a card id is the row default or selected by sessions. */
  readonly selectionUsage: (id: string) => { readonly activeByConfig: boolean; readonly selectedSessions: readonly string[] }
  /** Clock for deterministic tests. */
  readonly now?: () => number
  /** Proposal lifetime; defaults to {@link PERSONA_CARD_PROPOSAL_TTL_MS}. */
  readonly ttlMs?: number
}

/** Internal import payload. */
interface ImportPayload {
  readonly kind: 'import'
  readonly cardId: string
  readonly card: PersonaCard
  readonly warnings: readonly string[]
  readonly quarantined: readonly string[]
  readonly contentDigest: string
  readonly contentSummary: string
  readonly target: PersonaCardProposalView['target']
  readonly sourceDigest: string
}

/** Internal delete payload. */
interface DeletePayload {
  readonly kind: 'delete'
  readonly cardId: string
  readonly cardName: string
  readonly warnings: readonly string[]
  readonly quarantined: readonly string[]
  readonly contentDigest: string
  readonly contentSummary: string
  readonly target: PersonaCardProposalView['target']
  readonly sourceDigest: string
}

/** One stored proposal. */
interface ProposalRecord {
  readonly id: string
  readonly kind: PersonaCardProposalKind
  readonly origin: 'agent' | 'ui'
  readonly sessionId?: string
  readonly userId: string
  readonly createdAt: number
  readonly expiresAt: number
  readonly digest: string
  readonly version: 1
  readonly payload: ImportPayload | DeletePayload
  state: PersonaCardProposalState
  approval?: PersonaCardApprovalRecord
  receipt?: PersonaCardInstallReceipt
  decidedAt?: string
}

/**
 * Host service owning persona card proposals and guarded install/delete operations.
 */
export class PersonaCardAdmin {
  private readonly files: PersonaCardFileStore
  private readonly maxBytes: () => number
  private readonly onReload: () => Promise<PersonaCardReloadReport>
  private readonly onEvict: (id: string) => void
  private readonly loadedIds: () => readonly string[]
  private readonly selectionUsage: (id: string) => { readonly activeByConfig: boolean; readonly selectedSessions: readonly string[] }
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly proposals = new Map<string, ProposalRecord>()

  /**
   * @param options - file store, provider callbacks, and optional clock/lifetime.
   */
  constructor(options: PersonaCardAdminOptions) {
    this.files = options.files
    this.maxBytes = options.maxBytes
    this.onReload = options.onReload
    this.onEvict = options.onEvict
    this.loadedIds = options.loadedIds
    this.selectionUsage = options.selectionUsage
    this.now = options.now ?? (() => Date.now())
    this.ttlMs = options.ttlMs ?? PERSONA_CARD_PROPOSAL_TTL_MS
  }

  /**
   * List valid cards from disk, annotating whether the live provider cache has each loaded.
   * @returns the listing with invalid and symlinked entries reported.
   */
  async listCards(): Promise<PersonaCardListingView> {
    const listing = await this.files.list()
    return this.listingView(listing)
  }

  /**
   * Reload the provider cache and report the actual files and availability.
   * @returns the reload report mapped to the wire view.
   */
  async reload(): Promise<PersonaCardReloadView> {
    const report = await this.safeReload()
    return {
      ok: report.ok,
      cards: [...report.cards],
      warnings: [...report.warnings],
      invalid: report.invalid.map(entry => ({ id: entry.id, path: entry.path, error: entry.error })),
      ...report.error === undefined ? {} : { error: report.error },
    }
  }

  /**
   * Validate and preview a Character Card V2/V3 import. No files are written.
   * @param request - raw JSON text, optional desired card id, and replace flag.
   * @param actor - creating agent session; absent for the settings UI.
   * @returns the pending proposal view with warnings, quarantine names, summary, and digest.
   */
  async previewImport(
    request: PersonaCardImportRequest,
    actor?: { readonly sessionId?: string },
  ): Promise<PersonaCardProposalView> {
    if (typeof request.json !== 'string' || request.json.trim() === '') {
      throw new PersonaCardAdminError('paste or read a Character Card V2/V3 JSON document first', 'PERSONA_CARD_INVALID_REQUEST')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(request.json)
    } catch (error: unknown) {
      throw new PersonaCardAdminError(`the input is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, 'PERSONA_CARD_IMPORT_INVALID')
    }
    const imported = importCharacterCard(parsed, { maxBytes: this.maxBytes() })
    if (!imported.ok) {
      throw new PersonaCardAdminError(imported.error.message, 'PERSONA_CARD_IMPORT_INVALID')
    }
    const card = imported.value.card
    const warnings = [...imported.value.warnings]
    const quarantined = [...imported.value.quarantined]
    const reserved = await this.files.reservedIds()
    let cardId: string
    let target: PersonaCardProposalView['target'] = { exists: false, replace: false }
    if (request.cardId !== undefined) {
      cardId = assertSafePersonaCardId(request.cardId)
      if (reserved.has(cardId)) {
        if (request.replaceExisting !== true) {
          throw new PersonaCardAdminError(`persona card ${JSON.stringify(cardId)} already exists; choose another id or explicitly replace the observed card`, 'PERSONA_CARD_EXISTS')
        }
        const existing = await this.files.read(cardId)
        target = {
          exists: true,
          replace: true,
          expectedVersion: existing.version,
          expectedDigest: existing.digest,
        }
      }
    } else {
      const base = personaCardIdFromName(card.name)
      cardId = base
      let suffix = 2
      while (reserved.has(cardId)) {
        const tail = `-${String(suffix)}`
        cardId = `${base.slice(0, Math.max(1, 48 - tail.length))}${tail}`
        suffix += 1
      }
      assertSafePersonaCardId(cardId)
    }
    let text: string
    try {
      text = serializePersonaFile(card, { maxBytes: this.maxBytes() })
    } catch (error: unknown) {
      throw new PersonaCardAdminError(error instanceof Error ? error.message : String(error), 'PERSONA_CARD_IMPORT_INVALID')
    }
    const contentDigest = digestOfText(text)
    const contentSummary = this.importSummary(card, cardId, text, target, warnings, quarantined)
    const payload: ImportPayload = {
      kind: 'import',
      cardId,
      card,
      warnings,
      quarantined,
      contentDigest,
      contentSummary,
      target,
      sourceDigest: digestOfText(request.json),
    }
    return this.createProposal('import', payload, actor?.sessionId, card.name)
  }

  /**
   * Preview deleting one existing valid card. No files are changed.
   * @param request - card id to delete.
   * @param actor - creating agent session; absent for the settings UI.
   * @returns the pending delete proposal with observed version and digest.
   */
  async previewDelete(
    request: PersonaCardDeleteRequest,
    actor?: { readonly sessionId?: string },
  ): Promise<PersonaCardProposalView> {
    const cardId = assertSafePersonaCardId(request.cardId)
    const existing = await this.files.read(cardId)
    const target: PersonaCardProposalView['target'] = {
      exists: true,
      replace: false,
      expectedVersion: existing.version,
      expectedDigest: existing.digest,
    }
    const contentSummary = [
      `Delete persona card "${cardId}" (${JSON.stringify(existing.card.name)}) at ${existing.path}.`,
      `Observed version ${existing.version}; observed SHA-256 ${existing.digest}; observed size ${String(existing.size)} bytes.`,
      'Deletion is refused if the observed version or digest changes, or if the file becomes corrupt.',
      'The provider cache will drop this card immediately; a session using it will render no persona until another card is chosen.',
    ].join('\n')
    const payload: DeletePayload = {
      kind: 'delete',
      cardId,
      cardName: existing.card.name,
      warnings: [],
      quarantined: Object.keys(existing.card.metadata?.quarantined ?? {}),
      contentDigest: existing.digest,
      contentSummary,
      target,
      sourceDigest: existing.digest,
    }
    return this.createProposal('delete', payload, actor?.sessionId, existing.card.name)
  }

  /**
   * List proposals newest first. No payload is exposed beyond the bounded summary and names.
   * @param filter - optional owning session filter; UI callers omit it.
   * @returns proposal views after lazy expiry.
   */
  listProposals(filter?: { readonly sessionId?: string }): readonly PersonaCardProposalView[] {
    const now = this.now()
    return [...this.proposals.values()]
      .filter(proposal => filter?.sessionId === undefined
        || proposal.sessionId === filter.sessionId
        || proposal.sessionId === undefined)
      .map((proposal) => { this.refresh(proposal, now); return this.view(proposal) })
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  /**
   * Read one proposal; a session-bound actor may only read its own or an unowned UI proposal.
   * @param proposalId - proposal id.
   * @param actor - optional owning session.
   * @returns proposal view after lazy expiry.
   */
  getProposal(proposalId: string, actor?: { readonly sessionId?: string }): PersonaCardProposalView {
    const proposal = this.requireProposal(proposalId)
    if (actor?.sessionId !== undefined && proposal.sessionId !== undefined && proposal.sessionId !== actor.sessionId) {
      throw new PersonaCardAdminError('this proposal belongs to a different session', 'PERSONA_PROPOSAL_SESSION_MISMATCH')
    }
    this.refresh(proposal, this.now())
    return this.view(proposal)
  }

  /**
   * Record a real user approval. Only UI or the user's slash command call this.
   * @param proposalId - pending proposal id.
   * @param input - approval channel and, for a slash command, the invoking session.
   * @returns approved proposal view.
   */
  approve(proposalId: string, input: { readonly channel: 'settings-ui' | 'slash-command'; readonly sessionId?: string }): PersonaCardProposalView {
    const proposal = this.requireProposal(proposalId)
    const now = this.now()
    this.refresh(proposal, now)
    this.assertChannelSession(proposal, input)
    if (proposal.state === 'expired') {
      throw new PersonaCardAdminError('the proposal expired; preview the card again', 'PERSONA_PROPOSAL_EXPIRED')
    }
    if (proposal.state !== 'pending') {
      throw new PersonaCardAdminError(`the proposal is ${proposal.state}, not pending; approval cannot be replayed`, 'PERSONA_PROPOSAL_NOT_PENDING')
    }
    this.assertDigest(proposal)
    proposal.state = 'approved'
    proposal.decidedAt = new Date(now).toISOString()
    proposal.approval = {
      channel: input.channel,
      userId: PERSONA_CARD_USER_ID,
      sessionId: proposal.sessionId ?? null,
      approvedAt: new Date(now).toISOString(),
      proposalId: proposal.id,
      digest: proposal.digest,
      version: 1,
    }
    return this.view(proposal)
  }

  /**
   * Record a user rejection or cancellation without writing files.
   * @param proposalId - proposal id.
   * @param input - channel, optional session, and whether this is a cancel.
   * @returns decided proposal view.
   */
  reject(proposalId: string, input: { readonly channel: 'settings-ui' | 'slash-command'; readonly sessionId?: string; readonly cancel?: boolean }): PersonaCardProposalView {
    const proposal = this.requireProposal(proposalId)
    const now = this.now()
    this.refresh(proposal, now)
    this.assertChannelSession(proposal, input)
    if (proposal.state !== 'pending' && proposal.state !== 'approved') {
      throw new PersonaCardAdminError(`the proposal is ${proposal.state} and can no longer be cancelled`, 'PERSONA_PROPOSAL_NOT_PENDING')
    }
    proposal.state = input.cancel === true ? 'cancelled' : 'rejected'
    proposal.decidedAt = new Date(now).toISOString()
    return this.view(proposal)
  }

  /**
   * Install an approved import or execute an approved delete exactly once. The approval is
   * consumed before the first await; a replay, changed digest, wrong session, or expired proposal
   * is refused. A write or reload failure reports the actual file state and availability.
   * @param proposalId - approved proposal id.
   * @param actor - optional agent session performing the install after user approval.
   * @returns final proposal view with its receipt.
   */
  async install(proposalId: string, actor?: { readonly sessionId?: string }): Promise<PersonaCardProposalView> {
    const proposal = this.requireProposal(proposalId)
    const now = this.now()
    this.refresh(proposal, now)
    if (proposal.state === 'expired') {
      throw new PersonaCardAdminError('the approved proposal expired before it was installed', 'PERSONA_PROPOSAL_EXPIRED')
    }
    if (actor?.sessionId !== undefined && proposal.sessionId !== undefined && proposal.sessionId !== actor.sessionId) {
      throw new PersonaCardAdminError('the approval is bound to a different session', 'PERSONA_PROPOSAL_SESSION_MISMATCH')
    }
    if (proposal.state === 'installed' || proposal.state === 'deleted' || proposal.state === 'failed' || proposal.state === 'applying') {
      throw new PersonaCardAdminError('this approval was already consumed; preview and approve a new proposal', 'PERSONA_PROPOSAL_APPROVAL_CONSUMED')
    }
    if (proposal.state !== 'approved' || proposal.approval === undefined) {
      throw new PersonaCardAdminError('the proposal has no user approval; only the user can approve it from the settings page or /persona approve <id>', 'PERSONA_PROPOSAL_NOT_APPROVED')
    }
    const approval = proposal.approval
    const expectedDigest = digestOfProposal(proposal)
    if (approval.proposalId !== proposal.id || (approval.version as number) !== 1
      || approval.digest !== proposal.digest || proposal.digest !== expectedDigest
      || approval.userId !== PERSONA_CARD_USER_ID
      || approval.sessionId !== (proposal.sessionId ?? null)) {
      throw new PersonaCardAdminError('the approval does not cover this exact proposal digest, version, user, and session', 'PERSONA_PROPOSAL_DIGEST_MISMATCH')
    }
    // Consume the approval before any await so a replay or concurrent install cannot run twice.
    proposal.state = 'applying'
    try {
      if (proposal.payload.kind === 'import') {
        return await this.installImport(proposal, proposal.payload, approval)
      }
      return await this.installDelete(proposal, proposal.payload, approval)
    } catch (error: unknown) {
      const code = codeOf(error)
      const receipt: PersonaCardInstallReceipt = {
        outcome: 'failed',
        ok: false,
        fileWritten: false,
        fileDeleted: false,
        available: false,
        cardId: proposal.payload.cardId,
        error: messageOf(error),
        ...code === undefined ? {} : { code },
        reloaded: false,
        fileState: failureFileState(error),
      }
      proposal.receipt = receipt
      proposal.state = 'failed'
      proposal.decidedAt = new Date(this.now()).toISOString()
      return this.view(proposal)
    }
  }

  /** Execute one approved import through guarded file save + reload. */
  private async installImport(
    proposal: ProposalRecord,
    payload: ImportPayload,
    approval: PersonaCardApprovalRecord,
  ): Promise<PersonaCardProposalView> {
    const text = serializePersonaFile(payload.card, { maxBytes: this.maxBytes() })
    if (digestOfText(text) !== payload.contentDigest) {
      throw new PersonaCardAdminError('the serialized content differs from the approved preview digest', 'PERSONA_PROPOSAL_DIGEST_MISMATCH')
    }
    const written = payload.target.exists
      ? await this.files.save(payload.card, {
        id: payload.cardId,
        expectedVersion: payload.target.expectedVersion ?? '',
        ...payload.target.expectedDigest === undefined ? {} : { expectedDigest: payload.target.expectedDigest },
      })
      : await this.files.save(payload.card, { id: payload.cardId })
    const report = await this.safeReload()
    const available = report.ok && report.cards.includes(payload.cardId)
    const receipt: PersonaCardInstallReceipt = {
      outcome: available ? 'installed' : 'installed-not-reloaded',
      ok: available,
      fileWritten: true,
      fileDeleted: false,
      available,
      cardId: payload.cardId,
      path: written.path,
      version: written.version,
      digest: written.digest,
      reloaded: report.ok,
      ...report.error === undefined ? {} : { reloadError: report.error },
      ...available ? {} : { error: report.error === undefined ? `the provider did not load ${JSON.stringify(payload.cardId)} after writing it` : `file written but provider reload failed: ${report.error}` },
      fileState: 'written',
    }
    proposal.receipt = receipt
    proposal.state = 'installed'
    proposal.decidedAt = new Date(this.now()).toISOString()
    void approval
    return this.view(proposal)
  }

  /** Execute one approved delete through guarded removal + immediate cache eviction + reload. */
  private async installDelete(
    proposal: ProposalRecord,
    payload: DeletePayload,
    approval: PersonaCardApprovalRecord,
  ): Promise<PersonaCardProposalView> {
    const deleted = await this.files.remove(payload.cardId, {
      expectedVersion: payload.target.expectedVersion ?? '',
      expectedDigest: payload.target.expectedDigest ?? '',
    })
    const usage = this.selectionUsage(payload.cardId)
    this.onEvict(payload.cardId)
    const report = await this.safeReload()
    const stillListed = report.ok && report.cards.includes(payload.cardId)
    const reloaded = report.ok && !stillListed
    const receipt: PersonaCardInstallReceipt = {
      outcome: reloaded ? 'deleted' : 'deleted-not-reloaded',
      ok: reloaded,
      fileWritten: false,
      fileDeleted: true,
      available: false,
      cardId: payload.cardId,
      path: deleted.path,
      digest: payload.contentDigest,
      reloaded,
      currentCardRemoved: usage.activeByConfig || usage.selectedSessions.length > 0,
      selectedSessions: [...usage.selectedSessions],
      ...reloaded ? {} : { reloadError: report.error ?? (stillListed ? 'provider cache still lists the deleted card' : 'provider reload failed') },
      ...reloaded ? {} : { error: report.error === undefined ? 'file deleted, but the provider cache did not confirm the reload; the card was evicted from the cache' : `file deleted, but provider reload failed: ${report.error}` },
      fileState: 'deleted',
    }
    proposal.receipt = receipt
    proposal.state = 'deleted'
    proposal.decidedAt = new Date(this.now()).toISOString()
    void approval
    return this.view(proposal)
  }

  /** Call the provider reload without letting a throw hide the write outcome. */
  private async safeReload(): Promise<PersonaCardReloadReport> {
    try {
      return await this.onReload()
    } catch (error: unknown) {
      return { ok: false, cards: [...this.loadedIds()], warnings: [], invalid: [], error: messageOf(error) }
    }
  }

  /** Build one stored proposal and its view. */
  private createProposal(
    kind: PersonaCardProposalKind,
    payload: ImportPayload | DeletePayload,
    sessionId: string | undefined,
    cardName: string,
  ): PersonaCardProposalView {
    const now = this.now()
    const record: ProposalRecord = {
      id: `pcard_${randomUUID()}`,
      kind,
      origin: sessionId === undefined ? 'ui' : 'agent',
      ...sessionId === undefined ? {} : { sessionId },
      userId: PERSONA_CARD_USER_ID,
      createdAt: now,
      expiresAt: now + this.ttlMs,
      digest: '',
      version: 1,
      payload,
      state: 'pending',
    }
    const digest = digestOfProposal({ ...record, digest: '', payload })
    const stored: ProposalRecord = { ...record, digest }
    this.proposals.set(stored.id, stored)
    void cardName
    return this.view(stored)
  }

  /** Lazy expiry for pending/approved/applying proposals. */
  private refresh(proposal: ProposalRecord, now: number): void {
    if ((proposal.state === 'pending' || proposal.state === 'approved' || proposal.state === 'applying') && now > proposal.expiresAt) {
      proposal.state = 'expired'
      proposal.decidedAt = new Date(now).toISOString()
    }
  }

  /** Require a stored proposal id. */
  private requireProposal(proposalId: string): ProposalRecord {
    const proposal = this.proposals.get(proposalId)
    if (proposal === undefined) {
      throw new PersonaCardAdminError(`unknown proposal ${JSON.stringify(proposalId)}; it was never issued in this process`, 'PERSONA_PROPOSAL_INVALID')
    }
    return proposal
  }

  /** Reject an approval channel that does not own the proposal's session. */
  private assertChannelSession(proposal: ProposalRecord, input: { readonly channel: 'settings-ui' | 'slash-command'; readonly sessionId?: string }): void {
    if (input.channel === 'slash-command') {
      if (proposal.sessionId === undefined) {
        throw new PersonaCardAdminError('this proposal was created in the settings page; confirm it there with the UI buttons', 'PERSONA_PROPOSAL_SESSION_MISMATCH')
      }
      if (input.sessionId !== proposal.sessionId) {
        throw new PersonaCardAdminError('only the user command in the proposal owning session can approve it', 'PERSONA_PROPOSAL_SESSION_MISMATCH')
      }
    }
  }

  /** Verify the stored payload digest still matches. */
  private assertDigest(proposal: ProposalRecord): void {
    if (digestOfProposal(proposal) !== proposal.digest) {
      throw new PersonaCardAdminError('the proposal digest does not match its stored payload', 'PERSONA_PROPOSAL_DIGEST_MISMATCH')
    }
  }

  /** Map one proposal record to its bounded view. */
  private view(proposal: ProposalRecord): PersonaCardProposalView {
    const payload = proposal.payload
    return {
      proposalId: proposal.id,
      kind: proposal.kind,
      state: proposal.state,
      origin: proposal.origin,
      sessionId: proposal.sessionId ?? null,
      createdAt: new Date(proposal.createdAt).toISOString(),
      expiresAt: new Date(proposal.expiresAt).toISOString(),
      digest: proposal.digest,
      version: proposal.version,
      cardId: payload.cardId,
      cardName: proposal.kind === 'import' ? (payload as ImportPayload).card.name : (payload as DeletePayload).cardName,
      warnings: [...payload.warnings],
      quarantined: [...payload.quarantined],
      contentDigest: payload.contentDigest,
      contentSummary: payload.contentSummary,
      target: { ...payload.target },
      ...proposal.approval === undefined ? {} : { approval: proposal.approval },
      ...proposal.receipt === undefined ? {} : { receipt: proposal.receipt },
      confirmWith: proposal.sessionId === undefined ? 'Use the settings page Confirm button.' : `/persona approve ${proposal.id}`,
    }
  }

  /** Map a guarded listing to the wire view. */
  private listingView(listing: PersonaCardListing): PersonaCardListingView {
    const loaded = new Set(this.loadedIds())
    return {
      directory: listing.directory,
      cards: listing.cards.map(entry => this.summaryOf(entry, loaded.has(entry.id))),
      invalid: listing.invalid.map(entry => ({ id: entry.id, path: entry.path, error: entry.error })),
      warnings: [...listing.warnings],
    }
  }

  /** Map one valid file entry to a summary view. */
  private summaryOf(entry: PersonaCardFileEntry, available: boolean): PersonaCardSummaryView {
    return {
      id: entry.id,
      name: entry.card.name,
      ...entry.card.description === undefined ? {} : { description: entry.card.description.slice(0, 200) },
      version: entry.version,
      digest: entry.digest,
      origin: entry.card.metadata?.source === 'import' ? 'import' : 'manual',
      available,
    }
  }

  /** Build the bounded content summary shown before confirmation. */
  private importSummary(
    card: PersonaCard,
    cardId: string,
    text: string,
    target: PersonaCardProposalView['target'],
    warnings: readonly string[],
    quarantined: readonly string[],
  ): string {
    const quarantineNames = Object.keys(card.metadata?.quarantined ?? {})
    const lines = [
      `${target.exists ? 'Replace' : 'Create'} persona card "${cardId}" from Character Card ${card.metadata?.original_spec ?? 'unknown'}.`,
      target.exists
        ? `Target exists: replace only if observed version ${target.expectedVersion ?? '?'} and digest ${target.expectedDigest ?? '?'} still match.`
        : 'Target is new: the write uses create-if-absent and never overwrites an existing card.',
      `Serialized persona file: ${String(Buffer.byteLength(text, 'utf8'))} bytes; SHA-256 ${digestOfText(text)}.`,
      `Active card fields: name=${JSON.stringify(card.name)} (${String(Array.from(card.name).length)} chars)`
        + (card.description === undefined ? '' : `; description=${String(Array.from(card.description).length)} chars`)
        + (card.personality === undefined ? '' : `; personality=${String(Array.from(card.personality).length)} chars`)
        + (card.scenario === undefined ? '' : `; scenario=${String(Array.from(card.scenario).length)} chars`)
        + (card.examples === undefined ? '' : `; examples=${String(Array.from(card.examples).length)} chars`)
        + (card.greetings === undefined ? '' : `; greetings=${String(card.greetings.length)}`),
      card.metadata?.source === 'import'
        ? `Metadata: source=import, original_spec=${card.metadata.original_spec ?? 'unknown'}`
          + `, character_book=${card.metadata.character_book === undefined ? 'absent' : 'preserved (inert)'}`
          + `, extensions=${card.metadata.extensions === undefined ? 'absent' : 'preserved (inert)'}`
          + `, assets=${card.metadata.assets === undefined ? 'absent' : 'preserved (inert)'}`
          + `, tags=${card.metadata.tags === undefined ? 'absent' : `${String(card.metadata.tags.length)} preserved`}`
          + `, import_extra=${card.metadata.import_extra === undefined ? 'absent' : `${String(Object.keys(card.metadata.import_extra).length)} preserved keys`}.`
        : 'Metadata: hand-written card.',
      quarantineNames.length === 0
        ? 'Quarantined fields: none.'
        : `Quarantined fields (metadata only; never rendered or promoted): ${quarantineNames.join(', ')}.`,
      'Rendered persona text is built only from the active fields above; quarantined values stay out of system and developer instructions.',
    ]
    if (warnings.length > 0) {
      lines.push('Warnings:')
      for (const warning of warnings) lines.push(`- ${warning}`)
    }
    if (quarantined.length > 0) lines.push('Quarantine list verified by the importer: ' + quarantined.join(', '))
    return lines.join('\n')
  }
}

/** Deterministic digest of one proposal's routed fields and payload. */
function digestOfProposal(proposal: ProposalRecord): string {
  return createHash('sha256').update(canonicalJson({
    version: proposal.version,
    id: proposal.id,
    kind: proposal.kind,
    origin: proposal.origin,
    sessionId: proposal.sessionId ?? null,
    userId: proposal.userId,
    createdAt: proposal.createdAt,
    expiresAt: proposal.expiresAt,
    payload: proposal.payload,
  })).digest('hex')
}

/** Deterministic JSON with sorted object keys. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Readonly<Record<string, unknown>>
  const keys = Object.keys(record).filter(key => record[key] !== undefined).sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

/** Extract a stable error code from a known failure. */
function codeOf(error: unknown): string | undefined {
  if (error instanceof PersonaCardAdminError || error instanceof PersonaCardFileError) return error.code
  if (error instanceof HarnessError) return error.code
  return undefined
}

/** Whether a failed write/delete certainly left the file unchanged. */
function failureFileState(error: unknown): PersonaCardInstallReceipt['fileState'] {
  const code = codeOf(error)
  if (code === 'PERSONA_CARD_STALE' || code === 'PERSONA_CARD_EXISTS' || code === 'PERSONA_CARD_CORRUPT'
    || code === 'PERSONA_CARD_UNSAFE_PATH' || code === 'PERSONA_CARD_INVALID'
    || code === 'PERSONA_PROPOSAL_DIGEST_MISMATCH') return 'unchanged'
  return 'unknown'
}

/** One-line failure message. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
