/**
 * Configuration vocabulary for the replay-aware basic compaction backend.
 *
 * @module @deepseek-ai/dsh-compaction-basic/types
 */

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    'compaction': true
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /**
     * Replacement this backend wrote for a whole turn that recorded no decision.
     * A restored surface finds the pointer by this source instead of matching
     * text, so an unloaded turn is never unloaded twice.
     * @persistenceAttribution
     */
    'unload-turn': { kind: 'unload-turn' }
  }
}

import type { LlmCallConfig } from '@deepseek-ai/dsh-llm'

/** Policy fields shared by the default policy and exact model overrides. */
export interface CompactionPolicyConfig {
  /** Window fraction for pressure; capped at context window minus reserved output and `headroomTokens`. Defaults to `0.8`. */
  thresholdRatio?: number
  /** Additional pressure headroom beyond the routed output reservation. Non-negative integer; defaults to `65536`. */
  headroomTokens?: number
  /** Recent context retained as a fraction of context window minus reserved output tokens. Defaults to `0.16`. */
  retainRatio?: number
  /** Absolute recent-context budget; mutually exclusive with `retainRatio`. */
  retainTokens?: number
  /** Summary provider; set together with `summarizationModel`, or inherit the conversation target. */
  summarizationProvider?: string
  /** Summary model; set together with `summarizationProvider`, or inherit the conversation target. */
  summarizationModel?: string
  /** Provider generation cap for summarization. Defaults to the resolved `headroomTokens`; an explicit cap must be positive. */
  maxTokens?: number
  /** Extra attempts after the first compaction when pressure remains above threshold. Defaults to `1`. */
  compactionRetries?: number
  /** Maximum retries after canonical context overflow; `0` disables recovery. Defaults to `1`. */
  maxOverflowRetries?: number
}

/** Exact provider/model override merged over the default compaction policy. */
export interface ModelCompactPolicyConfig extends CompactionPolicyConfig {
  /** Registered provider route to match. */
  provider: string
  /** Exact routed model id to match within `provider`. */
  model: string
}

/** Basic compaction configuration with an optional exact-target policy table. */
export interface BasicCompactionConfig extends CompactionPolicyConfig {
  /** Exact provider/model overrides; duplicate targets fail plugin load. */
  modelPolicies?: ModelCompactPolicyConfig[]
  /** Enable automatic step-boundary pressure and overflow-recovery listeners. Defaults to `true`. */
  auto?: boolean
  /** Closed-turn tool-result unloading. Disabled by default; see {@link UnloadToolResultConfig}. */
  unload?: UnloadToolResultConfig
}

/**
 * Closed-turn tool-result unloading policy. When enabled, probe tool results
 * from turns that already ended are replaced on the surface by a pointer to
 * their log segment; the current turn and non-probe tools stay untouched.
 */
export interface UnloadToolResultConfig {
  /**
   * Master switch. Enabled by default; `false` registers no listener and
   * appends no event, so the surface and every request stay byte-identical to
   * the behavior without this policy.
   */
  toolResults?: boolean
  /** Heuristic token budget for one unload batch; candidates beyond it wait for the next trigger. Defaults to `20000`. */
  maxBatchTokens?: number
  /**
   * Minimum heuristic tokens accumulated across eligible closed-turn probe
   * results before any unload runs. Below it the pass emits no `compaction/prune`
   * event at all. Defaults to `10000`; `0` unloads whenever a candidate exists.
   */
  minPendingTokens?: number
  /**
   * Replace a closed turn that recorded no decision as one whole segment.
   *
   * A turn is a candidate only when the workspace decision ledger answers that
   * none of its rows belongs to it: no `dispatcherSessionId`/`dispatcherTurn`
   * pair names the turn, no row of this Session lacks a turn, and no row lacks a
   * dispatcher at all. A Session outside every workspace, and any ledger that
   * cannot attribute a row to a turn, disables whole-turn unloading for that
   * Session instead of guessing. Defaults to `true`.
   */
  wholeTurns?: boolean
  /** Tool names whose results may be unloaded. Defaults to the read-only probe tools. */
  probeTools?: string[]
  /** Tool names whose completion counts as a dispatch boundary. Defaults to the workspace dispatch tools. */
  dispatchTools?: string[]
}

/** Validated immutable closed-turn tool-result unloading policy. */
export interface ResolvedUnloadConfig {
  readonly toolResults: boolean
  readonly maxBatchTokens: number
  readonly minPendingTokens: number
  readonly probeTools: ReadonlySet<string>
  readonly dispatchTools: ReadonlySet<string>
  readonly wholeTurns: boolean
}


/** Exactly one validated retention form. */
export type ResolvedRetention =
  | { readonly retainRatio: number; readonly retainTokens?: never }
  | { readonly retainRatio?: never; readonly retainTokens: number }

/** Validated policy fields shared before and after exact-target matching. */
interface ResolvedPolicyFields {
  readonly thresholdRatio: number
  readonly headroomTokens: number
  readonly summarizationProvider: string
  readonly summarizationModel: string
  readonly maxTokens: number
  readonly compactionRetries: number
  readonly maxOverflowRetries: number
}

/** Validated immutable config whose target-specific defaults remain unresolved. */
export type ResolvedConfig = ResolvedPolicyFields & ResolvedRetention & {
  readonly modelPolicies: readonly Readonly<ModelCompactPolicyConfig>[]
  readonly auto: boolean
  readonly unload: ResolvedUnloadConfig
}

/** Fully merged policy for one routed conversation target, before capacity scaling. */
export type ResolvedTargetPolicy = ResolvedPolicyFields & ResolvedRetention & {
  readonly target: Pick<LlmCallConfig, 'provider' | 'model'>
}

/** One routed model's concrete pressure and retention budget. */
export type ResolvedCompactSpec = Omit<ResolvedTargetPolicy, 'retainRatio' | 'retainTokens' | 'headroomTokens'> & {
  /** Adapter-declared full window; token budgets below exclude reserved output tokens. */
  readonly contextWindow: number
  readonly thresholdTokens: number
  readonly retainTokens: number
}
