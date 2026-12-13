/** Required scaling budget for the Client math parser on repeated unclosed openers. */

import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runBuiltBenchmarkWorker } from '../support/built-worker.ts'
import { recordTimings, type BenchmarkCase } from '../support/scaling-report.ts'
import type { MathParseScalingReport, MathParseScalingSample } from './math-parse-scaling.worker.client.ts'

/**
 * Doubling the input doubles a linear parse, so the full run may take at most 3×
 * the half run. A linear parser bottoms out at 2.0 and can only measure above it;
 * a quadratic opener reaches about 4×, so 3.0 fails one while absorbing the
 * worker's scheduling noise. A larger coefficient would record the current value
 * instead of screening for superlinear work.
 */
const MAX_DOUBLING_RATIO = 3
/** A half run under 20 ms is mostly clock noise, so its 3× is compared against this floor. */
const FLOOR_MS = 50
/** The worker parses every opener at both sizes three times; a stuck run is reaped here. */
const WORKER_TIMEOUT_MS = 240_000
const WORKER = join(import.meta.dirname, '..', '.dsh-build', 'math-parse-scaling', 'math-parse-scaling.worker.js')

const CASE: BenchmarkCase = {
  id: 'math-parse-scaling/doubling',
  measures: 'Fourteen openers that leave a formula open, each parsed at 3,200 and 6,400 repetitions; '
    + 'the doubling ratio of the fastest of three runs per size.',
  affects: 'Rendering Markdown with unclosed math delimiters in the Web GUI: the parse stays linear in the document.',
}

/** `\n` in an opener would break the report's one-line metric name. */
const metric = (opener: string): string => `repeated ${opener.replaceAll('\n', '\\n')}`

describe('math parser scaling on repeated unclosed openers', () => {
  it('keeps every opener linear when its input doubles', async () => {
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
      recordTimings(CASE, {
        [`${metric(sample.opener)} full`]: { ms: sample.fullMs, ioShare: 0 },
        [`${metric(sample.opener)} half`]: { ms: sample.halfMs, ioShare: 0 },
      })
      expect(sample.fullMs, describeRatio(sample, report)).toBeLessThan(Math.max(sample.halfMs * MAX_DOUBLING_RATIO, FLOOR_MS))
    }
  }, 2 * WORKER_TIMEOUT_MS)
})

/**
 * Readable verdict line: the sizes, their ratio, and the bound, so a red run can be
 * classified from the log alone.
 * @param sample - Timed pair for one opener.
 * @param report - The worker's fixed sizes and attempt count.
 * @returns The assertion message for that pair.
 */
function describeRatio(sample: MathParseScalingSample, report: MathParseScalingReport): string {
  const limit = Math.max(sample.halfMs * MAX_DOUBLING_RATIO, FLOOR_MS)
  return `${metric(sample.opener)}: half ${sample.halfMs.toFixed(1)} ms (${String(report.halfRepetitions)} repetitions), `
    + `full ${sample.fullMs.toFixed(1)} ms (${String(report.fullRepetitions)} repetitions), `
    + `ratio ${(sample.fullMs / sample.halfMs).toFixed(2)}, limit ${limit.toFixed(1)} ms `
    + `(fastest of ${String(report.attempts)})`
}
