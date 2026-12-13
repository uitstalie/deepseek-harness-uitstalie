/**
 * Shared conversion from reference-machine expectations to CI time budgets.
 *
 * How strictness works here, so the next reader does not add a second mechanism: an absolute budget is the recorded
 * reference expectation times {@link CI_TIME_SCALE} and {@link PERFORMANCE_BUDGET_HEADROOM}, with no per-run machine
 * calibration, because no job in this repository runs on the profile the expectations were recorded on. The strictness
 * that catches a regression comes from the cross-head comparison in `support/regression-baseline.ts`: the same
 * endpoint against the median of the last five runs on the same machine, failing above 10%.
 */

/** Variance headroom above the calibrated expectation. */
export const PERFORMANCE_BUDGET_HEADROOM = 1.25

/**
 * Scale for suites whose reference expectations predate the Session-lane
 * re-measurement. Those suites pass this scale explicitly; `ciTimeBudget()`
 * defaults to the measured {@link CI_TIME_SCALE}.
 */
export const CI_BASELINE_TIME_SCALE = 2

/**
 * Measured wall-time scale from the arm64 reference machine to the standard
 * two-CPU x64 CI runner.
 *
 * Ten endpoints record both a hosted-CI median and a reference-machine
 * expectation in `.agents/notes/implemented/testing/`. Each ratio is the hosted
 * median divided by the reference expectation; a reference recorded as a range
 * uses its midpoint. The scale is the median of the ten ratios (sorted middle
 * pair 2.6468 and 2.6824).
 *
 * | Lane | Endpoint | Reference | Hosted median | Ratio |
 * |---|---|---:|---:|---:|
 * | session-open | reopen open | 12 ms | 48.6 ms | 4.05 |
 * | session-open | first-open Agent resume | 180 ms | 455.4 ms | 2.53 |
 * | agent-continuation | request history | 220 ms | 582.304 ms | 2.65 |
 * | agent-continuation | tool continuation | 340 ms | 898.252 ms | 2.64 |
 * | agent-continuation | child catalog | 320 ms | 858.364 ms | 2.68 |
 * | session-corpus | search first | 57,000 ms | 144,359 ms | 2.53 |
 * | session-corpus | search repeat | 1,046 ms | 3,426.3 ms | 3.28 |
 * | session-corpus | fork strata median | 30.5 ms | 95.5 ms | 3.13 |
 * | session-corpus | fork p99 | 640 ms | 1,066.2 ms | 1.67 |
 * | session-corpus | fork longest | 6,200 ms | 20,326.7 ms | 3.28 |
 *
 * Suite medians (2.65 agent-continuation, 3.13 session-corpus, 3.29 session-open)
 * stay inside the endpoint spread. session-open has two samples, so its median
 * is the mean of 2.53 and 4.05 and would bake the reopen outlier back in.
 * `session-corpus list 3,000` and `sdk-minimal profile-continuation` have no
 * reference-machine measurement and stay outside this sample.
 */
export const CI_TIME_SCALE = 2.66

/**
 * Convert a reference-machine duration into its CI wall-time budget.
 * @param expectedMs - Expected duration on the reference machine.
 * @param timeScale - Measured CI-to-reference scale for the suite.
 * @returns Integer CI budget including machine scaling and variance headroom.
 */
export function ciTimeBudget(expectedMs: number, timeScale: number = CI_TIME_SCALE): number {
  return Math.ceil(expectedMs * timeScale * PERFORMANCE_BUDGET_HEADROOM)
}

/**
 * Reject a hosted median used as a source expectation.
 *
 * A reference expectation must sit below the recorded hosted median by the full
 * variance headroom; an expectation copied from the median fails this check.
 * @param expectedMs - Reference-machine expectation.
 * @param hostedMedianMs - Recorded hosted-CI median for the same endpoint.
 * @throws If `expectedMs` is not below `hostedMedianMs` by {@link PERFORMANCE_BUDGET_HEADROOM}.
 */
export function assertReferenceExpectation(expectedMs: number, hostedMedianMs: number): void {
  if (expectedMs * PERFORMANCE_BUDGET_HEADROOM >= hostedMedianMs) {
    throw new Error(`reference expectation ${String(expectedMs)} ms is not below the hosted median ${String(hostedMedianMs)} ms by ${String(PERFORMANCE_BUDGET_HEADROOM)}x`)
  }
}
