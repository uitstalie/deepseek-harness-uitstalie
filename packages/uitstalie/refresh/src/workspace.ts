/**
 * Registered-workspace resolution and the read-only workspace view passed to
 * refresh owner callbacks.
 * @module @deepseek-ai/dsh-refresh/workspace
 */

import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-workspace'
import { RefreshError } from './errors.ts'
import { normalizeWorkspacePath } from './paths.ts'
import type { RefreshDirectoryEntry, RefreshWorkspaceContext } from './types.ts'

/** Resolved registered workspace of one calling Session. */
export interface ResolvedRefreshWorkspace {
  /** Absolute workspace root path. */
  readonly root: string
  /** Canonical resolved root target. */
  readonly target: FsTarget
}

/**
 * Resolve the registered workspace that owns the calling Session.
 * @param ctx - context carrying the filesystem and optional workspace registry.
 * @param session - calling Session.
 * @param signal - cancellation.
 * @returns the workspace root and its resolved target.
 * @throws RefreshError when the registry is unavailable or the Session belongs to no registered workspace.
 */
export async function resolveRegisteredWorkspace(
  ctx: Context,
  session: Session,
  signal: AbortSignal,
): Promise<ResolvedRefreshWorkspace> {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined) {
    throw new RefreshError('REFRESH_WORKSPACE_UNAVAILABLE', 'refresh requires the mounted workspace registry')
  }
  const rows = registry.list()
  if (!Array.isArray(rows)) {
    throw new RefreshError('REFRESH_WORKSPACE_UNAVAILABLE', 'workspaceRegistry.list() did not return an array')
  }
  const directoryOf = (workspace: (typeof rows)[number]): string =>
    registry.environments.mainDirectory(workspace.defaultEnvironmentId)
  let workspace = rows.find(row => row.sessionIds.some(id => String(id) === String(session.id)))
  if (workspace === undefined) {
    const cwd = session.header.cwd
    if (cwd !== undefined) {
      const cwdTarget = await ctx.fs.resolve(cwd, { signal })
      for (const row of rows) {
        const target = await ctx.fs.resolve(directoryOf(row), { signal })
        if (target.targetKey === cwdTarget.targetKey) {
          workspace = row
          break
        }
      }
    }
  }
  if (workspace === undefined) {
    throw new RefreshError(
      'REFRESH_WORKSPACE_UNAVAILABLE',
      `session ${String(session.id)} belongs to no registered workspace`,
    )
  }
  const root = directoryOf(workspace)
  const target = await ctx.fs.resolve(root, { signal })
  return { root, target }
}

/**
 * Resolve one workspace-relative path while refusing parent segments, symlink
 * components, and targets outside the canonical workspace root.
 * @param ctx - context carrying the filesystem.
 * @param root - absolute workspace root.
 * @param rootTarget - canonical root target.
 * @param relativePath - workspace-relative path; empty means the root.
 * @param signal - cancellation.
 * @returns the normalized path and resolved target.
 * @throws RefreshError `REFRESH_PATH_REJECTED` for an outside or symlinked path.
 */
export async function resolveWorkspaceTarget(
  ctx: Context,
  root: string,
  rootTarget: FsTarget,
  relativePath: string,
  signal: AbortSignal,
): Promise<{ readonly path: string; readonly target: FsTarget }> {
  const path = normalizeWorkspacePath(relativePath, true)
  if (path !== '') {
    let prefix = ''
    for (const segment of path.split('/')) {
      prefix = prefix === '' ? segment : `${prefix}/${segment}`
      const info = await ctx.fs.lstat(prefix, { cwd: root }, signal)
      if (info?.type === 'symlink') {
        throw new RefreshError('REFRESH_PATH_REJECTED', `workspace path crosses a symbolic link: ${prefix}`)
      }
      if (info === undefined) break
    }
  }
  const target = await ctx.fs.resolve(path === '' ? root : join(root, path), { signal })
  if (!ctx.fs.contains(rootTarget, target)) {
    throw new RefreshError('REFRESH_PATH_REJECTED', `workspace path leaves the workspace root: ${path}`)
  }
  return { path, target }
}

/**
 * Build the read-only workspace view for one refresh call.
 * @param ctx - context carrying the filesystem.
 * @param root - absolute workspace root.
 * @param rootTarget - canonical root target.
 * @param signal - cancellation.
 * @returns the read-only view.
 */
export function createWorkspaceView(
  ctx: Context,
  root: string,
  rootTarget: FsTarget,
  signal: AbortSignal,
): RefreshWorkspaceContext {
  const resolve = async (relativePath: string): Promise<{ readonly path: string; readonly target: FsTarget }> =>
    resolveWorkspaceTarget(ctx, root, rootTarget, relativePath, signal)

  const readText = async (relativePath: string): Promise<string | undefined> => {
    const resolved = await resolve(relativePath)
    if (resolved.path === '') {
      throw new RefreshError('REFRESH_PATH_REJECTED', 'refresh cannot read the workspace root as a file')
    }
    const info = await ctx.fs.stat(resolved.target, signal)
    if (info === undefined) return undefined
    if (info.type !== 'file') {
      throw new RefreshError('REFRESH_PATH_REJECTED', `workspace path is not a regular file: ${resolved.path}`)
    }
    return await ctx.fs.readText(resolved.target, signal)
  }

  const listDirectory = async (relativePath = ''): Promise<readonly RefreshDirectoryEntry[]> => {
    const resolved = await resolve(relativePath)
    const info = await ctx.fs.stat(resolved.target, signal)
    if (info === undefined) return []
    if (info.type !== 'directory') {
      throw new RefreshError('REFRESH_PATH_REJECTED', `workspace path is not a directory: ${resolved.path}`)
    }
    const entries = await ctx.fs.listDir(resolved.target, signal)
    const result: RefreshDirectoryEntry[] = []
    for (const entry of entries) {
      const childPath = resolved.path === '' ? entry.name : `${resolved.path}/${entry.name}`
      const info = await ctx.fs.lstat(childPath, { cwd: root }, signal)
      const type = info?.type ?? entry.type
      result.push({ name: entry.name, type, relativePath: childPath })
    }
    return result.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
  }

  const pathExists = async (relativePath: string): Promise<boolean> => {
    const resolved = await resolve(relativePath)
    return (await ctx.fs.stat(resolved.target, signal)) !== undefined
  }

  return { signal, readText, listDirectory, pathExists }
}
