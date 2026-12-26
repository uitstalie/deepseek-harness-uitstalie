/**
 * Public contribution contract for the dafeiyu organizer: what a provider
 * registers, what the organizer passes back, and what `status()` reports.
 *
 * @module @deepseek-ai/dsh-dafeiyu/types
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { AssembleContext, PromptSection } from '@deepseek-ai/dsh-system-prompt'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

/** One contribution definition registered with the organizer. */
export interface ContributionProvider {
  /** Stable contribution name, for example `memory` or `store.rules`. */
  readonly id: string
  /**
   * Build this contribution. The organizer calls this once per registration
   * and waits for the returned promise before wiring it. Returning `undefined`
   * leaves the registration available but stopped until the next rebuild.
   * @param runtime - profile context and cancellation for this registration.
   * @returns the contribution to wire and later dispose, or `undefined` to contribute nothing.
   */
  create(runtime: ContributionRuntime): Contribution | undefined | Promise<Contribution | undefined>
}

/** Execution environment of one contribution registration. */
export interface ContributionRuntime {
  /** Profile-level context the provider may use for its own resources. */
  readonly ctx: Context
  /** Aborted when the registration is removed, rebuilt, or the organizer unloads. */
  readonly signal: AbortSignal
}

/** What one active contribution adds to composed agents. */
export interface Contribution {
  /**
   * Which agents receive the prompt sections and agent hooks; `root` skips
   * child agents, which also get these tools denied. Defaults to `all`.
   */
  readonly scope?: 'root' | 'all'
  /**
   * Tools this contribution registers once on the host tool registry while the
   * registration is active. Every Agent inherits them, so a preset's
   * `tool-face` can hide them; a tool registered on an Agent's own scope could not.
   * @returns the tools to register; registration errors fail this contribution only.
   */
  tools?(): readonly ToolDefinition[]
  /**
   * Prompt sections to register on one agent's context.
   * @param agent - the agent being wired.
   * @returns the sections to register; registration errors fail this contribution only.
   */
  promptSections?(agent: Agent): readonly PromptSection[]
  /**
   * Prompt variables to register on one agent's context, where they shadow the
   * organizer's host-level defaults. Use this for variables whose value differs
   * per agent or whose provider is owned by an optional capability; the
   * organizer retains the global fallback when this contribution is absent.
   * @param agent - the agent being wired.
   * @returns the variables to register; registration errors fail this contribution only.
   */
  promptVariables?(agent: Agent): readonly PromptVariable[]
  /**
   * Receive each agent this contribution is wired to, for resources the two
   * registration hooks cannot express. The organizer calls this again for the
   * same Agent after a profile reload re-wires it, so the hook must be
   * idempotent and must not overwrite a durable user choice.
   * @param agent - the agent being wired.
   */
  onAgentCreated?(agent: Agent): void
  /**
   * Run once for each finished turn, however it ended. `input.event.data.reason.kind` names the
   * ending (`completed`, `aborted`, `error`, …); a hook that only handles success must check it.
   * @param input - the agent, session, turn number, event, and registration signal.
   * @returns a promise the organizer awaits before dispatching this session's next turn.
   */
  onTurnEnd?(input: TurnEndInput): Promise<void> | void
  /**
   * Release provider resources once; failures are logged and do not block other contributions.
   * A returned promise is awaited before the organizer creates the next contribution for this
   * registration, so an asynchronous release cannot overlap its successor's registrations.
   */
  dispose?(): void | Promise<void>
}

/** One prompt variable contributed in an Agent's scope. */
export interface PromptVariable {
  /** Variable reference name; must match the prompt registry's variable name rule. */
  readonly name: string
  /** Evaluated for each assembly that sees this variable. */
  readonly provider: (context: AssembleContext) => string | undefined
}

/** One finished turn handed to a contribution hook. */
export interface TurnEndInput {
  /** Live agent that owns the session. */
  readonly agent: Agent
  /** Session whose turn completed. */
  readonly session: Session
  /** Turn number from the `turn/end` event. */
  readonly turn: number
  /** The committed `turn/end` event. */
  readonly event: SessionEvent<'turn/end'>
  /** Aborted when the registration is removed, rebuilt, or the organizer unloads. */
  readonly signal: AbortSignal
}

/** One registration state as observed through {@link Dafeiyu.status}. */
export interface ContributionStatus {
  /** Contribution id from its registration. */
  readonly id: string
  /**
   * `starting` means `create()` has not settled; `active` means the contribution
   * is wired; `failed` keeps the one-line failure summary; `stopped` means the
   * registration is available but contributes nothing while draining, rebuilding,
   * or after `create()` returned `undefined`.
   */
  readonly state: 'starting' | 'active' | 'failed' | 'stopped'
  /** One-line summary of the most recent failure, when the state is `failed`. */
  readonly failure?: string
  /** Timestamp of the last completed turn dispatched to this contribution. */
  readonly lastTurnAt?: number
}

/** Contribution state union. */
export type ContributionState = ContributionStatus['state']

/** Organizer configuration as written in a profile row. The row accepts no options. */
export interface Config {}
