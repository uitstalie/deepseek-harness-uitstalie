import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  compareRun, endpointLabel, machineKey, median, recordRun, REGRESSION_TOLERANCE, type RegressionBaseline,
} from '../benchmarks/support/regression-baseline.ts'
import { runBenchRegressionGate, runEndpoints } from './verify-bench-regressions.ts'

const ENVIRONMENT = { cpuModel: 'Intel(R) Core(TM) i7-14700KF', platform: 'linux-x64', cores: 28 }
const KEY = machineKey(ENVIRONMENT)
const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** A repository root holding the report files one benchmark run leaves behind. */
async function reportRoot(results: readonly Record<string, unknown>[], environment: unknown = ENVIRONMENT): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-bench-baseline-'))
  roots.push(root)
  const directory = join(root, 'benchmarks', '.dsh-report')
  await mkdirp(directory)
  await writeFile(join(directory, 'results.jsonl'), results.map(record => JSON.stringify(record) + '\n').join(''))
  if (environment !== undefined) await writeFile(join(directory, 'environment.json'), JSON.stringify(environment))
  return root
}

async function mkdirp(path: string): Promise<void> {
  const { mkdir } = await import('node:fs/promises')
  await mkdir(path, { recursive: true })
}

const timeRecord = (benchmark: string, metric: string, ms: number): Record<string, unknown> => ({ kind: 'time', benchmark, metric, ms })

describe('median', () => {
  it('takes the middle of an odd history and the mean of the middle pair of an even one', () => {
    expect(median([5, 1, 3])).toBe(3)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(median([])).toBeUndefined()
  })
})

describe('machineKey', () => {
  it('separates two machines that differ only in core count', () => {
    expect(machineKey({ ...ENVIRONMENT, cores: 2 })).not.toBe(KEY)
  })
})

describe('compareRun', () => {
  const baseline: RegressionBaseline = { version: 1, machines: { [KEY]: { 'case/replace': [100, 102, 98, 101, 99] } } }

  it('passes an endpoint inside the tolerance and fails one beyond it', () => {
    expect(compareRun(new Map([['case/replace', 104]]), baseline, KEY).regressions).toEqual([])
    const beyond = 100 * (1 + REGRESSION_TOLERANCE) + 1
    expect(compareRun(new Map([['case/replace', beyond]]), baseline, KEY).regressions)
      .toEqual([{ endpoint: 'case/replace', measuredMs: beyond, baselineMedianMs: 100 }])
  })

  it('reports an endpoint the baseline has no history for instead of failing it', () => {
    const comparison = compareRun(new Map([['case/new', 5]]), baseline, KEY)
    expect([comparison.regressions, comparison.newEndpoints]).toEqual([[], ['case/new']])
  })

  it('holds another machine to its own history', () => {
    const other = machineKey({ ...ENVIRONMENT, cores: 2 })
    expect(compareRun(new Map([['case/replace', 1_000]]), baseline, other).regressions).toEqual([])
  })
})

describe('recordRun', () => {
  it('keeps the newest five values and sorts the endpoints', () => {
    let baseline: RegressionBaseline = { version: 1, machines: {} }
    for (const ms of [10, 20, 30, 40, 50, 60]) baseline = recordRun(new Map([['b/second', ms], ['a/first', ms]]), baseline, KEY)
    expect(baseline.machines[KEY]).toEqual({ 'a/first': [20, 30, 40, 50, 60], 'b/second': [20, 30, 40, 50, 60] })
  })

  it('leaves the baseline it was given unchanged', () => {
    const baseline: RegressionBaseline = { version: 1, machines: { [KEY]: { 'case/replace': [1] } } }
    recordRun(new Map([['case/replace', 2]]), baseline, KEY)
    expect(baseline.machines[KEY]).toEqual({ 'case/replace': [1] })
  })
})

describe('runEndpoints', () => {
  it('files time records by case and metric, takes their median, and ignores other kinds', () => {
    const measured = runEndpoints([timeRecord('a/b', 'replaceMs', 10), timeRecord('a/b', 'replaceMs', 30), { kind: 'memory', benchmark: 'a/b', metric: 'peak', mb: 4 }])
    expect([...measured]).toEqual([['a/b/replaceMs', 20]])
    expect(endpointLabel({ benchmark: 'a/b', metric: 'replaceMs' })).toBe('a/b/replaceMs')
  })
})

describe('runBenchRegressionGate', () => {
  it('reports nothing to compare when no run left a report', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-bench-baseline-'))
    roots.push(root)
    expect(runBenchRegressionGate({ root })).toEqual({ lines: ['benchmark regressions: no report to compare, nothing recorded'], failed: false })
  })

  it('names the machine and records new endpoints without failing the gate', async () => {
    const root = await reportRoot([timeRecord('unrecorded/case', 'ms', 5)])
    const outcome = runBenchRegressionGate({ root })
    expect(outcome.failed).toBe(false)
    expect(outcome.lines[0]).toContain(KEY)
    expect(outcome.lines).toContain('  new endpoint, recorded only: unrecorded/case/ms')
  })

  it('rejects an environment that is present but names no machine', async () => {
    const root = await reportRoot([timeRecord('a/b', 'ms', 1)], {})
    expect(() => runBenchRegressionGate({ root })).toThrow('does not name cpuModel, platform, and cores')
  })
})
