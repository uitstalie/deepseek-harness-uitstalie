/**
 * Read-only Remote surface over one workspace's `.dsh` rules.
 *
 * The Web sidebar shows a workspace's rules from the workspace row, where no
 * session need exist yet — so this namespace is addressed by workspace root
 * rather than by Session, unlike `workspaceFiles`. The root is checked against
 * the Host's workspace registry before anything is read, and every read goes
 * through `ctx.fs`, so a client can read the rules of workspaces the Host owns
 * and nothing else.
 * @module @deepseek-ai/dsh-tool-dsh-store/remote
 */

import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
// Type-only: resolves the workspace-registry service declaration.
import { WorkspaceId, type Workspace } from '@deepseek-ai/dsh-workspace'
import type { StoreRuleEntry, StoreRulesListing, StoreRuleText } from './types.ts'

/** Default per-file cap applied when the rule set is scanned and read. */
export const DEFAULT_MAX_RULE_BYTES = 256 * 1024

/** Deployment-tunable read limits for the sidebar rules surface. */
export const Config = z.object({
  maxRuleBytes: z.number().step(1).min(1).default(DEFAULT_MAX_RULE_BYTES),
})

/** Resolved limits the Remote receives after schema defaults apply. */
export interface StoreRulesRemoteConfig {
  readonly maxRuleBytes: number
}

/**
 * The workspace root of one workspace the Host resolved.
 *
 * A Remote method receives its arguments from the browser, so the workspace is
 * looked up by identity in the Host's own registry; the caller never supplies a
 * path and cannot name a directory the Host does not own.
 * @param root - the resolved workspace's main directory, or undefined when the id is unknown.
 * @param workspaceId - the id the caller asked for, echoed in the refusal.
 * @returns the canonical absolute workspace root.
 * @throws {RemoteError} `store/unknown-workspace` when the Host has no such workspace.
 */
export function workspaceRootOf(root: string | undefined, workspaceId: string): string {
  if (root === undefined) {
    throw new RemoteError('store/unknown-workspace', `"${workspaceId}" is not a workspace of this Host`, { workspaceId })
  }
  return resolve(root)
}

/**
 * The `.dsh` store root of one resolved workspace.
 * @param root - the resolved workspace's main directory, or undefined when the id is unknown.
 * @param workspaceId - the id the caller asked for, echoed in the refusal.
 * @param directoryName - store directory name; defaults to `.dsh`.
 * @returns the canonical `.dsh` root.
 * @throws {RemoteError} `store/unknown-workspace` when the Host has no such workspace.
 */
export function storeRootOfWorkspace(
  root: string | undefined,
  workspaceId: string,
  directoryName = '.dsh',
): string {
  return join(workspaceRootOf(root, workspaceId), directoryName)
}

/**
 * Drop the store directory prefix from a loader display path (`rules/x.md`).
 * @param displayPath - the loader's store-prefixed display path.
 * @param directoryName - store directory name; defaults to `.dsh`.
 * @returns the path relative to the store directory.
 */
export function storeRelativePath(displayPath: string, directoryName = '.dsh'): string {
  const prefix = `${directoryName}/`
  return displayPath.startsWith(prefix) ? displayPath.slice(prefix.length) : displayPath
}

/**
 * The `.dsh` store Remote namespace (`remote.dshStore`).
 *
 * Both methods only read: the mutating side stays the model-facing store tool,
 * so the sidebar cannot write a rule by accident.
 */
export default class StoreRulesRemote extends TypertRemoteService {
  static inject = ['workspaceRegistry', 'dshStore']
  static Config = Config

  private readonly maxRuleBytes: number

  /**
   * @param ctx - owning context carrying the filesystem and the workspace registry.
   * @param config - resolved read limits for this mount.
   */
  constructor(ctx: Context, config: StoreRulesRemoteConfig) {
    // dshStore is already the base data service; give this Remote its own
    // service key and only use dshStore as the wire namespace.
    super(ctx, 'dshStoreRules', { namespace: 'dshStore' })
    this.maxRuleBytes = config.maxRuleBytes
  }

  /** The workspace this Host resolved for one wire identity. */
  private workspaceOf(workspaceId: string): Workspace | undefined {
    return this.ctx.workspaceRegistry.get(WorkspaceId(workspaceId))
  }

  private workspaceRootOf(workspaceId: string): string | undefined {
    const workspace = this.workspaceOf(workspaceId)
    return workspace === undefined
      ? undefined
      : this.ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)
  }

  /**
   * List the rules of one workspace.
   *
   * The listing is the instruction loader's own retained set — same scan, same
   * cross-file content deduplication — so the panel shows exactly what reaches
   * the model.
   * @param workspaceId - identity of the workspace whose rules the client shows.
   * @param signal - gateway-supplied cancellation.
   * @returns the retained rule files in path order.
   * @throws {RemoteError} when this Host has no such workspace.
   */
  @Remote
  async listRules(workspaceId: string, signal: AbortSignal): Promise<StoreRulesListing> {
    const workspaceRoot = workspaceRootOf(this.workspaceRootOf(workspaceId), workspaceId)
    const scan = await this.ctx.dshStore.scanRules(workspaceRoot, {
      maxSourceBytes: this.maxRuleBytes,
      signal,
    })
    const entries: StoreRuleEntry[] = scan.files.map(file => ({
      path: storeRelativePath(file.displayPath, this.ctx.dshStore.directoryName),
      size: Buffer.byteLength(file.content, 'utf8'),
    }))
    return { root: this.ctx.dshStore.directoryName, entries }
  }

  /**
   * Read one rule of one workspace.
   * @param workspaceId - identity of the workspace whose rules the client shows.
   * @param path - rule path relative to the store directory, for example `rules/api.md`.
   * @param signal - gateway-supplied cancellation.
   * @returns the rule's complete text.
   * @throws {RemoteError} when the workspace is unknown, the path is not a rule path, or no rule exists there.
   */
  @Remote
  async readRule(workspaceId: string, path: string, signal: AbortSignal): Promise<StoreRuleText> {
    const workspaceRoot = workspaceRootOf(this.workspaceRootOf(workspaceId), workspaceId)
    const normalized = this.ctx.dshStore.normalizePath(path)
    if (!this.ctx.dshStore.isRulesPath(normalized)) {
      throw new RemoteError('store/invalid-rule-path', `"${path}" is not a path below rules/`, { path })
    }
    const queried = await this.ctx.dshStore.queryAt(workspaceRoot, normalized, { signal })
    if (queried.kind !== 'file' || queried.text === undefined) {
      throw new RemoteError('store/not-found', `no rule at "${path}"`, { path })
    }
    return { path: normalized, text: queried.text }
  }
}
