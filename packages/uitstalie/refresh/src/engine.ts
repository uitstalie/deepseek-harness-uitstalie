/**
 * Refresh reconciliation, per-workspace serialization, deterministic
 * comparison, atomic writes, and generated-content archiving.
 * @module @deepseek-ai/dsh-refresh/engine
 */

import { dirname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { resolveSessionStorePolicy } from '@deepseek-ai/dsh-store-atom'
import { RefreshError } from './errors.ts'
import { ownerOwnsPath } from './paths.ts'
import type {
  RefreshFileProposal,
  RefreshItemResult,
  RefreshOwner,
  RefreshOwnerResult,
  RefreshResultValue,
} from './types.ts'
import {
  createWorkspaceView,
  resolveRegisteredWorkspace,
  resolveWorkspaceTarget,
} from './workspace.ts'

/** Archive directory for removed FWK-generated content. */
export const GENERATED_ARCHIVE_DIRECTORY = '.dsh/workspace/archive'

/** Per-workspace serialization chains keyed by canonical root path. */
export type WorkspaceLocks = Map<string, Promise<void>>

/** Resolved sandbox execution policy for one calling Session. */
type RefreshPolicy = ReturnType<typeof resolveSessionStorePolicy>

/** Run one operation after any earlier refresh on the same workspace settles. */
async function withWorkspaceLock<T>(locks: WorkspaceLocks, key: string, run: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const tail = previous.then(() => gate, () => gate)
  locks.set(key, tail)
  await previous.catch(() => undefined)
  try {
    return await run()
  } finally {
    release()
    if (locks.get(key) === tail) locks.delete(key)
  }
}

/** Render one blocked item. */
function blockedItem(owner: string, path: string, summary: string, reason: string): RefreshItemResult {
  return { owner, path, outcome: 'blocked', summary, reason }
}

/** Create missing parent directories of one workspace-relative path. */
async function ensureParent(
  ctx: Context,
  root: string,
  rootTarget: Awaited<ReturnType<Context['fs']['resolve']>>,
  relativePath: string,
  signal: AbortSignal,
  policy: RefreshPolicy,
): Promise<void> {
  const parent = dirname(relativePath)
  if (parent === '.' || parent === '') return
  const resolved = await resolveWorkspaceTarget(ctx, root, rootTarget, parent, signal)
  const info = await ctx.fs.stat(resolved.target, signal)
  if (info === undefined) {
    await ctx.fs.mkdir(resolved.target, signal, policy)
    return
  }
  if (info.type !== 'directory') {
    throw new RefreshError('REFRESH_PATH_REJECTED', `workspace path parent is not a directory: ${parent}`)
  }
}

/** Create one required directory under the workspace. */
async function ensureDirectory(
  ctx: Context,
  root: string,
  rootTarget: Awaited<ReturnType<Context['fs']['resolve']>>,
  relativePath: string,
  signal: AbortSignal,
  policy: RefreshPolicy,
): Promise<void> {
  const resolved = await resolveWorkspaceTarget(ctx, root, rootTarget, relativePath, signal)
  if (resolved.path === '') return
  const info = await ctx.fs.stat(resolved.target, signal)
  if (info !== undefined) {
    if (info.type !== 'directory') {
      throw new RefreshError('REFRESH_PATH_REJECTED', `workspace path is not a directory: ${relativePath}`)
    }
    return
  }
  await ctx.fs.mkdir(resolved.target, signal, policy)
}

/** Write one owner-proposed file, or report it unchanged. */
async function applyProposal(
  ctx: Context,
  root: string,
  rootTarget: Awaited<ReturnType<Context['fs']['resolve']>>,
  owner: RefreshOwner,
  proposal: RefreshFileProposal,
  signal: AbortSignal,
  policy: RefreshPolicy,
): Promise<RefreshItemResult> {
  const ownerId = owner.id
  if (proposal.blocked !== undefined) {
    return blockedItem(ownerId, proposal.path, proposal.summary, proposal.blocked)
  }
  let resolved: Awaited<ReturnType<typeof resolveWorkspaceTarget>>
  try {
    resolved = await resolveWorkspaceTarget(ctx, root, rootTarget, proposal.path, signal)
  } catch (error: unknown) {
    return blockedItem(ownerId, proposal.path, proposal.summary, error instanceof Error ? error.message : String(error))
  }
  if (!ownerOwnsPath(owner, resolved.path)) {
    return blockedItem(ownerId, resolved.path, proposal.summary, `target path is not owned by owner ${ownerId}`)
  }
  if (proposal.remove === true) {
    return await removeProposal(ctx, root, rootTarget, ownerId, proposal, resolved, signal, policy)
  }
  if (proposal.content === undefined) {
    return blockedItem(ownerId, resolved.path, proposal.summary, 'owner returned neither desired content nor removal')
  }
  try {
    const info = await ctx.fs.stat(resolved.target, signal)
    if (info !== undefined && info.type !== 'file') {
      return blockedItem(ownerId, resolved.path, proposal.summary, 'target exists and is not a regular file')
    }
    const current = info === undefined ? undefined : await ctx.fs.readText(resolved.target, signal)
    if (current === proposal.content) {
      return { owner: ownerId, path: resolved.path, outcome: 'unchanged', summary: proposal.summary }
    }
    await ensureParent(ctx, root, rootTarget, resolved.path, signal, policy)
    if (info === undefined) {
      await ctx.fs.writeText(resolved.target, proposal.content, {
        createMode: 0o644,
        expected: { kind: 'createIfAbsent' },
      }, signal, policy)
      return { owner: ownerId, path: resolved.path, outcome: 'created', summary: proposal.summary }
    }
    await ctx.fs.writeText(resolved.target, proposal.content, {
      createMode: 0o644,
      expected: { kind: 'replaceIfVersion', version: info.version },
    }, signal, policy)
    return { owner: ownerId, path: resolved.path, outcome: 'updated', summary: proposal.summary }
  } catch (error: unknown) {
    return blockedItem(
      ownerId,
      resolved.path,
      proposal.summary,
      `write failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/** Select the first unused archive path preserving the removed file's relative path. */
async function nextArchivePath(
  ctx: Context,
  root: string,
  rootTarget: Awaited<ReturnType<Context['fs']['resolve']>>,
  removedPath: string,
  signal: AbortSignal,
): Promise<{ readonly relativePath: string; readonly target: Awaited<ReturnType<Context['fs']['resolve']>> }> {
  const base = `${GENERATED_ARCHIVE_DIRECTORY}/${removedPath}`
  for (let suffix = 0; suffix < 1000; suffix += 1) {
    const relativePath = suffix === 0 ? base : `${base}.${String(suffix)}`
    const resolved = await resolveWorkspaceTarget(ctx, root, rootTarget, relativePath, signal)
    const info = await ctx.fs.stat(resolved.target, signal)
    if (info === undefined) return { relativePath, target: resolved.target }
  }
  throw new RefreshError('REFRESH_PATH_REJECTED', `cannot choose an unused archive path for ${removedPath}`)
}

/** Archive and remove one obsolete generated file. */
async function removeProposal(
  ctx: Context,
  root: string,
  rootTarget: Awaited<ReturnType<Context['fs']['resolve']>>,
  ownerId: string,
  proposal: RefreshFileProposal,
  resolved: Awaited<ReturnType<typeof resolveWorkspaceTarget>>,
  signal: AbortSignal,
  policy: RefreshPolicy,
): Promise<RefreshItemResult> {
  try {
    const info = await ctx.fs.stat(resolved.target, signal)
    if (info === undefined) {
      return { owner: ownerId, path: resolved.path, outcome: 'unchanged', summary: proposal.summary }
    }
    if (info.type !== 'file') {
      return blockedItem(ownerId, resolved.path, proposal.summary, 'generated target is not a regular file')
    }
    const content = await ctx.fs.readText(resolved.target, signal)
    const archive = await nextArchivePath(ctx, root, rootTarget, resolved.path, signal)
    await ensureParent(ctx, root, rootTarget, archive.relativePath, signal, policy)
    await ctx.fs.writeText(archive.target, content, {
      createMode: 0o644,
      expected: { kind: 'createIfAbsent' },
    }, signal, policy)
    await ctx.fs.deleteFile(resolved.target, { version: info.version }, signal, policy)
    return {
      owner: ownerId,
      path: resolved.path,
      outcome: 'removed',
      summary: proposal.summary,
      archivePath: archive.relativePath,
    }
  } catch (error: unknown) {
    return blockedItem(
      ownerId,
      resolved.path,
      proposal.summary,
      `remove failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/** Apply one owner's callback result. */
async function applyOwnerResult(
  ctx: Context,
  root: string,
  rootTarget: Awaited<ReturnType<Context['fs']['resolve']>>,
  owner: RefreshOwner,
  result: RefreshOwnerResult,
  signal: AbortSignal,
  policy: RefreshPolicy,
  seen: Map<string, string>,
): Promise<RefreshItemResult[]> {
  const items: RefreshItemResult[] = []
  for (const directory of result.directories ?? []) {
    try {
      await ensureDirectory(ctx, root, rootTarget, directory, signal, policy)
    } catch (error: unknown) {
      items.push(blockedItem(owner.id, directory, 'required directory could not be created', error instanceof Error ? error.message : String(error)))
    }
  }
  for (const proposal of result.files) {
    const already = seen.get(proposal.path)
    if (already !== undefined) {
      items.push(blockedItem(owner.id, proposal.path, proposal.summary, `target path is already claimed by owner ${already}`))
      continue
    }
    seen.set(proposal.path, owner.id)
    items.push(await applyProposal(ctx, root, rootTarget, owner, proposal, signal, policy))
  }
  return items
}

/**
 * Execute one refresh call for the calling Session's registered workspace.
 * @param ctx - context carrying the filesystem, workspace registry, and policy provider.
 * @param owners - registered owners in registration order.
 * @param session - calling Session.
 * @param signal - cancellation.
 * @param locks - per-workspace serialization chains.
 * @returns item results in owner order.
 */
export async function executeRefresh(
  ctx: Context,
  owners: readonly RefreshOwner[],
  session: Session,
  signal: AbortSignal,
  locks: WorkspaceLocks,
): Promise<RefreshResultValue> {
  const workspace = await resolveRegisteredWorkspace(ctx, session, signal)
  return await withWorkspaceLock(locks, workspace.root, async () => {
    const view = createWorkspaceView(ctx, workspace.root, workspace.target, signal)
    const policy = resolveSessionStorePolicy(ctx, session)
    const items: RefreshItemResult[] = []
    const seen = new Map<string, string>()
    for (const owner of owners) {
      let result: RefreshOwnerResult
      try {
        result = await owner.reconcile(view)
      } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : String(error)
        for (const file of owner.ownedFiles) {
          items.push(blockedItem(owner.id, file, 'owner callback failed', reason))
        }
        continue
      }
      items.push(...await applyOwnerResult(
        ctx, workspace.root, workspace.target, owner, result, signal, policy, seen,
      ))
    }
    return { items }
  })
}
