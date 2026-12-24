/**
 * Public values and failure types of `workspace_index`.
 * @module @deepseek-ai/dsh-tool-dsh-store/workspace-index-types
 */

/** Action `workspace_index` performs. */
export type WorkspaceIndexAction = 'status' | 'refresh' | 'check'

/** File set a `workspace_index` call addresses. */
export type WorkspaceIndexScope = 'global' | 'workspace' | 'all'

/** Freshness of one generated file. */
export type WorkspaceIndexFreshness = 'fresh' | 'stale' | 'unknown' | 'absent'

/** Generated file a state or change record describes. */
export type WorkspaceIndexFileKind = 'index' | 'structure' | 'agents'

/** Machine-readable reason one `check` problem exists. */
export type WorkspaceIndexProblemCode =
  | 'stale-entry'
  | 'count-mismatch'
  | 'stale-commit'
  | 'invalid-marker'
  | 'target-missing'
  | 'unknown-value'

/** One file's line-level change between the prior and generated content. */
export interface WorkspaceIndexFileChange {
  /** Absolute path of the file. */
  readonly path: string
  /** Whether this file's content would change. */
  readonly changed: boolean
  /** Added line count in the canonical diff. */
  readonly added: number
  /** Removed line count in the canonical diff. */
  readonly removed: number
  /** Changed line pairs in the canonical diff. */
  readonly modified: number
}

/** One explicitly truncated section of a generated file. */
export interface WorkspaceIndexTruncation {
  /** Absolute path of the file carrying the truncation line. */
  readonly path: string
  /** Section name, for example `projects` or `目录构成`. */
  readonly section: string
  /** Entries shown before the truncation line. */
  readonly shown: number
  /** Total entries before truncation. */
  readonly total: number
  /** Entries omitted by this truncation. */
  readonly omitted: number
  /** Coordinate holding the complete list. */
  readonly fullList: string
}

/** Freshness and header facts of one generated file. */
export interface WorkspaceIndexFileState {
  /** Which generated file this state describes. */
  readonly kind: 'index' | 'structure'
  /** Absolute path of the generated file. */
  readonly path: string
  /** Whether the file exists. */
  readonly exists: boolean
  /** Header `updated` timestamp, when present. */
  readonly updated?: string
  /** Header `commit`, when present. */
  readonly commit?: string
  /** Entry count the file declares. */
  readonly entries?: number
  /** Freshness derived from commit, counts, and scan availability. */
  readonly freshness: WorkspaceIndexFreshness
}

/** One problem found by `check`; never thrown as a tool failure. */
export interface WorkspaceIndexProblem {
  /** Machine-readable problem category. */
  readonly code: WorkspaceIndexProblemCode
  /** Path the problem is about: a missing entry path, or the generated file / AGENTS.md. */
  readonly path: string
  /** One-line explanation. */
  readonly message: string
  /** Referenced line number for a stale entry. */
  readonly line?: number
  /** Generated file that carries the stale entry, when different from `path`. */
  readonly source?: string
}

/** Value returned by `workspace_index` with `action: "status"`. */
export interface WorkspaceIndexStatusValue {
  /** Action this call performed. */
  readonly action: 'status'
  /** File set inspected. */
  readonly scope: WorkspaceIndexScope
  /** Whether no problem was found. */
  readonly ok: boolean
  /** State of each generated file in scope. */
  readonly state: readonly WorkspaceIndexFileState[]
  /** Problems found while inspecting the targets. */
  readonly problems: readonly WorkspaceIndexProblem[]
}

/** Value returned by `workspace_index` with `action: "refresh"`. */
export interface WorkspaceIndexRefreshValue {
  /** Action this call performed. */
  readonly action: 'refresh'
  /** File set refreshed. */
  readonly scope: WorkspaceIndexScope
  /** Whether this call was a dry run. */
  readonly dryRun: boolean
  /** Whether any target would change or did change. */
  readonly changed: boolean
  /** Line-change counts for every target file in scope. */
  readonly files: readonly WorkspaceIndexFileChange[]
  /** Explicit truncations in the generated content. */
  readonly truncated: readonly WorkspaceIndexTruncation[]
}

/** Value returned by `workspace_index` with `action: "check"`. */
export interface WorkspaceIndexCheckValue {
  /** Action this call performed. */
  readonly action: 'check'
  /** File set checked. */
  readonly scope: WorkspaceIndexScope
  /** Whether no problem was found. */
  readonly ok: boolean
  /** State of each generated file in scope. */
  readonly state: readonly WorkspaceIndexFileState[]
  /** Problems found; a stale or unknown index is data, not an exception. */
  readonly problems: readonly WorkspaceIndexProblem[]
}

/** Value returned by any `workspace_index` action. */
export type WorkspaceIndexValue = WorkspaceIndexStatusValue | WorkspaceIndexRefreshValue | WorkspaceIndexCheckValue

/** Failure codes the `workspace_index` tool raises instead of returning a value. */
export type WorkspaceIndexErrorCode =
  | 'WORKSPACE_INDEX_MARKER_INVALID'
  | 'WORKSPACE_INDEX_SCOPE_INVALID'
  | 'WORKSPACE_INDEX_REGISTRY_FAILED'
  | 'WORKSPACE_INDEX_MODEL_INCOMPLETE'
