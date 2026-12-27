/**
 * Bridge from model-facing filesystem tools to the soft `ctx.toolPolicy`
 * service.
 *
 * This check lives in the tool layer, not in `ctx.fs`: `ctx.fs` also serves the
 * Web file preview, workspace-files, attachments, skills, and agent
 * instructions, and a global read policy there would break those internal
 * consumers. Tools call this after resolving a target, so the service sees the
 * canonical process path for the exact file the tool is about to touch.
 *
 * With no `toolPolicy` mounted the function is a no-op: the existing tool
 * behavior is unchanged.
 *
 * @module @deepseek-ai/dsh-tool-fs/policy
 */

import type { Context } from '@deepseek-ai/cordis'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
// Type-only: pulls in the `ctx.feature` declaration so `ctx.get(FEATURE_SERVICE)` is typed.
import type {} from '@deepseek-ai/dsh-feature'
import { FEATURE_SERVICE } from '@deepseek-ai/dsh-feature/constant'

/** The file access operation a soft policy may deny. */
type FileAccessOperation = 'read' | 'write' | 'list'

/**
 * Structural view of the optional soft-policy service. The tool-fs package
 * depends only on this shape, so a separate policy provider can attach to the
 * tool layer without a package dependency in either direction.
 */
interface FileAccessPolicy {
  /**
   * Deny one resolved file-tool target under the active profile.
   * @param operation - read, write, or list.
   * @param path - the canonical process path of the target.
   * @param exec - the calling tool execution.
   */
  assertFileAccess(operation: FileAccessOperation, path: string, exec: ToolExecution): void
}

/**
 * Enforce the active soft tool policy for one file-tool target.
 * @param ctx - plugin context that may carry `ctx.toolPolicy`.
 * @param exec - the calling tool execution (its agent selects the profile).
 * @param operation - read, write, or list.
 * @param target - the resolved filesystem target.
 * @throws {FsError} `FS_POLICY_DENIED` when the profile denies the target.
 */
export function assertFilePolicy(
  ctx: Context,
  exec: ToolExecution,
  operation: FileAccessOperation,
  target: FsTarget,
): void {
  // BEGIN uitstalie-deepseek-flash, 2026/12/08, feature gate: the bridge is branch code
  if (ctx.get(FEATURE_SERVICE)?.isEnabled('softToolPolicy') !== true) return
  // END uitstalie-deepseek-flash
  // The optional provider is looked up by name; compositions without one read it as absent.
  const policy = ctx.get('toolPolicy') as FileAccessPolicy | undefined
  if (policy === undefined) return
  policy.assertFileAccess(operation, ctx.fs.processPath(target), exec)
}
