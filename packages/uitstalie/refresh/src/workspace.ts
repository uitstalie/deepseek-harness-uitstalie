/**
 * Filesystem and caller-workspace helpers for refresh: workspace containment, byte reads, and caller resolution.
 * @module @deepseek-ai/dsh-refresh/workspace
 */

import type { Context } from '@deepseek-ai/cordis'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-workspace'
import { RefreshToolError } from './errors.ts'

/** Read the complete bytes of one regular file without a content cap. */
const UNBOUNDED_FILE_BYTES = Number.MAX_SAFE_INTEGER

/** One opened workspace root and its provider. */
export interface WorkspaceFs {
  /** Filesystem provider used for every read and existence probe. */
  readonly fs: FileSystem
  /** Canonical workspace root target. */
  readonly root: FsTarget
  /** Workspace root path used as the relative base. */
  readonly workspacePath: string
}

/** One resolved caller workspace identity. */
export interface ResolvedCallerWorkspace {
  /** Registered workspace id. */
  readonly id: string
  /** Registered workspace root path. */
  readonly path: string
}

/**
 * Resolve the calling Session's own registered workspace. There is no requested
 * workspace parameter: a caller never addresses another workspace through refresh.
 * @param ctx - context that may carry `workspaceRegistry` and `fs`.
 * @param session - calling session.
 * @param signal - cancellation for canonical path resolution.
 * @returns the caller's workspace, or undefined when no registry accounts for it.
 */
export async function resolveCallerWorkspace(
  ctx: Context,
  session: Session,
  signal?: AbortSignal,
): Promise<ResolvedCallerWorkspace | undefined> {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined) return undefined
  const all = registry.list()
  const accounted = all.find(workspace => workspace.sessionIds.some(id => String(id) === String(session.id)))
  if (accounted !== undefined) {
    return {
      id: String(accounted.id),
      path: registry.environments.mainDirectory(accounted.defaultEnvironmentId),
    }
  }
  const cwd = session.header.cwd
  if (cwd === undefined) return undefined
  const fs = ctx.get('fs')
  if (fs === undefined) {
    const match = all.find(workspace => registry.environments.mainDirectory(workspace.defaultEnvironmentId) === cwd)
    return match === undefined ? undefined : { id: String(match.id), path: registry.environments.mainDirectory(match.defaultEnvironmentId) }
  }
  try {
    const cwdTarget = await fs.resolve(cwd, signal === undefined ? {} : { signal })
    for (const workspace of all) {
      const workspaceTarget = await fs.resolve(
        registry.environments.mainDirectory(workspace.defaultEnvironmentId),
        signal === undefined ? {} : { signal },
      )
      if (workspaceTarget.targetKey === cwdTarget.targetKey) {
        return { id: String(workspace.id), path: registry.environments.mainDirectory(workspace.defaultEnvironmentId) }
      }
    }
  } catch (error: unknown) {
    // An unresolvable session directory leaves the session without a registered workspace;
    // the caller reports that explicitly instead of guessing another workspace.
    if (error instanceof Error) return undefined
    throw error
  }
  return undefined
}

/**
 * Resolve and contain the calling agent's workspace root.
 * @param fs - filesystem provider.
 * @param workspacePath - registered workspace root path.
 * @param signal - cancellation for resolution and stat.
 * @returns the workspace filesystem context.
 */
export async function openWorkspace(fs: FileSystem, workspacePath: string, signal: AbortSignal): Promise<WorkspaceFs> {
  const root = await fs.resolve(workspacePath, { cwd: workspacePath, signal })
  const info = await fs.stat(root, signal)
  if (info === undefined) {
    throw new RefreshToolError(`workspace root "${workspacePath}" does not exist`, 'REFRESH_WORKSPACE_UNAVAILABLE')
  }
  if (info.type !== 'directory') {
    throw new RefreshToolError(`workspace root "${workspacePath}" is not a directory`, 'REFRESH_WORKSPACE_UNAVAILABLE')
  }
  return { fs, root, workspacePath }
}

/**
 * Resolve one workspace-relative path and confirm it stays inside the workspace.
 * @param workspace - opened workspace context.
 * @param relativePath - workspace-relative path using forward slashes.
 * @param signal - cancellation for resolution.
 * @returns the resolved target inside the workspace.
 */
export async function resolveWorkspaceTarget(
  workspace: WorkspaceFs,
  relativePath: string,
  signal: AbortSignal,
): Promise<FsTarget> {
  const target = await workspace.fs.resolve(relativePath, { cwd: workspace.workspacePath, signal })
  if (!workspace.fs.contains(workspace.root, target)) {
    throw new RefreshToolError(`path "${relativePath}" escapes the workspace`, 'REFRESH_TARGET_INVALID')
  }
  return target
}

/**
 * Read all raw bytes of a regular file without decoding.
 * @param fs - filesystem provider.
 * @param target - resolved regular file target.
 * @param signal - cancellation for the read.
 * @returns the exact file bytes.
 */
export async function readFileBytes(fs: FileSystem, target: FsTarget, signal: AbortSignal): Promise<Uint8Array> {
  return await fs.readBytes(target, signal, UNBOUNDED_FILE_BYTES)
}
