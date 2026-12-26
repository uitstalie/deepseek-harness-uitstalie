/**
 * Derives workspace, extra and platform temp roots for Seatbelt and filesystem checks. Linux runners
 * express grants separately through mounts and launcher flags.
 * @see [Modes and enforcement](../README.md#modes-and-enforcement)
 * @module dsh-sandbox/roots
 */

import { realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, relative } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SandboxExecutionPolicy } from './index.ts'

/** A workspace root or explicit directory grant cannot be enforced without changing the caller's selected path. */
export class SandboxInvalidRootError extends HarnessError {
  /**
   * @param path - the rejected path, as the caller spelled it.
   * @param detail - why the path cannot be enforced.
   * @param subject - the role of the path in the policy, as the message names it.
   */
  constructor(path: string, detail: string, subject = 'additional writable directory') {
    super(`Invalid ${subject} ${JSON.stringify(path)}: ${detail}`, 'SANDBOX_INVALID_ROOT')
    this.name = 'SandboxInvalidRootError'
  }
}

/**
 * A live Session has no recorded working directory, so the policy cannot pick
 * the boundary its filesystem operations are confined to.
 *
 * Substituting the deployment root would enforce a boundary the Session never
 * chose and hide that its working directory is unknown; only an agentless call
 * (no Session) uses the configured root.
 */
export class SandboxSessionCwdError extends HarnessError {
  /**
   * @param sessionId - the Session whose working directory is missing.
   */
  constructor(sessionId: string) {
    super(
      `Session ${JSON.stringify(sessionId)} has no recorded working directory, so the sandbox policy `
      + 'cannot choose a workspace root. Set the working directory for that Session or start a new Session.',
      'SANDBOX_SESSION_CWD_MISSING',
    )
    this.name = 'SandboxSessionCwdError'
  }
}

/** Resolve existing directories, rejecting aliases that differ under the host's path comparison. */
function additionalRoot(path: string): string {
  let physical: string
  let directory: boolean
  try {
    physical = realpathSync.native(path)
    directory = statSync(physical).isDirectory()
  } catch (error) {
    throw new SandboxInvalidRootError(path, `cannot read the directory: ${String(error)}`)
  }
  if (!directory) throw new SandboxInvalidRootError(path, 'expected an existing directory')
  if (relative(path, physical) !== '') {
    throw new SandboxInvalidRootError(path, `use the physical directory path ${JSON.stringify(physical)}; symlinked grants are not supported`)
  }
  return physical
}

/**
 * Resolve a granted root to the path the enforcement layer actually compares:
 * canonical (symlinks resolved), because both Seatbelt filters and the fs
 * fence's containment check match resolved paths — `/tmp` IS `/private/tmp`
 * on darwin, and an as-spelled grant would match nothing.
 * @param path - the root as configured or platform-reported.
 * @returns the canonical path, or the spelling as-is when resolution fails
 *   (a missing root matches nothing until it exists — the conservative
 *   outcome; inventing a fallback would grant a path the caller never named).
 */
export function canonicalPath(path: string): string {
  try {
    // Node's JavaScript realpath implementation lexically collapses `..`
    // before resolving a preceding symlink on some platforms. The native
    // implementation follows the filesystem's component-by-component lookup,
    // matching chdir/spawn and the enforcement layers this identity feeds.
    return realpathSync.native(path)
  } catch {
    // realpathSync.native failed: the path (or a prefix) is missing or unreadable.
    return path
  }
}

/**
 * The workspace-owned writable roots — the policy's workspace root plus its
 * explicit extra directories, as a canonical, deduplicated allow-list. Both
 * the workspace and every extra root are included by the filesystem fence and
 * POSIX process backends; Windows process confinement ignores extra roots.
 * This derivation is separate from each backend's platform temp policy (Seatbelt and the fs
 * fence use {@link writableRoots}; bwrap and Landlock add their own temp
 * grants).
 * @param policy - the file-effect policy to derive the allow-list from.
 * @returns the canonical workspace-owned roots; empty under `read-only`.
 * @throws {SandboxInvalidRootError} An extra root cannot be inspected, is not a directory, or uses a symlink.
 */
export function workspaceWritableRoots(policy: SandboxExecutionPolicy): string[] {
  if (policy.mode !== 'workspace-write') return []
  const additional = (policy.additionalWritableRoots ?? []).map(additionalRoot)
  return [...new Set([canonicalPath(policy.workspaceRoot), ...additional])]
}

/**
 * The roots one confined execution may WRITE under — the mode's meaning as a
 * canonical, deduplicated allow-list. `read-only` allows nothing;
 * `workspace-write` allows the policy's workspace root, its explicit extra
 * directories, the host `/tmp`, and the per-user platform temp dir
 * (`os.tmpdir()` — the real temp area for mkstemp-family tools; omitting it
 * would deny what the mode promises).
 * @param policy - the file-effect policy to derive the allow-list from.
 * @returns the canonical writable roots; empty exactly under `read-only`.
 */
export function writableRoots(policy: SandboxExecutionPolicy): string[] {
  if (policy.mode !== 'workspace-write') return []
  return [...new Set([...workspaceWritableRoots(policy), canonicalPath('/tmp'), canonicalPath(tmpdir())])]
}

/**
 * Validate one filesystem-fence-only grant. Unlike an explicit extra root, an
 * unusable entry must not fail the whole policy (a registered workspace can be
 * removed at any time), so this returns `undefined` instead of throwing: the
 * fence then simply does not grant that path. Symlinked spellings are refused
 * for the same reason `additionalRoot` refuses them — a grant must name the
 * physical directory it was meant to cover.
 * @param path - the candidate directory as the provider supplied it.
 * @returns the canonical physical path, or `undefined` when it cannot be granted.
 */
function fsAdditionalRoot(path: string): string | undefined {
  if (!isAbsolute(path) || path.includes('\0')) return undefined
  try {
    const physical = realpathSync.native(path)
    if (!statSync(physical).isDirectory()) return undefined
    return relative(path, physical) === '' ? physical : undefined
  } catch {
    return undefined
  }
}

/**
 * The roots the in-process filesystem fence may WRITE under: the ordinary
 * `workspace-write` allow-list plus the policy's filesystem-only extra grants.
 * Shell and terminal backends keep using {@link writableRoots}, so a
 * capability can hand files to a directory without widening process
 * confinement. Unusable fs grants are skipped; `read-only` grants nothing.
 * @param policy - the file-effect policy to derive the fence's allow-list from.
 * @returns the canonical, deduplicated roots.
 */
export function fsWritableRoots(policy: SandboxExecutionPolicy): string[] {
  if (policy.mode !== 'workspace-write') return []
  const extra = (policy.fsAdditionalWritableRoots ?? [])
    .map(fsAdditionalRoot)
    .filter((root): root is string => root !== undefined)
  return [...new Set([...writableRoots(policy), ...extra])]
}
