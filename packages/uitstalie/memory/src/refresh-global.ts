/**
 * `refresh_global`: the memory provider's refresh tool for active `GLOBAL.md`
 * entries. It exists only while the memory provider is composed; it only scans
 * active entries, appends refresh reasons to the existing archive with read-back
 * verification, and conditionally removes the active entry without retry.
 * @module @deepseek-ai/dsh-memory/refresh-global
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { resolveSessionStorePolicy } from '@deepseek-ai/dsh-store-atom'
import {
  RefreshError,
  createRefreshTool,
  errorCodeOf,
  errorMessageOf,
} from '@deepseek-ai/dsh-refresh-core'
import type {
  RefreshDomainAdapter,
  RefreshDomainReport,
  RefreshRetireOutcome,
  RefreshTargetDetail,
  RefreshToolHandle,
  ResolvedWorkspace,
} from '@deepseek-ai/dsh-refresh-core'
import {
  appendGlobalArchiveForRefresh,
  isGlobalMemoryTopic,
  listActiveGlobalEntries,
  retireGlobalEntryConditional,
} from './global-memory.ts'
import type { GlobalMemoryArchiveEntry, GlobalMemoryEntry } from './global-memory.ts'

/** Prefix of the stable global-entry reference returned by scan. */
export const GLOBAL_ENTRY_REF_PREFIX = 'memory/GLOBAL.md#'

/**
 * Build the stable reference for one active entry id.
 * @param id - active global entry id.
 * @returns the stable scan reference.
 */
export function globalEntryRef(id: string): string {
  return `${GLOBAL_ENTRY_REF_PREFIX}${encodeURIComponent(id)}`
}

/** Decode the entry id from a stable reference, or undefined for anything else. */
function entryIdOf(ref: string): string | undefined {
  if (!ref.startsWith(GLOBAL_ENTRY_REF_PREFIX)) return undefined
  try {
    const id = decodeURIComponent(ref.slice(GLOBAL_ENTRY_REF_PREFIX.length))
    return id.length === 0 ? undefined : id
  } catch {
    return undefined
  }
}

/** Map one active listed global entry into a refresh target. */
function globalTarget(
  listed: { readonly entry: GlobalMemoryEntry; readonly sha256: string },
  snapshot: { readonly version?: string; readonly documentSha256?: string },
): RefreshTargetDetail | undefined {
  if (snapshot.version === undefined || snapshot.documentSha256 === undefined) return undefined
  return {
    ref: globalEntryRef(listed.entry.id),
    domain: 'global-memory',
    version: snapshot.version,
    sha256: listed.sha256,
    effectiveAt: listed.entry.createdAt,
    summary: listed.entry.text.slice(0, 160),
    text: listed.entry.text,
    documentSha256: snapshot.documentSha256,
    kind: 'global-entry',
    protectedTarget: listed.entry.topic === 'global-convention',
    key: listed.entry.id,
    topic: listed.entry.topic,
    path: 'memory/GLOBAL.md',
    sourceSessionId: listed.entry.sourceSessionId,
  }
}

/**
 * Create the global-memory refresh adapter bound to one calling session.
 * @param ctx - context carrying `dshStore`.
 * @param session - calling session.
 * @param workspace - caller's resolved workspace (used only for candidate binding).
 * @returns the refresh domain adapter.
 */
export function createGlobalRefreshAdapter(
  ctx: Context,
  session: Session,
  workspace: ResolvedWorkspace,
): RefreshDomainAdapter {
  void session
  void workspace
  const requireStore = (): void => {
    if (ctx.get('dshStore') === undefined) {
      throw new RefreshError('global memory refresh requires the .dsh store service dshStore', 'REFRESH_DOMAIN_UNAVAILABLE')
    }
  }
  return {
    scope: 'global',
    async scan(signal) {
      requireStore()
      const snapshot = await listActiveGlobalEntries(ctx, signal)
      const targets: RefreshTargetDetail[] = []
      for (const listed of snapshot.entries) {
        const target = globalTarget(listed, snapshot)
        if (target !== undefined) targets.push(target)
      }
      const domains: RefreshDomainReport[] = [{ domain: 'global-memory', status: 'available' }]
      return { domains, targets }
    },
    async read(ref, signal) {
      requireStore()
      const id = entryIdOf(ref)
      if (id === undefined) return undefined
      const snapshot = await listActiveGlobalEntries(ctx, signal)
      const listed = snapshot.entries.find(candidate => candidate.entry.id === id)
      return listed === undefined ? undefined : globalTarget(listed, snapshot)
    },
    async archive(runId, candidateId, target, candidate, signal) {
      requireStore()
      if (target.key === undefined || target.topic === undefined || !isGlobalMemoryTopic(target.topic)) {
        throw new RefreshError('global target lacks a valid entry id or topic', 'REFRESH_ARCHIVE_FAILED')
      }
      const now = new Date().toISOString()
      const archiveEntry: GlobalMemoryArchiveEntry = {
        id: target.key,
        topic: target.topic,
        sourceSessionId: target.sourceSessionId ?? '',
        createdAt: target.effectiveAt ?? now,
        text: target.text,
        archivedAt: now,
        reason: 'refresh',
        detail: `refresh_global run ${runId} candidate ${candidateId}; agent judgment: ${candidate.reason}`,
      }
      try {
        const appended = await appendGlobalArchiveForRefresh(ctx, [archiveEntry], signal)
        return {
          path: '$DSH_HOME/memory/GLOBAL.archive.md',
          sha256: target.sha256,
          restore: {
            tool: 'memory_write',
            path: '$DSH_HOME/memory/GLOBAL.archive.md',
            sha256: target.sha256,
            instruction: `Use memory_write with topic ${target.topic} and the archived entry text from GLOBAL.archive.md; the restored entry receives a new id and createdAt. Archive revision ${String(appended.revision)} sha256 ${appended.sha256}.`,
          },
        }
      } catch (error: unknown) {
        throw new RefreshError(
          `GLOBAL.archive.md append or verification failed: ${errorMessageOf(error)} (${errorCodeOf(error) ?? 'no code'})`,
          'REFRESH_ARCHIVE_FAILED',
        )
      }
    },
    async retire(target, expected, signal): Promise<RefreshRetireOutcome> {
      requireStore()
      if (target.key === undefined || target.topic === undefined || !isGlobalMemoryTopic(target.topic)) {
        return { status: 'failed', detail: 'global target lacks a valid entry id or topic' }
      }
      const retired = await retireGlobalEntryConditional(ctx, {
        id: target.key,
        topic: target.topic,
        textSha256: expected.sha256,
        expectedVersion: expected.version,
      }, signal)
      return {
        status: retired.status,
        ...retired.detail === undefined ? {} : { detail: retired.detail },
        ...retired.code === undefined ? {} : { code: retired.code },
      }
    },
    isWritable(caller) {
      try {
        resolveSessionStorePolicy(ctx, caller)
        return true
      } catch (error: unknown) {
        if (errorCodeOf(error) === 'FS_SANDBOX_DENIED') return false
        throw error
      }
    },
  }
}

/**
 * Build the `refresh_global` tool handle for the memory provider.
 * @param ctx - plugin context carrying `dafeiyu`, `dshStore`, and optional services.
 * @param options - candidate TTL configuration.
 * @returns the tool handle with candidate-store disposer.
 */
export function createRefreshGlobalTool(ctx: Context, options: { candidateTtlMs?: number } = {}): RefreshToolHandle {
  return createRefreshTool(ctx, {
    name: 'refresh_global',
    description:
      'Maintain active global memory (`$DSH_HOME/memory/GLOBAL.md`) by retiring obsolete active entries. '
      + 'Same caller scope as the other memory tools. Actions: `scan` lists only active entries with stable id+topic references, '
      + 'document version, text digest, creation time, summary, and availability; `propose` validates host session-event evidence '
      + 'and returns an opaque single-use candidate id with exact preview; `apply` archives selected entries into the existing '
      + 'GLOBAL.archive.md with reason `refresh` and run/candidate detail, verifies the archive, then conditionally removes the '
      + 'active entry without retry, writing immutable audits and reporting retired/stale/failed/not_attempted per item. '
      + 'Archived entries, GLOBAL.archive.md, and audit files are never targets; conventions and preferences require a later direct '
      + 'real-user decision, and tool observations can retire only declared observable term or global-memory facts.',
    adapterFor: (context, session, workspace) => createGlobalRefreshAdapter(context, session, workspace),
    requireWorkspaceForScan: false,
    engineOptions: options.candidateTtlMs === undefined ? {} : { candidateTtlMs: options.candidateTtlMs },
  })
}
