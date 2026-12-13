/** Compiled worker for the math parser's cost on repeated unclosed openers across five sizes. */

import { performance } from 'node:perf_hooks'
import { parseGfmWithMath } from '../../packages/client/ui-primitives/src/client/markdown/parse.ts'
import { assertBuiltBenchmarkRuntime } from '../support/built-worker.ts'

/** Every run of the gated step, alternating its two sizes, in run order. */
export interface MathParseGatedPair {
  /** Milliseconds for the smaller size of the gated step. */
  readonly base: readonly number[]
  /** Milliseconds for the larger size of the gated step. */
  readonly full: readonly number[]
}

/** One opener timed at every size, each the fastest of {@link ATTEMPTS} runs. */
export interface MathParseScalingSample {
  /** Opener repeated to fill the document. */
  readonly opener: string
  /** Milliseconds at each of {@link SIZE_REPETITIONS}, in that order: the fastest run of that size. */
  readonly ms: readonly number[]
  /** The gated step's runs, whose two sizes alternate so a load spike lands on both, not on one. */
  readonly gatedPair: MathParseGatedPair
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
/** Index of the gated step: the 1,600 repetitions against the 3,200. */
const GATED_STEP = 1

const timeOnce = (opener: string, repetitions: number): number => {
  const startedAt = performance.now()
  parseGfmWithMath(opener.repeat(repetitions))
  return performance.now() - startedAt
}

const timeOf = (opener: string, repetitions: number): number => {
  let best = Number.POSITIVE_INFINITY
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) best = Math.min(best, timeOnce(opener, repetitions))
  return best
}

/**
 * Runs the gated step's two sizes alternately instead of finishing one before starting the other: a host that
 * slows halfway through the five runs then adds time to both sizes, and the ratio of the fastest runs still
 * describes the parser rather than when the spike arrived.
 * @param opener - Opener repeated to fill the document.
 * @returns Both sizes' runs, in the order they were timed.
 */
const timeGatedPair = (opener: string): MathParseGatedPair => {
  const smaller = SIZE_REPETITIONS[GATED_STEP] as number
  const larger = SIZE_REPETITIONS[GATED_STEP + 1] as number
  const base: number[] = []
  const full: number[] = []
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    base.push(timeOnce(opener, smaller))
    full.push(timeOnce(opener, larger))
  }
  return { base, full }
}

const fastest = (runs: readonly number[]): number => Math.min(...runs)

assertBuiltBenchmarkRuntime(import.meta.url, {})
const samples = OPENERS.map((opener): MathParseScalingSample => {
  const gatedPair = timeGatedPair(opener)
  return {
    opener,
    ms: SIZE_REPETITIONS.map((repetitions, index) => {
      if (index === GATED_STEP) return fastest(gatedPair.base)
      if (index === GATED_STEP + 1) return fastest(gatedPair.full)
      return timeOf(opener, repetitions)
    }),
    gatedPair,
  }
})
const report: MathParseScalingReport = { sizes: SIZE_REPETITIONS, attempts: ATTEMPTS, samples }
console.log(JSON.stringify(report))
