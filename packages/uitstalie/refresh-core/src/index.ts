/**
 * Versioned document I/O and retirement operations for `refresh_global`.
 * This library registers no plugins or tools.
 * @module @deepseek-ai/dsh-refresh-core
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
export { readDocument, resolveSessionStorePolicy, writeDocument } from './documents.ts'
export type { DocumentWriteOptions, RefreshFileScope } from './documents.ts'
export type { RefreshWriteOptions } from './file-store.ts'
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
