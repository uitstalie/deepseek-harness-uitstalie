/**
 * Fixed machine-speed reading recorded beside a benchmark run.
 *
 * Absolute budgets stay absolute: no gate reads this value. It lets a reader
 * tell a slow runner from a slower change by comparing the same fixed integer
 * workload across runs. The fastest of three passes reports the machine rather
 * than scheduler noise.
 */

import { performance } from 'node:perf_hooks'

/** Iterations of the fixed mix loop. */
export const HOST_REFERENCE_ROUNDS = 40_000_000

/** Timed passes; the fastest one is reported. */
export const HOST_REFERENCE_PASSES = 3

/** One host reference reading, as recorded in `environment.json`. */
export interface HostReferenceReading {
  /** Loop iterations in one pass. */
  readonly rounds: number
  /** Fastest pass in milliseconds. */
  readonly bestMs: number
  /** Milliseconds per million iterations, comparable across runs. */
  readonly msPerMillionRounds: number
  /** Final accumulator of the timed mix; a fixed workload returns a fixed value. */
  readonly checksum: number
}

function onePass(rounds: number): number {
  let state = 0x9e3779b9
  for (let index = 0; index < rounds; index += 1) {
    state = (Math.imul(state, 0x85ebca6b) + index) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
  }
  return state
}

/**
 * Time the fixed integer workload on this process.
 * @param rounds - iterations per pass.
 * @param passes - timed passes; the fastest is reported.
 * @returns the reading for `environment.json` and the report log.
 */
export function measureHostReference(
  rounds: number = HOST_REFERENCE_ROUNDS,
  passes: number = HOST_REFERENCE_PASSES,
): HostReferenceReading {
  let bestMs = Number.POSITIVE_INFINITY
  let checksum = 0
  for (let pass = 0; pass < passes; pass += 1) {
    const started = performance.now()
    checksum = onePass(rounds)
    bestMs = Math.min(bestMs, performance.now() - started)
  }
  return {
    rounds,
    bestMs: Math.round(bestMs * 100) / 100,
    msPerMillionRounds: Math.round((bestMs / rounds) * 1_000_000 * 1000) / 1000,
    checksum,
  }
}
