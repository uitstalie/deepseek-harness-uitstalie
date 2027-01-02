/**
 * The residency bounds are policy: the read that applies them and the segmenter
 * that moves rows out of the active file must agree, so both resolve the same
 * mounted service and both fall back to the same defaults.
 */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import {
  DECISION_POLICY_SERVICE,
  DEFAULT_DECISION_POINTER_TTL_DAYS,
  DEFAULT_DECISION_POLICY,
  DEFAULT_RESIDENT_CLOSED_DECISIONS,
  decisionPolicyOf,
  type DecisionPolicy,
} from '../src/decision-policy.ts'

describe('decision residency policy', () => {
  it('defaults both bounds to seven', () => {
    expect(DEFAULT_RESIDENT_CLOSED_DECISIONS).toBe(7)
    expect(DEFAULT_DECISION_POINTER_TTL_DAYS).toBe(7)
    expect(DEFAULT_DECISION_POLICY).toEqual({ residentClosedRows: 7, pointerTtlDays: 7 })
  })

  it('reads the policy the surrounding composition mounted', () => {
    const ctx = new Context()
    const mounted: DecisionPolicy = { residentClosedRows: 3, pointerTtlDays: 2 }
    ctx.provide(DECISION_POLICY_SERVICE as never, mounted as never)

    expect(decisionPolicyOf(ctx)).toEqual(mounted)
  })

  it('falls back to the defaults when nothing is mounted', () => {
    expect(decisionPolicyOf(new Context())).toEqual(DEFAULT_DECISION_POLICY)
  })
})
