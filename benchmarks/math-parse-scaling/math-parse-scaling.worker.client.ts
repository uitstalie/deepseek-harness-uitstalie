/** Compiled worker for the math parser's cost on repeated unclosed openers across five sizes. */

import { performance } from 'node:perf_hooks'
import { parseGfmWithMath } from '../../packages/client/ui-primitives/src/client/markdown/parse.ts'
import { assertBuiltBenchmarkRuntime } from '../support/built-worker.ts'

/** One opener timed at every size, each the fastest of {@link ATTEMPTS} runs. */
export interface MathParseScalingSample {
  /** Opener repeated to fill the document. */
  readonly opener: string
  /** Milliseconds at each of {@link SIZE_REPETITIONS}, in that order. */
  readonly ms: readonly number[]
}

/** Every sample of one worker invocation. */
export interface MathParseScalingReport {
  readonly sizes: readonly number[]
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
/**
 * Five doublings from 800 to 12,800 repetitions. Only the 1,600 → 3,200 step is
 * gated: the larger steps run close enough to the runner's scheduling noise that
 * a red verdict there says more about the host than about the parser.
 */
export const SIZE_REPETITIONS = [800, 1_600, 3_200, 6_400, 12_800] as const
/**
 * Interference — a GC pause, a neighbouring sample — only ever adds time, so the
 * fastest of five estimates the parser's cost with that removed.
 */
const ATTEMPTS = 5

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
  ms: SIZE_REPETITIONS.map(repetitions => timeOf(opener, repetitions)),
}))
const report: MathParseScalingReport = { sizes: SIZE_REPETITIONS, attempts: ATTEMPTS, samples }
console.log(JSON.stringify(report))
