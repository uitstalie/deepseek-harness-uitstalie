/**
 * dafeiyu: the host-side capability organizer. It owns the capability
 * registry, the enable gate, host tool registration, per-agent prompt wiring,
 * turn-end dispatch, failure isolation, and disposal; providers only declare
 * what they contribute.
 *
 * The organizer is a composition-level service: it provides `ctx.dafeiyu`,
 * mounts the read-only `remote.dafeiyu` status face, and has no model surface
 * of its own. Capability tools and prompt sections reach agents through each
 * provider's contribution, so a provider never subscribes to lifecycle events
 * or assembles a store path by itself.
 *
 * The enable gate is a volatile configuration reference: a settings write to
 * `capabilities.<id>.enabled` swaps the snapshot and the organizer disposes or
 * rebuilds that capability without remounting any plugin row.
 *
 * @module @deepseek-ai/dsh-dafeiyu
 */

import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentRegistry } from '@deepseek-ai/dsh-agent'
import type { Session, SessionId, SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-app-boot'
import z from '@deepseek-ai/schemastery'
import type {
  CapabilityConfig,
  CapabilityContribution,
  CapabilityProvider,
  CapabilityRuntime,
  CapabilityStatus,
  TurnEndInput,
} from './types.ts'
import DafeiyuRemote from './remote.ts'

export type {
  CapabilityConfig,
  CapabilityContribution,
  CapabilityProvider,
  CapabilityProviderV1,
  CapabilityProviderV2,
  CapabilityRuntime,
  CapabilitySettings,
  CapabilityStatus,
  Config,
  TurnEndInput,
} from './types.ts'
export { default as DafeiyuRemote } from './remote.ts'


/**
 * The organizer's row schema. `capabilities` is a volatile reference: a
 * settings write swaps the snapshot and emits `loader/volatile-update`, so the
 * service re-reads the gate instead of remounting the row.
 */
export const ConfigSchema = z.object({
  capabilities: z.dict(z.object({
    enabled: z.boolean().default(true),
  })).default({}).volatile(),
})

/** Resolved organizer configuration: `capabilities` is the live reference. */
export type ResolvedConfig = ReturnType<typeof ConfigSchema>

/** Capability contract versions this organizer understands. */
const CONTRACT_VERSIONS: readonly number[] = [1, 2]

/** Upper bound of one failure summary reported through `status()`. */
const FAILURE_SUMMARY_MAX_LENGTH = 240

/** Internal lifecycle state of one registration; `activating` has no public status value. */
type RegistrationState = 'activating' | 'active' | 'disabled' | 'failed'

/** Everything the organizer retains for one registered provider. */
interface Registration {
  readonly provider: CapabilityProvider
  /** Resolved enable gate, re-read on every volatile configuration update. */
  enabled: boolean
  /** Cancels the provider's `create()` and every hook it contributes. */
  controller: AbortController
  /** Resolves after `create()` settles, fails, or the registration is removed. */
  ready: Promise<void>
  settleReady: () => void
  contribution: CapabilityContribution | undefined
  state: RegistrationState
  failure: string | undefined
  lastTurnAt: number | undefined
  /** Per-agent disposers for the prompt sections and tool denies this registration added. */
  readonly registrations: Map<Agent, readonly (() => void)[]>
  /** Disposers for the tools this registration added to the host tool registry. */
  readonly hostTools: (() => void)[]
  /**
   * Serialized host-tool face: registration and withdrawal wait for running agents
   * so replacing a definition never invalidates a step that already admitted it.
   */
  hostFace: Promise<void>
  /** Set when the registration was removed or the organizer is unloading. */
  retired: boolean
  /**
   * Activation generation: every activation, disable, reload and retire bumps it.
   * A `create()` that resolves under an older generation owns only its own
   * contribution and may not publish state or report failure for a newer one.
   */
  generation: number
  /** Hooks this registration admitted and has not finished yet. */
  readonly admitted: Set<Promise<void>>
  /** Serialized lifecycle: gate toggles, reloads, retire and shutdown append here. */
  lifecycle: Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host-side capability organizer for memory, personality, and future providers. */
    dafeiyu: Dafeiyu
  }
}

/**
 * Host-side capability organizer.
 *
 * Providers register a {@link CapabilityProvider}; the organizer owns the
 * enable gate, calls `create()` once for an enabled registration, wires the
 * contribution onto each matching agent, dispatches completed turns serially
 * per session, and records failures without stopping other capabilities.
 */
export class Dafeiyu extends Service {
  static Config = ConfigSchema

  private readonly config: ResolvedConfig
  private readonly registrations = new Map<string, Registration>()
  private readonly turnChains = new Map<SessionId, Promise<void>>()
  private readonly warnedMissing = new Set<string>()
  private disposed = false
  /** Serialized configuration reloads. */
  private reloadChain: Promise<void> = Promise.resolve()

  /**
   * @param ctx - plugin context; `agents` is optional because the registry can be mounted before an agent service exists.
   * @param config - per-capability enable switches and their live reference.
   */
  constructor(ctx: Context, config: ResolvedConfig) {
    super(ctx, 'dafeiyu')
    this.config = config
    ctx.on('agent/created', ({ agent }) => this.admitAgent(agent).then(() => undefined))
    ctx.on('agent/disposed', ({ agent }) => { this.forgetAgent(agent) })
    ctx.on('session/event', (session, event) => { this.observeSession(session, event) })
    ctx.on('loader/volatile-update', () => { this.reconcileGates() })
    ctx.on('app-boot/config-reload', () => { this.queueReload() })
    ctx.effect(() => async () => { await this.shutdown() }, 'dafeiyu.shutdown()')
    void ctx.plugin(DafeiyuRemote)
  }

  /**
   * Register one capability provider.
   *
   * `create()` runs immediately when the enable gate is open; a duplicate id,
   * an unsupported contract version, or an invalid v2 descriptor is rejected
   * with an error naming the id.
   * @param provider - the capability declaration to register.
   * @returns the disposer that removes the registration and its contributions.
   * @throws Error when the service is disposed, the id is already registered,
   *   `contractVersion` is neither `1` nor `2`, or a v2 descriptor lacks its
   *   list metadata.
   */
  register(provider: CapabilityProvider): () => void {
    if (this.disposed) throw /* plain-error: legacy */ new Error('dafeiyu: cannot register a capability after the organizer unloaded')
    const version: number = provider.contractVersion
    if (!CONTRACT_VERSIONS.includes(version)) {
      throw /* plain-error: legacy */ new Error(
        `dafeiyu: capability "${provider.id}" declares contractVersion ${version}; expected ${CONTRACT_VERSIONS.join(' or ')}`,
      )
    }
    assertDescriptor(provider)
    if (this.registrations.has(provider.id)) {
      throw /* plain-error: legacy */ new Error(`dafeiyu: capability "${provider.id}" is already registered`)
    }
    const registration = this.createRegistration(provider)
    this.registrations.set(provider.id, registration)
    return () => { this.unregister(provider.id, registration) }
  }

  /**
   * Read the current capability snapshot. Never reads disk and never calls
   * `create()` again; a configured id without a provider is reported as
   * `missing`, and a still-settling registration as `disabled`.
   * @returns one status record per registered provider, followed by configured ids that have no provider.
   */
  status(): readonly CapabilityStatus[] {
    const statuses = [...this.registrations.values()].map(registration => statusOf(registration))
    for (const [id, config] of Object.entries(this.gates())) {
      if (this.registrations.has(id)) continue
      statuses.push({
        id,
        present: false,
        enabled: config.enabled ?? true,
        state: 'missing',
      })
    }
    return statuses
  }

  /** Build the retained state and start activation when the gate is open. */
  private createRegistration(provider: CapabilityProvider): Registration {
    const { promise, resolve } = Promise.withResolvers<void>()
    const enabled = this.gateFor(provider)
    const registration: Registration = {
      provider,
      enabled,
      controller: new AbortController(),
      ready: promise,
      settleReady: resolve,
      contribution: undefined,
      state: enabled ? 'activating' : 'disabled',
      failure: undefined,
      lastTurnAt: undefined,
      registrations: new Map(),
      hostTools: [],
      hostFace: Promise.resolve(),
      retired: false,
      generation: 0,
      admitted: new Set(),
      lifecycle: Promise.resolve(),
    }
    if (!enabled) {
      resolve()
      return registration
    }
    this.startActivation(registration)
    return registration
  }

  /**
   * Start one activation and capture its generation, controller and ready
   * resolver. The caller that starts it is the only one allowed to publish the
   * resulting contribution: a later disable/reload bumps the generation.
   */
  private startActivation(registration: Registration): void {
    const { promise, resolve } = Promise.withResolvers<void>()
    registration.ready = promise
    registration.settleReady = resolve
    registration.controller = new AbortController()
    registration.generation += 1
    registration.state = 'activating'
    registration.failure = undefined
    const generation = registration.generation
    const settleReady = resolve
    void this.activate(registration, generation, registration.controller, settleReady)
  }

  /** Append one lifecycle step, so a toggle cannot interleave with the previous one. */
  private enqueue(registration: Registration, task: () => Promise<void>): Promise<void> {
    registration.lifecycle = registration.lifecycle
      .then(task)
      .catch((error: unknown) => {
        this.ctx.logger.warn(
          'dafeiyu: capability "%s" lifecycle step failed: %s',
          registration.provider.id,
          errorSummary(error),
        )
      })
    return registration.lifecycle
  }

  /** Call the provider's `create()` once under one generation and publish only if it is current. */
  private async activate(
    registration: Registration,
    generation: number,
    controller: AbortController,
    settleReady: () => void,
  ): Promise<void> {
    const runtime: CapabilityRuntime = { ctx: this.ctx, signal: controller.signal }
    try {
      const contribution = await registration.provider.create(runtime)
      if (!this.isCurrent(registration, generation) || controller.signal.aborted) {
        // A newer activation owns the state; this one only cleans up what it created. The release
        // is awaited so the superseded contribution never overlaps the newer one's cleanup.
        await this.disposeContribution(registration, contribution)
        return
      }
      registration.contribution = contribution
      registration.state = 'active'
      this.publishHostTools(registration, generation)
    } catch (error: unknown) {
      // An aborted or superseded create must not mark the current generation failed.
      if (!this.isCurrent(registration, generation) || controller.signal.aborted) return
      this.fail(registration, 'create()', error)
    } finally {
      settleReady()
    }
  }

  /** Whether one activation generation still owns this registration's state. */
  private isCurrent(registration: Registration, generation: number): boolean {
    return !registration.retired && !this.disposed && registration.generation === generation
  }

  /** Wait for the turn hooks this registration admitted, without failing on their errors. */
  private async waitForAdmitted(registration: Registration): Promise<void> {
    await Promise.allSettled([...registration.admitted])
  }

  /**
   * Wait until no live Agent is mid-turn.
   *
   * A step admits its tool definitions at dispatch; replacing a host registration
   * while that step runs would make its next call fail as `UNKNOWN_TOOL`.
   */
  private async waitForAgentsIdle(): Promise<void> {
    const agents = this.ctx.get('agents')
    if (agents === undefined) return
    const running = agents.list().filter(agent => Dafeiyu.busy(agent))
    await Promise.allSettled(running.map(agent => agent.whenIdle()))
  }

  /**
   * Host tool face: tools are registered on the host tool registry once per
   * active contribution, so a preset's `tool-face` can hide them. A scope's own
   * registrations are exempt from its restrictions, which is why per-agent
   * registration could never be stripped.
   */
  private publishHostTools(registration: Registration, generation: number): void {
    registration.hostFace = registration.hostFace
      .then(async () => {
        await this.waitForAgentsIdle()
        if (!this.isCurrent(registration, generation) || registration.state !== 'active') return
        const contribution = registration.contribution
        if (contribution === undefined) return
        const tools = contribution.tools?.() ?? []
        if (tools.length === 0) return
        const registry = this.ctx.get('tools')
        if (registry !== undefined) {
          this.applyHostTools(registration, tools, registry)
          return
        }
        // The tool registry can still be settling while this capability activates
        // (a Loader row ahead of it owns the service). Publish once it appears.
        this.ctx.inject(['tools'], (child) => {
          if (!this.isCurrent(registration, generation) || registration.state !== 'active') return
          const pending = registration.contribution?.tools?.() ?? []
          if (pending.length === 0) return
          this.applyHostTools(registration, pending, child.tools)
        })
      })
      .catch((error: unknown) => {
        this.ctx.logger.warn(
          'dafeiyu: capability "%s" host tool publish failed: %s',
          registration.provider.id,
          errorSummary(error),
        )
      })
  }

  /** Replace the registered host face with one contribution's tools. */
  private applyHostTools(
    registration: Registration,
    tools: readonly ToolDefinition[],
    registry: Context['tools'],
  ): void {
    this.releaseHostTools(registration)
    try {
      for (const tool of tools) registration.hostTools.push(registry.register(tool))
    } catch (error: unknown) {
      this.releaseHostTools(registration)
      this.fail(registration, 'tool registration', error)
    }
  }

  /** Release the host tool registrations this capability added. */
  private releaseHostTools(registration: Registration): void {
    for (const disposer of registration.hostTools.toReversed()) {
      this.contain(`capability "${registration.provider.id}" host tool disposer`, disposer)
    }
    registration.hostTools.length = 0
  }

  /**
   * Withdraw this capability's host tools once the agents that admitted them are idle.
   *
   * The withdrawal shares {@link publishHostTools}' chain, so a re-enable that
   * follows cannot interleave with it.
   * @param registration - the capability whose tools are released.
   */
  private withdrawHostTools(registration: Registration): void {
    if (registration.hostTools.length === 0) return
    registration.hostFace = registration.hostFace
      .then(async () => {
        await this.waitForAgentsIdle()
        this.releaseHostTools(registration)
      })
      .catch((error: unknown) => {
        this.ctx.logger.warn(
          'dafeiyu: capability "%s" host tool withdrawal failed: %s',
          registration.provider.id,
          errorSummary(error),
        )
      })
  }

  /**
   * Wire one contribution's prompt sections and agent hooks onto one agent.
   *
   * Tools are host-registered by {@link publishHostTools}: a scope's own
   * registrations are exempt from its tool restrictions, so only a host
   * registration can be stripped by a preset's `tool-face`. A root-scoped
   * contribution denies its host tools on child agents instead.
   * @param registration - the capability owning the contribution.
   * @param agent - the agent being wired.
   * @param contribution - the active contribution.
   * @param isRoot - whether the agent is a root agent.
   */
  private wire(
    registration: Registration,
    agent: Agent,
    contribution: CapabilityContribution,
    isRoot: boolean,
  ): void {
    if (contribution.scope === 'root' && !isRoot) {
      const names = (contribution.tools?.() ?? []).map(tool => tool.name)
      if (names.length > 0) registration.registrations.set(agent, [agent.ctx.tools.restrict({ deny: names })])
      return
    }
    const disposers: (() => void)[] = []
    try {
      for (const section of contribution.promptSections?.(agent) ?? []) {
        disposers.push(agent.ctx.systemPrompt.section(section))
      }
      contribution.onAgentCreated?.(agent)
    } catch (error: unknown) {
      for (const disposer of disposers.toReversed()) this.runDisposer(registration, disposer)
      this.fail(registration, 'agent wiring', error)
      return
    }
    registration.registrations.set(agent, disposers)
  }

  /** Await activation, then wire every matching capability onto one created agent. */
  private async admitAgent(agent: Agent): Promise<void> {
    if (this.disposed) return
    const registrations = [...this.registrations.values()]
    await Promise.all(registrations.map(registration => registration.ready))
    if (this.isDisposed()) return
    const agents = this.ctx.get('agents')
    const isRoot = agents === undefined || isRootAgent(agents, agent)
    for (const registration of registrations) {
      if (this.registrations.get(registration.provider.id) !== registration) continue
      if (!isContributing(registration)) continue
      const contribution = registration.contribution
      if (contribution === undefined) continue
      this.wire(registration, agent, contribution, isRoot)
    }
    this.warnMissingCapabilities()
  }

  /** Drop the bookkeeping of an agent whose scoped registrations already unwound. */
  private forgetAgent(agent: Agent): void {
    for (const registration of this.registrations.values()) registration.registrations.delete(agent)
  }

  /** Filter and enqueue a finished turn for one session, however it ended. */
  private observeSession(session: Session, event: SessionEvent): void {
    if (this.disposed || event.type !== 'turn/end') return
    // Every turn ending — completed, aborted, errored — reaches the capabilities: a failure the
    // hooks never hear about is a silent one (the dispatch-report path depends on it).
    this.enqueueTurnEnd(session, event)
  }

  /** Dispatch one completed turn to matching capabilities, serialized per session. */
  private enqueueTurnEnd(session: Session, event: SessionEvent<'turn/end'>): void {
    const agents = this.ctx.get('agents')
    const agent = agents?.get(session.id)
    if (agents === undefined || agent === undefined) return
    const isRoot = isRootAgent(agents, agent)
    const targets = [...this.registrations.values()].filter(registration =>
      shouldDispatchTurnEnd(registration, isRoot))
    if (targets.length === 0) return
    const previous = this.turnChains.get(session.id) ?? Promise.resolve()
    const current = previous.then(async () => {
      await this.dispatchTurnEnd(agent, session, event, targets)
    })
    const settled = current.catch((error: unknown) => {
      this.ctx.logger.warn('dafeiyu: turn dispatch failed: %s', errorSummary(error))
    })
    this.turnChains.set(session.id, settled)
    void settled.then(() => {
      if (this.turnChains.get(session.id) === settled) this.turnChains.delete(session.id)
    })
  }

  /** Run each target hook in order; one failure never blocks the remaining capabilities. */
  private async dispatchTurnEnd(
    agent: Agent,
    session: Session,
    event: SessionEvent<'turn/end'>,
    targets: readonly Registration[],
  ): Promise<void> {
    for (const registration of targets) {
      const contribution = registration.contribution
      if (contribution?.onTurnEnd === undefined || !isContributing(registration)) continue
      registration.lastTurnAt = event.time
      const input: TurnEndInput = {
        agent,
        session,
        turn: event.data.turn,
        event,
        signal: registration.controller.signal,
      }
      const running = this.runTurnHook(registration, contribution, input, event.data.turn)
      // Track the hook itself, so a disable or teardown can wait for the work it admitted.
      registration.admitted.add(running)
      void running.finally(() => { registration.admitted.delete(running) })
      await running
    }
  }

  /** Invoke one provider hook, containing failure unless the abort cancelled it. */
  private async runTurnHook(
    registration: Registration,
    contribution: CapabilityContribution,
    input: TurnEndInput,
    turn: number,
  ): Promise<void> {
    try {
      await contribution.onTurnEnd?.(input)
    } catch (error: unknown) {
      // A reload or a disabled gate aborts the hook; the abort is not a capability failure.
      if (input.signal.aborted) return
      this.fail(registration, `onTurnEnd() for turn ${turn}`, error)
    }
  }

  /** Remove one registration and every resource it owned. */
  private unregister(id: string, registration: Registration): void {
    if (this.registrations.get(id) !== registration) return
    this.registrations.delete(id)
    void this.retire(registration)
  }

  /** Stop admission synchronously, then release the registration after its admitted work. */
  private retire(registration: Registration): Promise<void> {
    registration.retired = true
    this.stopRegistration(registration)
    return this.enqueue(registration, async () => { await this.tearDown(registration) })
  }

  /**
   * Dispose every registration and clear the organizer's state.
   *
   * Teardown first stops admission and settles every activation, then waits for
   * the hooks already admitted before it releases a provider, because a hook
   * that is still awaiting would otherwise write through a disposed provider.
   */
  private async shutdown(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    const registrations = [...this.registrations.values()]
    this.registrations.clear()
    for (const registration of registrations) {
      registration.retired = true
      registration.generation += 1
      registration.controller.abort()
      registration.settleReady()
    }
    await Promise.allSettled([
      ...registrations.map(registration => registration.lifecycle),
      ...registrations.map(registration => registration.ready),
      ...[...this.turnChains.values()],
    ])
    await Promise.allSettled(registrations.map(registration => this.waitForAdmitted(registration)))
    await Promise.allSettled(registrations.map(registration => this.disposeContribution(registration, registration.contribution)))
    for (const registration of registrations) {
      this.releaseHostTools(registration)
      this.disposeRegistrations(registration)
    }
    this.turnChains.clear()
  }

  /**
   * Call a provider's contribution disposer once and wait for an asynchronous release.
   *
   * A provider that frees shared registrations asynchronously (a prompt context, an event
   * subscription) must finish before the organizer creates the next contribution: otherwise the
   * new `create()` races the old cleanup and can either collide on a name or be deleted by the
   * late release.
   * @param registration - the capability owning the contribution.
   * @param contribution - the contribution to release, or undefined when none is published.
   * @returns after the disposer settles; failures are logged and contained.
   */
  private async disposeContribution(
    registration: Registration,
    contribution: CapabilityContribution | undefined,
  ): Promise<void> {
    if (contribution?.dispose === undefined) return
    try {
      await contribution.dispose()
    } catch (error: unknown) {
      this.ctx.logger.warn(
        'dafeiyu: capability "%s" dispose() failed: %s',
        registration.provider.id,
        errorSummary(error),
      )
    }
  }

  /** Revoke the tools and prompt sections this registration added to agents. */
  private disposeRegistrations(registration: Registration): void {
    for (const agent of [...registration.registrations.keys()]) {
      this.disposeAgentRegistrations(registration, agent)
    }
  }

  /**
   * Revoke the registrations one agent received, leaving every other agent untouched.
   *
   * A config reload keeps a running agent's registrations until its turn settles: that step already
   * resolved its tool admission against these exact definitions, and replacing them under it makes
   * the next call fail as `UNKNOWN_TOOL` (dafeiyu re-wiring was doing exactly that mid-turn).
   * @param registration - the capability being rebuilt or withdrawn.
   * @param agent - the agent whose registrations are released.
   */
  private disposeAgentRegistrations(registration: Registration, agent: Agent): void {
    const disposers = registration.registrations.get(agent)
    if (disposers === undefined) return
    registration.registrations.delete(agent)
    for (const disposer of disposers.toReversed()) this.runDisposer(registration, disposer)
  }

  /**
   * Whether the agent is mid-turn, so its current step's tool admission must stay valid.
   * @param agent - the live agent.
   * @returns whether the host reports it running.
   */
  private static busy(agent: Agent): boolean {
    return (agent as { readonly status?: string }).status === 'running'
  }

  /**
   * Replace one running agent's registrations once its turn settles.
   *
   * Deferring is what keeps a reload from invalidating a call that is already in flight; the
   * deferred pass disposes the old definitions first, so the new ones cannot collide by name.
   * @param registration - the capability whose newest contribution should be wired.
   * @param agent - the busy agent to re-wire later.
   */
  private wireWhenIdle(registration: Registration, agent: Agent): void {
    const whenIdle = (agent as { whenIdle?: () => Promise<void> }).whenIdle
    if (typeof whenIdle !== 'function') {
      // Without an idle signal the safe half of the trade is to leave the step's admission alone.
      return
    }
    void whenIdle.call(agent).then(() => {
      if (this.disposed || registration.retired) return
      const agents: AgentRegistry | undefined = this.ctx.get('agents')
      if (agents?.get(agent.session.id) !== agent) return
      this.disposeAgentRegistrations(registration, agent)
      if (registration.state !== 'active') return
      const contribution = registration.contribution
      if (contribution === undefined) return
      this.wire(registration, agent, contribution, isRootOrNoRegistry(agents, agent))
    }).catch((error: unknown) => {
      this.ctx.logger.warn(
        'dafeiyu: re-wiring capability "%s" after idle failed: %s',
        registration.provider.id,
        errorSummary(error),
      )
    })
  }

  /** Run one registration disposer without letting it block the remaining capabilities. */
  private runDisposer(registration: Registration, disposer: () => void): void {
    this.contain(`capability "${registration.provider.id}" agent registration disposer`, disposer)
  }

  /** Run an owned operation and report a contained failure. */
  private contain(label: string, operation: () => unknown): void {
    try {
      const result: unknown = operation()
      if (result !== undefined) {
        void Promise.resolve(result).catch((error: unknown) => {
          this.ctx.logger.warn('dafeiyu: %s failed: %s', label, errorSummary(error))
        })
      }
    } catch (error: unknown) {
      this.ctx.logger.warn('dafeiyu: %s failed: %s', label, errorSummary(error))
    }
  }

  /** Read the unload flag through a call so a check after an await stays observable to readers and the type checker. */
  private isDisposed(): boolean {
    return this.disposed
  }

  /** Record the one-line failure summary and mark the capability failed. */
  private fail(registration: Registration, operation: string, error: unknown): void {
    const summary = errorSummary(error)
    registration.state = 'failed'
    registration.failure = summary
    this.withdrawHostTools(registration)
    this.ctx.logger.warn(
      'dafeiyu: capability "%s" %s failed: %s',
      registration.provider.id,
      operation,
      summary,
    )
  }

  /** Warn once per configured id that has no provider, after composition has settled. */
  private warnMissingCapabilities(): void {
    for (const id of Object.keys(this.gates())) {
      if (this.registrations.has(id) || this.warnedMissing.has(id)) continue
      this.warnedMissing.add(id)
      this.ctx.logger.warn(
        'dafeiyu: capability "%s" is configured but no provider registered; its plugin row may be absent or disabled',
        id,
      )
    }
  }

  /** The live capability switches, read through the volatile reference on every use. */
  private gates(): Readonly<Record<string, CapabilityConfig>> {
    return this.config.capabilities.get()
  }

  /** Resolve one provider's gate: explicit configuration wins over the descriptor default. */
  private gateFor(provider: CapabilityProvider): boolean {
    const configured = this.gates()[provider.id]?.enabled
    return configured ?? enabledByDefaultOf(provider)
  }

  /** Apply a swapped gate snapshot without remounting any plugin row. */
  private reconcileGates(): void {
    if (this.disposed) return
    for (const registration of this.registrations.values()) {
      const enabled = this.gateFor(registration.provider)
      if (enabled === registration.enabled) continue
      registration.enabled = enabled
      // The queue owns and logs failures; the gate swap must not wait for the lifecycle step.
      if (enabled) {
        void this.enqueue(registration, async () => { await this.rebuild(registration) })
      } else {
        // Stop admission synchronously, then wait for the admitted hook before releasing it.
        this.stopRegistration(registration)
        void this.enqueue(registration, async () => { await this.tearDown(registration) })
      }
    }
  }

  /**
   * Stop the current generation synchronously: mark it non-contributing, bump
   * the generation so a pending `create()` cannot publish, abort its signal and
   * settle the ready promise. Waiting for admitted work is the queued part.
   */
  private stopRegistration(registration: Registration): void {
    registration.state = 'disabled'
    registration.generation += 1
    registration.controller.abort()
    registration.settleReady()
  }

  /** Release one registration after its admitted work exits; admission already stopped. */
  private async tearDown(registration: Registration): Promise<void> {
    await this.waitForAdmitted(registration)
    await this.disposeContribution(registration, registration.contribution)
    registration.contribution = undefined
    this.withdrawHostTools(registration)
    this.disposeRegistrations(registration)
  }

  /** Rebuild one registration after its gate reopened or the profile reloaded. */
  private async rebuild(registration: Registration): Promise<void> {
    registration.generation += 1
    registration.controller.abort()
    registration.settleReady()
    await this.waitForAdmitted(registration)
    await this.disposeContribution(registration, registration.contribution)
    registration.contribution = undefined
    const enabled = this.gateFor(registration.provider)
    registration.enabled = enabled
    if (!enabled) {
      this.withdrawHostTools(registration)
      this.disposeRegistrations(registration)
      registration.state = 'disabled'
      return
    }
    // Keep the last active definitions until the replacement contribution is ready and the
    // caller replaces them in one step; removing them before activation leaves a gap where a
    // running Agent loses its scoped sections and sees retirement notices.
    this.startActivation(registration)
    await registration.ready
  }

  /** Serialize configuration reloads, since one reload must finish before the next begins. */
  private queueReload(): void {
    this.reloadChain = this.reloadChain
      .then(async () => { await this.reloadOnce() })
      .catch((error: unknown) => {
        this.ctx.logger.warn('dafeiyu: capability reload failed: %s', errorSummary(error))
      })
  }

  /**
   * Rebuild every capability after the profile configuration reloaded.
   *
   * The synchronous part stops every current generation so no hook is admitted
   * while the previous work drains; each registration then retires its
   * contribution, calls `create()` again when its gate is open, and re-wires the
   * agents that were already wired.
   */
  private async reloadOnce(): Promise<void> {
    if (this.disposed) return
    const agents: AgentRegistry | undefined = this.ctx.get('agents')
    const rebuilds: Promise<void>[] = []
    for (const registration of this.registrations.values()) {
      const wired = [...registration.registrations.keys()]
      this.stopRegistration(registration)
      rebuilds.push(this.enqueue(registration, async () => {
        await this.rebuild(registration)
        if (this.disposed || registration.retired) return
        const contribution = registration.contribution
        if (registration.state !== 'active' || contribution === undefined) {
          for (const agent of wired) this.disposeAgentRegistrations(registration, agent)
          return
        }
        for (const agent of wired) {
          // An agent disposed during the rebuild must not receive the new contribution.
          if (agents?.get(agent.session.id) !== agent) continue
          if (Dafeiyu.busy(agent)) {
            this.wireWhenIdle(registration, agent)
            continue
          }
          this.disposeAgentRegistrations(registration, agent)
          this.wire(registration, agent, contribution, isRootOrNoRegistry(agents, agent))
        }
      }))
    }
    await Promise.allSettled(rebuilds)
  }
}

export default Dafeiyu

/** Derive the public status record for one registration. */
function statusOf(registration: Registration): CapabilityStatus {
  return {
    id: registration.provider.id,
    present: true,
    enabled: registration.enabled,
    state: publicState(registration.state),
    ...registration.failure === undefined ? {} : { failure: registration.failure },
    ...registration.lastTurnAt === undefined ? {} : { lastTurnAt: registration.lastTurnAt },
    ...metadataOf(registration.provider),
  }
}

/** The v2 list metadata carried onto a status record; v1 providers contribute none. */
function metadataOf(provider: CapabilityProvider): Partial<CapabilityStatus> {
  if (provider.contractVersion !== 2) return {}
  return {
    label: provider.label,
    description: provider.description,
    ...provider.settings === undefined ? {} : {
      settings: { sectionId: provider.settings.sectionId, order: provider.settings.order },
    },
  }
}

/** Whether the descriptor's gate opens when the organizer's configuration omits the capability. */
function enabledByDefaultOf(provider: CapabilityProvider): boolean {
  return provider.contractVersion === 2 ? provider.enabledByDefault ?? true : true
}

/** Reject a v2 descriptor that cannot render in the capability list. */
function assertDescriptor(provider: CapabilityProvider): void {
  if (provider.contractVersion !== 2) return
  const descriptor = provider
  if (typeof descriptor.label !== 'string' || descriptor.label.trim() === '') {
    throw /* plain-error: legacy */ new Error(`dafeiyu: capability "${descriptor.id}" declares contractVersion 2 without a label`)
  }
  if (typeof descriptor.description !== 'string' || descriptor.description.trim() === '') {
    throw /* plain-error: legacy */ new Error(`dafeiyu: capability "${descriptor.id}" declares contractVersion 2 without a description`)
  }
  if (descriptor.settings !== undefined && (typeof descriptor.settings.sectionId !== 'string' || descriptor.settings.sectionId === '')) {
    throw /* plain-error: legacy */ new Error(`dafeiyu: capability "${descriptor.id}" declares settings without a sectionId`)
  }
}

/** Map the internal registration state onto the four public states. */
function publicState(state: RegistrationState): CapabilityStatus['state'] {
  switch (state) {
    case 'active': return 'active'
    case 'failed': return 'failed'
    case 'disabled':
    case 'activating':
      // The four-state contract has no pending value; a settling registration
      // contributes nothing yet and becomes active when `create()` resolves.
      return 'disabled'
  }
}

/** Whether a registration can still receive agents and turns. */
function isContributing(registration: Registration): boolean {
  return !registration.retired
    && registration.state === 'active'
    && registration.contribution !== undefined
}

/** Whether a turn belongs to a root agent: registered, and neither delegated nor parented. */
function isRootAgent(agents: AgentRegistry, agent: Agent): boolean {
  const header = agent.session.header
  return agents.get(agent.id) === agent
    && header.origin !== 'subagent'
    && header.parentSession === undefined
    && (header.delegationDepth ?? 0) === 0
}

/** Whether the agent is a root agent; a composition without an agent registry treats every agent as root. */
function isRootOrNoRegistry(agents: AgentRegistry | undefined, agent: Agent): boolean {
  return agents === undefined || isRootAgent(agents, agent)
}

/** Whether one registration's turn hook should run for this agent scope. */
function shouldDispatchTurnEnd(registration: Registration, isRoot: boolean): boolean {
  if (!isContributing(registration)) return false
  const contribution = registration.contribution
  if (contribution?.onTurnEnd === undefined) return false
  return contribution.scope !== 'root' || isRoot
}

/** Flatten any thrown value into a single-line summary for status and logs. */
function errorSummary(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  const line = text.replaceAll(/\s+/gu, ' ').trim()
  const summary = line.length === 0 ? 'unknown failure' : line
  return summary.length <= FAILURE_SUMMARY_MAX_LENGTH
    ? summary
    : `${summary.slice(0, FAILURE_SUMMARY_MAX_LENGTH)}…`
}
