/**
 * The bounds that decide how much of the decision ledger a read shows.
 *
 * Both are policy, not constants of the data: the read that applies them and
 * the segmenter that moves rows out of the active file must agree, so the
 * vocabulary lives in one module instead of beside whichever reader happens to
 * need it first.
 *
 * @module @deepseek-ai/dsh-workspace-tools/decision-policy
 */

import type { Context } from '@deepseek-ai/cordis'

/** Closed decisions that stay resident by default. */
export const DEFAULT_RESIDENT_CLOSED_DECISIONS = 7

/** Days after which a closed decision's pointer stops being returned by default. */
export const DEFAULT_DECISION_POINTER_TTL_DAYS = 7

/** Service key of the residency policy the plugin mounts from its config. */
export const DECISION_POLICY_SERVICE = 'workspaceDecisionPolicy'

/** The residency bounds one read applies. */
export interface DecisionPolicy {
  /** Closed rows kept resident; open rows are always resident. */
  readonly residentClosedRows: number
  /** Age in days after which a closed row loses its pointer on read. */
  readonly pointerTtlDays: number
}

/** The default policy: both bounds seven. */
export const DEFAULT_DECISION_POLICY: DecisionPolicy = {
  residentClosedRows: DEFAULT_RESIDENT_CLOSED_DECISIONS,
  pointerTtlDays: DEFAULT_DECISION_POINTER_TTL_DAYS,
}

/**
 * Resolve the policy the surrounding plugin mounted.
 *
 * Called per read rather than captured, so a composition that changes the
 * bounds changes what the next read returns.
 * @param ctx - context that may carry the mounted policy.
 * @returns the mounted policy, or the defaults when none is mounted.
 */
export function decisionPolicyOf(ctx: Context): DecisionPolicy {
  const mounted = ctx.get(DECISION_POLICY_SERVICE) as DecisionPolicy | undefined
  return mounted ?? DEFAULT_DECISION_POLICY
}
