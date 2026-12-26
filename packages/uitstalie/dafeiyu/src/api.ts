/**
 * dafeiyu: the host-side contribution organizer. It owns the generic
 * contribution registry, host tool registration, per-agent prompt wiring,
 * turn-end dispatch, failure isolation, reload cleanup, disposal, and a
 * read-only health query; providers register only what they contribute.
 *
 * The organizer is a composition-level service: it provides `ctx.dafeiyu` and
 * has no model surface of its own. It knows no concrete feature name, switch,
 * page, or rule: a provider decides when its own configuration, page, or plugin
 * row makes a contribution available, and registers or withdraws it here.
 *
 * The removed legacy `capabilities` configuration is never interpreted or
 * exposed as a switch; the organizer only reports the stale keys for startup
 * logs and read-only diagnostics.
 *
 * @module @deepseek-ai/dsh-dafeiyu
 */

import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentRegistry } from '@deepseek-ai/dsh-agent'
import type { Session, SessionId, SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-app-boot'
import z from '@deepseek-ai/schemastery'
import type {
  Contribution,
  ContributionProvider,
  ContributionRuntime,
  ContributionStatus,
  TurnEndInput,
} from './types.ts'

export type {
  Config,
  Contribution,
  ContributionProvider,
  ContributionRuntime,
  ContributionState,
  ContributionStatus,
  PromptVariable,
  TurnEndInput,
} from './types.ts'

/**
 * The organizer's row schema. The row has no supported configuration fields;
 * legacy `capabilities` data may still be present in a profile and is reported
 * as stale instead of being interpreted.
 */
export const ConfigSchema = z.object({})

/** Resolved organizer configuration. */
export type ResolvedConfig = ReturnType<typeof ConfigSchema>

/** Upper bound of one failure summary reported through `status()`. */
const FAILURE_SUMMARY_MAX_LENGTH = 240

/** Host-level neutral fallback for the `{{name}}` deployment identity variable. */
const DEFAULT_PROMPT_NAME = 'an AI agent'

/** Internal lifecycle state of one registration. */
type RegistrationState = 'starting' | 'active' | 'failed' | 'stopped'

/** Everything the organizer retains for one registered provider. */
interface Registration {
  readonly provider: ContributionProvider
  /** Cancels the provider's `create()` and every hook it contributes. */
  controller: AbortController
  /** Resolves after `create()` settles, fails, or the registration is removed. */
  ready: Promise<void>
  settleReady: () => void
  contribution: Contribution | undefined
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
   * Activation generation: every activation, reload and retire bumps it.
   * A `create()` that resolves under an older generation owns only its own
   * contribution and may not publish state or report failure for a newer one.
   */
  generation: number
  /** Hooks this registration admitted and has not finished yet. */
  readonly admitted: Set<Promise<void>>
  /** Serialized lifecycle: reloads, retire and shutdown append here. */
  lifecycle: Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host-side contribution organizer. */
    dafeiyu: Dafeiyu
  }
}

/**
 * Host-side contribution organizer.
 *
 * Providers register a {@link ContributionProvider}; the organizer calls
 * `create()` once per registration, wires the contribution onto each matching
 * agent, dispatches completed turns serially per session, and records failures
 * without stopping other contributions.
 */
export class Dafeiyu extends Service {
  static Config = ConfigSchema

  private readonly legacyPaths: readonly string[]
  private readonly registrations = new Map<string, Registration>()
  private readonly turnChains = new Map<SessionId, Promise<void>>()
  private disposed = false
  /** Serialized configuration reloads. */
  private reloadChain: Promise<void> = Promise.resolve()

  /**
   * @param ctx - plugin context; `agents` is optional because the registry can be mounted before an agent service exists.
   * @param config - row configuration; only stale legacy keys are inspected, never applied.
   */
  constructor(ctx: Context, config: ResolvedConfig = {}) {
    super(ctx, 'dafeiyu')
    this.legacyPaths = legacyConfigPaths(config)
    if (this.legacyPaths.length > 0) {
      ctx.logger.warn(
        'dafeiyu: ignoring removed legacy capability switch configuration (%s); '
          + 'enable or disable each feature through its own plugin row or settings, and remove dafeiyu.capabilities from the profile',
        this.legacyPaths.join(', '),
      )
    }
    ctx.on('agent/created', ({ agent }) => this.admitAgent(agent).then(() => undefined))
    ctx.on('agent/disposed', ({ agent }) => { this.forgetAgent(agent) })
    ctx.on('session/event', (session, event) => { this.observeSession(session, event) })
    ctx.on('app-boot/config-reload', () => { this.queueReload() })
    ctx.effect(() => async () => { await this.shutdown() }, 'dafeiyu.shutdown()')
    ctx.inject(['systemPrompt'], (child) => {
      child.effect(
        () => child.systemPrompt.variable('name', () => DEFAULT_PROMPT_NAME),
        'dafeiyu.defaultName()',
      )
    })
  }

  /**
   * Register one contribution provider.
   *
   * `create()` runs immediately; a duplicate id or a missing id is rejected
   * with an error naming the contribution.
   * @param provider - the contribution declaration to register.
   * @returns the disposer that removes the registration and its contributions.
   * @throws Error when the service is disposed, the id is empty or already
   *   registered, or `create` is not a function.
   */
  register(provider: ContributionProvider): () => void {
    if (this.disposed) throw /* plain-error: legacy */ new Error('dafeiyu: cannot register a contribution after the organizer unloaded')
    if (typeof provider.id !== 'string' || provider.id.trim() === '') {
      throw /* plain-error: legacy */ new Error('dafeiyu: contribution registration requires a non-empty id')
    }
    if (typeof provider.create !== 'function') {
      throw /* plain-error: legacy */ new Error(`dafeiyu: contribution "${provider.id}" requires a create function`)
    }
    if (this.registrations.has(provider.id)) {
      throw /* plain-error: legacy */ new Error(`dafeiyu: contribution "${provider.id}" is already registered`)
    }
    const registration = this.createRegistration(provider)
    this.registrations.set(provider.id, registration)
    return () => { this.unregister(provider.id, registration) }
  }

  /**
   * Read the current contribution health snapshot. Never reads disk and never
   * calls `create()` again.
   * @returns one status record per registered provider in registration order.
   */
  status(): readonly ContributionStatus[] {
    return [...this.registrations.values()].map(registration => statusOf(registration))
  }

  /**
   * Read the removed legacy capability switch keys present on this row's
   * effective configuration. Only key names are reported, never their values.
   * @returns sorted dotted paths below the row, for example `capabilities.memory`.
   */
  legacyConfig(): readonly string[] {
    return this.legacyPaths
  }

  /** Build the retained state and start activation. */
  private createRegistration(provider: ContributionProvider): Registration {
    const { promise, resolve } = Promise.withResolvers<void>()
    const registration: Registration = {
      provider,
      controller: new AbortController(),
      ready: promise,
      settleReady: resolve,
      contribution: undefined,
      state: 'starting',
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
    this.startActivation(registration)
    return registration
  }

  /**
   * Start one activation and capture its generation, controller and ready
   * resolver. The caller that starts it is the only one allowed to publish the
   * resulting contribution: a later reload or retire bumps the generation.
   */
  private startActivation(registration: Registration): void {
    const { promise, resolve } = Promise.withResolvers<void>()
    registration.ready = promise
    registration.settleReady = resolve
    registration.controller = new AbortController()
    registration.generation += 1
    registration.state = 'starting'
    registration.failure = undefined
    const generation = registration.generation
    const settleReady = resolve
    void this.activate(registration, generation, registration.controller, settleReady)
  }

  /** Append one lifecycle step, so two lifecycle actions cannot interleave. */
  private enqueue(registration: Registration, task: () => Promise<void>): Promise<void> {
    registration.lifecycle = registration.lifecycle
      .then(task)
      .catch((error: unknown) => {
        this.ctx.logger.warn(
          'dafeiyu: contribution "%s" lifecycle step failed: %s',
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
    const runtime: ContributionRuntime = { ctx: this.ctx, signal: controller.signal }
    try {
      const contribution = await registration.provider.create(runtime)
      if (!this.isCurrent(registration, generation) || controller.signal.aborted) {
        // A newer activation owns the state; this one only cleans up what it created. The release
        // is awaited so the superseded contribution never overlaps the newer one's cleanup.
        await this.disposeContribution(registration, contribution ?? undefined)
        return
      }
      if (contribution === undefined) {
        registration.contribution = undefined
        registration.state = 'stopped'
        return
      }
      registration.contribution = contribution
      registration.state = 'active'
      this.publishHostTools(registration, generation)
      this.admitExistingAgents(registration, generation)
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
        // The tool registry can still be settling while this contribution activates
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
          'dafeiyu: contribution "%s" host tool publish failed: %s',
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

  /** Release the host tool registrations this contribution added. */
  private releaseHostTools(registration: Registration): void {
    for (const disposer of registration.hostTools.toReversed()) {
      this.contain(`contribution "${registration.provider.id}" host tool disposer`, disposer)
    }
    registration.hostTools.length = 0
  }

  /**
   * Withdraw this contribution's host tools once the agents that admitted them are idle.
   *
   * The withdrawal shares {@link publishHostTools}' chain, so a rebuild that
   * follows cannot interleave with it.
   * @param registration - the contribution whose tools are released.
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
          'dafeiyu: contribution "%s" host tool withdrawal failed: %s',
          registration.provider.id,
          errorSummary(error),
        )
      })
  }

  /**
   * Wire one contribution's prompt sections and agent hooks onto one agent.
   *
   * Tools are host-registered by {@link publishHostTools}: a scope's own
   * registrations are exempt from its restrictions, so only a host
   * registration can be stripped by a preset's `tool-face`. A root-scoped
   * contribution denies its host tools on child agents instead.
   * @param registration - the registration owning the contribution.
   * @param agent - the agent being wired.
   * @param contribution - the active contribution.
   * @param isRoot - whether the agent is a root agent.
   */
  private wire(
    registration: Registration,
    agent: Agent,
    contribution: Contribution,
    isRoot: boolean,
  ): void {
    if (registration.registrations.has(agent)) return
    if (contribution.scope === 'root' && !isRoot) {
      const names = (contribution.tools?.() ?? []).map(tool => tool.name)
      if (names.length > 0) registration.registrations.set(agent, [agent.ctx.tools.restrict({ deny: names })])
      return
    }
    const disposers: (() => void)[] = []
    try {
      for (const variable of contribution.promptVariables?.(agent) ?? []) {
        disposers.push(agent.ctx.systemPrompt.variable(variable.name, variable.provider))
      }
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

  /** Wire a contribution that just became active onto every matching live agent. */
  private admitExistingAgents(registration: Registration, generation: number): void {
    if (!this.isCurrent(registration, generation) || registration.state !== 'active') return
    const contribution = registration.contribution
    const agents = this.ctx.get('agents')
    if (contribution === undefined || agents === undefined) return
    for (const agent of agents.list()) {
      if (registration.registrations.has(agent)) continue
      if (Dafeiyu.busy(agent)) {
        this.wireWhenIdle(registration, agent)
        continue
      }
      this.wire(registration, agent, contribution, isRootAgent(agents, agent))
    }
  }

  /** Await activation, then wire every matching contribution onto one created agent. */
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
  }

  /** Drop the bookkeeping of an agent whose scoped registrations already unwound. */
  private forgetAgent(agent: Agent): void {
    for (const registration of this.registrations.values()) registration.registrations.delete(agent)
  }

  /** Filter and enqueue a finished turn for one session, however it ended. */
  private observeSession(session: Session, event: SessionEvent): void {
    if (this.disposed || event.type !== 'turn/end') return
    // Every turn ending — completed, aborted, errored — reaches the contributions: a failure the
    // hooks never hear about is a silent one (the dispatch-report path depends on it).
    this.enqueueTurnEnd(session, event)
  }

  /** Dispatch one completed turn to matching contributions, serialized per session. */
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

  /** Run each target hook in order; one failure never blocks the remaining contributions. */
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
      // Track the hook itself, so a rebuild or teardown can wait for the work it admitted.
      registration.admitted.add(running)
      void running.finally(() => { registration.admitted.delete(running) })
      await running
    }
  }

  /** Invoke one provider hook, containing failure unless the abort cancelled it. */
  private async runTurnHook(
    registration: Registration,
    contribution: Contribution,
    input: TurnEndInput,
    turn: number,
  ): Promise<void> {
    try {
      await contribution.onTurnEnd?.(input)
    } catch (error: unknown) {
      // A reload aborts the hook; the abort is not a contribution failure.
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
   * @param registration - the registration owning the contribution.
   * @param contribution - the contribution to release, or undefined when none is published.
   * @returns after the disposer settles; failures are logged and contained.
   */
  private async disposeContribution(
    registration: Registration,
    contribution: Contribution | undefined,
  ): Promise<void> {
    if (contribution?.dispose === undefined) return
    try {
      await contribution.dispose()
    } catch (error: unknown) {
      this.ctx.logger.warn(
        'dafeiyu: contribution "%s" dispose() failed: %s',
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
   * the next call fail as `UNKNOWN_TOOL`.
   * @param registration - the contribution being rebuilt or withdrawn.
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
   * @param registration - the contribution whose newest contribution should be wired.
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
        'dafeiyu: re-wiring contribution "%s" after idle failed: %s',
        registration.provider.id,
        errorSummary(error),
      )
    })
  }

  /** Run one registration disposer without letting it block the remaining contributions. */
  private runDisposer(registration: Registration, disposer: () => void): void {
    this.contain(`contribution "${registration.provider.id}" agent registration disposer`, disposer)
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

  /** Record the one-line failure summary and mark the contribution failed. */
  private fail(registration: Registration, operation: string, error: unknown): void {
    const summary = errorSummary(error)
    registration.state = 'failed'
    registration.failure = summary
    this.withdrawHostTools(registration)
    this.ctx.logger.warn(
      'dafeiyu: contribution "%s" %s failed: %s',
      registration.provider.id,
      operation,
      summary,
    )
  }

  /**
   * Stop the current generation synchronously: mark the registration stopped,
   * bump the generation so a pending `create()` cannot publish, abort its signal
   * and settle the ready promise. Waiting for admitted work is the queued part.
   */
  private stopRegistration(registration: Registration): void {
    registration.state = 'stopped'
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

  /** Rebuild one registration after a profile configuration reload. */
  private async rebuild(registration: Registration): Promise<void> {
    registration.generation += 1
    registration.controller.abort()
    registration.settleReady()
    await this.waitForAdmitted(registration)
    await this.disposeContribution(registration, registration.contribution)
    registration.contribution = undefined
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
        this.ctx.logger.warn('dafeiyu: contribution reload failed: %s', errorSummary(error))
      })
  }

  /**
   * Rebuild every contribution after the profile configuration reloaded.
   *
   * The synchronous part stops every current generation so no hook is admitted
   * while the previous work drains; each registration then retires its
   * contribution, calls `create()` again, and re-wires the agents that were
   * already wired.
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
function statusOf(registration: Registration): ContributionStatus {
  return {
    id: registration.provider.id,
    state: registration.state,
    ...registration.failure === undefined ? {} : { failure: registration.failure },
    ...registration.lastTurnAt === undefined ? {} : { lastTurnAt: registration.lastTurnAt },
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

/** Read the removed legacy capability switch key names without applying any of their values. */
function legacyConfigPaths(config: unknown): readonly string[] {
  if (typeof config !== 'object' || config === null) return []
  const record = config as Record<string, unknown>
  if (!Object.hasOwn(record, 'capabilities')) return []
  const capabilities = record.capabilities
  if (typeof capabilities !== 'object' || capabilities === null || Array.isArray(capabilities)) {
    return ['capabilities']
  }
  const ids = Object.keys(capabilities).sort()
  return ids.length === 0 ? ['capabilities'] : ids.map(id => `capabilities.${id}`)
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
