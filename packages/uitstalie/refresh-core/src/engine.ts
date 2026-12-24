/**
 * Shared refresh protocol engine.
 *
 * The engine owns read-only scan projection, the in-memory candidate map bound
 * to local user/session/workspace/target, evidence verification, immutable audit
 * and archive ordering, and one-time candidate consumption. Each owning domain
 * supplies only its target listing, reading, archiving, conditional retirement,
 * and writability facts through {@link RefreshDomainAdapter}.
 * @module @deepseek-ai/dsh-refresh-core/engine
 */

import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { localRefreshUser } from './context.ts'
import { resolveEvidence } from './evidence.ts'
import { RefreshError, errorCodeOf, errorMessageOf } from './errors.ts'
import type { RefreshArchiveOutcome, RefreshDomainAdapter, RefreshRetireOutcome } from './types.ts'
import {
  createRefreshFile,
  createVerifiedRefreshFile,
  renderJson,
} from './file-store.ts'
import type {
  CandidateSnapshot,
  RefreshApplySummary,
  RefreshApplyValue,
  RefreshCategory,
  RefreshEvidenceRef,
  RefreshItemResult,
  RefreshPreview,
  RefreshProposeValue,
  RefreshScanTarget,
  RefreshScanValue,
  RefreshTargetDetail,
  ResolvedEvidence,
} from './types.ts'
import type { ResolvedWorkspace } from './context.ts'

/** Default candidate lifetime: ten minutes. */
export const DEFAULT_REFRESH_CANDIDATE_TTL_MS = 10 * 60 * 1000

/** Engine construction options. */
export interface RefreshEngineOptions {
  /** Candidate lifetime in milliseconds; must be a positive safe integer. */
  readonly candidateTtlMs?: number
  /** Local user identity seam; defaults to the OS user/harness home. */
  readonly localUser?: () => string | undefined
  /** Clock seam; defaults to `Date.now`. */
  readonly now?: () => number
}

/** Input accepted by propose. */
export interface RefreshProposeInput {
  /** Stable target reference returned by scan. */
  readonly target: string
  /** Agent judgment reason, labelled in previews and audits. */
  readonly reason: string
  /** Declared category of the target knowledge. */
  readonly category: RefreshCategory
  /** Host session events supporting retirement. */
  readonly evidence: RefreshEvidenceRef[]
  /** Optional reference to newer current knowledge. */
  readonly newKnowledge?: string
}

/** Shared refresh engine bound to one domain adapter. */
export class RefreshEngine {
  private readonly candidates = new Map<string, CandidateSnapshot>()
  private readonly used = new Set<string>()
  private readonly candidateTtlMs: number
  private readonly localUser: () => string | undefined
  private readonly now: () => number

  /**
   * @param ctx - plugin context carrying optional `sessionQuery` and `dshStore`.
   * @param adapterFor - builds the owning domain adapter for one caller session and workspace.
   * @param options - TTL and identity/clock seams.
   */
  constructor(
    private readonly ctx: Context,
    private readonly adapterFor: (session: Session, workspace: ResolvedWorkspace) => RefreshDomainAdapter,
    options: RefreshEngineOptions = {},
  ) {
    const ttl = options.candidateTtlMs ?? DEFAULT_REFRESH_CANDIDATE_TTL_MS
    if (!Number.isSafeInteger(ttl) || ttl <= 0) {
      throw new RefreshError('refresh candidateTtlMs must be a positive safe integer', 'REFRESH_INVALID_ARGUMENT')
    }
    this.candidateTtlMs = ttl
    this.localUser = options.localUser ?? localRefreshUser
    this.now = options.now ?? Date.now
  }

  /** Drop every live candidate, e.g. on plugin unload. */
  dispose(): void {
    this.candidates.clear()
    this.used.clear()
  }

  /**
   * Read-only scan across the adapter's domains; never writes or creates directories.
   * @param session - calling session.
   * @param workspace - caller's resolved workspace.
   * @param signal - cancellation for the reads.
   * @returns per-domain availability and public target views.
   */
  async scan(session: Session, workspace: ResolvedWorkspace, signal?: AbortSignal): Promise<RefreshScanValue> {
    const adapter = this.adapterFor(session, workspace)
    const scanned = await adapter.scan(signal)
    const targets: RefreshScanTarget[] = scanned.targets.map(target => ({
      ref: target.ref,
      domain: target.domain,
      version: target.version,
      sha256: target.sha256,
      effectiveAt: target.effectiveAt,
      summary: target.summary,
      kind: target.kind,
      ...target.key === undefined ? {} : { key: target.key },
      ...target.topic === undefined ? {} : { topic: target.topic },
      ...target.path === undefined ? {} : { path: target.path },
    }))
    return {
      action: 'scan',
      scope: adapter.scope,
      domains: [...scanned.domains],
      targets,
    }
  }

  /**
   * Validate one proposal, resolve its evidence, and issue an opaque in-memory candidate id.
   * @param session - calling session.
   * @param workspace - caller's resolved workspace.
   * @param input - caller's target, reason, category, evidence, and optional newer knowledge.
   * @param signal - cancellation for reads and evidence lookup.
   * @returns candidate id, expiry, and exact preview.
   */
  async propose(
    session: Session,
    workspace: ResolvedWorkspace,
    input: RefreshProposeInput,
    signal?: AbortSignal,
  ): Promise<RefreshProposeValue> {
    const adapter = this.adapterFor(session, workspace)
    if (typeof input.target !== 'string' || input.target.length === 0) {
      throw new RefreshError('target must be a stable reference returned by scan', 'REFRESH_INVALID_ARGUMENT')
    }
    if (typeof input.reason !== 'string' || input.reason.trim().length === 0) {
      throw new RefreshError('reason must be a non-empty agent judgment', 'REFRESH_INVALID_ARGUMENT')
    }
    if (!Array.isArray(input.evidence) || input.evidence.length === 0) {
      throw new RefreshError('propose requires at least one evidence reference', 'REFRESH_INVALID_ARGUMENT')
    }
    const target = await adapter.read(input.target, signal)
    if (target === undefined) {
      throw new RefreshError(
        `target ${JSON.stringify(input.target)} is not a current managed entry; use a reference returned by scan`,
        'REFRESH_INVALID_ARGUMENT',
      )
    }
    const resolved: ResolvedEvidence[] = []
    for (const ref of input.evidence) {
      resolved.push(await resolveEvidence(this.ctx, ref, target, input.category, signal))
    }
    if (input.newKnowledge !== undefined) {
      await this.assertNewerKnowledge(adapter, input.newKnowledge, target, signal)
    }
    const userId = this.localUser()
    if (userId === undefined) {
      throw new RefreshError('the host could not provide a local user identity for candidate binding', 'REFRESH_USER_UNAVAILABLE')
    }
    const candidateId = `rc-${randomBytes(16).toString('hex')}`
    const createdAt = this.now()
    const expiresAt = createdAt + this.candidateTtlMs
    const archivePath = this.archiveLocation(adapter.scope, candidateId)
    const candidate: CandidateSnapshot = {
      candidateId,
      userId,
      sessionId: String(session.id),
      workspaceId: workspace.id,
      targetRef: target.ref,
      category: input.category,
      reason: input.reason.trim(),
      evidence: resolved,
      evidenceRefs: input.evidence.map(ref => ({ ...ref })),
      ...input.newKnowledge === undefined ? {} : { newKnowledge: input.newKnowledge },
      target,
      createdAt,
      expiresAt,
      archivePath,
    }
    this.candidates.set(candidateId, candidate)
    const preview: RefreshPreview = {
      targetRef: target.ref,
      domain: target.domain,
      version: target.version,
      sha256: target.sha256,
      effectiveAt: target.effectiveAt,
      category: candidate.category,
      text: target.text,
      reason: candidate.reason,
      reasonAuthor: 'agent judgment',
      evidence: resolved,
      ...candidate.newKnowledge === undefined ? {} : { newKnowledge: candidate.newKnowledge },
      archivePath,
      retention: 'The original is copied to the archive and stays preserved there; retirement only removes it from the active set.',
      restore: this.restoreInstruction(target, archivePath),
    }
    return {
      action: 'propose',
      candidateId,
      expiresAt: new Date(expiresAt).toISOString(),
      preview,
    }
  }

  /**
   * Validate a whole selected candidate-id subset, consume it once, audit a plan,
   * and process each item without blind retries.
   * @param session - calling session.
   * @param workspace - caller's resolved workspace.
   * @param candidateIds - selected opaque candidate ids.
   * @param signal - cancellation checked between items.
   * @returns run id, immutable audit location, per-item results, and status counts.
   */
  async apply(
    session: Session,
    workspace: ResolvedWorkspace,
    candidateIds: string[],
    signal?: AbortSignal,
  ): Promise<RefreshApplyValue> {
    const adapter = this.adapterFor(session, workspace)
    if (!Array.isArray(candidateIds) || candidateIds.length === 0) {
      throw new RefreshError('apply requires a non-empty candidateIds subset', 'REFRESH_INVALID_ARGUMENT')
    }
    if (candidateIds.some(id => typeof id !== 'string' || id.length === 0)) {
      throw new RefreshError('candidateIds must contain non-empty strings', 'REFRESH_INVALID_ARGUMENT')
    }
    const unique = new Set(candidateIds)
    if (unique.size !== candidateIds.length) {
      throw new RefreshError('candidateIds contains a duplicate id', 'REFRESH_CANDIDATE_DUPLICATE')
    }
    const userId = this.localUser()
    if (userId === undefined) {
      throw new RefreshError('the host could not provide a local user identity for candidate binding', 'REFRESH_USER_UNAVAILABLE')
    }
    const now = this.now()
    const selected: CandidateSnapshot[] = []
    for (const id of candidateIds) {
      if (this.used.has(id)) {
        throw new RefreshError(`candidate ${id} was already used`, 'REFRESH_CANDIDATE_USED')
      }
      const candidate = this.candidates.get(id)
      if (candidate === undefined) {
        throw new RefreshError(`candidate ${id} is unknown, expired, or issued by another process`, 'REFRESH_CANDIDATE_UNKNOWN')
      }
      if (candidate.expiresAt <= now) {
        this.candidates.delete(id)
        throw new RefreshError(`candidate ${id} expired at ${new Date(candidate.expiresAt).toISOString()}`, 'REFRESH_CANDIDATE_EXPIRED')
      }
      if (candidate.userId !== userId || candidate.sessionId !== String(session.id) || candidate.workspaceId !== workspace.id) {
        throw new RefreshError(`candidate ${id} is bound to a different user, session, or workspace`, 'REFRESH_CANDIDATE_BOUND')
      }
      selected.push(candidate)
    }
    // Consume the whole validated subset synchronously before any await so a
    // concurrent duplicate apply cannot also claim it.
    for (const candidate of selected) {
      this.candidates.delete(candidate.candidateId)
      this.used.add(candidate.candidateId)
    }
    if (!(await adapter.isWritable(session))) {
      throw new RefreshError('the calling session is read-only; refresh apply refuses to write', 'REFRESH_READ_ONLY')
    }

    const runId = `run-${Date.now().toString(36)}-${randomBytes(6).toString('hex')}`
    const createdAt = new Date(this.now()).toISOString()
    const auditPrefix = this.auditPrefix(adapter.scope, runId)
    const planPath = `${auditPrefix}/plan.json`
    const plan = {
      runId,
      createdAt,
      scope: adapter.scope,
      sessionId: String(session.id),
      workspaceId: workspace.id,
      items: selected.map((candidate) => {
        const archivePath = candidate.archivePath.replace('<runId>', runId)
        return {
          candidateId: candidate.candidateId,
          targetRef: candidate.targetRef,
          domain: candidate.target.domain,
          version: candidate.target.version,
          sha256: candidate.target.sha256,
          effectiveAt: candidate.target.effectiveAt,
          category: candidate.category,
          reason: { author: 'agent judgment', text: candidate.reason },
          evidence: candidate.evidence,
          archivePath,
          restore: this.restoreInstruction(candidate.target, archivePath),
          status: 'not_attempted',
        }
      }),
    }
    try {
      await createVerifiedRefreshFile(this.ctx, planPath, renderJson(plan), {
        scope: adapter.scope,
        session,
        signal,
        failureCode: 'REFRESH_AUDIT_FAILED',
        label: `audit plan for run ${runId}`,
      })
    } catch (error: unknown) {
      throw error instanceof RefreshError
        ? error
        : new RefreshError(`audit plan for run ${runId} could not be written: ${errorMessageOf(error)}`, 'REFRESH_AUDIT_FAILED')
    }

    const results: RefreshItemResult[] = []
    let aborted = false
    for (const candidate of selected) {
      if (aborted || signal?.aborted === true) {
        aborted = true
        results.push(await this.finalizeResult(adapter, {
          candidateId: candidate.candidateId,
          targetRef: candidate.targetRef,
          status: 'not_attempted',
          activeChanged: false,
          detail: 'apply stopped before this item started',
        }, auditPrefix, runId, session, signal))
        continue
      }
      const result = await this.processItem(adapter, candidate, runId, auditPrefix, session, signal)
      results.push(await this.finalizeResult(adapter, result, auditPrefix, runId, session, signal))
    }
    const summary: RefreshApplySummary = {
      retired: results.filter(result => result.status === 'retired').length,
      stale: results.filter(result => result.status === 'stale').length,
      failed: results.filter(result => result.status === 'failed').length,
      not_attempted: results.filter(result => result.status === 'not_attempted').length,
    }
    return {
      action: 'apply',
      runId,
      results,
      summary,
      auditPath: this.displayAuditPath(adapter.scope, auditPrefix),
    }
  }

  /** Process one consumed candidate: revalidate, archive, checkpoint, conditionally retire, record result. */
  private async processItem(
    adapter: RefreshDomainAdapter,
    candidate: CandidateSnapshot,
    runId: string,
    auditPrefix: string,
    session: Session,
    signal?: AbortSignal,
  ): Promise<RefreshItemResult> {
    const base = {
      candidateId: candidate.candidateId,
      targetRef: candidate.targetRef,
    }
    let current: RefreshTargetDetail | undefined
    try {
      current = await adapter.read(candidate.targetRef, signal)
    } catch (error: unknown) {
      const code = errorCodeOf(error)
      return {
        ...base,
        status: 'failed',
        activeChanged: false,
        detail: `target re-read failed: ${errorMessageOf(error)}`,
        ...code === undefined ? {} : { code },
      }
    }
    if (current !== undefined
      && (current.version !== candidate.target.version
        || current.sha256 !== candidate.target.sha256
        || current.documentSha256 !== candidate.target.documentSha256
        || current.effectiveAt !== candidate.target.effectiveAt)) {
      return { ...base, status: 'stale', activeChanged: false, detail: 'target version, digest, or effective time changed after propose' }
    }
    if (current === undefined) {
      return { ...base, status: 'stale', activeChanged: false, detail: 'target is no longer active' }
    }
    // Revalidate every evidence reference against the freshly read target.
    for (const ref of candidate.evidenceRefs) {
      try {
        await resolveEvidence(this.ctx, ref, current, candidate.category, signal)
      } catch (error: unknown) {
        const code = errorCodeOf(error)
        if (code === 'REFRESH_EVIDENCE_NOT_FOUND' || code === 'REFRESH_EVIDENCE_INVALID') {
          return { ...base, status: 'stale', activeChanged: false, detail: errorMessageOf(error), code }
        }
        return { ...base, status: 'failed', activeChanged: false, detail: errorMessageOf(error), ...code === undefined ? {} : { code } }
      }
    }
    if (candidate.newKnowledge !== undefined) {
      try {
        await this.assertNewerKnowledge(adapter, candidate.newKnowledge, current, signal)
      } catch (error: unknown) {
        const code = errorCodeOf(error)
        return {
          ...base,
          status: code === 'REFRESH_EVIDENCE_READ_FAILED' || code === 'REFRESH_SESSION_QUERY_UNAVAILABLE' ? 'failed' : 'stale',
          activeChanged: false,
          detail: errorMessageOf(error),
          ...code === undefined ? {} : { code },
        }
      }
    }
    let archived: RefreshArchiveOutcome
    try {
      archived = await adapter.archive(runId, candidate.candidateId, current, candidate, signal)
    } catch (error: unknown) {
      const code = errorCodeOf(error)
      return {
        ...base,
        status: 'failed',
        activeChanged: false,
        activePath: this.activePath(current),
        detail: `archive failed; active target is unchanged: ${errorMessageOf(error)}`,
        completedStep: 'archive_attempted',
        ...code === undefined ? {} : { code },
      }
    }
    // Immutable progress record before the first active mutation.
    const stepPath = `${auditPrefix}/steps/${candidate.candidateId}-archive.json`
    try {
      await createRefreshFile(this.ctx, stepPath, renderJson({
        runId,
        candidateId: candidate.candidateId,
        targetRef: candidate.targetRef,
        completedStep: 'archive_verified',
        archivePath: archived.path,
        archiveSha256: archived.sha256,
        activePath: this.activePath(current),
        restore: archived.restore,
        recordedAt: new Date(this.now()).toISOString(),
      }), {
        scope: adapter.scope,
        session,
        ...signal === undefined ? {} : { signal },
        failureCode: 'REFRESH_AUDIT_FAILED',
        label: `audit archive checkpoint for ${candidate.candidateId}`,
      })
    } catch (error: unknown) {
      const code = errorCodeOf(error)
      return {
        ...base,
        status: 'failed',
        activeChanged: false,
        archivePath: archived.path,
        activePath: this.activePath(current),
        restore: archived.restore,
        completedStep: 'archive_verified',
        detail: `audit checkpoint failed after archive; active target is unchanged: ${errorMessageOf(error)}`,
        ...code === undefined ? {} : { code },
      }
    }
    let outcome: RefreshRetireOutcome
    try {
      outcome = await adapter.retire(current, {
        version: current.version,
        sha256: current.sha256,
        ...current.documentSha256 === undefined ? {} : { documentSha256: current.documentSha256 },
      }, signal)
    } catch (error: unknown) {
      const code = errorCodeOf(error)
      outcome = {
        status: 'failed' as const,
        detail: `domain retire threw: ${errorMessageOf(error)}`,
        ...code === undefined ? {} : { code },
      }
    }
    if (outcome.status === 'retired') {
      return {
        ...base,
        status: 'retired',
        activeChanged: true,
        archivePath: archived.path,
        restore: archived.restore,
        completedStep: 'active_retired',
      }
    }
    return {
      ...base,
      status: outcome.status,
      activeChanged: false,
      archivePath: archived.path,
      activePath: this.activePath(current),
      restore: archived.restore,
      completedStep: 'archive_verified',
      detail: `${outcome.detail ?? 'domain retirement did not complete'}; the archive was kept and the active target remains unless otherwise reported`,
      ...outcome.code === undefined ? {} : { code: outcome.code },
    }
  }

  /** Write one immutable result record for an item and attach its display path. */
  private async finalizeResult(
    adapter: RefreshDomainAdapter,
    result: RefreshItemResult,
    auditPrefix: string,
    runId: string,
    session: Session,
    signal?: AbortSignal,
  ): Promise<RefreshItemResult> {
    const resultPath = `${auditPrefix}/results/${result.candidateId}.json`
    const record = {
      runId,
      ...result,
      recordedAt: new Date(this.now()).toISOString(),
    }
    try {
      await createRefreshFile(this.ctx, resultPath, renderJson(record), {
        scope: adapter.scope,
        session,
        ...signal === undefined ? {} : { signal },
        failureCode: 'REFRESH_AUDIT_FAILED',
        label: `audit result for ${result.candidateId}`,
      })
      return { ...result, auditPath: this.displayAuditPath(adapter.scope, resultPath) }
    } catch (error: unknown) {
      return {
        ...result,
        detail: `${result.detail === undefined ? '' : `${result.detail}; `}audit result record could not be written: ${errorMessageOf(error)}`,
      }
    }
  }

  /** Assert a new-knowledge reference exists, is active, and is strictly newer. */
  private async assertNewerKnowledge(
    adapter: RefreshDomainAdapter,
    ref: string,
    target: RefreshTargetDetail,
    signal?: AbortSignal,
  ): Promise<void> {
    if (typeof ref !== 'string' || ref.length === 0) {
      throw new RefreshError('newKnowledge must be a stable reference to current knowledge', 'REFRESH_INVALID_ARGUMENT')
    }
    if (ref === target.ref) {
      throw new RefreshError('newKnowledge must reference a different, newer current entry', 'REFRESH_INVALID_ARGUMENT')
    }
    const newer = await adapter.read(ref, signal)
    if (newer === undefined) {
      throw new RefreshError(`newKnowledge ${JSON.stringify(ref)} is not a current active entry`, 'REFRESH_INVALID_ARGUMENT')
    }
    if (newer.effectiveAt === null || target.effectiveAt === null) {
      throw new RefreshError('newKnowledge or target has no verifiable effective time', 'REFRESH_INVALID_ARGUMENT')
    }
    if (!(Date.parse(newer.effectiveAt) > Date.parse(target.effectiveAt))) {
      throw new RefreshError('newKnowledge is not strictly newer than the target version', 'REFRESH_INVALID_ARGUMENT')
    }
  }

  /** Archive location shown in previews and audits. */
  private archiveLocation(scope: 'workspace' | 'global', candidateId: string): string {
    if (scope === 'global') return '$DSH_HOME/memory/GLOBAL.archive.md'
    return `.dsh/refresh/archive/<runId>/${candidateId}/`
  }

  /** Audit store-relative prefix for one run. */
  private auditPrefix(scope: 'workspace' | 'global', runId: string): string {
    return scope === 'global'
      ? `memory/refresh/audit/${runId}`
      : `refresh/audit/${runId}`
  }

  /** Human-readable audit location. */
  private displayAuditPath(scope: 'workspace' | 'global', prefix: string): string {
    return scope === 'global' ? `$DSH_HOME/${prefix}` : `.dsh/${prefix}`
  }

  /** Active target path shown on partial failures. */
  private activePath(target: RefreshTargetDetail): string {
    if (target.domain === 'global-memory') return '$DSH_HOME/memory/GLOBAL.md'
    return `.dsh/${target.path ?? ''}`
  }

  /** Restore tool instruction for one target. */
  private restoreInstruction(target: RefreshTargetDetail, archivePath: string): string {
    if (target.kind === 'rule') return `manage_rules (write back the archived rule bytes) from ${archivePath}`
    if (target.kind === 'skill') return `manage_skills (write back the archived skill bytes) from ${archivePath}`
    if (target.kind === 'term') return `workspace_records action "append" (re-add the archived term line) from ${archivePath}`
    return `memory_write (re-record the archived global entry text) from ${archivePath}; it receives a new id and createdAt`
  }
}
