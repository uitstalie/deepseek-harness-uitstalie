/**
 * The `.dsh` store service (`ctx.dshStore`): the base interface other branch
 * plugins use to read and manage a workspace's `.dsh` directory.
 *
 * The service owns project-root discovery, `.dsh` path confinement, the store
 * operations, the rules-namespace authoring checks, and the per-session
 * sandbox policy gate. The `.dsh` domain tools and the sidebar Remote are
 * consumers of this interface, so a new consumer never re-assembles a store
 * path or re-implements the refusal matrix.
 * @module @deepseek-ai/dsh-store-atom/service
 */

import { dirname, join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { canonicalPath } from '@deepseek-ai/dsh-sandbox'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import type {} from '@deepseek-ai/dsh-system-environment'
import { FsVersion } from '@deepseek-ai/dsh-fs'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { STORE_DIR_NAME, isPathInside, normalizeStorePath, resolveStoreTarget } from './paths.ts'
import { trimmedInstructionDigest } from './rules.ts'
import { isMemoryPath, isRulesPath, validateNamespaceContent } from './namespaces.ts'
import { scanWorkspaceRules } from './rules.ts'
import type { RulesScan } from './rules.ts'
import {
  createStoreFile,
  createStoreFolder,
  ensureStoreRoot,
  queryStoreTarget,
  removeStoreTarget,
} from './store-ops.ts'
import type { StoreCreateResult, StoreQueryResult, StoreRemoveResult } from './store-ops.ts'
import { resolveSessionStorePolicy, sandboxPolicyOf } from './policy.ts'

/** Which `.dsh` directory one call addresses. */
export type StoreScope = 'global' | 'workspace'

/** Project-root markers; the same convention `dsh-skill-filesystem` applies. */
const PROJECT_ROOT_MARKERS = ['.git']

/** Walk up from `cwd` to the first directory carrying a project marker. */
const findProjectRoot = async (
  cwd: string,
  markers: readonly string[],
  fileSystem: Context['fs'],
  signal?: AbortSignal,
): Promise<string> => {
  let current = resolve(cwd)
  for (;;) {
    for (const marker of markers) {
      const target = await fileSystem.resolve(join(current, marker), signal === undefined ? {} : { signal })
      if (await fileSystem.stat(target, signal) !== undefined) return current
    }
    const parent = dirname(current)
    if (parent === current) return resolve(cwd)
    current = parent
  }
}

/** The per-file cap applied when the rules namespace is scanned for duplicates. */
const RULE_SOURCE_MAX_BYTES = 256 * 1024

/** One store call's cancellation. */
export interface StoreCallOptions {
  /** Cancellation forwarded to every filesystem operation. */
  signal?: AbortSignal
  /**
   * Which `.dsh` root the call addresses: the user's `$DSH_HOME` (`global`) or
   * the session workspace's `.dsh` (`workspace`, the default).
   */
  scope?: StoreScope
}

/** Options of a store removal. */
export interface StoreRemoveOptions extends StoreCallOptions {
  /** Remove a populated directory and its contents. */
  recursive?: boolean
}

/** Options of a store file write. */
export interface StoreWriteOptions extends StoreCallOptions {
  /**
   * Version the file must still carry, as returned by an earlier write; omit
   * for an unconditional create-or-overwrite.
   */
  expected?: string
}

/** Result of a store file write. */
export interface StoreWriteResult {
  /** Written path relative to `.dsh`. */
  path: string
  /** Opaque version of the file after the write; pass it as the next `expected`. */
  version?: string
}

/** Result of a store file read. */
export interface StoreReadResult {
  /** Read path relative to `.dsh`. */
  path: string
  /** File text; absent unless the target is an existing regular file. */
  text?: string
  /** Opaque version of the observed file; pass it as the next write's `expected`. */
  version?: string
}

/**
 * The `.dsh` base interface. Every method addresses one of two roots — the
 * user's `$DSH_HOME` (`global`) or the session workspace's `.dsh` (`workspace`,
 * the default). The workspace root is derived from the session's project, never
 * from a caller-supplied path; the global root is `$DSH_HOME` and takes no
 * session.
 */
export interface DshStore {
  /** Directory name of the store inside a workspace or harness home. */
  readonly directoryName: string
  /**
   * Normalize one store-relative path without touching the filesystem.
   * @param path - the model- or caller-supplied path.
   * @returns the validated display path.
   * @throws {StorePathError} when the path leaves the store root.
   */
  normalizePath(path: string): string
  /**
   * Whether a normalized path belongs to the rules namespace.
   * @param path - store-relative display path.
   * @returns `true` for `rules` itself and every path below it.
   */
  isRulesPath(path: string): boolean
  /**
   * Whether a normalized path belongs to the memory namespace.
   * @param path - store-relative display path.
   * @returns `true` when the first path segment is `memory`, case-insensitively.
   */
  isMemoryPath(path: string): boolean
  /**
   * Scan one workspace root's rules with the loader's own retention and deduplication rules.
   * @param projectRoot - canonical workspace root.
   * @param options - source byte cap and cancellation.
   * @returns the retained rule files and set digest.
   */
  scanRules(projectRoot: string, options: { readonly maxSourceBytes: number; readonly signal?: AbortSignal }): Promise<RulesScan>
  /**
   * Query one target below a workspace root's store without a Session.
   * @param projectRoot - canonical workspace root.
   * @param path - store-relative path.
   * @param options - cancellation.
   * @returns the queried target, including file text.
   */
  queryAt(projectRoot: string, path: string, options?: { readonly signal?: AbortSignal }): Promise<StoreQueryResult>
  /**
   * Resolve the project root that owns the session's `.dsh` directory.
   * @param session - session whose cwd anchors discovery.
   * @param signal - cancellation for the filesystem probes.
   * @returns the absolute project root.
   */
  projectRootFor(session: Session, signal?: AbortSignal): Promise<string>
  /**
   * Resolve one absolute `.dsh` root without creating it.
   * @param scope - `global` for `$DSH_HOME`, `workspace` for the project's `.dsh`.
   * @param session - session whose project owns the workspace root; required for `workspace`.
   * @param signal - cancellation for the filesystem probes.
   * @returns the absolute store root.
   */
  rootFor(scope: StoreScope, session?: Session, signal?: AbortSignal): Promise<string>
  /**
   * Resolve and, when writing is allowed, create one store root.
   * @param scope - `global` for `$DSH_HOME`, `workspace` for the project's `.dsh`.
   * @param session - session whose policy gates a workspace root; required for `workspace`.
   * @param signal - cancellation for the filesystem probes.
   * @returns the absolute store root.
   */
  prepare(scope: StoreScope, session?: Session, signal?: AbortSignal): Promise<string>
  /**
   * Create a file below the store root.
   * @param session - session whose policy gates the call; for `global` the root is
   *   `$DSH_HOME` and the session supplies only the mode.
   * @param path - store-relative target path.
   * @param content - complete file text.
   * @param options - scope and cancellation.
   * @returns the created target record.
   */
  createFile(session: Session | undefined, path: string, content: string, options?: StoreCallOptions): Promise<StoreCreateResult>
  /**
   * Write one file below the store root with an optional version guard.
   *
   * This is the provider-facing write: it skips the `rules` and `skills`
   * authoring checks, because a plugin that owns a namespace persists its own
   * content there and no model-authoring rule applies to it. A workspace write
   * uses the calling Session's policy; a global write keeps that mode and
   * grants only `$DSH_HOME` to the fence for this call.
   * @param session - session whose policy gates the call; for `global` the root is
   *   `$DSH_HOME` and the session supplies only the mode.
   * @param path - store-relative target path; the root itself is refused.
   * @param content - complete file text.
   * @param options - scope, cancellation, and the version the file must still carry.
   * @returns the written path and the version a later guarded write can expect.
   * @throws Error when the path is empty, or when `workspace` is requested without a session.
   * @throws StorePathError when the path leaves the store root.
   * @throws FsError `FS_SANDBOX_DENIED` for a read-only workspace, or
   *   `FS_STALE_VERSION` when `expected` no longer matches the file.
   */
  writeFile(session: Session | undefined, path: string, content: string, options?: StoreWriteOptions): Promise<StoreWriteResult>
  /**
   * Read one store file without the session policy gate, because reading is
   * allowed in every mode.
   *
   * The returned version is the value a later guarded `writeFile` passes as
   * `expected`. A provider reads the file, composes the next text, and writes
   * it back with that version, so a concurrent writer surfaces as
   * `FS_STALE_VERSION` instead of a silent overwrite.
   * @param session - session whose project owns a workspace store; omit for global.
   * @param path - store-relative target path.
   * @param options - scope and cancellation.
   * @returns the target path plus the text and version when it is a regular file.
   * @throws StorePathError when the path leaves the store root.
   */
  readFile(session: Session | undefined, path: string, options?: StoreCallOptions): Promise<StoreReadResult>
  /**
   * Create a folder below the store root.
   * @param session - session whose policy gates the call; for `global` the root is
   *   `$DSH_HOME` and the session supplies only the mode.
   * @param path - store-relative target path.
   * @param options - scope and cancellation.
   * @returns the created target record.
   */
  createFolder(session: Session | undefined, path: string, options?: StoreCallOptions): Promise<StoreCreateResult>
  /**
   * Inspect one store target.
   * @param session - session whose project owns a workspace store; omit for global.
   * @param path - store-relative target path.
   * @param options - scope and cancellation.
   * @returns the target kind, direct children, and (for a file) its text.
   */
  query(session: Session | undefined, path: string, options?: StoreCallOptions): Promise<StoreQueryResult>
  /**
   * Remove one store target.
   * @param session - session whose policy gates the call; for `global` the root is
   *   `$DSH_HOME` and the session supplies only the mode.
   * @param path - store-relative target path.
   * @param options - scope, recursive removal, and cancellation.
   * @returns the removed target record.
   */
  remove(session: Session | undefined, path: string, options?: StoreRemoveOptions): Promise<StoreRemoveResult>
}

declare module '@deepseek-ai/cordis' {
  /** The `.dsh` store base interface provided by the store atom. */
  interface Context {
    dshStore: DshStore
  }
}

/**
 * Require the session a workspace-scope call anchors on.
 * @param session - calling session, or undefined for an agentless call.
 * @returns the calling session.
 * @throws Error when a workspace-scope call has no session.
 */
const requireWorkspaceSession = (session: Session | undefined): Session => {
  if (session === undefined) {
    throw /* plain-error: legacy */ new Error('the workspace scope requires a session; pass scope: global to address the user store')
  }
  return session
}

/**
 * Build the `.dsh` store service.
 * @param ctx - plugin context carrying the filesystem and optional sandbox-policy services.
 * @param ensureRoot - whether a writable session gets its store root created on demand.
 * @returns the service value registered as `ctx.dshStore`.
 */
export function createDshStore(ctx: Context, ensureRoot: boolean): DshStore {
  const projectRoots = new WeakMap<Session, string>()
  const roots = new WeakMap<Session, string>()
  const prepared = new WeakSet<Session>()
  let globalRoot: string | undefined
  let globalPrepared = false

  // The environment atom may mount after this row in a composition (the branch layer lists
  // `store-atom` first), so the service is resolved per call rather than captured at load. An
  // independently composed atom without that row keeps the host-native behavior below.
  const environment = () => ctx.get('systemEnvironment')
  const under = (parent: string, child: string): boolean =>
    environment()?.isUnder(parent, child) ?? isPathInside(parent, child)

  const projectRootFor = async (session: Session, signal?: AbortSignal): Promise<string> => {
    const cached = projectRoots.get(session)
    if (cached !== undefined) return cached
    const cwd = session.header.cwd ?? process.cwd()
    const projectRoot = await findProjectRoot(cwd, PROJECT_ROOT_MARKERS, ctx.fs, signal)
    projectRoots.set(session, projectRoot)
    return projectRoot
  }

  /** The global store root: the environment atom's home when mounted, else the host default. */
  const globalStoreRoot = (): string => globalRoot ??= environment()?.dshHome() ?? resolveDshHome()

  const rootFor = async (
    scope: StoreScope,
    session?: Session,
    signal?: AbortSignal,
  ): Promise<string> => {
    if (scope === 'global') return globalStoreRoot()
    const activeSession = requireWorkspaceSession(session)
    const cached = roots.get(activeSession)
    if (cached !== undefined) return cached
    const root = join(await projectRootFor(activeSession, signal), STORE_DIR_NAME)
    roots.set(activeSession, root)
    return root
  }

  /** Which root one call addresses; every method defaults to the workspace. */
  const scopeOf = (options: StoreCallOptions = {}): StoreScope => options.scope ?? 'workspace'

  /**
   * Resolve the policy for a global-store mutation and grant the store root to
   * the filesystem fence.
   * @param session - calling session, when the call has one.
   * @returns the call's policy, widened with the store root under `workspace-write`.
   */
  const globalStorePolicy = (session: Session | undefined): SandboxExecutionPolicy | undefined => {
    const policy = session === undefined
      ? sandboxPolicyOf(ctx)?.resolve({})
      : resolveSessionStorePolicy(ctx, session)
    if (policy === undefined || policy.mode !== 'workspace-write') return policy
    return Object.freeze({
      ...policy,
      fsAdditionalWritableRoots: Object.freeze([
        ...(policy.fsAdditionalWritableRoots ?? []),
        canonicalPath(globalStoreRoot()),
      ]),
    })
  }

  /**
   * The policy for one store call.
   *
   * A workspace write uses the calling Session's policy verbatim: its workspace
   * root contains the project's `.dsh`. The global store lives under
   * `$DSH_HOME`, which is outside every Session workspace, so the same call
   * keeps the resolved mode (a read-only Session therefore keeps refusing) and
   * grants only the store root to the in-process fence for this call. The
   * store's own normalization confines the target; the grant never widens the
   * Session's standing policy, so an ordinary file tool still cannot write
   * elsewhere under `$DSH_HOME`.
   * @param scope - the store root this call addresses.
   * @param session - calling session, when the call has one.
   * @returns the policy to stamp onto the call, or undefined without a provider.
   */
  const policyFor = (
    scope: StoreScope,
    session: Session | undefined,
  ): SandboxExecutionPolicy | undefined => {
    if (scope !== 'workspace') return globalStorePolicy(session)
    return resolveSessionStorePolicy(ctx, requireWorkspaceSession(session))
  }

  /** Refuse a duplicate rule before the write; the load-time set dedups by content. */
  const refuseDuplicateRule = async (
    projectRoot: string,
    content: string,
    signal?: AbortSignal,
  ): Promise<void> => {
    const scan = await scanWorkspaceRules(ctx.fs, {
      projectRoot,
      maxSourceBytes: RULE_SOURCE_MAX_BYTES,
      ...signal === undefined ? {} : { signal },
    })
    const digest = trimmedInstructionDigest(content)
    const duplicate = scan.files.find(file => trimmedInstructionDigest(file.content) === digest)
    if (duplicate !== undefined) {
      throw /* plain-error: legacy */ new Error(`duplicate rule: ${duplicate.displayPath} already carries this text; edit that file instead of adding a copy`)
    }
  }

  /**
   * Resolve one root and, for a writable target, create it.
   * @param scope - `global` or `workspace`.
   * @param session - the session whose policy and project own a workspace root.
   * @param signal - cancellation for the filesystem probes and creation.
   * @returns the absolute root.
   */
  const prepare = async (scope: StoreScope, session?: Session, signal?: AbortSignal): Promise<string> => {
    if (scope === 'global') {
      const root = globalStoreRoot()
      if (!ensureRoot || globalPrepared) return root
      await ensureStoreRoot(ctx.fs, root, signal)
      globalPrepared = true
      return root
    }
    const activeSession = requireWorkspaceSession(session)
    const root = await rootFor('workspace', activeSession, signal)
    if (!ensureRoot || prepared.has(activeSession)) return root
    const policy = sandboxPolicyOf(ctx)?.resolve({ session: activeSession })
    // A read-only session is deliberately not marked as prepared: its mode can
    // change later in the same session, and the next call then creates the root.
    if (policy?.mode === 'read-only') return root
    await ensureStoreRoot(ctx.fs, root, signal, policy)
    prepared.add(activeSession)
    return root
  }

  return {
    directoryName: STORE_DIR_NAME,
    normalizePath: (path: string): string => normalizeStorePath(path).displayPath,
    isRulesPath,
    isMemoryPath,
    scanRules: async (projectRoot, options) => await scanWorkspaceRules(ctx.fs, {
      projectRoot,
      maxSourceBytes: options.maxSourceBytes,
      ...options.signal === undefined ? {} : { signal: options.signal },
    }),
    queryAt: async (projectRoot, path, options = {}) => {
      const normalized = normalizeStorePath(path)
      const target = resolveStoreTarget(join(projectRoot, STORE_DIR_NAME), normalized, under)
      return await queryStoreTarget(ctx.fs, target, normalized.displayPath, {
        readText: true,
        ...options.signal === undefined ? {} : { signal: options.signal },
      })
    },
    projectRootFor,
    rootFor,
    prepare,
    async createFile(
      session: Session | undefined,
      path: string,
      content: string,
      options: StoreCallOptions = {},
    ): Promise<StoreCreateResult> {
      const scope = scopeOf(options)
      const root = await prepare(scope, session, options.signal)
      const normalized = normalizeStorePath(path)
      const target = resolveStoreTarget(root, normalized, under)
      if (scope === 'workspace' && session !== undefined && isRulesPath(normalized.displayPath)) {
        await refuseDuplicateRule(await projectRootFor(session, options.signal), content, options.signal)
      }
      validateNamespaceContent(normalized.displayPath, content)
      return await createStoreFile(
        ctx.fs,
        target,
        normalized.displayPath,
        content,
        options.signal,
        policyFor(scope, session),
      )
    },
    async writeFile(
      session: Session | undefined,
      path: string,
      content: string,
      options: StoreWriteOptions = {},
    ): Promise<StoreWriteResult> {
      const scope = scopeOf(options)
      const root = await prepare(scope, session, options.signal)
      const normalized = normalizeStorePath(path)
      if (normalized.displayPath.length === 0) {
        throw /* plain-error: legacy */ new Error(`refusing to write the ${STORE_DIR_NAME} root: a file path is required`)
      }
      const resolveOptions = options.signal === undefined ? {} : { signal: options.signal }
      const target = await ctx.fs.resolve(resolveStoreTarget(root, normalized, under), resolveOptions)
      const expected = options.expected === undefined
        ? undefined
        : { kind: 'replaceIfVersion' as const, version: FsVersion(options.expected) }
      const outcome = await ctx.fs.writeText(target, content, expected, options.signal, policyFor(scope, session))
      return { path: normalized.displayPath, version: outcome.version }
    },
    async readFile(
      session: Session | undefined,
      path: string,
      options: StoreCallOptions = {},
    ): Promise<StoreReadResult> {
      const scope = scopeOf(options)
      const root = await rootFor(scope, session, options.signal)
      const normalized = normalizeStorePath(path)
      const resolveOptions = options.signal === undefined ? {} : { signal: options.signal }
      const target = await ctx.fs.resolve(resolveStoreTarget(root, normalized, under), resolveOptions)
      const info = await ctx.fs.stat(target, options.signal)
      if (info === undefined || info.type !== 'file') return { path: normalized.displayPath }
      const text = await ctx.fs.readText(target, options.signal)
      return { path: normalized.displayPath, text, version: info.version }
    },
    async createFolder(
      session: Session | undefined,
      path: string,
      options: StoreCallOptions = {},
    ): Promise<StoreCreateResult> {
      const scope = scopeOf(options)
      const root = await prepare(scope, session, options.signal)
      const normalized = normalizeStorePath(path)
      const target = resolveStoreTarget(root, normalized, under)
      return await createStoreFolder(
        ctx.fs,
        target,
        normalized.displayPath,
        options.signal,
        policyFor(scope, session),
      )
    },
    async query(session: Session | undefined, path: string, options: StoreCallOptions = {}): Promise<StoreQueryResult> {
      const scope = scopeOf(options)
      const root = await rootFor(scope, session, options.signal)
      const normalized = normalizeStorePath(path)
      const target = resolveStoreTarget(root, normalized, under)
      return await queryStoreTarget(ctx.fs, target, normalized.displayPath, {
        readText: true,
        ...options.signal === undefined ? {} : { signal: options.signal },
      })
    },
    async remove(session: Session | undefined, path: string, options: StoreRemoveOptions = {}): Promise<StoreRemoveResult> {
      const scope = scopeOf(options)
      const root = await rootFor(scope, session, options.signal)
      const normalized = normalizeStorePath(path)
      if (normalized.displayPath.length === 0) throw /* plain-error: legacy */ new Error(`refusing to delete the ${STORE_DIR_NAME} root`)
      const target = resolveStoreTarget(root, normalized, under)
      const resolveOptions = options.signal === undefined ? {} : { signal: options.signal }
      const existing = await ctx.fs.stat(await ctx.fs.resolve(target, resolveOptions), options.signal)
      if (existing === undefined) throw /* plain-error: legacy */ new Error(`not found: ${STORE_DIR_NAME}/${normalized.displayPath}`)
      return await removeStoreTarget(
        ctx.fs,
        target,
        normalized.displayPath,
        options.recursive === true,
        options.signal,
        policyFor(scope, session),
      )
    },
  }
}
