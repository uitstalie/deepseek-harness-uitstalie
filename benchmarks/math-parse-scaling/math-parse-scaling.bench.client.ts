/** Required scaling budget for the Client math parser on repeated unclosed openers. */

import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runBuiltBenchmarkWorker } from '../support/built-worker.ts'
import { recordTimings, type BenchmarkCase } from '../support/scaling-report.ts'
import type { MathParseGatedPair, MathParseScalingReport, MathParseScalingSample } from './math-parse-scaling.worker.client.ts'

/**
 * The gate watches one doubling: 1,600 → 3,200 repetitions. Measured on a quiet
 * host the step costs 2.05–2.27×, so a coefficient of 3 leaves room for a busy
 * runner while still failing a parser that turns quadratic. The larger steps are
 * printed instead of bounded: past 6,400 repetitions this host measured a cliff
 * (73 ms → 1,262 ms into 12,800), which is a real superlinear path to investigate
 * on its own, and a bound there would fail on load rather than on the parser.
 */
const MAX_DOUBLING_RATIO = 3
/** A smaller run under 20 ms is mostly clock noise, so its 3× is compared against this floor. */
const FLOOR_MS = 50
/** Index of the gated step: 1,600 repetitions against 3,200. */
/**
 * Doubling steps whose ratio is gated: the reference step (1,600 → 3,200) and the widest (6,400 → 12,800). A
 * per-paragraph rescan grows with the document and hid in the widest step while the small step still looked linear,
 * so both are gated.
 */
const GATED_STEPS = [1, 3] as const
/** The worker parses every opener at every size five times; a stuck run is reaped here. */
const WORKER_TIMEOUT_MS = 240_000
const WORKER = join(import.meta.dirname, '..', '.dsh-build', 'math-parse-scaling', 'math-parse-scaling.worker.js')

const CASE: BenchmarkCase = {
  id: 'math-parse-scaling/doubling',
  measures: 'Fourteen openers that leave a formula open, each parsed at 800, 1,600, 3,200, 6,400, and 12,800 '
    + 'repetitions; the budget is the 1,600 → 3,200 doubling ratio of the fastest of five runs, which alternate '
    + 'the two sizes.',
  affects: 'Rendering Markdown with unclosed math delimiters in the Web GUI: the parse stays linear in the document.',
}

/** `\n` in an opener would break the report's one-line metric name. */
const metric = (opener: string): string => `repeated ${opener.replaceAll('\n', '\\n')}`

/** Middle run of an odd-sized group, the value a single slow run cannot move. */
const median = (runs: readonly number[]): number => [...runs].sort((left, right) => left - right)[(runs.length - 1) >> 1] as number

/** Both ends of one gated size's five runs, which the verdict line carries beside the ratio. */
const spread = (runs: readonly number[]): string => `min ${Math.min(...runs).toFixed(1)} ms, median ${median(runs).toFixed(1)} ms`

/**
 * The gated step's two distributions, readable in the log when a host is loaded mid-run.
 * @param pair - Both sizes' runs, alternating.
 * @returns The base and full spreads for one opener.
 */
const pairSpread = (pair: MathParseGatedPair): string => `base ${spread(pair.base)}, full ${spread(pair.full)}`

const at = (sample: MathParseScalingSample, index: number): number => sample.ms[index] as number

describe('math parser scaling on repeated unclosed openers', () => {
  it('keeps every opener linear across the gated doubling', async () => {
    const run = await runBuiltBenchmarkWorker<MathParseScalingReport>({
      worker: WORKER, args: [], timeoutMs: WORKER_TIMEOUT_MS,
    })
    if (run.report === undefined) {
      throw new Error(`math-parse-scaling worker failed: exit=${String(run.exitCode)}, signal=${String(run.signal)}, `
        + `timedOut=${String(run.timedOut)}\n${run.stderr.trim().split('\n').slice(-10).join('\n')}`)
    }
    const { report } = run
    expect(report.samples).toHaveLength(14)
    for (const sample of report.samples) {
      const timings: Record<string, { ms: number; ioShare: number }> = {}
      for (const [index, size] of report.sizes.entries()) {
        timings[`${metric(sample.opener)} ${String(size)}`] = { ms: at(sample, index), ioShare: 0 }
      }
      recordTimings(CASE, timings)
      const sizes = report.sizes.map((size, index) => `${String(size)}=${at(sample, index).toFixed(1)}ms`).join(' ')
      const ratios = report.sizes.slice(1)
        .map((_, index) => (at(sample, index + 1) / at(sample, index)).toFixed(2)).join(' ')
      console.log(`${metric(sample.opener)}: ${sizes} | ratios ${ratios} | ${pairSpread(sample.gatedPair)}`)
      for (const step of GATED_STEPS) {
        const smaller = at(sample, step)
        const larger = at(sample, step + 1)
        expect(larger, describeStep(sample, report, step)).toBeLessThan(Math.max(smaller * MAX_DOUBLING_RATIO, FLOOR_MS))
      }
    }
  }, 2 * WORKER_TIMEOUT_MS)
})

/**
 * Readable verdict line: the gated sizes, their ratio, and the bound.
 * @param sample - Timed sizes for one opener.
 * @param report - The worker's fixed sizes and attempt count.
 * @returns The assertion message for that case.
 */
function describeStep(sample: MathParseScalingSample, report: MathParseScalingReport, step: number): string {
  const smallerSize = report.sizes[step] as number
  const largerSize = report.sizes[step + 1] as number
  const smaller = at(sample, step)
  const larger = at(sample, step + 1)
  const limit = Math.max(smaller * MAX_DOUBLING_RATIO, FLOOR_MS)
  return `${metric(sample.opener)}: ${String(smallerSize)} → ${String(largerSize)} repetitions, `
    + `${smaller.toFixed(1)} ms → ${larger.toFixed(1)} ms, ratio ${(larger / smaller).toFixed(2)}, `
    + `limit ${limit.toFixed(1)} ms (fastest of ${String(report.attempts)}; ${pairSpread(sample.gatedPair)})`
}
