/**
 * Workspace terminology service (`ctx.workspaceTerms`) for per-entry listing and
 * conditional per-entry retirement of `projects/terms.md`.
 *
 * The service removes exactly one term line under the observed document version
 * and line digest; the header and every other line remain untouched. Terms have
 * no generated projections in the current workspace-tools projection set.
 * @module @deepseek-ai/dsh-workspace-tools/terms-service
 */

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { workspaceMainDirectory } from './workspace-root.ts'
import { FsError, FsVersion } from '@deepseek-ai/dsh-fs'
import type { Session } from '@deepseek-ai/dsh-session'
import {
  isPathInside,
  normalizeStorePath,
  resolveSessionStorePolicy,
  resolveStoreTarget,
  validateNamespaceContent,
  TERMS_ENTRY_PATTERN,
} from '@deepseek-ai/dsh-store-atom'
import { WorkspaceRecordError } from './errors.ts'
import { resolveWorkspace } from './scope.ts'
import type { Workspace } from '@deepseek-ai/dsh-workspace'

/** One active term line with its document version and digests. */
export interface WorkspaceTermState {
  /** Term key. */
  readonly term: string
  /** Arrow target text. */
  readonly target: string
  /** Evidence text. */
  readonly evidence: string
  /** Confirmation text. */
  readonly confirmed: string
  /** Exact original line without trailing newline. */
  readonly line: string
  /** SHA-256 of the exact line text. */
  readonly lineSha256: string
  /** Effective time parsed from the confirmation date, or null when invalid. */
  readonly effectiveAt: string | null
  /** Short summary. */
  readonly summary: string
}

/** One snapshot of `projects/terms.md`. */
export interface WorkspaceTermsSnapshot {
  /** Whether `projects/terms.md` exists. */
  readonly exists: boolean
  /** Store-relative document path. */
  readonly path: string
  /** Document store version when it exists. */
  readonly version?: string
  /** SHA-256 of the complete document when it exists. */
  readonly documentSha256?: string
  /** Complete document text when it exists. */
  readonly text: string
  /** Active term entries in document order. */
  readonly entries: readonly WorkspaceTermState[]
}

/** One per-term retirement request. */
export interface WorkspaceTermRetireInput {
  /** Term key to remove. */
  readonly term: string
  /** Expected `terms.md` store version. */
  readonly expectedVersion: string
  /** Expected SHA-256 of the exact term line. */
  readonly expectedLineSha256: string
  /** Expected SHA-256 of the complete terms document. */
  readonly expectedDocumentSha256: string
}

/** Outcome of one per-term retirement attempt. */
export interface WorkspaceTermRetireResult {
  /** Final status. */
  readonly status: 'retired' | 'stale' | 'failed'
  /** Store-relative document path. */
  readonly path: string
  /** Diagnostic when not retired. */
  readonly detail?: string
  /** Machine-readable code when not retired. */
  readonly code?: string
}

/** Service provided by workspace-tools for workspace terminology listing and conditional per-entry retirement. */
export interface WorkspaceTermsService {
  /**
   * List active terms with versions and digests without writing.
   * @param session - calling session whose workspace owns `terms.md`.
   * @param signal - cancellation.
   * @returns the terms snapshot.
   */
  list(session: Session, signal?: AbortSignal): Promise<WorkspaceTermsSnapshot>
  /**
   * Re-read one active term by key.
   * @param session - calling session.
   * @param term - term key.
   * @param signal - cancellation.
   * @returns current state, or undefined when absent.
   */
  read(session: Session, term: string, signal?: AbortSignal): Promise<WorkspaceTermState | undefined>
  /**
   * Conditionally remove one term line under the expected document version and digests.
   * @param session - calling session.
   * @param input - term key and expected version/digests.
   * @param signal - cancellation and write policy.
   * @returns retired, stale, or failed.
   */
  retire(session: Session, input: WorkspaceTermRetireInput, signal?: AbortSignal): Promise<WorkspaceTermRetireResult>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Workspace terminology listing and per-entry retirement service. */
    workspaceTerms: WorkspaceTermsService
  }
}

/** SHA-256 of exact text. */
function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Parse active term lines from a validated terms document. */
function parseTerms(text: string): WorkspaceTermState[] {
  validateNamespaceContent('projects/terms.md', text)
  const entries: WorkspaceTermState[] = []
  for (const line of text.split('\n')) {
    const matched = TERMS_ENTRY_PATTERN.exec(line)
    if (matched === null) continue
    const term = (matched[1] as string).trim()
    const target = (matched[2] as string).trim()
    const evidence = (matched[3] as string).trim()
    const confirmed = (matched[4] as string) + (matched[5] === undefined ? '' : ` ${matched[5].trim()}`)
    const date = (matched[4] as string)
    const effectiveAt = /^\d{4}-\d{2}-\d{2}$/u.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00.000Z`))
      ? `${date}T00:00:00.000Z`
      : null
    entries.push({
      term,
      target,
      evidence,
      confirmed,
      line,
      lineSha256: sha256(line),
      effectiveAt,
      summary: `${term} → ${target}`.slice(0, 160),
    })
  }
  return entries
}

/** Read `terms.md` through ctx.fs and return its snapshot. */
async function readSnapshot(ctx: Context, workspace: Workspace, signal?: AbortSignal): Promise<WorkspaceTermsSnapshot> {
  const root = join(workspaceMainDirectory(ctx, workspace), '.dsh')
  const absolute = resolveStoreTarget(root, normalizeStorePath('projects/terms.md'), isPathInside)
  const target = await ctx.fs.resolve(absolute, signal === undefined ? {} : { signal })
  const info = await ctx.fs.stat(target, signal)
  if (info === undefined) {
    return { exists: false, path: 'projects/terms.md', text: '', entries: [] }
  }
  if (info.type !== 'file') {
    throw new WorkspaceRecordError('.dsh/projects/terms.md is not a regular file', 'WORKSPACE_RECORD_CORRUPT')
  }
  const text = await ctx.fs.readText(target, signal)
  return {
    exists: true,
    path: 'projects/terms.md',
    version: String(info.version),
    documentSha256: sha256(text),
    text,
    entries: parseTerms(text),
  }
}

/** Write `terms.md` under the observed document version. */
async function writeTerms(
  ctx: Context,
  session: Session,
  workspace: Workspace,
  content: string,
  expectedVersion: string,
  signal?: AbortSignal,
): Promise<void> {
  const root = join(workspaceMainDirectory(ctx, workspace), '.dsh')
  const absolute = resolveStoreTarget(root, normalizeStorePath('projects/terms.md'), isPathInside)
  const target = await ctx.fs.resolve(absolute, signal === undefined ? {} : { signal })
  const policy = resolveSessionStorePolicy(ctx, session)
  await ctx.fs.writeText(target, content, {
    createMode: 0o644,
    expected: { kind: 'replaceIfVersion', version: FsVersion(expectedVersion) },
  }, signal, policy)
}

/**
 * Build the workspace terms service bound to one plugin context.
 * @param ctx - plugin context carrying filesystem, session, and workspace registry.
 * @returns the provided terms service.
 */
export function createWorkspaceTermsService(ctx: Context): WorkspaceTermsService {
  return {
    async list(session, signal) {
      const scope = await resolveWorkspace(ctx, session, 'terms.list')
      return await readSnapshot(ctx, scope.workspace, signal)
    },
    async read(session, term, signal) {
      const scope = await resolveWorkspace(ctx, session, 'terms.read')
      const snapshot = await readSnapshot(ctx, scope.workspace, signal)
      if (!snapshot.exists) return undefined
      return snapshot.entries.find(entry => entry.term === term)
    },
    async retire(session, input, signal) {
      let scope: Awaited<ReturnType<typeof resolveWorkspace>>
      try {
        scope = await resolveWorkspace(ctx, session, 'terms.retire')
      } catch (error: unknown) {
        return { status: 'failed', path: 'projects/terms.md', detail: error instanceof Error ? error.message : String(error), code: 'WORKSPACE_UNKNOWN' }
      }
      let snapshot: WorkspaceTermsSnapshot
      try {
        snapshot = await readSnapshot(ctx, scope.workspace, signal)
      } catch (error: unknown) {
        return {
          status: 'failed',
          path: 'projects/terms.md',
          detail: error instanceof Error ? error.message : String(error),
          code: error instanceof FsError ? error.code : 'WORKSPACE_RECORD_CORRUPT',
        }
      }
      if (!snapshot.exists || snapshot.version === undefined || snapshot.documentSha256 === undefined) {
        return { status: 'stale', path: 'projects/terms.md', detail: 'terms.md is absent' }
      }
      if (snapshot.version !== input.expectedVersion) {
        return { status: 'stale', path: 'projects/terms.md', detail: 'terms.md document version changed' }
      }
      if (snapshot.documentSha256 !== input.expectedDocumentSha256) {
        return { status: 'stale', path: 'projects/terms.md', detail: 'terms.md document digest changed' }
      }
      const matches = snapshot.entries.filter(entry => entry.term === input.term)
      if (matches.length !== 1) {
        return { status: 'stale', path: 'projects/terms.md', detail: matches.length === 0 ? 'term entry is gone' : 'term key is duplicated in terms.md' }
      }
      const entry = matches[0]
      if (entry === undefined) return { status: 'stale', path: 'projects/terms.md', detail: 'term entry is gone' }
      if (entry.lineSha256 !== input.expectedLineSha256) {
        return { status: 'stale', path: 'projects/terms.md', detail: 'term line digest changed' }
      }
      const lines = snapshot.text.split('\n')
      const index = lines.findIndex(line => line === entry.line)
      if (index < 0) return { status: 'stale', path: 'projects/terms.md', detail: 'term line could not be located exactly' }
      const nextLines = [...lines.slice(0, index), ...lines.slice(index + 1)]
      const next = nextLines.join('\n')
      try {
        validateNamespaceContent('projects/terms.md', next)
      } catch (error: unknown) {
        return { status: 'failed', path: 'projects/terms.md', detail: error instanceof Error ? error.message : String(error), code: 'WORKSPACE_RECORD_INVALID' }
      }
      try {
        await writeTerms(ctx, session, scope.workspace, next, snapshot.version, signal)
        return { status: 'retired', path: 'projects/terms.md' }
      } catch (error: unknown) {
        if (error instanceof FsError) {
          if (error.code === 'FS_STALE_VERSION' || error.code === 'FS_NOT_FOUND') {
            return { status: 'stale', path: 'projects/terms.md', detail: error.message, code: error.code }
          }
          if (error.code === 'FS_SANDBOX_DENIED') {
            return { status: 'failed', path: 'projects/terms.md', detail: error.message, code: error.code }
          }
          return { status: 'failed', path: 'projects/terms.md', detail: error.message, code: error.code }
        }
        return { status: 'failed', path: 'projects/terms.md', detail: error instanceof Error ? error.message : String(error) }
      }
    },
  }
}
