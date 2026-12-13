/**
 * Cross-head regression baseline for the benchmark suites.
 *
 * A run compares each endpoint with the median of the last {@link BASELINE_SAMPLES} values recorded on the same machine,
 * so a slow host does not read as a regression and a slow *change* does. Records are grouped by
 * {@link machineKey}, because one machine's milliseconds say nothing about another's.
 *
 * `.dsh-report/results.jsonl` holds only the current run, so the baseline is a checked-in file that
 * `scripts/verify-bench-regressions.ts --write` updates by hand after a reviewed run.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Checked-in baseline beside this module. */
export const BASELINE_PATH = join(import.meta.dirname, 'regression-baseline.json')

/** Values kept per endpoint; the comparison uses their median. */
export const BASELINE_SAMPLES = 5

/** Share above the baseline median that counts as a regression. */
export const REGRESSION_TOLERANCE = 0.10

/** One machine's history: endpoint label to its most recent milliseconds, oldest first. */
export type MachineHistory = Readonly<Record<string, readonly number[]>>

/** The baseline file: per machine key, per endpoint label, recent milliseconds. */
export interface RegressionBaseline {
  readonly version: 1
  readonly machines: Readonly<Record<string, MachineHistory>>
}

/** The endpoint label a result record is filed under. */
export interface Endpoint {
  readonly benchmark: string
  readonly metric: string
}

/**
 * Label of one endpoint, which the baseline keeps across runs.
 * @param endpoint - Benchmark case id and endpoint name.
 * @returns `benchmark/metric`.
 */
export function endpointLabel(endpoint: Endpoint): string {
  return `${endpoint.benchmark}/${endpoint.metric}`
}

/**
 * Identity of the machine that produced a run: its CPU model, platform, and core count, since two hosts of the same
 * model with different core counts time differ.
 * @param environment - `environment.json` of the run.
 * @returns the baseline key for that machine.
 */
export function machineKey(environment: { readonly cpuModel: string; readonly platform: string; readonly cores: number }): string {
  return `${environment.platform}|${environment.cpuModel}|${String(environment.cores)}`
}

/**
 * Median of the recorded values, which tolerates one slow or fast run.
 * @param values - Recorded milliseconds.
 * @returns the median, or `undefined` when nothing was recorded.
 */
export function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined
  const sorted = [...values].sort((left, right) => left - right)
  const middle = sorted.length >> 1
  return sorted.length % 2 === 0 ? ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2 : sorted[middle]
}

/** One endpoint that got slower than its baseline median. */
export interface Regression {
  readonly endpoint: string
  readonly measuredMs: number
  readonly baselineMedianMs: number
}

/** Outcome of comparing one run against the baseline. */
export interface Comparison {
  readonly regressions: readonly Regression[]
  /** Endpoints the baseline has no history for yet; they gate only after a recorded run. */
  readonly newEndpoints: readonly string[]
}

/**
 * Compare one run's endpoints against its machine's baseline.
 * @param measured - Milliseconds per endpoint label, from the run's results.
 * @param baseline - The baseline file.
 * @param key - Machine key of the run, from {@link machineKey}.
 * @returns endpoints slower than the median by more than {@link REGRESSION_TOLERANCE}, and endpoints with no history.
 */
export function compareRun(
  measured: ReadonlyMap<string, number>,
  baseline: RegressionBaseline,
  key: string,
): Comparison {
  const history: MachineHistory = baseline.machines[key] ?? {}
  const regressions: Regression[] = []
  const newEndpoints: string[] = []
  for (const [endpoint, measuredMs] of measured) {
    const medianMs = median(history[endpoint] ?? [])
    if (medianMs === undefined) {
      newEndpoints.push(endpoint)
      continue
    }
    if (measuredMs > medianMs * (1 + REGRESSION_TOLERANCE)) regressions.push({ endpoint, measuredMs, baselineMedianMs: medianMs })
  }
  return { regressions, newEndpoints }
}

/**
 * Add one run to the baseline, keeping the newest {@link BASELINE_SAMPLES} values per endpoint.
 * @param measured - Milliseconds per endpoint label, from the run's results.
 * @param baseline - The baseline file to extend.
 * @param key - Machine key of the run.
 * @returns a new baseline; the input is not modified.
 */
export function recordRun(
  measured: ReadonlyMap<string, number>,
  baseline: RegressionBaseline,
  key: string,
): RegressionBaseline {
  const history = baseline.machines[key] ?? {}
  const machines: Record<string, MachineHistory> = { ...baseline.machines }
  const updated: Record<string, readonly number[]> = { ...history }
  for (const [endpoint, ms] of measured) updated[endpoint] = [...(history[endpoint] ?? []), ms].slice(-BASELINE_SAMPLES)
  machines[key] = Object.fromEntries(Object.entries(updated).sort(([left], [right]) => left.localeCompare(right)))
  return { version: 1, machines: machines }
}

/**
 * Read the baseline file, treating an absent file as an empty baseline.
 * @param path - Baseline file to read.
 * @returns the parsed baseline or an empty one.
 * @throws If the file exists but is not a baseline document.
 */
export function readBaseline(path: string = BASELINE_PATH): RegressionBaseline {
  if (!existsSync(path)) return { version: 1, machines: {} }
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null || !('machines' in parsed)) {
    throw new Error(`${path} is not a regression baseline: expected an object with "machines"`)
  }
  return parsed as RegressionBaseline
}
