/**
 * The `.dsh` store atom: the base interface (`ctx.dshStore`) that branch
 * capabilities read and write `.dsh` content through.
 *
 * The implementation owns project-root discovery, `.dsh` path confinement, the
 * store operations, the rules/skills authoring checks, and the per-session
 * sandbox policy gate, so a provider or a model tool consumes one interface
 * instead of assembling a store path or re-implementing the refusal matrix.
 *
 * Providers receive this service through injection; the `.dsh` domain tools and
 * the read-only sidebar Remote live in `@deepseek-ai/dsh-tool-dsh-store` and
 * consume it.
 * @module @deepseek-ai/dsh-store-atom
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { DSH_STORE_SERVICE } from '@deepseek-ai/dsh-feature/constant'
import { createDshStore } from './service.ts'
import { assertReservedStoreTarget, installFsWriteBoundary, reservedStoreWriteDenial } from './boundary.ts'

export const name = 'store-atom'
/** The filesystem every store call reads and writes through. */
export const inject = ['fs']

/** Store atom configuration. */
export interface Config {
  /** Create `<projectRoot>/.dsh` for a session that needs the store; `false` leaves it absent. */
  ensureRoot?: boolean
}

/** Schemastery configuration for the store atom. */
export const Config: z<Config> = z.object({
  ensureRoot: z.boolean().default(true),
})

export {
  DEFAULT_STORE_PATH_LIMITS,
  isPathInside,
  normalizeStorePath,
  resolveStoreTarget,
  STORE_DIR_NAME,
  StorePathError,
} from './paths.ts'
export type { NormalizedStorePath, StorePathLimits, StorePathRejection } from './paths.ts'
export {
  isMemoryPath,
  isProjectsPath,
  isRulesPath,
  isSkillsPath,
  MAX_TERMS_ENTRIES,
  PROJECT_DOCUMENT_NAMES,
  PROJECTION_DIGEST_PATTERN,
  PROJECTION_DIGEST_PREFIX,
  PROJECTION_DIGEST_SUFFIX,
  PROJECTION_HEADERS,
  projectionBodyDigest,
  PROJECTS_DIRECTORY,
  PROJECTS_NAMESPACE_PATTERN,
  renderProjectionDocument,
  RULES_NAMESPACE_PATTERN,
  SKILLS_NAMESPACE_PATTERN,
  TERMS_DOCUMENT_HEADER,
  TERMS_ENTRY_PATTERN,
  skillFrontmatterName,
  validateNamespaceContent,
} from './namespaces.ts'
export type { ProjectDocumentName, ProjectionDocumentName } from './namespaces.ts'
export { RULES_DIRECTORY, rulesScanChanged, scanWorkspaceRules } from './rules.ts'
export type { RulesScan, RulesScanOptions } from './rules.ts'
export {
  createStoreFile,
  createStoreFolder,
  ensureStoreRoot,
  queryStoreTarget,
  removeStoreTarget,
} from './store-ops.ts'
export type {
  StoreCreateResult,
  StoreEntry,
  StoreEntryKind,
  StoreQueryOptions,
  StoreQueryResult,
  StoreRemoveResult,
} from './store-ops.ts'
export { resolveSessionStorePolicy, resolveStorePolicy } from './policy.ts'
export type { StorePolicy } from './policy.ts'
export { createDshStore } from './service.ts'
export type {
  DshStore,
  StoreListedEntry,
  StoreCallOptions,
  StoreObservedWriteOptions,
  StoreReadResult,
  StoreRemoveOptions,
  StoreScope,
  StoreWriteOptions,
  StoreWriteResult,
} from './service.ts'

/**
 * Register the store service.
 *
 * The store root is prepared lazily by the first mutation (`prepare`), so the
 * atom never subscribes to the agent lifecycle: composing storage does not
 * require an Agent, and a session that never writes never creates a store.
 * @param ctx - plugin context carrying the filesystem and the optional sandbox-policy service.
 * @param config - whether a session creates the store root on its first mutation.
 */
export function apply(ctx: Context, config: Config): void {
  const ensureRoot = config.ensureRoot ?? true
  const fs = ctx.get('fs')
  if (fs !== undefined) {
    const writeText = fs.writeText.bind(fs)
    const deleteFile = fs.deleteFile.bind(fs)
    const remove = fs.remove.bind(fs)
    const restoreBoundary = installFsWriteBoundary(fs)
    ctx.effect(() => restoreBoundary)
    ctx.provide(DSH_STORE_SERVICE, createDshStore(ctx, ensureRoot, { writeText, deleteFile, remove }))
  } else {
    ctx.provide(DSH_STORE_SERVICE, createDshStore(ctx, ensureRoot))
  }
  ctx.inject(['tools'], (scope) => {
    scope.effect(() => scope.tools.guard((exec) => {
      const reason = reservedStoreWriteDenial(exec)
      return reason === undefined ? undefined : {
        reason,
        info: { name: 'StoreWriteBoundaryError', code: 'STORE_WRITE_BOUNDARY_DENIED' },
      }
    }))
  })
  scopeIntents(ctx)
}

/** Register the filesystem intent guards that back the tool-level boundary. */
function scopeIntents(ctx: Context): void {
  ctx.on('fs/write-intent', async (target, _actor, next) => {
    assertReservedStoreTarget(ctx.fs, target)
    return await next()
  })
  ctx.on('fs/edit-intent', async (target, _actor, next) => {
    assertReservedStoreTarget(ctx.fs, target)
    return await next()
  })
  ctx.on('fs/delete-intent', async (target, _actor, next) => {
    assertReservedStoreTarget(ctx.fs, target)
    return await next()
  })
}
