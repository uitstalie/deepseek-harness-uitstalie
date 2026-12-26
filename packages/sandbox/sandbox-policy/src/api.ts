/**
 * The sandbox POLICY home (`ctx.sandboxPolicy`): the single owner of the
 * deployment's sandbox fallbacks plus per-session resolution: the file-effect
 * {@link SandboxMode}, the `workspace-write` root, the explicit extra writable
 * directories from configuration and live Session registrations, and the override
 * kit (the `sandbox/mode` event, its fold, and its write path; the fold is the
 * `sandboxMode` session-projection unit
 * registered here, while the event and write path come from
 * `./session-mode.ts`).
 * Before each agent request, the owner also contributes the resolved policy to
 * the cache-safe runtime-context snapshot. The agent loop logs that snapshot as
 * model history, so replay reconstructs the same mode and root the enforcing
 * consumers resolve without rewriting the stable system prompt.
 *
 * Enforcing filesystem, one-shot bash, and terminal backends read the SAME
 * resolved policy here. The context describes that policy without inventorying
 * capabilities, while each backend retains its own enforcement dialect and each
 * tool owns its operation-specific denial and escalation guidance. The service
 * reads session state once at each operation boundary; executors and providers
 * remain session-free.
 *
 * @module @deepseek-ai/dsh-sandbox-policy
 */

import { isAbsolute } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { z as zod } from 'zod'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent'
import {
  RETIRED_SANDBOX_MODES, SandboxInvalidRootError, SandboxPreparationError,
  SandboxSessionCwdError, normalizeSandboxMode,
} from '@deepseek-ai/dsh-sandbox'
import type { RetiredSandboxMode, SandboxExecutionPolicy, SandboxMode } from '@deepseek-ai/dsh-sandbox'
import type { Session } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-exec-host-policy'
import type {} from '@deepseek-ai/dsh-working-directory'

export { SANDBOX_MODES, setSandboxMode } from './session-mode.ts'

/** Whether a path is usable as an execution-world grant: absolute and free of NUL bytes. */
function isExecutionWorldPath(path: string): boolean {
  return isAbsolute(path) && !path.includes('\0')
}

/**
 * Validate and detach the configured extra writable directories. They stay in
 * their execution-world spelling here: a local host must not canonicalize a
 * remote path. The enforcing host validates each physical directory before granting.
 * @param roots - the configured extra roots, or the empty schema default.
 * @returns a frozen copy, or `undefined` when no extra grant exists.
 */
function resolveAdditionalWritableRoots(roots: readonly string[] | undefined): readonly string[] | undefined {
  if (roots === undefined || roots.length === 0) return undefined
  for (const root of roots) {
    if (!isAbsolute(root) || root.includes('\0')) {
      throw /* plain-error: legacy */ new Error('sandbox-policy: writable directories must be absolute execution-world paths without NUL bytes')
    }
  }
  return Object.freeze([...new Set(roots)])
}

/** Render the policy without claiming which capabilities are mounted. */
function renderPolicyContext(policy: SandboxExecutionPolicy): string {
  switch (policy.mode) {
    case 'read-only':
      return 'Current DSH file policy: read-only. Any available operation enforced by the DSH file sandbox cannot modify files in the standing mode. Do not refuse a required modification from this policy alone: try an available tool normally and follow any denial and escalation guidance it returns.'
    case 'workspace-write': {
      const additional = policy.additionalWritableRoots
      const extra = additional === undefined
        ? ''
        : ` Additional writable directories: ${JSON.stringify(additional)}. On Windows, these additional grants apply to file tools only, not sandboxed processes.`
      return `Current DSH file policy: workspace-write. Any available operation enforced by the DSH file sandbox may modify files under the session workspace: ${JSON.stringify(policy.workspaceRoot)}.${extra} Some platform temporary areas may also be writable.`
    }
    case 'danger-full-access':
      return 'Current DSH file policy: danger-full-access. The DSH file sandbox does not restrict file modifications by available operations.'
    /* v8 ignore next 4 -- SandboxMode is a typed same-process closed union; this branch is only the static exhaustiveness guard. */
    default: {
      const mode: never = policy.mode
      throw /* plain-error: legacy */ new Error(`unreachable sandbox mode: ${String(mode)}`)
    }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sandboxPolicy: SandboxPolicyService
  }
}

/**
 * Plugin config: the deployment's sandbox default. All optional — `Config`
 * supplies the defaults (`mode: 'read-only'` is the fail-safe default; a
 * deployment that wants a workspace-writable agent opts in explicitly). The
 * runner choice is NOT here (it is the `ctx.sandbox` provider's config), nor
 * is any per-family knob: this is the one shared policy home.
 */
export interface Config {
  /** File-sandbox mode a session starts from (default: `read-only`). */
  mode?: SandboxMode
  /**
   * Absolute root for agentless calls (default: `process.cwd()`). Every Session call
   * uses its own working directory; a Session without one fails with
   * `SANDBOX_SESSION_CWD_MISSING` instead of borrowing this root.
   */
  workspaceRoot?: string
  /**
   * Extra physical absolute directories that `workspace-write` may also write under
   * (default: none). Entries are execution-world paths: this service validates
   * absoluteness and detaches the list, while the enforcing host rejects
   * missing, non-directory, or symlinked paths. They grant nothing under
   * `read-only`. Windows process confinement ignores them; harness file tools honor them.
   */
  additionalWritableRoots?: string[]
}

/** Inputs that select the sandbox policy for one capability call. */
export interface SandboxPolicyRequest {
  /** Calling Session whose current workspace root supplies the boundary. */
  session?: Session
  /** Explicit approved mode override, which outranks session policy. */
  mode?: SandboxMode
  /** Enclosing execution token whose registered escalation mode applies to this nested call. */
  parent?: symbol
}

/**
 * Capability-scoped provider of filesystem-fence-only writable directories for
 * one session. The provider decides from the session alone whether it grants
 * anything (for example, only a dispatcher's own Sessions); the service
 * validates that each entry is absolute and never widens a process sandbox.
 */
export type FsWritableRootsProvider = (session: Session) => readonly string[] | undefined

/** The sandbox-mode projection's state schema (state equals the public shape). */
const sandboxModeStateSchema = zod.union([
  zod.literal('read-only'),
  zod.literal('workspace-write'),
  zod.literal('danger-full-access'),
  // Historical logs may carry a retired mode; decode it so `resolve()` can refuse it.
  ...RETIRED_SANDBOX_MODES.map(mode => zod.literal(mode)),
]).nullable()

/**
 * The sandbox-policy service (`ctx.sandboxPolicy`). Owns the deployment
 * default mode, fallback workspace root, session-scoped directory grants,
 * transient execution-scoped escalation overrides (`registerExecutionMode`), and
 * request-time policy section. Tool layers call {@link resolve} for each execution so a session's
 * mode, any active parent execution escalation, and current workspace root travel together to every enforcing capability.
 */
export class SandboxPolicyService extends Service {
  // Inline schema call: the config catalog walks `static Config` statically.
  static Config: z<Config> = z.object({
    mode: z.union(['read-only', 'workspace-write', 'danger-full-access'] as const).default('read-only'),
    // No schema default: process.cwd() is resolved in the constructor so the
    // stored root is always absolute regardless of how it was supplied.
    workspaceRoot: z.string(),
    additionalWritableRoots: z.array(z.string()).default([]),
  })

  static inject = ['sessionProjections']

  /** The deployment default mode — the fallback beneath a session override. */
  readonly defaultMode: SandboxMode
  /** The absolute workspace-write fallback root for calls without a session cwd. */
  readonly workspaceRoot: string
  /** The frozen extra writable directories shared by every resolved policy, or `undefined` for none. */
  readonly additionalWritableRoots: readonly string[] | undefined
  /** Independently owned grants for each live Session; never restored from its log. */
  private readonly writableRootRegistrations = new WeakMap<Session, Map<symbol, string>>()
  /** Transient, non-persisted execution-token escalation overrides; cleared when the owning execution finishes. */
  private readonly executionModeOverrides = new Map<symbol, SandboxMode>()
  private sandboxModeProjectionHandle!: ProjectionHandle<SandboxMode | RetiredSandboxMode | null>
  /** Session-scoped fs-only grants contributed by capabilities. */
  private readonly fsRootProviders = new Set<FsWritableRootsProvider>()

  constructor(ctx: Context, config: Config) {
    super(ctx, 'sandboxPolicy')
    this.defaultMode = config.mode ?? 'read-only'
    // Execution-world spelling is preserved; enforcing providers resolve filesystem identity on their host.
    const workspaceRoot = config.workspaceRoot ?? process.cwd()
    if (!isExecutionWorldPath(workspaceRoot)) {
      throw /* plain-error: legacy */ new Error('sandbox-policy: workspace root must be an absolute execution-world path without NUL bytes')
    }
    this.workspaceRoot = workspaceRoot
    this.additionalWritableRoots = resolveAdditionalWritableRoots(config.additionalWritableRoots)
  }

  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx
    this.sandboxModeProjectionHandle = await ctx.sessionProjections.register({
      key: 'sandboxMode',
      stateVersion: 1,
      stateSchema: sandboxModeStateSchema,
      init: () => null,
      apply: (state, event) => (event.type === 'sandbox/mode' ? event.data.mode : state),
    })

    ctx.inject(['systemPrompt'], (scope: Context) => {
      scope.systemPrompt.context({
        name: 'sandbox:policy',
        order: scope.systemPrompt.getContextOrder('SANDBOX_POLICY'),
        text: (context) => {
          const session = context.agent?.session
          return session === undefined
            ? ''
            : renderPolicyContext(this.contextPolicy(session))
        },
      })
    })
  }

  /**
   * The policy the model reads: the resolved one or, while a selected execution host is the agent's only machine, the
   * policy that host's calls carry as `remoteSandboxPolicy` derives it: rooted at the selected directory, without this
   * machine's additional writable directories.
   */
  private contextPolicy(session: Session): SandboxExecutionPolicy {
    const policy = this.resolve({ session })
    if (this.ctx.get('execHostPolicy')?.canSwitchHosts(session) !== false) return policy
    const onlyHost = this.ctx.get('workingDirectory')?.host(session)
    if (onlyHost === undefined) return policy
    return { mode: policy.mode, workspaceRoot: onlyHost.cwd }
  }

  /**
   * Scope an approved sandbox escalation to one enclosing execution token so
   * nested tool calls inherit it without re-prompting.
   * @param token - enclosing execution identity.
   * @param mode - approved sandbox mode for the duration of that execution.
   * @returns disposer that clears the scoped override when the execution settles.
   */
  registerExecutionMode(token: symbol, mode: SandboxMode): () => void {
    this.executionModeOverrides.set(token, mode)
    return () => { this.executionModeOverrides.delete(token) }
  }

  /**
   * Resolve the complete policy for one capability call. Precedence from
   * highest to lowest: an approved explicit `mode`, an enclosing `parent`
   * execution token's registered escalation, the session's last `sandbox/mode`
   * event, and the deployment default. A session cwd is its workspace-write
   * boundary; the configured root is the fallback for agentless calls only: a
   * live Session without a recorded cwd fails resolution instead of being
   * confined to a boundary it never chose. Configured extra roots, this Session's
   * active registrations, and capability-registered fs-only grants are
   * snapshotted together, so the in-process filesystem fence can receive
   * directories that process confinement deliberately does not; existing
   * operations and processes keep their policy.
   * @param request - optional session, approved mode override, and enclosing execution token.
   * @returns the fully resolved per-call mode and absolute workspace root.
   * @throws `SandboxSessionCwdError` (`SANDBOX_SESSION_CWD_MISSING`) when the session has no
   *   recorded cwd, and `SandboxInvalidRootError` (`SANDBOX_INVALID_ROOT`) when that cwd is
   *   relative or contains a NUL byte.
   */
  resolve(request: SandboxPolicyRequest = {}): SandboxExecutionPolicy {
    const { session } = request
    const parentMode = request.parent === undefined ? undefined : this.executionModeOverrides.get(request.parent)
    const requestedMode = request.mode ?? parentMode
      ?? (session === undefined ? undefined : this.overrideOf(session))
      ?? this.defaultMode
    const mode = normalizeSandboxMode(requestedMode)
    const fsRoots = mode === 'workspace-write' ? this.fsRootsOf(session) : undefined
    const registrations = session === undefined ? undefined : this.writableRootRegistrations.get(session)
    const additionalWritableRoots = registrations === undefined
      ? this.additionalWritableRoots
      : resolveAdditionalWritableRoots([...(this.additionalWritableRoots ?? []), ...registrations.values()])
    return {
      mode,
      workspaceRoot: this.sessionWorkspaceRoot(session),
      ...mode === 'workspace-write' && additionalWritableRoots !== undefined
        ? { additionalWritableRoots }
        : {},
      ...fsRoots === undefined ? {} : { fsAdditionalWritableRoots: fsRoots },
      ...session === undefined ? {} : { sessionId: session.id },
    }
  }

  /** The session's recorded cwd as the workspace-write boundary; agentless calls use the configured root. */
  private sessionWorkspaceRoot(session: Session | undefined): string {
    if (session === undefined) return this.workspaceRoot
    const cwd = this.ctx.get('workingDirectory')?.get(session) ?? session.header.cwd
    if (cwd === undefined) throw new SandboxSessionCwdError(session.id)
    if (!isExecutionWorldPath(cwd)) {
      throw new SandboxInvalidRootError(cwd, 'the Session working directory must be an absolute execution-world path without NUL bytes', 'sandbox workspace root')
    }
    return cwd
  }

  /**
   * Permit writes under one directory in this Session's future workspace-write
   * operations. The calling context owns the effect; disposal removes only this
   * registration. Other grants to the directory remain effective. Existing
   * operations and persistent processes retain their resolved permissions.
   * Grants are runtime-only and must be registered again after resume or fork.
   * On Windows, only harness file tools honor extra grants; process permissions stay unchanged.
   * @param session - exact live Session receiving the grant; other Sessions and agentless calls are unaffected.
   * @param directory - absolute execution-world path; execution rejects missing, non-directory, or symlinked paths.
   * @returns the exact Cordis effect disposer for this registration.
   * @throws when the directory is relative or contains a NUL byte.
   */
  registerWritableRoot(session: Session, directory: string): () => void {
    resolveAdditionalWritableRoots([directory])
    const dispose = this.ctx.effect(() => {
      let registrations = this.writableRootRegistrations.get(session)
      if (registrations === undefined) {
        registrations = new Map()
        this.writableRootRegistrations.set(session, registrations)
      }
      const key = Symbol()
      registrations.set(key, directory)
      return () => {
        registrations.delete(key)
        if (registrations.size === 0) this.writableRootRegistrations.delete(session)
      }
    }, 'sandboxPolicy.registerWritableRoot()')
    // oxlint-disable-next-line typescript/no-misused-promises -- synchronous cleanup preserves the exact Cordis effect disposer
    return dispose
  }

  /**
   * Register one session-scoped filesystem-fence grant. The provider is
   * consulted on every resolution. A provider that throws fails that resolution
   * as `SANDBOX_PREPARATION_FAILED`: dropping the grant would turn its defect into
   * a sandbox denial later. Only absolute entries are kept, and duplicates are
   * dropped. The grant never reaches a process sandbox: see
   * {@link SandboxExecutionPolicy.fsAdditionalWritableRoots}.
   * @param provider - the session → extra directories function.
   * @returns the exact disposer that removes the provider.
   */
  registerFsWritableRoots(provider: FsWritableRootsProvider): () => void {
    const dispose = this.ctx.effect(() => {
      this.fsRootProviders.add(provider)
      return () => { this.fsRootProviders.delete(provider) }
    }, 'sandboxPolicy.registerFsWritableRoots()')
    // oxlint-disable-next-line typescript/no-misused-promises -- synchronous cleanup preserves the exact Cordis effect disposer
    return dispose
  }

  /** Collect the registered fs-only grants for one session, validating each entry. */
  private fsRootsOf(session: Session | undefined): readonly string[] | undefined {
    if (session === undefined || this.fsRootProviders.size === 0) return undefined
    const roots: string[] = []
    for (const provider of this.fsRootProviders) {
      let contributed: readonly string[] | undefined
      try {
        contributed = provider(session)
      } catch (error: unknown) {
        throw new SandboxPreparationError(
          `sandbox-policy: an fs writable-roots provider failed for session "${session.id}"; `
          + 'refusing to resolve a policy that would be missing its grant',
          'SANDBOX_PREPARATION_FAILED',
          { cause: error },
        )
      }
      for (const root of contributed ?? []) {
        if (!isAbsolute(root) || root.includes('\0') || roots.includes(root)) continue
        roots.push(root)
      }
    }
    return roots.length === 0 ? undefined : Object.freeze(roots)
  }

  /**
   * Read the session override without applying the deployment default.
   * @param session - session whose log supplies the override.
   * @returns the last logged mode, or `undefined` without one.
   */
  overrideOf(session: Session): SandboxMode | undefined {
    const state = this.sandboxModeProjectionHandle.stateOf(session)
    return state === null ? undefined : normalizeSandboxMode(state)
  }
}

export default SandboxPolicyService
