/**
 * Bubblewrap (`bwrap`) argument builders and stderr diagnostics for running a
 * command under one file-effect {@link SandboxPolicy}.
 *
 * @module @deepseek-ai/dsh-util-bwrap
 */

import { existsSync } from 'node:fs'
import { homeWriteReadOnlyRoots, homeWriteWritableRoots, workspaceWritableRoots } from '@deepseek-ai/dsh-sandbox'
import type { RunnerFailureRule, SandboxPolicy } from '@deepseek-ai/dsh-sandbox'

/** The Bubblewrap executable, resolved through `PATH`. */
const BWRAP_PROGRAM = 'bwrap'

/**
 * Case-insensitive stderr substrings produced by a file effect that the
 * profile's read-only binds deny (the `EROFS` text).
 */
export const BWRAP_DENIAL_SIGNATURES: readonly string[] = ['read-only file system']

/**
 * Bubblewrap's fatal diagnostic prefix. The rule has no exit-code gate because
 * Bubblewrap does not reserve an exit status for its own failures.
 */
export const BWRAP_RUNNER_FAILURE_RULES: readonly RunnerFailureRule[] = [{ fatalSignatures: ['bwrap: '] }]

/**
 * Build the Bubblewrap profile arguments for one file-effect policy: a
 * read-only host root, a fresh `/dev`, and `/proc` from a private PID
 * namespace, with the sandbox ending when its parent exits. `workspace-write`
 * adds an ephemeral `/tmp` and a writable bind for each canonical
 * workspace-owned root.
 * @param policy - file-effect policy to express as Bubblewrap mounts.
 * @returns profile arguments before the trailing `--` separator and command argv.
 * @throws {SandboxInvalidRootError} A `workspace-write` extra root cannot be
 *   inspected, is not a directory, or uses a symlink.
 */
export function bwrapProfileArgs(policy: SandboxPolicy): string[] {
  const args = ['--ro-bind', '/', '/', '--dev', '/dev', '--unshare-pid', '--proc', '/proc', '--die-with-parent']
  if (policy.mode === 'workspace-write') {
    args.push('--tmpfs', '/tmp')
    for (const root of workspaceWritableRoots(policy)) args.push('--bind', root, root)
  }
  if (policy.mode === 'home-write') {
    // Every writable root (home, non-system drives on Windows, the session
    // workspace, temp exceptions) is bound read-write, then each exclusion is
    // rebound read-only: a later bind on a child wins over its parent mount.
    for (const root of homeWriteWritableRoots(policy)) {
      if (existsSync(root)) args.push('--bind', root, root)
    }
    for (const root of homeWriteReadOnlyRoots(policy)) {
      if (existsSync(root)) args.push('--ro-bind', root, root)
    }
  }
  return args
}

/**
 * Build the Bubblewrap runner invocation for one file-effect policy.
 * @param policy - file-effect policy to express as Bubblewrap mounts.
 * @returns the `bwrap` program and {@link bwrapProfileArgs}, before the
 *   trailing `--` separator and command argv.
 * @throws {SandboxInvalidRootError} A `workspace-write` extra root cannot be
 *   inspected, is not a directory, or uses a symlink.
 */
export function bwrapRunnerArgv(policy: SandboxPolicy): string[] {
  return [BWRAP_PROGRAM, ...bwrapProfileArgs(policy)]
}
