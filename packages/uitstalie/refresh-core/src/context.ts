/**
 * Caller identity, workspace, and hash helpers shared by the two refresh tools.
 * @module @deepseek-ai/dsh-refresh-core/context
 */

import { createHash } from 'node:crypto'
import { homedir, userInfo } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-workspace'
import { RefreshError } from './errors.ts'

/** One resolved workspace identity bound to a candidate. */
export interface ResolvedWorkspace {
  /** Registered workspace id. */
  readonly id: string
  /** Canonical workspace root path. */
  readonly path: string
}

/**
 * Compute the lowercase SHA-256 hex digest of exact text bytes.
 * @param text - exact content text.
 * @returns 64-character lowercase hex digest.
 */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * Resolve the local OS user identity candidates are bound to.
 * @returns a stable identity string, or undefined when the host cannot provide one.
 */
export function localRefreshUser(): string | undefined {
  try {
    const info = userInfo()
    const home = info.homedir.length > 0 ? info.homedir : homedir()
    if (info.username.length === 0 || home.length === 0) return undefined
    return `local:${info.username}:${home}`
  } catch {
    return undefined
  }
}

/**
 * Resolve the caller Session's own registered workspace. There is no requested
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
): Promise<ResolvedWorkspace | undefined> {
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
    if (error instanceof Error) return undefined
    throw error
  }
  return undefined
}

/**
 * Require the calling Session a refresh tool is bound to.
 * @param session - session supplied by the tool execution.
 * @param tool - tool name for the diagnostic.
 * @returns the calling session.
 * @throws RefreshError `REFRESH_SESSION_UNAVAILABLE` when absent.
 */
export function requireRefreshSession(session: Session | undefined, tool: string): Session {
  if (session === undefined) {
    throw new RefreshError(`${tool} requires an owning agent session`, 'REFRESH_SESSION_UNAVAILABLE')
  }
  return session
}
