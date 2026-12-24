/**
 * Shared record types for the refresh protocol.
 * @module @deepseek-ai/dsh-refresh-core/types
 */

import type { Session } from '@deepseek-ai/dsh-session'

/** Managed domain a refresh target belongs to. */
export type RefreshDomain = 'rule' | 'skill' | 'term' | 'global-memory'

/** Domain availability reported by a read-only scan. */
export type RefreshDomainStatus = 'available' | 'unavailable' | 'failed'

/** One domain's availability in a scan result. */
export interface RefreshDomainReport {
  /** Domain examined. */
  readonly domain: RefreshDomain
  /** Whether the domain is mounted, absent, or failed to read. */
  readonly status: RefreshDomainStatus
  /** Diagnostic for `unavailable` or `failed`; absent when available. */
  readonly reason?: string
}

/** Category the caller declares for the target knowledge. */
export type RefreshCategory = 'fact' | 'convention' | 'preference'

/** A caller-cited session event reference. */
export interface RefreshEvidenceRef {
  /** Session that owns the cited event. */
  readonly sessionId: string
  /** Event sequence number inside that session. */
  readonly seq: number
  /** Exact verbatim excerpt from the event's message content. */
  readonly excerpt: string
  /** Optional claimed event time (ISO-8601) checked against the record. */
  readonly time?: string
  /** Optional claimed event role checked against the record. */
  readonly role?: string
  /** Optional claimed source kind checked against the record. */
  readonly sourceKind?: string
}

/** Resolved session evidence returned in previews and audits. */
export interface ResolvedEvidence {
  /** Session that owns the event. */
  readonly sessionId: string
  /** Event sequence number. */
  readonly seq: number
  /** Exact record time in ISO-8601. */
  readonly time: string
  /** Recorded message role. */
  readonly role: string
  /** Recorded message source kind. */
  readonly sourceKind: string
  /** Exact verbatim excerpt found in the event content. */
  readonly excerpt: string
  /** Classification the validator assigned. */
  readonly kind: 'user-decision' | 'tool-observation'
  /** Owning tool name for a tool-observation evidence event. */
  readonly toolName?: string
}

/** One managed target returned by a scan or used for validation. */
export interface RefreshTargetDetail {
  /** Stable reference returned by scan. */
  readonly ref: string
  /** Managed domain. */
  readonly domain: RefreshDomain
  /** Store or document version observed for the target. */
  readonly version: string
  /** Exact content SHA-256 for the target (file bytes, term line, or entry text). */
  readonly sha256: string
  /** Effective time of the observed version, ISO-8601, or null when unknown. */
  readonly effectiveAt: string | null
  /** Short summary shown by scan. */
  readonly summary: string
  /** Exact text that leaves the active set. */
  readonly text: string
  /** Whole-document SHA-256 for term and global entry targets. */
  readonly documentSha256?: string
  /** Target kind used for policy checks. */
  readonly kind: 'rule' | 'skill' | 'term' | 'global-entry'
  /** Whether the target is a rule/skill or an intrinsic convention. */
  readonly protectedTarget: boolean
  /** Term key or global entry id. */
  readonly key?: string
  /** Global entry topic. */
  readonly topic?: string
  /** `.dsh`-relative path for workspace targets or store path for global targets. */
  readonly path?: string
  /** Exact term entry line without its newline. */
  readonly line?: string
  /** Global entry source session. */
  readonly sourceSessionId?: string
  /** Domain-specific archive content file text (rules/skills/terms document). */
  readonly archiveDocument?: string
}

/** Public scan target view (content text is omitted). */
export interface RefreshScanTarget {
  /** Stable reference passed back to propose. */
  readonly ref: string
  /** Managed domain. */
  readonly domain: RefreshDomain
  /** Store or document version. */
  readonly version: string
  /** Exact content SHA-256. */
  readonly sha256: string
  /** Effective time of the observed version, or null when unknown. */
  readonly effectiveAt: string | null
  /** Short summary. */
  readonly summary: string
  /** Target kind. */
  readonly kind: RefreshTargetDetail['kind']
  /** Term key or global entry id when present. */
  readonly key?: string
  /** Global entry topic when present. */
  readonly topic?: string
  /** Managed `.dsh`-relative path or global store path when present. */
  readonly path?: string
}

/** Result of one read-only scan. */
export interface RefreshScanValue {
  /** Action name. */
  readonly action: 'scan'
  /** Scope the scan addressed. */
  readonly scope: 'workspace' | 'global'
  /** Per-domain availability. */
  readonly domains: RefreshDomainReport[]
  /** Managed targets from every available domain. */
  readonly targets: RefreshScanTarget[]
}

/** One candidate preview returned by propose. */
export interface RefreshPreview {
  /** Stable target reference. */
  readonly targetRef: string
  /** Domain of the target. */
  readonly domain: RefreshDomain
  /** Observed version bound to the candidate. */
  readonly version: string
  /** Observed content digest bound to the candidate. */
  readonly sha256: string
  /** Effective time of the observed version. */
  readonly effectiveAt: string | null
  /** Declared category. */
  readonly category: RefreshCategory
  /** Exact text that leaves the active set. */
  readonly text: string
  /** Agent judgment reason, explicitly labelled. */
  readonly reason: string
  /** Literal label for the reason's author. */
  readonly reasonAuthor: 'agent judgment'
  /** Resolved evidence records. */
  readonly evidence: ResolvedEvidence[]
  /** Optional newer current knowledge reference. */
  readonly newKnowledge?: string
  /** Archive location template or concrete location. */
  readonly archivePath: string
  /** Statement that the original is preserved, not destroyed. */
  readonly retention: string
  /** Human restore tool and path. */
  readonly restore: string
}

/** Result of one propose call. */
export interface RefreshProposeValue {
  /** Action name. */
  readonly action: 'propose'
  /** Opaque server-issued single-use candidate id. */
  readonly candidateId: string
  /** ISO-8601 expiry instant. */
  readonly expiresAt: string
  /** Exact preview of what apply would retire. */
  readonly preview: RefreshPreview
}

/** Status of one selected candidate in an apply report. */
export type RefreshItemStatus = 'retired' | 'stale' | 'failed' | 'not_attempted'

/** Restore instruction and archived copy location for one retired item. */
export interface RefreshRestore {
  /** Restore tool name. */
  readonly tool: string
  /** Archive path holding the original content. */
  readonly path: string
  /** SHA-256 of the archived original content. */
  readonly sha256: string
  /** Short restore instruction. */
  readonly instruction: string
}

/** One candidate's apply result. */
export interface RefreshItemResult {
  /** Candidate id processed. */
  readonly candidateId: string
  /** Stable target reference. */
  readonly targetRef: string
  /** Final item status. */
  readonly status: RefreshItemStatus
  /** Whether the active target changed. */
  readonly activeChanged: boolean
  /** Archive location when the archive step happened. */
  readonly archivePath?: string
  /** Location of the still-active target when retirement failed/staled after archive. */
  readonly activePath?: string
  /** Restore details when an archive exists. */
  readonly restore?: RefreshRestore
  /** Last completed step, for interruption reporting. */
  readonly completedStep?: string
  /** Diagnostic for `failed` or `stale`. */
  readonly detail?: string
  /** Machine-readable failure code when present. */
  readonly code?: string
  /** Audit path for this item's result record, when written. */
  readonly auditPath?: string
}

/** Result counts of one apply call. */
export interface RefreshApplySummary {
  /** Items retired. */
  readonly retired: number
  /** Items stale. */
  readonly stale: number
  /** Items failed. */
  readonly failed: number
  /** Items not attempted. */
  readonly not_attempted: number
}

/** Result of one apply call. */
export interface RefreshApplyValue {
  /** Action name. */
  readonly action: 'apply'
  /** Unique run id for this apply. */
  readonly runId: string
  /** Per-candidate results in selection order. */
  readonly results: RefreshItemResult[]
  /** Counts by status. */
  readonly summary: RefreshApplySummary
  /** Immutable plan/audit location. */
  readonly auditPath: string
}

/** Outcome of an archive-and-verify step. */
export interface RefreshArchiveOutcome {
  /** Human-readable archive location. */
  readonly path: string
  /** SHA-256 of the archived original content. */
  readonly sha256: string
  /** Restore tool and path. */
  readonly restore: RefreshRestore
}

/** Outcome of a domain's conditional retire operation. */
export interface RefreshRetireOutcome {
  /** Whether the active target was removed. */
  readonly status: 'retired' | 'stale' | 'failed'
  /** Diagnostic when not retired. */
  readonly detail?: string
  /** Machine-readable failure code when present. */
  readonly code?: string
}

/** Domain adapter implemented by each owning package. */
export interface RefreshDomainAdapter {
  /** Scope this adapter serves. */
  readonly scope: 'workspace' | 'global'
  /** Read-only scan; never writes or creates directories. */
  scan(signal?: AbortSignal): Promise<{
    readonly domains: readonly RefreshDomainReport[]
    readonly targets: readonly RefreshTargetDetail[]
  }>
  /** Re-read one target by its stable reference; undefined means gone or not managed. */
  read(ref: string, signal?: AbortSignal): Promise<RefreshTargetDetail | undefined>
  /** Write and verify the immutable archive for one candidate; throw on failure. */
  archive(
    runId: string,
    candidateId: string,
    target: RefreshTargetDetail,
    candidate: CandidateSnapshot,
    signal?: AbortSignal,
  ): Promise<RefreshArchiveOutcome>
  /** Conditionally retire one verified target; never blindly retry. */
  retire(
    target: RefreshTargetDetail,
    expected: { readonly version: string; readonly sha256: string; readonly documentSha256?: string },
    signal?: AbortSignal,
  ): Promise<RefreshRetireOutcome>
  /** Whether this caller session may write at all; a read-only session is refused before apply writes. */
  isWritable(session: Session): boolean | Promise<boolean>
}

/** Immutable server-side candidate snapshot used for audit and revalidation. */
export interface CandidateSnapshot {
  /** Candidate id. */
  readonly candidateId: string
  /** Bound local user identity. */
  readonly userId: string
  /** Bound session id. */
  readonly sessionId: string
  /** Bound workspace id. */
  readonly workspaceId: string
  /** Bound target reference. */
  readonly targetRef: string
  /** Declared category. */
  readonly category: RefreshCategory
  /** Agent judgment reason. */
  readonly reason: string
  /** Resolved evidence from propose time. */
  readonly evidence: readonly ResolvedEvidence[]
  /** Raw evidence references for revalidation. */
  readonly evidenceRefs: readonly RefreshEvidenceRef[]
  /** Optional newer knowledge reference. */
  readonly newKnowledge?: string
  /** Target snapshot at propose time. */
  readonly target: RefreshTargetDetail
  /** Creation time in epoch milliseconds. */
  readonly createdAt: number
  /** Expiry time in epoch milliseconds. */
  readonly expiresAt: number
  /** Archive path shown in the preview. */
  readonly archivePath: string
}
