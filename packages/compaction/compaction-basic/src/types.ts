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
  /** Window fraction for pressure; capped at context window minus `headroomTokens`. Defaults to `0.9`. */
  thresholdRatio?: number
  /** Tokens of the context window the pressure trigger keeps free. Non-negative integer; defaults to `32768`. */
  headroomTokens?: number
  /**
   * `true` keeps the newest messages after the checkpoint; `false` records the newest messages and tool calls in
   * the checkpoint as text. Defaults to `false`.
   */
  retainTail?: boolean
  /** With `retainTail`: recent context retained as a fraction of context window minus reserved output tokens. Defaults to `0.16`. */
  retainRatio?: number
  /** With `retainTail`: absolute recent-context budget; mutually exclusive with `retainRatio`. */
  retainTokens?: number
  /**
   * Without `retainTail`: window fraction capping the quoted dialogue; the smaller of this and `quoteTokens` applies.
   * Defaults to `0.16`.
   */
  quoteRatio?: number
  /** Without `retainTail`: absolute cap on that dialogue. Non-negative integer; `0` omits the dialogue. Defaults to `32768`. */
  quoteTokens?: number
  /** Without `retainTail`: `true` places the quoted dialogue before the summary instead of after it. Defaults to `false`. */
  quoteBeforeSummary?: boolean
  /**
   * Without `retainTail`: `true` records a tool call whose result is an error, with that result as `[Tool error]`;
   * `false` leaves the call and its result out. Defaults to `false`.
   */
  includeFailedToolCalls?: boolean
  /** Summary provider; set together with `summarizationModel`, or inherit the conversation target. */
  summarizationProvider?: string
  /** Summary model; set together with `summarizationProvider`, or inherit the conversation target. */
  summarizationModel?: string
  /**
   * Provider generation cap for summarization. Defaults to a configured `headroomTokens`,
   * otherwise `65536`; an explicit cap must be positive.
   */
  maxTokens?: number
  /**
   * Smallest output cap a summary request is sent with; an input that leaves less in the summary model's context
   * window is made smaller first. Defaults to `16384`, or `maxTokens` when lower; an explicit value must be positive
   * and at most `maxTokens`. Unless a summarization model is configured, a routed model whose pressure trigger
   * leaves less is a configuration error: steps after its first request warn once and skip automatic compaction,
   * and a model switch to it is rejected.
   */
  minSummaryTokens?: number
  /** Most times one compaction drops its oldest messages from a summary request that did not fit; `0` never drops. Defaults to `3`. */
  maxSummaryOmissions?: number
  /**
   * Budgets for cutting long tool arguments and results in the recent messages a checkpoint records, and long tool
   * results in a summary request that did not fit. Missing budgets inherit the default policy, then `2048`,
   * `1536`, and `448`.
   */
  summaryToolResultLimits?: Partial<ToolResultLimits>
  /**
   * Consecutive failed step-boundary compactions on one routed model before steps stop requesting summaries; one
   * failure because the summary request does not fit the context window stops them at once. A committed compaction
   * or a model change resumes them. Positive integer; defaults to `3`.
   */
  maxPressureFailures?: number
  /** Maximum retries after canonical context overflow; `0` disables recovery. Defaults to `1`. */
  maxOverflowRetries?: number
}

/** Character budgets for one tool argument string or result, counted in Unicode code points. */
export interface ToolResultLimits {
  /** Text length above which the middle of a result is cut. Positive integer. */
  readonly thresholdChars: number
  /** Leading characters kept. Non-negative integer. */
  readonly headChars: number
  /** Trailing characters kept. Non-negative integer; head, the cut marker, and tail must fit `thresholdChars`. */
  readonly tailChars: number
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
  readonly retainTail: boolean
  readonly quoteRatio: number
  readonly quoteTokens: number
  readonly quoteBeforeSummary: boolean
  readonly includeFailedToolCalls: boolean
  readonly summarizationProvider: string
  readonly summarizationModel: string
  readonly maxTokens: number
  readonly minSummaryTokens: number
  readonly maxSummaryOmissions: number
  readonly summaryToolResultLimits: ToolResultLimits
  readonly maxPressureFailures: number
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
export type ResolvedCompactSpec = Omit<
  ResolvedTargetPolicy,
  'retainRatio' | 'retainTokens' | 'quoteRatio' | 'quoteTokens' | 'headroomTokens'
> & {
  /** Adapter-declared full window. */
  readonly contextWindow: number
  /** Pressure threshold; excludes headroom but not reserved output tokens. */
  readonly thresholdTokens: number
  /** Newest messages kept after the checkpoint; `0` without `retainTail`. */
  readonly retainTokens: number
  /** Recent dialogue a checkpoint may quote for this window; `0` with `retainTail`. */
  readonly quoteTokens: number
}
