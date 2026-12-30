/**
 * Memory-owned refresh protocol implementation behind `refresh_global`. Global
 * memory keeps its own tool, candidates, archive, and audit; no shared refresh
 * kernel serves other packages.
 * @module @deepseek-ai/dsh-memory/refresh
 */

export {
  RefreshError,
  errorCodeOf,
  errorMessageOf,
} from './errors.ts'
export type { RefreshErrorCode } from './errors.ts'
export {
  localRefreshUser,
  requireRefreshSession,
  resolveCallerWorkspace,
  sha256Hex,
} from './context.ts'
export type { ResolvedWorkspace } from './context.ts'
export {
  GLOBAL_DOMAIN_TOOLS,
  TERM_DOMAIN_TOOLS,
  pointsAtTarget,
  resolveEvidence,
} from './evidence.ts'
export {
  DEFAULT_REFRESH_CANDIDATE_TTL_MS,
  RefreshEngine,
} from './engine.ts'
export type { RefreshEngineOptions, RefreshProposeInput } from './engine.ts'
export {
  archiveWorkspaceTarget,
  workspaceArchiveDir,
} from './archive.ts'
export {
  createRefreshFile,
  createVerifiedRefreshFile,
  readRefreshFile,
  renderJson,
} from './file-store.ts'
export type { RefreshFileScope, RefreshWriteOptions } from './file-store.ts'
export {
  createRefreshTool,
  formatRefreshError,
  renderRefreshApply,
  renderRefreshPropose,
  renderRefreshScan,
} from './tool.ts'
export type { RefreshToolHandle, RefreshToolSpec } from './tool.ts'
export type {
  CandidateSnapshot,
  RefreshApplySummary,
  RefreshApplyValue,
  RefreshArchiveOutcome,
  RefreshCategory,
  RefreshDomain,
  RefreshDomainAdapter,
  RefreshDomainReport,
  RefreshDomainStatus,
  RefreshEvidenceRef,
  RefreshItemResult,
  RefreshItemStatus,
  RefreshPreview,
  RefreshProposeValue,
  RefreshRestore,
  RefreshRetireOutcome,
  RefreshScanTarget,
  RefreshScanValue,
  RefreshTargetDetail,
  ResolvedEvidence,
} from './types.ts'
