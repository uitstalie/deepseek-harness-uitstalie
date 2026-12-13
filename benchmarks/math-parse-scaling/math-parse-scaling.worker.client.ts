/** Compiled worker for the math parser's cost on repeated unclosed openers at two sizes. */

import { performance } from 'node:perf_hooks'
import { parseGfmWithMath } from '../../packages/client/ui-primitives/src/client/markdown/parse.ts'
import { assertBuiltBenchmarkRuntime } from '../support/built-worker.ts'

/** One opener timed at both sizes; each size is the fastest of {@link ATTEMPTS} runs. */
export interface MathParseScalingSample {
  /** Opener repeated to fill the document. */
  readonly opener: string
  readonly halfMs: number
  readonly fullMs: number
}

/** Every sample of one worker invocation. */
export interface MathParseScalingReport {
  readonly halfRepetitions: number
  readonly fullRepetitions: number
  readonly attempts: number
  readonly samples: readonly MathParseScalingSample[]
}

/**
 * Openers that leave a formula open, each repeated until the parse gives up: the
 * corpus the linear-scaling bound in `markdown-math.client.spec.ts` used to time.
 */
const OPENERS = [
  '$x ', '$$x$$$ ', '$$$\n', '- $$\n  x\n\n', '> $$\n> x\n\n', 'text\n$$\nx\n\n', '\\(x ', '\\[\nx\n\n',
  '- a\n$$\nx\n\n', '- a\n\\[\nx\n\\[\n',
  '$\\frac{$ x ', '$$\\frac{$$ ', '$$\n\\frac{\n$$\n\n', '\\(\\frac{\\) ',
] as const
/** Half size; the full size doubles it, and a linear parse doubles with it. */
const HALF_REPETITIONS = 3_200
const FULL_REPETITIONS = 6_400
/**
 * Interference — a GC pause, a neighbouring sample — only ever adds time, so the
 * fastest of three estimates the parser's cost with that removed.
 */
const ATTEMPTS = 3

const timeOf = (opener: string, repetitions: number): number => {
  let best = Number.POSITIVE_INFINITY
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const startedAt = performance.now()
    parseGfmWithMath(opener.repeat(repetitions))
    best = Math.min(best, performance.now() - startedAt)
  }
  return best
}

assertBuiltBenchmarkRuntime(import.meta.url, {})
const samples = OPENERS.map((opener): MathParseScalingSample => ({
  opener,
  halfMs: timeOf(opener, HALF_REPETITIONS),
  fullMs: timeOf(opener, FULL_REPETITIONS),
}))
const report: MathParseScalingReport = {
  halfRepetitions: HALF_REPETITIONS,
  fullRepetitions: FULL_REPETITIONS,
  attempts: ATTEMPTS,
  samples,
}
console.log(JSON.stringify(report))
