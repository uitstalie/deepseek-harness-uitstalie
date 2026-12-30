/**
 * The `.dsh` store service (`ctx.dshStore`): the base interface other branch
 * plugins use to read and manage a workspace's `.dsh` directory.
 *
 * Every file create is an atomic `createIfAbsent`, every file replace requires
 * the version observed by an earlier read or write and runs as
 * `replaceIfVersion`, and every file delete requires the observed version.
 * There is no unconditional overwrite path. Rules and skills are authored
 * through one domain layer that validates the namespace, refuses duplicates,
 * serializes rule/skill mutations per store root, and persists conditionally.
 * @module @deepseek-ai/dsh-store-atom/service
 */

import { dirname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { canonicalPath } from '@deepseek-ai/dsh-sandbox'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import type {} from '@deepseek-ai/dsh-system-environment'
import { SYSTEM_ENVIRONMENT_SERVICE } from '@deepseek-ai/dsh-feature/constant'
import { FsError, FsVersion } from '@deepseek-ai/dsh-fs'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { STORE_DIR_NAME, isPathInside, normalizeStorePath, resolveStoreTarget } from './paths.ts'
import type { NormalizedStorePath } from './paths.ts'
import { trimmedInstructionDigest } from './rules.ts'
import {
  SKILLS_NAMESPACE_PATTERN,
  isMemoryPath,
  isRulesPath,
  RULES_NAMESPACE_PATTERN,
  skillFrontmatterName,
  validateNamespaceContent,
} from './namespaces.ts'
import { scanWorkspaceRules } from './rules.ts'
import type { RulesScan } from './rules.ts'
import {
  createStoreFolder,
  ensureStoreRoot,
  queryStoreTarget,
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

/** Version guard that the provider-side write builder insists on. */
const requireExpected = (expected: unknown, displayPath: string, action: string): string => {
  if (typeof expected !== 'string' || expected.length === 0) {
    throw /* plain-error: legacy */ new Error(
      `refusing to ${action} .dsh/${displayPath} without the version observed from an earlier read or write; `
      + 'read the file first and pass { expected }',
    )
  }
  return expected
}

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
  /**
   * Version observed by an earlier read of a file being removed. Required for a
   * regular file; a directory removal keeps its own recursive semantics and
   * never rewrites file content.
   */
  expected?: string
  /** Remove a populated directory and its contents. */
  recursive?: boolean
}

/** Options of a store file write. */
export interface StoreWriteOptions extends StoreCallOptions {
  /**
   * Version the file must still carry, as returned by an earlier read or write.
   * Required: a replace never falls back to an unconditional overwrite.
   */
  expected: string
}

/** Options of a write that chooses guarded create or guarded replace from an observation. */
export interface StoreObservedWriteOptions extends StoreCallOptions {
  /**
   * Version observed by an earlier read. Provided: guarded `replaceIfVersion`.
   * Omitted (the caller observed absence): guarded `createIfAbsent`, which
   * refuses an existing target and never overwrites it.
   */
  expected?: string
}

/** The unguarded filesystem mutations the store's own validated writes use. */
export interface StoreFileMutations {
  /** Provider write primitive captured before the model-facing boundary wraps `ctx.fs`. */
  readonly writeText: FileSystem['writeText']
  /** Provider file-delete primitive captured before the boundary wraps `ctx.fs`. */
  readonly deleteFile: FileSystem['deleteFile']
  /** Provider directory-removal primitive captured before the boundary wraps `ctx.fs`. */
  readonly remove: FileSystem['remove']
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

/** One listed managed rule or skill with its observed version and write time. */
export interface StoreListedEntry {
  /** `.dsh`-relative path such as `rules/api.md` or `skills/demo/SKILL.md`. */
  readonly path: string
  /** Store version observed for the file, usable as `deleteRule`/`deleteSkill` expected. */
  readonly version: string
  /** SHA-256 of the exact file text bytes. */
  readonly sha256: string
  /** Effective write time bound to the observed version, or null when unavailable. */
  readonly effectiveAt: string | null
  /** First non-empty line as a short summary. */
  readonly summary: string
  /** Exact full file text. */
  readonly text: string
}

/**
 * The `.dsh` base interface. Every method addresses one of two roots — the
 * user's `$DSH_HOME` (`global`) or the session workspace's `.dsh` (`workspace`,
 * the default). Every workspace file mutation is conditional: create is
 * `createIfAbsent`, replace requires the observed version and runs
 * `replaceIfVersion`, and file delete requires the observed version.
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
   * List every managed rule file under the caller workspace's `.dsh/rules` with
   * observed store versions, exact content SHA-256, and write time. Never writes
   * or creates the store root.
   * @param session - calling session whose project owns the store.
   * @param options - cancellation.
   * @returns managed rules in stable path order.
   */
  listRules(session: Session, options?: StoreCallOptions): Promise<StoreListedEntry[]>
  /**
   * List every managed skill document under the caller workspace's `.dsh/skills`
   * with observed store versions, exact content SHA-256, and write time. Never
   * writes or creates the store root.
   * @param session - calling session whose project owns the store.
   * @param options - cancellation.
   * @returns managed skills in stable path order.
   */
  listSkills(session: Session, options?: StoreCallOptions): Promise<StoreListedEntry[]>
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
   * Create one file below the store root with an atomic `createIfAbsent`.
   * An existing target is refused with `FS_ALREADY_EXISTS`; it is never overwritten.
   * Rules and skills pass namespace validation, duplicate refusal, and the
   * per-root domain lock before the guarded create.
   * @param session - session whose policy gates the call; for `global` the root is
   *   `$DSH_HOME` and the session supplies only the mode.
   * @param path - store-relative target path.
   * @param content - complete file text.
   * @param options - scope and cancellation.
   * @returns the created target record with the version after the write.
   * @throws FsError `FS_ALREADY_EXISTS` when the target already exists.
   */
  createFile(
    session: Session | undefined,
    path: string,
    content: string,
    options?: StoreCallOptions,
  ): Promise<StoreCreateResult & { version?: string }>
  /**
   * Replace one existing file below the store root under an observed version guard.
   * `expected` is required; the write is `replaceIfVersion`. A missing target
   * fails with `FS_NOT_FOUND` and a changed target with `FS_STALE_VERSION`.
   * Rules and skills pass namespace validation, duplicate refusal, and the
   * per-root domain lock before the guarded replace.
   * @param session - session whose policy gates the call; for `global` the root is
   *   `$DSH_HOME` and the session supplies only the mode.
   * @param path - store-relative target path; the root itself is refused.
   * @param content - complete file text.
   * @param options - scope, cancellation, and the required observed version.
   * @returns the written path and the version a later guarded write can expect.
   * @throws Error when `expected` is missing, the path is empty, or `workspace` is requested without a session.
   * @throws StorePathError when the path leaves the store root.
   * @throws FsError `FS_NOT_FOUND` when the target is gone, `FS_STALE_VERSION`
   *   when its version moved, or `FS_SANDBOX_DENIED` for a read-only workspace.
   */
  writeFile(session: Session | undefined, path: string, content: string, options: StoreWriteOptions): Promise<StoreWriteResult>
  /**
   * Persist one file from an observation: an observed version replaces it with
   * `replaceIfVersion`; an observed absence creates it with `createIfAbsent`.
   * There is no unconditional overwrite: an omitted `expected` never replaces
   * an existing file. Rules and skills receive the same domain checks as
   * {@link createFile} and {@link writeFile}.
   * @param session - session whose policy gates the call.
   * @param path - store-relative target path.
   * @param content - complete file text.
   * @param options - scope, cancellation, and the version observed by a read.
   * @returns the written path and the version after the write.
   */
  writeObserved(session: Session | undefined, path: string, content: string, options?: StoreObservedWriteOptions): Promise<StoreWriteResult>
  /**
   * Create one rule document with full namespace validation, duplicate refusal,
   * domain serialization, and an atomic `createIfAbsent`.
   * @param session - owning session whose project owns the workspace store.
   * @param path - store-relative rule path, for example `rules/api.md`.
   * @param text - complete rule text.
   * @param options - cancellation.
   * @returns the created path and its version.
   */
  createRule(session: Session, path: string, text: string, options?: StoreCallOptions): Promise<StoreWriteResult>
  /**
   * Replace one existing rule under the observed version guard, with namespace
   * validation, duplicate refusal, and domain serialization.
   * @param session - owning session whose project owns the workspace store.
   * @param path - store-relative rule path.
   * @param text - complete replacement rule text.
   * @param options - cancellation and the required observed version.
   * @returns the written path and its version.
   */
  replaceRule(session: Session, path: string, text: string, options: StoreWriteOptions): Promise<StoreWriteResult>
  /**
   * Delete one rule using the version observed by this call's own read.
   * @param session - owning session.
   * @param path - store-relative rule path.
   * @param options - cancellation and an optional version from the caller's read.
   * @returns the removed path and kind.
   */
  deleteRule(session: Session, path: string, options?: StoreCallOptions & { readonly expected?: string }): Promise<StoreRemoveResult>
  /**
   * Create one skill document with namespace/frontmatter/path validation,
   * duplicate-name refusal, domain serialization, and an atomic `createIfAbsent`.
   * @param session - owning session whose project owns the workspace store.
   * @param path - store-relative skill path.
   * @param text - complete skill document.
   * @param options - cancellation.
   * @returns the created path and its version.
   */
  createSkill(session: Session, path: string, text: string, options?: StoreCallOptions): Promise<StoreWriteResult>
  /**
   * Replace one existing skill under the observed version guard, with namespace
   * validation, duplicate-name refusal, and domain serialization.
   * @param session - owning session whose project owns the workspace store.
   * @param path - store-relative skill path.
   * @param text - complete replacement skill document.
   * @param options - cancellation and the required observed version.
   * @returns the written path and its version.
   */
  replaceSkill(session: Session, path: string, text: string, options: StoreWriteOptions): Promise<StoreWriteResult>
  /**
   * Delete one skill document using the version observed by this call's own read.
   * @param session - owning session.
   * @param path - store-relative skill path.
   * @param options - cancellation and an optional version from the caller's read.
   * @returns the removed path and kind.
   */
  deleteSkill(session: Session, path: string, options?: StoreCallOptions & { readonly expected?: string }): Promise<StoreRemoveResult>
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
   * Remove one store target. A regular file requires the version observed from
   * an earlier read and is deleted with the guarded `deleteFile`; a directory
   * keeps its recursive cleanup semantics and never rewrites file content.
   * @param session - session whose policy gates the call; for `global` the root is
   *   `$DSH_HOME` and the session supplies only the mode.
   * @param path - store-relative target path.
   * @param options - scope, the observed version for a file, recursive removal, and cancellation.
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
 * @param mutations - pre-boundary filesystem primitives for the store's own validated writes.
 * @returns the service value registered as `ctx.dshStore`.
 */
export function createDshStore(ctx: Context, ensureRoot: boolean, mutations?: StoreFileMutations): DshStore {
  const writeText: FileSystem['writeText'] = mutations?.writeText
    ?? ((target, content, expected, signal, sandboxPolicy) => ctx.fs.writeText(target, content, expected, signal, sandboxPolicy))
  const deleteFile: FileSystem['deleteFile'] = mutations?.deleteFile
    ?? ((target, expected, signal, sandboxPolicy) => ctx.fs.deleteFile(target, expected, signal, sandboxPolicy))
  const removeTarget: FileSystem['remove'] = mutations?.remove
    ?? ((target, options, signal, sandboxPolicy) => ctx.fs.remove(target, options, signal, sandboxPolicy))
  const projectRoots = new WeakMap<Session, string>()
  const roots = new WeakMap<Session, string>()
  const prepared = new WeakSet<Session>()
  let globalRoot: string | undefined
  let globalPrepared = false
  const writeTimes = new Map<string, { readonly version: string; readonly at: string }>()

  // Domain-level serialization for rules/skills mutations per store root. A
  // promise chain serializes the validate/scan/persist sequence inside this
  // process; the filesystem guard still protects against other processes.
  const rootLocks = new Map<string, Promise<void>>()

  const withRootLock = async <T>(root: string, run: () => Promise<T>): Promise<T> => {
    const previous = rootLocks.get(root) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolveGate) => { release = resolveGate })
    const tail = previous.then(() => gate, () => gate)
    rootLocks.set(root, tail)
    await previous.catch(() => undefined)
    try {
      return await run()
    } finally {
      release()
      if (rootLocks.get(root) === tail) rootLocks.delete(root)
    }
  }

  // The environment atom may mount after this row in a composition (the branch layer lists
  // `store-atom` first), so the service is resolved per call rather than captured at load. An
  // independently composed atom without that row keeps the host-native behavior below.
  const environment = () => ctx.get(SYSTEM_ENVIRONMENT_SERVICE)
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

  /** Refuse a duplicate rule before the write; the load-time set dedups by content. */
  const refuseDuplicateRule = async (
    root: string,
    displayPath: string,
    content: string,
    signal?: AbortSignal,
  ): Promise<void> => {
    const scan = await scanWorkspaceRules(ctx.fs, {
      projectRoot: dirname(root),
      maxSourceBytes: RULE_SOURCE_MAX_BYTES,
      ...signal === undefined ? {} : { signal },
    })
    const digest = trimmedInstructionDigest(content)
    const ownDisplay = `${STORE_DIR_NAME}/${displayPath}`
    const duplicate = scan.files.find(file => file.displayPath !== ownDisplay && trimmedInstructionDigest(file.content) === digest)
    if (duplicate !== undefined) {
      throw /* plain-error: legacy */ new Error(`duplicate rule: ${duplicate.displayPath} already carries this text; edit that file instead of adding a copy`)
    }
  }

  /** Read every skill document under `<root>/skills` and refuse another path declaring the same name. */
  const refuseDuplicateSkill = async (
    root: string,
    displayPath: string,
    content: string,
    signal?: AbortSignal,
  ): Promise<void> => {
    const name = skillFrontmatterName(content)
    if (name.length === 0) return
    const skillsRoot = await ctx.fs.resolve(join(root, 'skills'), signal === undefined ? {} : { signal })
    const info = await ctx.fs.stat(skillsRoot, signal)
    if (info === undefined || info.type !== 'directory') return
    const visit = async (directory: FsTarget, relativeDirectory: string): Promise<void> => {
      const entries = await ctx.fs.listDir(directory, signal)
      for (const entry of entries) {
        const childRelative = `${relativeDirectory}/${entry.name}`
        if (entry.type === 'directory') {
          await visit(entry.target, childRelative)
          continue
        }
        if (entry.type !== 'file' || !SKILLS_NAMESPACE_PATTERN.test(childRelative)) continue
        if (childRelative === displayPath) continue
        const text = await ctx.fs.readText(entry.target, signal)
        if (skillFrontmatterName(text) === name) {
          throw /* plain-error: legacy */ new Error(
            `duplicate skill: .dsh/${childRelative} already declares name ${JSON.stringify(name)}; `
            + 'edit that document instead of adding a copy',
          )
        }
      }
    }
    await visit(skillsRoot, 'skills')
  }

  /**
   * Persist one file under an explicit guard and classify conflicts.
   * @param scope - addressed store root.
   * @param session - session whose policy gates the call.
   * @param root - absolute store root.
   * @param normalized - normalized store path.
   * @param content - complete file text.
   * @param intent - create or replace with the observed version.
   * @param signal - cancellation.
   * @returns the written path and version.
   */
  const persist = async (
    scope: StoreScope,
    session: Session | undefined,
    root: string,
    normalized: NormalizedStorePath,
    content: string,
    intent: { kind: 'create' } | { kind: 'replace'; expected: string },
    signal?: AbortSignal,
  ): Promise<StoreWriteResult> => {
    const displayPath = normalized.displayPath
    const resolveOptions = signal === undefined ? {} : { signal }
    const target = await ctx.fs.resolve(resolveStoreTarget(root, normalized, under), resolveOptions)
    const policy = policyFor(scope, session)
    try {
      const outcome = intent.kind === 'create'
        ? await writeText(target, content, { createMode: 0o644, expected: { kind: 'createIfAbsent' } }, signal, policy)
        : await writeText(target, content, {
          createMode: 0o644,
          expected: { kind: 'replaceIfVersion', version: FsVersion(intent.expected) },
        }, signal, policy)
      writeTimes.set(`${root}\u0000${displayPath}`, { version: String(outcome.version), at: new Date().toISOString() })
      return { path: displayPath, version: outcome.version }
    } catch (error: unknown) {
      if (!(error instanceof FsError)) throw error
      if (intent.kind === 'create') {
        if (error.code === 'FS_NOT_OBSERVED' || error.code === 'FS_ALREADY_EXISTS') {
          throw new FsError(
            `already exists: .dsh/${displayPath}; read it and replace it with its observed version`,
            'FS_ALREADY_EXISTS',
            { cause: error },
          )
        }
        throw error
      }
      if (error.code === 'FS_STALE_VERSION') {
        const current = await ctx.fs.stat(target, signal).catch(() => undefined)
        if (current === undefined) {
          throw new FsError(
            `not found: .dsh/${displayPath}; the file was removed after it was read`,
            'FS_NOT_FOUND',
            { cause: error },
          )
        }
        throw new FsError(
          `stale version: .dsh/${displayPath} changed since it was read; re-read it and retry with the new version`,
          'FS_STALE_VERSION',
          { cause: error },
        )
      }
      throw error
    }
  }

  /**
   * Validate, deduplicate under the domain lock, and persist one namespace write.
   * @param scope - addressed store root.
   * @param session - session whose policy gates the call.
   * @param root - absolute store root.
   * @param normalized - normalized store path.
   * @param content - complete file text.
   * @param intent - create or replace with the observed version.
   * @param signal - cancellation.
   * @returns the written path and version.
   */
  const authorFile = async (
    scope: StoreScope,
    session: Session | undefined,
    root: string,
    normalized: NormalizedStorePath,
    content: string,
    intent: { kind: 'create' } | { kind: 'replace'; expected: string },
    signal?: AbortSignal,
  ): Promise<StoreWriteResult> => {
    const displayPath = normalized.displayPath
    const reserved = isRulesPath(displayPath) || displayPath.startsWith('skills/') || displayPath === 'skills'
    const run = async (): Promise<StoreWriteResult> => {
      validateNamespaceContent(displayPath, content)
      if (scope === 'workspace' && isRulesPath(displayPath)) {
        await refuseDuplicateRule(root, displayPath, content, signal)
      } else if (scope === 'workspace' && displayPath.startsWith('skills/')) {
        await refuseDuplicateSkill(root, displayPath, content, signal)
      }
      return await persist(scope, session, root, normalized, content, intent, signal)
    }
    return reserved ? await withRootLock(root, run) : await run()
  }

  /**
   * Resolve and guard one store file path.
   * @param session - session whose policy gates the call.
   * @param scope - addressed store root.
   * @param path - store-relative path.
   * @param options - cancellation.
   * @returns the root, normalized path, and absolute root target string.
   */
  const resolveForWrite = async (
    session: Session | undefined,
    scope: StoreScope,
    path: string,
    options: StoreCallOptions,
  ): Promise<{ root: string; normalized: ReturnType<typeof normalizeStorePath> }> => {
    const root = await prepare(scope, session, options.signal)
    return { root, normalized: normalizeStorePath(path) }
  }

  /**
   * Delete one file under the observed version guard and classify conflicts.
   * @param scope - addressed store root.
   * @param session - session whose policy gates the call.
   * @param root - absolute store root.
   * @param normalized - normalized store path.
   * @param expected - version observed by an earlier read.
   * @param signal - cancellation.
   * @returns the removed target record.
   */
  const deleteFileAt = async (
    scope: StoreScope,
    session: Session | undefined,
    root: string,
    normalized: NormalizedStorePath,
    expected: string,
    signal?: AbortSignal,
  ): Promise<StoreRemoveResult> => {
    const displayPath = normalized.displayPath
    const resolveOptions = signal === undefined ? {} : { signal }
    const target = await ctx.fs.resolve(resolveStoreTarget(root, normalized, under), resolveOptions)
    try {
      await deleteFile(target, { version: FsVersion(expected) }, signal, policyFor(scope, session))
      writeTimes.delete(`${root}\u0000${displayPath}`)
    } catch (error: unknown) {
      if (error instanceof FsError && error.code === 'FS_STALE_VERSION') {
        const current = await ctx.fs.stat(target, signal).catch(() => undefined)
        if (current === undefined) {
          throw new FsError(`not found: .dsh/${displayPath}; nothing was deleted`, 'FS_NOT_FOUND', { cause: error })
        }
        throw new FsError(
          `stale version: .dsh/${displayPath} changed since it was read; nothing was deleted, re-read it and retry`,
          'FS_STALE_VERSION',
          { cause: error },
        )
      }
      throw error
    }
    return { path: displayPath, kind: 'file' }
  }

  /**
   * Read one file's observed version under the domain lock.
   * @param session - session whose project owns the file.
   * @param root - absolute store root.
   * @param normalized - normalized store path.
   * @param signal - cancellation.
   * @returns the observed version.
   * @throws FsError `FS_NOT_FOUND` when the file is absent.
   */
  const observeVersion = async (
    root: string,
    normalized: NormalizedStorePath,
    signal?: AbortSignal,
  ): Promise<{ version: string; text: string }> => {
    const displayPath = normalized.displayPath
    const resolveOptions = signal === undefined ? {} : { signal }
    const target = await ctx.fs.resolve(resolveStoreTarget(root, normalized, under), resolveOptions)
    const info = await ctx.fs.stat(target, signal)
    if (info === undefined || info.type !== 'file') {
      throw new FsError(`not found: .dsh/${displayPath}; nothing was deleted`, 'FS_NOT_FOUND')
    }
    const text = await ctx.fs.readText(target, signal)
    return { version: info.version, text }
  }

  /**
   * Delete one semantically authored file under the domain lock.
   * @param namespace - `rules` or `skills`.
   * @param session - owning session.
   * @param path - store-relative path.
   * @param options - optional caller-observed version and cancellation.
   * @returns the removed target record.
   */
  const deleteAuthored = async (
    namespace: 'rules' | 'skills',
    session: Session,
    path: string,
    options: StoreCallOptions & { readonly expected?: string } = {},
  ): Promise<StoreRemoveResult> => {
    const signal = options.signal
    const root = await rootFor('workspace', session, signal)
    const normalized = normalizeStorePath(path)
    const displayPath = normalized.displayPath
    if (namespace === 'rules' && (!isRulesPath(displayPath) || displayPath === 'rules')) {
      throw /* plain-error: legacy */ new Error('invalid rule: a rule file is Markdown under `rules/`, for example `rules/api.md`')
    }
    if (namespace === 'skills' && (!displayPath.startsWith('skills/') || !SKILLS_NAMESPACE_PATTERN.test(displayPath))) {
      throw /* plain-error: legacy */ new Error('invalid skill: a skill is `skills/<name>.md` or `skills/<name>/SKILL.md`')
    }
    return await withRootLock(root, async () => {
      const observed = await observeVersion(root, normalized, signal)
      const expected = requireExpected(options.expected ?? observed.version, displayPath, 'delete')
      return await deleteFileAt('workspace', session, root, normalized, expected, signal)
    })
  }

  /** Validate one authored rule/skill path and content through the domain checks. */
  const validateAuthored = (namespace: 'rules' | 'skills', displayPath: string, text: string): void => {
    if (namespace === 'rules' && (!isRulesPath(displayPath) || displayPath === 'rules')) {
      throw /* plain-error: legacy */ new Error('invalid rule: a rule file is Markdown under `rules/`, for example `rules/api.md`')
    }
    if (namespace === 'skills' && !SKILLS_NAMESPACE_PATTERN.test(displayPath)) {
      throw /* plain-error: legacy */ new Error('invalid skill: a skill is `skills/<name>.md` or `skills/<name>/SKILL.md`')
    }
    validateNamespaceContent(displayPath, text)
  }

  /**
   * List managed rule or skill files with observed versions and write times.
   * @param namespace - `rules` or `skills`.
   * @param session - calling session.
   * @param options - cancellation.
   * @returns sorted managed entries.
   */
  const listAuthored = async (
    namespace: 'rules' | 'skills',
    session: Session,
    options: StoreCallOptions = {},
  ): Promise<StoreListedEntry[]> => {
    const root = await rootFor('workspace', session, options.signal)
    const directoryPath = join(root, namespace)
    const directory = await ctx.fs.resolve(directoryPath, options.signal === undefined ? {} : { signal: options.signal })
    const info = await ctx.fs.stat(directory, options.signal)
    if (info === undefined) return []
    if (info.type !== 'directory') {
      throw /* plain-error: legacy */ new Error(`managed ${namespace} path .dsh/${namespace} is not a directory`)
    }
    const found: { path: string; target: FsTarget }[] = []
    const visit = async (parent: FsTarget, prefix: string, depth: number): Promise<void> => {
      if (depth > 16) return
      const entries = await ctx.fs.listDir(parent, options.signal)
      for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
        const relative = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`
        const displayPath = `${namespace}/${relative}`
        if (entry.type === 'directory') {
          await visit(entry.target, relative, depth + 1)
          continue
        }
        if (entry.type !== 'file') continue
        if (namespace === 'rules' && !RULES_NAMESPACE_PATTERN.test(displayPath)) continue
        if (namespace === 'skills' && !SKILLS_NAMESPACE_PATTERN.test(displayPath)) continue
        found.push({ path: displayPath, target: entry.target })
      }
    }
    await visit(directory, '', 0)
    const result: StoreListedEntry[] = []
    for (const candidate of found) {
      const fileInfo = await ctx.fs.stat(candidate.target, options.signal)
      if (fileInfo === undefined || fileInfo.type !== 'file') continue
      const text = await ctx.fs.readText(candidate.target, options.signal)
      const version = String(fileInfo.version)
      const recorded = writeTimes.get(`${root}\u0000${candidate.path}`)
      let effectiveAt: string | null = null
      if (recorded !== undefined && recorded.version === version) {
        effectiveAt = recorded.at
      } else {
        const modified = await ctx.fs.modifiedAt(candidate.target, options.signal)
        effectiveAt = modified === undefined ? null : modified
      }
      const firstLine = text.split(/\r?\n/u).map(line => line.trim()).find(line => line.length > 0) ?? ''
      result.push({
        path: candidate.path,
        version,
        sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
        effectiveAt,
        summary: firstLine.slice(0, 160),
        text,
      })
    }
    return result.sort((left, right) => left.path.localeCompare(right.path))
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
    listRules: async (session, options = {}) => await listAuthored('rules', session, options),
    listSkills: async (session, options = {}) => await listAuthored('skills', session, options),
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
    ) {
      const scope = scopeOf(options)
      const { root, normalized } = await resolveForWrite(session, scope, path, options)
      const written = await authorFile(scope, session, root, normalized, content, { kind: 'create' }, options.signal)
      return { path: normalized.displayPath, kind: 'file' as const, ...written.version === undefined ? {} : { version: written.version } }
    },
    async writeFile(
      session: Session | undefined,
      path: string,
      content: string,
      options?: StoreWriteOptions,
    ): Promise<StoreWriteResult> {
      const scope = scopeOf(options ?? {})
      const normalized = normalizeStorePath(path)
      if (normalized.displayPath.length === 0) {
        throw /* plain-error: legacy */ new Error(`refusing to write the ${STORE_DIR_NAME} root: a file path is required`)
      }
      const expected = requireExpected(options?.expected, normalized.displayPath, 'write')
      const signal = options?.signal
      const { root } = await resolveForWrite(session, scope, path, signal === undefined ? {} : { signal })
      return await authorFile(scope, session, root, normalized, content, { kind: 'replace', expected }, signal)
    },
    async writeObserved(
      session: Session | undefined,
      path: string,
      content: string,
      options: StoreObservedWriteOptions = {},
    ): Promise<StoreWriteResult> {
      const scope = scopeOf(options)
      const normalized = normalizeStorePath(path)
      if (normalized.displayPath.length === 0) {
        throw /* plain-error: legacy */ new Error(`refusing to write the ${STORE_DIR_NAME} root: a file path is required`)
      }
      const { root } = await resolveForWrite(session, scope, path, options)
      const intent = options.expected === undefined
        ? { kind: 'create' as const }
        : { kind: 'replace' as const, expected: requireExpected(options.expected, normalized.displayPath, 'write') }
      return await authorFile(scope, session, root, normalized, content, intent, options.signal)
    },
    async createRule(session, path, text, options = {}) {
      const root = await prepare('workspace', session, options.signal)
      const normalized = normalizeStorePath(path)
      validateAuthored('rules', normalized.displayPath, text)
      return await authorFile('workspace', session, root, normalized, text, { kind: 'create' }, options.signal)
    },
    async replaceRule(session, path, text, options) {
      const expected = requireExpected(options.expected, normalizeStorePath(path).displayPath, 'replace')
      const root = await prepare('workspace', session, options.signal)
      const normalized = normalizeStorePath(path)
      validateAuthored('rules', normalized.displayPath, text)
      return await authorFile('workspace', session, root, normalized, text, { kind: 'replace', expected }, options.signal)
    },
    async deleteRule(session, path, options = {}) {
      return await deleteAuthored('rules', session, path, options)
    },
    async createSkill(session, path, text, options = {}) {
      const root = await prepare('workspace', session, options.signal)
      const normalized = normalizeStorePath(path)
      validateAuthored('skills', normalized.displayPath, text)
      return await authorFile('workspace', session, root, normalized, text, { kind: 'create' }, options.signal)
    },
    async replaceSkill(session, path, text, options) {
      const expected = requireExpected(options.expected, normalizeStorePath(path).displayPath, 'replace')
      const root = await prepare('workspace', session, options.signal)
      const normalized = normalizeStorePath(path)
      validateAuthored('skills', normalized.displayPath, text)
      return await authorFile('workspace', session, root, normalized, text, { kind: 'replace', expected }, options.signal)
    },
    async deleteSkill(session, path, options = {}) {
      return await deleteAuthored('skills', session, path, options)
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
      const resolveOptions = options.signal === undefined ? {} : { signal: options.signal }
      const target = await ctx.fs.resolve(resolveStoreTarget(root, normalized, under), resolveOptions)
      const run = async (): Promise<StoreRemoveResult> => {
        const existing = await ctx.fs.stat(target, options.signal)
        if (existing === undefined) throw /* plain-error: legacy */ new Error(`not found: ${STORE_DIR_NAME}/${normalized.displayPath}`)
        if (existing.type === 'directory') {
          await removeTarget(
            target,
            { recursive: options.recursive === true },
            options.signal,
            policyFor(scope, session),
          )
          return { path: normalized.displayPath, kind: 'directory' }
        }
        if (existing.type !== 'file') {
          throw /* plain-error: legacy */ new Error(`refusing to delete ${STORE_DIR_NAME}/${normalized.displayPath}: not a regular file or directory`)
        }
        const expected = requireExpected(options.expected, normalized.displayPath, 'delete')
        return await deleteFileAt(scope, session, root, normalized, expected, options.signal)
      }
      return isRulesPath(normalized.displayPath) || normalized.displayPath === 'skills' || normalized.displayPath.startsWith('skills/')
        ? await withRootLock(root, run)
        : await run()
    },
  }
}
