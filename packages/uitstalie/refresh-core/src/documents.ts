/**
 * Versioned text documents under a session's project `.dsh` or the Harness home.
 * @module @deepseek-ai/dsh-refresh-core/documents
 */

import type { Context } from '@deepseek-ai/cordis'
import { FsError, FsVersion, type FsTarget, type FsWriteIntent } from '@deepseek-ai/dsh-fs'
import {
  sandboxDenialMarker,
  SandboxSessionCwdError,
  type SandboxExecutionPolicy,
} from '@deepseek-ai/dsh-sandbox'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-system-environment'
import { requireRefreshSession } from './context.ts'

/** Directory containing the requested document. */
export type RefreshFileScope = 'workspace' | 'global'

interface DocumentOptions {
  /** Defaults to the session workspace. */
  readonly scope?: RefreshFileScope
  /** Cancels filesystem probes and I/O. */
  readonly signal?: AbortSignal | undefined
}

/** An observed version permits replacement. Omission permits creation only. */
export interface DocumentWriteOptions extends DocumentOptions {
  /** Nonempty version returned by a previous read or write. */
  readonly expected?: string
}

/**
 * Resolve the write policy without granting any additional directories.
 * @param ctx - context with an optional sandbox policy provider.
 * @param session - calling session, or undefined for an agentless global write.
 * @returns the provider's policy, or undefined on an unconfined composition without a provider.
 * @throws FsError with `FS_SANDBOX_DENIED` for a read-only policy.
 */
export function resolveSessionStorePolicy(ctx: Context, session: Session | undefined): SandboxExecutionPolicy | undefined {
  const policy = ctx.get('sandboxPolicy')?.resolve(session === undefined ? {} : { session })
  if (policy?.mode === 'read-only') throw new FsError(sandboxDenialMarker('read-only'), 'FS_SANDBOX_DENIED')
  return policy
}

/** Keep document names portable even when the current provider accepts Windows device names. */
function documentPath(input: string): string {
  const name = input.trim()
  const invalid = () => new FsError(`Invalid relative document path: ${JSON.stringify(input)}`, 'FS_INVALID_ARGUMENT')
  if (/^[\\/~]/u.test(name)) throw invalid()
  const parts: string[] = []
  for (const part of name.split(/[\\/]+/u)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (parts.pop() === undefined) throw invalid()
      continue
    }
    if (/^[$%]|[<>:"|?*\u0000-\u001f]|[ .]$/u.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part)) {
      throw invalid()
    }
    parts.push(part)
  }
  const path = parts.join('/')
  if (!path || path.length > 240 || parts.length > 32) throw invalid()
  return path
}

/** The nearest Git project owns workspace documents; outside Git the session directory owns them. */
async function documentTarget(ctx: Context, session: Session | undefined, input: string, options: DocumentOptions) {
  const path = documentPath(input)
  const { fs, systemEnvironment: env } = ctx
  const { signal } = options
  const resolveOptions = signal === undefined ? {} : { signal }
  let root: FsTarget
  if (options.scope === 'global') {
    root = await fs.resolve(env.dshHome(), resolveOptions)
  } else {
    const owner = requireRefreshSession(session, 'Workspace document access')
    const { cwd } = owner.header
    if (cwd === undefined) throw new SandboxSessionCwdError(owner.id)
    const start = fs.processPath(await fs.resolve(cwd, resolveOptions))
    let directory = start
    for (;;) {
      const marker = await fs.resolve(env.join(directory, '.git'), resolveOptions)
      if (await fs.stat(marker, signal) !== undefined) break
      const parent = env.path.dirname(directory)
      if (parent === directory) {
        directory = start
        break
      }
      directory = parent
    }
    root = await fs.resolve(env.join(directory, '.dsh'), resolveOptions)
    if (!env.isUnder(directory, fs.processPath(root))) {
      throw new FsError('The .dsh directory resolves outside the project', 'FS_INVALID_ARGUMENT')
    }
  }
  const target = await fs.resolve(env.join(fs.processPath(root), path), resolveOptions)
  if (!fs.contains(root, target) || root.targetKey === target.targetKey) {
    throw new FsError(`Document must resolve below its root: ${path}`, 'FS_INVALID_ARGUMENT')
  }
  return { path, root, target }
}

/**
 * Read a text document without creating its parent directories.
 * @param ctx - context with `fs` and `systemEnvironment`.
 * @param session - owning session, or undefined for global documents.
 * @param path - path relative to the selected root.
 * @param options - scope and cancellation.
 * @returns the normalized path, plus text and version when the file exists.
 * @throws FsError for non-files, invalid paths or failed reads.
 */
export async function readDocument(
  ctx: Context,
  session: Session | undefined,
  path: string,
  options: DocumentOptions = {},
): Promise<{ path: string; text?: string; version?: string }> {
  const { target, path: relative } = await documentTarget(ctx, session, path, options)
  const info = await ctx.fs.stat(target, options.signal)
  if (info === undefined) return { path: relative }
  if (info.type !== 'file') throw new FsError(`Not a regular file: ${relative}`, 'FS_NOT_REGULAR_FILE')
  const text = await ctx.fs.readText(target, options.signal)
  return { path: relative, text, version: info.version }
}

/**
 * Atomically create a document or replace exactly the version the caller observed.
 * @param ctx - context with `fs`, `systemEnvironment` and optional `sandboxPolicy`.
 * @param session - owning session, or undefined for global documents.
 * @param path - path relative to the selected root.
 * @param content - complete replacement text.
 * @param options - scope, cancellation and the observed version, if any.
 * @returns the normalized path and the version after publication.
 * @throws FsError for denied writes, existing create targets, or stale or missing replacements.
 */
export async function writeDocument(
  ctx: Context,
  session: Session | undefined,
  path: string,
  content: string,
  options: DocumentWriteOptions = {},
): Promise<{ path: string; version: string }> {
  const { expected, signal } = options
  if (expected === '') throw new FsError('A replacement needs a nonempty observed version', 'FS_INVALID_ARGUMENT')
  const { root, target, path: relative } = await documentTarget(ctx, session, path, options)
  let policy = resolveSessionStorePolicy(ctx, session)
  if (options.scope === 'global' && policy?.mode === 'workspace-write') {
    const grants = policy.fsAdditionalWritableRoots ?? []
    policy = { ...policy, fsAdditionalWritableRoots: [...grants, ctx.fs.processPath(root)] }
  }
  const intent: FsWriteIntent = expected === undefined
    ? { kind: 'createIfAbsent' }
    : { kind: 'replaceIfVersion', version: FsVersion(expected) }
  try {
    const result = await ctx.fs.writeText(target, content, { createMode: 0o644, expected: intent }, signal, policy)
    return { path: relative, version: result.version }
  } catch (error) {
    if (!(error instanceof FsError)) throw error
    if (expected === undefined && error.code === 'FS_NOT_OBSERVED') {
      throw new FsError(`Already exists: ${relative}; read it before replacing it`, 'FS_ALREADY_EXISTS', { cause: error })
    }
    if (expected !== undefined && error.code === 'FS_STALE_VERSION' && await ctx.fs.stat(target, signal) === undefined) {
      throw new FsError(`Removed since the last read: ${relative}`, 'FS_NOT_FOUND', { cause: error })
    }
    throw error
  }
}
