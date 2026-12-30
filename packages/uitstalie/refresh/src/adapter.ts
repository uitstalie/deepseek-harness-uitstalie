/**
 * Workspace adapter for the FWK `refresh` tool: rules and skills from the
 * store-atom service, terms from the optional workspace-tools terms service.
 * It never addresses another workspace, global memory, archive, or audit.
 * @module @deepseek-ai/dsh-refresh/adapter
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { FsError } from '@deepseek-ai/dsh-fs'
import {
  resolveSessionStorePolicy,
} from '@deepseek-ai/dsh-store-atom'
import {
  RULES_NAMESPACE_PATTERN,
  SKILLS_NAMESPACE_PATTERN,
} from '@deepseek-ai/dsh-store-atom/namespaces'
import type {} from '@deepseek-ai/dsh-workspace-tools'
import {
  RefreshError,
  archiveWorkspaceTarget,
  errorCodeOf,
  errorMessageOf,
} from '@deepseek-ai/dsh-refresh-core'
import type {
  RefreshDomainAdapter,
  RefreshDomainReport,
  RefreshRetireOutcome,
  RefreshTargetDetail,
  ResolvedWorkspace,
} from '@deepseek-ai/dsh-refresh-core'

/** Prefix of the stable term reference returned by scan. */
export const TERM_REF_PREFIX = 'projects/terms.md#'

/**
 * Build the stable term reference for one key.
 * @param term - term key.
 * @returns the stable scan reference.
 */
export function termRef(term: string): string {
  return `${TERM_REF_PREFIX}${encodeURIComponent(term)}`
}

/** Decode a term reference key, or undefined when the reference is not exact. */
function termKeyOf(ref: string): string | undefined {
  if (!ref.startsWith(TERM_REF_PREFIX)) return undefined
  try {
    return decodeURIComponent(ref.slice(TERM_REF_PREFIX.length))
  } catch {
    return undefined
  }
}

/** Map one store-atom listed rule/skill entry into a refresh target. */
function ruleSkillTarget(
  domain: 'rule' | 'skill',
  entry: {
    readonly path: string
    readonly version: string
    readonly sha256: string
    readonly effectiveAt: string | null
    readonly summary: string
    readonly text: string
  },
): RefreshTargetDetail {
  return {
    ref: entry.path,
    domain,
    version: entry.version,
    sha256: entry.sha256,
    effectiveAt: entry.effectiveAt,
    summary: entry.summary,
    text: entry.text,
    archiveDocument: entry.text,
    kind: domain,
    protectedTarget: true,
    path: entry.path,
  }
}

/**
 * Create the workspace refresh domain adapter bound to one caller session and workspace.
 * @param ctx - plugin context with optional `dshStore` and `workspaceTerms` services.
 * @param session - calling session.
 * @param workspace - caller's resolved registered workspace.
 * @returns the refresh domain adapter.
 */
export function createWorkspaceRefreshAdapter(
  ctx: Context,
  session: Session,
  workspace: ResolvedWorkspace,
): RefreshDomainAdapter {
  void workspace
  return {
    scope: 'workspace',
    async scan(signal) {
      const domains: RefreshDomainReport[] = []
      const targets: RefreshTargetDetail[] = []
      const store = ctx.get('dshStore')
      if (store === undefined) {
        domains.push({ domain: 'rule', status: 'unavailable', reason: 'store-atom service dshStore is not mounted' })
        domains.push({ domain: 'skill', status: 'unavailable', reason: 'store-atom service dshStore is not mounted' })
      } else {
        try {
          const rules = await store.listRules(session, signal === undefined ? {} : { signal })
          targets.push(...rules.map(entry => ruleSkillTarget('rule', entry)))
          domains.push({ domain: 'rule', status: 'available' })
        } catch (error: unknown) {
          domains.push({
            domain: 'rule',
            status: 'failed',
            reason: `rules could not be read: ${errorMessageOf(error)}`,
          })
        }
        try {
          const skills = await store.listSkills(session, signal === undefined ? {} : { signal })
          targets.push(...skills.map(entry => ruleSkillTarget('skill', entry)))
          domains.push({ domain: 'skill', status: 'available' })
        } catch (error: unknown) {
          domains.push({
            domain: 'skill',
            status: 'failed',
            reason: `skills could not be read: ${errorMessageOf(error)}`,
          })
        }
      }
      const terms = ctx.get('workspaceTerms')
      if (terms === undefined) {
        domains.push({ domain: 'term', status: 'unavailable', reason: 'workspace-tools terms service workspaceTerms is not mounted' })
      } else {
        try {
          const snapshot = await terms.list(session, signal)
          if (snapshot.exists && snapshot.version !== undefined && snapshot.documentSha256 !== undefined) {
            for (const entry of snapshot.entries) {
              targets.push({
                ref: termRef(entry.term),
                domain: 'term',
                version: snapshot.version,
                sha256: entry.lineSha256,
                effectiveAt: entry.effectiveAt,
                summary: entry.summary,
                text: entry.line,
                documentSha256: snapshot.documentSha256,
                archiveDocument: snapshot.text,
                kind: 'term',
                protectedTarget: false,
                key: entry.term,
                path: 'projects/terms.md',
                line: entry.line,
              })
            }
          }
          domains.push({ domain: 'term', status: 'available' })
        } catch (error: unknown) {
          domains.push({
            domain: 'term',
            status: 'failed',
            reason: `terms could not be read: ${errorMessageOf(error)}`,
          })
        }
      }
      return { domains, targets }
    },
    async read(ref, signal) {
      if (ref.startsWith('rules/') || ref.startsWith('skills/')) {
        const isRule = ref.startsWith('rules/')
        if (isRule ? !RULES_NAMESPACE_PATTERN.test(ref) : !SKILLS_NAMESPACE_PATTERN.test(ref)) return undefined
        const store = ctx.get('dshStore')
        if (store === undefined) {
          throw new RefreshError('store-atom service dshStore is not mounted', 'REFRESH_DOMAIN_UNAVAILABLE')
        }
        const options = signal === undefined ? {} : { signal }
        const entries = isRule
          ? await store.listRules(session, options)
          : await store.listSkills(session, options)
        const entry = entries.find(candidate => candidate.path === ref)
        if (entry === undefined) return undefined
        return ruleSkillTarget(isRule ? 'rule' : 'skill', entry)
      }
      const term = termKeyOf(ref)
      if (term === undefined) return undefined
      const terms = ctx.get('workspaceTerms')
      if (terms === undefined) {
        throw new RefreshError('workspace-tools terms service workspaceTerms is not mounted', 'REFRESH_DOMAIN_UNAVAILABLE')
      }
      const snapshot = await terms.list(session, signal)
      if (!snapshot.exists || snapshot.version === undefined || snapshot.documentSha256 === undefined) return undefined
      const entry = snapshot.entries.find(candidate => candidate.term === term)
      if (entry === undefined) return undefined
      return {
        ref,
        domain: 'term',
        version: snapshot.version,
        sha256: entry.lineSha256,
        effectiveAt: entry.effectiveAt,
        summary: entry.summary,
        text: entry.line,
        documentSha256: snapshot.documentSha256,
        archiveDocument: snapshot.text,
        kind: 'term',
        protectedTarget: false,
        key: entry.term,
        path: 'projects/terms.md',
        line: entry.line,
      }
    },
    async archive(runId, candidateId, target, candidate, signal) {
      return await archiveWorkspaceTarget(ctx, session, runId, candidateId, target, candidate, signal)
    },
    async retire(target, expected, signal): Promise<RefreshRetireOutcome> {
      try {
        if (target.kind === 'rule' || target.kind === 'skill') {
          const store = ctx.get('dshStore')
          if (store === undefined) {
            return { status: 'failed', code: 'REFRESH_DOMAIN_UNAVAILABLE', detail: 'store-atom service dshStore is not mounted' }
          }
          const options = { expected: expected.version, ...signal === undefined ? {} : { signal } }
          if (target.kind === 'rule') await store.deleteRule(session, target.ref, options)
          else await store.deleteSkill(session, target.ref, options)
          return { status: 'retired' }
        }
        const terms = ctx.get('workspaceTerms')
        if (terms === undefined) {
          return { status: 'failed', code: 'REFRESH_DOMAIN_UNAVAILABLE', detail: 'workspace-tools terms service workspaceTerms is not mounted' }
        }
        if (target.key === undefined || expected.documentSha256 === undefined) {
          return { status: 'failed', detail: 'term target lacks its key or document digest' }
        }
        const retired = await terms.retire(session, {
          term: target.key,
          expectedVersion: expected.version,
          expectedLineSha256: expected.sha256,
          expectedDocumentSha256: expected.documentSha256,
        }, signal)
        return {
          status: retired.status,
          ...retired.detail === undefined ? {} : { detail: retired.detail },
          ...retired.code === undefined ? {} : { code: retired.code },
        }
      } catch (error: unknown) {
        const code = errorCodeOf(error)
        if (error instanceof FsError && (error.code === 'FS_STALE_VERSION' || error.code === 'FS_NOT_FOUND')) {
          return { status: 'stale', detail: error.message, code: error.code }
        }
        return {
          status: 'failed',
          detail: errorMessageOf(error),
          ...code === undefined ? {} : { code },
        }
      }
    },
    isWritable(caller) {
      try {
        resolveSessionStorePolicy(ctx, caller)
        return true
      } catch (error: unknown) {
        if (error instanceof FsError && error.code === 'FS_SANDBOX_DENIED') return false
        throw error
      }
    },
  }
}
