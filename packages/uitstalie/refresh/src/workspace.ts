/**
 * Filesystem access helpers for refresh: workspace containment, byte reads, and raw SHA-256.
 * @module @deepseek-ai/dsh-refresh/workspace
 */

import { createHash } from 'node:crypto'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import { RefreshToolError } from './errors.ts'

/** Read the complete bytes of one regular file without a content cap. */
const UNBOUNDED_FILE_BYTES = Number.MAX_SAFE_INTEGER

/** One opened workspace root and its provider. */
export interface WorkspaceFs {
  /** Filesystem provider used for every read and state write. */
  readonly fs: FileSystem
  /** Canonical workspace root target. */
  readonly root: FsTarget
  /** Workspace root path used as the relative base. */
  readonly workspacePath: string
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

/**
 * Compute a lowercase SHA-256 hex digest of raw bytes.
 * @param bytes - exact bytes to hash.
 * @returns 64-character lowercase hex digest.
 */
export function sha256HexBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Compute a lowercase SHA-256 hex digest of UTF-8 text.
 * @param text - text to encode and hash as UTF-8.
 * @returns 64-character lowercase hex digest.
 */
export function sha256HexText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * Render one thrown value as a readable diagnostic.
 * @param error - thrown value.
 * @returns the error message or its string form.
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
