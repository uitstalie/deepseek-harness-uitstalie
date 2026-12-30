/**
 * Public contribution contract and result types of the FWK `refresh` tool.
 * @module @deepseek-ai/dsh-refresh/types
 */

/** Outcome of one FWK-owned workspace file in a refresh report. */
export type RefreshOutcome = 'created' | 'updated' | 'unchanged' | 'removed' | 'blocked'

/** One direct child of a workspace directory as seen by an owner callback. */
export interface RefreshDirectoryEntry {
  /** Basename of the child. */
  readonly name: string
  /** Child kind; symbolic links are reported and never followed by the refresh engine. */
  readonly type: 'file' | 'directory' | 'symlink' | 'other'
  /** Workspace-relative path using forward slashes. */
  readonly relativePath: string
}

/** Read-only workspace view passed to one owner callback. */
export interface RefreshWorkspaceContext {
  /** Cancellation for workspace reads. */
  readonly signal: AbortSignal
  /**
   * Read one UTF-8 workspace file.
   * @param relativePath - workspace-relative path.
   * @returns the text, or undefined when the path is absent.
   */
  readText(relativePath: string): Promise<string | undefined>
  /**
   * List one workspace directory.
   * @param relativePath - workspace-relative directory; omitted reads the workspace root.
   * @returns direct children in name order.
   */
  listDirectory(relativePath?: string): Promise<readonly RefreshDirectoryEntry[]>
  /**
   * Test whether one workspace path exists.
   * @param relativePath - workspace-relative path.
   * @returns true when the path exists.
   */
  pathExists(relativePath: string): Promise<boolean>
}

/** One desired file state produced by an owner callback. */
export interface RefreshFileProposal {
  /** Workspace-relative target path owned by this owner. */
  readonly path: string
  /** Short source summary reported with the outcome. */
  readonly summary: string
  /** Desired complete text; required unless removing or blocked. */
  readonly content?: string
  /** Retire an obsolete generated file and archive its bytes first. */
  readonly remove?: boolean
  /** Diagnostic returned as a blocked item without touching the file. */
  readonly blocked?: string
}

/** Complete desired state produced by one owner callback. */
export interface RefreshOwnerResult {
  /** Desired states of the owner's files. */
  readonly files: readonly RefreshFileProposal[]
  /** Workspace-relative directories the owner needs; the engine creates missing ones. */
  readonly directories?: readonly string[]
}

/** One owner subplugin registered with the FWK refresh tool. */
export interface RefreshOwner {
  /** Stable owner id shown in results and in the composed tool prompt. */
  readonly id: string
  /** Workspace-relative paths or patterns this owner exclusively owns. */
  readonly ownedFiles: readonly string[]
  /** Short model-visible writing rule and source for this owner's files. */
  readonly prompt: string
  /**
   * Read this owner's workspace sources and produce its desired file states.
   * @param context - read-only workspace view.
   * @returns desired file states and needed directories.
   */
  reconcile(context: RefreshWorkspaceContext): Promise<RefreshOwnerResult> | RefreshOwnerResult
}

/** One reported refresh item. */
export interface RefreshItemResult {
  /** Owner id that produced the item. */
  readonly owner: string
  /** Workspace-relative target path. */
  readonly path: string
  /** Outcome applied or observed. */
  readonly outcome: RefreshOutcome
  /** Source summary from the owner callback. */
  readonly summary: string
  /** Blocked or failed reason, when the outcome is blocked. */
  readonly reason?: string
  /** Archived generated content path, when the outcome is removed. */
  readonly archivePath?: string
}

/** Structured result of one `refresh` call. */
export interface RefreshResultValue {
  /** Item results in owner registration order. */
  readonly items: readonly RefreshItemResult[]
}

/** Owner registry service provided as `ctx.fwkRefresh`. */
export interface FwkRefreshService {
  /**
   * Register one owner contribution; overlapping path claims are refused.
   * @param owner - owner contribution.
   * @returns disposer removing the contribution without touching its files.
   */
  registerOwner(owner: RefreshOwner): () => void
  /**
   * List registered owners in registration order.
   * @returns a detached list.
   */
  listOwners(): readonly RefreshOwner[]
}

declare module '@deepseek-ai/cordis' {
  /** FWK refresh owner registry. */
  interface Context {
    fwkRefresh: FwkRefreshService
  }
}
