// BEGIN uitstalie-deepseek-flash, 2026/11/16, DH-311, thin Loader entry exports only loader values and public types
export { Config, apply, inject, name } from './api.ts'
// Runtime authoring helpers consumers import from the package entry; the Loader receives the same module.
export {
  isPathInside,
  isSkillsPath,
  MAX_TERMS_ENTRIES,
  normalizeStorePath,
  PROJECTS_DIRECTORY,
  renderProjectionDocument,
  RULES_NAMESPACE_PATTERN,
  SKILLS_NAMESPACE_PATTERN,
  resolveSessionStorePolicy,
  resolveStoreTarget,
  skillFrontmatterName,
  TERMS_DOCUMENT_HEADER,
  TERMS_ENTRY_PATTERN,
  validateNamespaceContent,
} from './api.ts'
export type {
  DshStore,
  NormalizedStorePath,
  RulesScan,
  RulesScanOptions,
  StoreCallOptions,
  StoreCreateResult,
  StoreEntry,
  StoreEntryKind,
  StoreObservedWriteOptions,
  StorePathLimits,
  StorePathRejection,
  StorePolicy,
  StoreQueryOptions,
  StoreQueryResult,
  StoreReadResult,
  StoreRemoveOptions,
  StoreRemoveResult,
  StoreScope,
  StoreWriteOptions,
  StoreWriteResult,
} from './api.ts'
export type * from './api.ts'
// END uitstalie-deepseek-flash
