/**
 * Compare the latest benchmark run against the checked-in cross-head baseline.
 *
 * The suites budget each endpoint against an absolute expectation; this gate answers the other question, whether the
 * same endpoint got slower *on this machine* than it was on the recent heads measured here. A run compares with the
 * median of its machine's last five values per endpoint (`benchmarks/support/regression-baseline.json`), so a
 * progressively slower endpoint fails even while each run stays inside its absolute budget.
 *
 * `--write` records this run into the baseline and is meant to be run by hand after reviewing the numbers: it is the
 * only way the baseline moves, and a run that fails the comparison must not be recorded silently.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  BASELINE_PATH, compareRun, endpointLabel, machineKey, median, readBaseline, recordRun, REGRESSION_TOLERANCE,
  type RegressionBaseline,
} from '../benchmarks/support/regression-baseline.ts'

/** Directory the benchmark report writes into, relative to the repository root. */
const REPORT_DIRECTORY = join('benchmarks', '.dsh-report')

/** Environment of one run, as the report records it. */
interface RunEnvironment {
  readonly cpuModel: string
  readonly platform: string
  readonly cores: number
}

/**
 * Milliseconds per endpoint label for one run: the median of the values that run recorded for the label, so a rerun
 * phase does not weight an endpoint twice.
 * @param results - Parsed `results.jsonl` records.
 * @returns endpoint label to milliseconds.
 */
export function runEndpoints(results: readonly Record<string, unknown>[]): Map<string, number> {
  const samples = new Map<string, number[]>()
  for (const record of results) {
    if (record['kind'] !== 'time') continue
    const benchmark = record['benchmark']
    const metric = record['metric']
    const ms = record['ms']
    if (typeof benchmark !== 'string' || typeof metric !== 'string' || typeof ms !== 'number') continue
    const label = endpointLabel({ benchmark, metric })
    samples.set(label, [...(samples.get(label) ?? []), ms])
  }
  const measured = new Map<string, number>()
  for (const [label, values] of samples) {
    const middle = median(values)
    if (middle !== undefined) measured.set(label, middle)
  }
  return measured
}

/**
 * Read the report files of the latest run.
 * @param root - Repository root.
 * @returns the run's endpoints and environment, or `undefined` when no run has left a report.
 * @throws If a report file exists but cannot be read as the report writes it.
 */
function readLatestRun(root: string): { measured: Map<string, number>; environment: RunEnvironment } | undefined {
  const directory = join(root, REPORT_DIRECTORY)
  const resultsPath = join(directory, 'results.jsonl')
  const environmentPath = join(directory, 'environment.json')
  if (!existsSync(resultsPath) || !existsSync(environmentPath)) return undefined
  const results: unknown = JSON.parse(`[${readFileSync(resultsPath, 'utf8').trim().split('\n').join(',')}]`)
  if (!Array.isArray(results)) throw new Error(`${resultsPath} is not a list of records`)
  const environment: unknown = JSON.parse(readFileSync(environmentPath, 'utf8'))
  if (typeof environment !== 'object' || environment === null) throw new Error(`${environmentPath} is not an object`)
  const { cpuModel, platform, cores } = environment as Record<string, unknown>
  if (typeof cpuModel !== 'string' || typeof platform !== 'string' || typeof cores !== 'number') {
    throw new Error(`${environmentPath} does not name cpuModel, platform, and cores`)
  }
  return { measured: runEndpoints(results as readonly Record<string, unknown>[]), environment: { cpuModel, platform, cores } }
}

/**
 * Render the comparison for the log.
 * @param key - Machine key of the run.
 * @param comparison - Regressions and endpoints the baseline has no history for.
 * @returns lines to print.
 */
function formatComparison(
  key: string,
  comparison: ReturnType<typeof compareRun>,
): string[] {
  const lines = [`benchmark regressions: machine ${key}, tolerance ${String(REGRESSION_TOLERANCE * 100)}%`]
  for (const regression of comparison.regressions) {
    lines.push(`  REGRESSION ${regression.endpoint}: ${regression.measuredMs.toFixed(1)} ms vs baseline median ${regression.baselineMedianMs.toFixed(1)} ms`)
  }
  for (const endpoint of comparison.newEndpoints) lines.push(`  new endpoint, recorded only: ${endpoint}`)
  if (comparison.regressions.length === 0) lines.push('  no endpoint slower than its baseline median')
  return lines
}

/**
 * Compare the latest run against the baseline, or record it when `write` is set.
 * @param options - Repository root, and whether to record this run into the baseline.
 * @returns printed lines and whether an endpoint regressed.
 * @throws If a report file cannot be read, or a recorded run would need the baseline rewritten by hand.
 */
export function runBenchRegressionGate(options: { readonly root: string; readonly write?: boolean }): { lines: string[]; failed: boolean } {
  const run = readLatestRun(options.root)
  if (run === undefined) return { lines: ['benchmark regressions: no report to compare, nothing recorded'], failed: false }
  const key = machineKey(run.environment)
  const baseline = readBaseline()
  if (options.write === true) {
    const updated: RegressionBaseline = recordRun(run.measured, baseline, key)
    writeFileSync(BASELINE_PATH, `${JSON.stringify(updated, undefined, 2)}\n`)
    return { lines: [`benchmark regressions: recorded ${String(run.measured.size)} endpoints for ${key} into ${BASELINE_PATH}`], failed: false }
  }
  const comparison = compareRun(run.measured, baseline, key)
  return { lines: formatComparison(key, comparison), failed: comparison.regressions.length > 0 }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { write: { type: 'boolean' }, root: { type: 'string' } }, allowPositionals: false })
  const root = resolve(values.root ?? join(import.meta.dirname, '..'))
  const outcome = runBenchRegressionGate({ root, ...(values.write === true ? { write: true } : {}) })
  for (const line of outcome.lines) console.log(line)
  if (outcome.failed) process.exitCode = 1
}
