/**
 * A failing benchmark phase fails the gate. A whole-phase retry exists only as
 * an explicit environment opt-in, and it records the first failure so a budget
 * regression cannot be mistaken for a flaky runner.
 */
import { describe, expect, it, test, vi } from 'vitest'
import { PLATFORMS } from '../benchmarks/transcript-restyle-browser/baseline.ts'
import { BENCH_PHASES } from './bench-phase.ts'
import {
  BENCH_PHASE_RETRY_ENV, BENCH_PHASE_SELECTIONS, RESTYLE_BENCH_FILE, SERIAL_BENCH_FILES,
  phaseAttempts, runPhaseWithRetries,
} from './run-bench-suite.ts'

test('a phase runs once by default and its failure propagates unchanged', () => {
  const runOnce = vi.fn(() => { throw new Error('budget exceeded') })

  expect(() => { runPhaseWithRetries('first', runOnce) }).toThrow('budget exceeded')
  expect(runOnce).toHaveBeenCalledTimes(1)
})

test('the retry switch is explicit and validated', () => {
  expect(phaseAttempts({})).toBe(1)
  expect(phaseAttempts({ [BENCH_PHASE_RETRY_ENV]: '0' })).toBe(1)
  expect(phaseAttempts({ [BENCH_PHASE_RETRY_ENV]: '1' })).toBe(2)
  expect(() => phaseAttempts({ [BENCH_PHASE_RETRY_ENV]: '2' })).toThrow(`${BENCH_PHASE_RETRY_ENV} must be 0 or 1`)
})

test('an opted-in retry keeps the first failure in the record', () => {
  const warn = vi.fn()
  const runOnce = vi.fn()
    .mockImplementationOnce(() => { throw new Error('first measurement failed') })
    .mockImplementationOnce(() => {})

  runPhaseWithRetries('last', runOnce, { attempts: 2, warn })

  expect(runOnce).toHaveBeenCalledTimes(2)
  const recorded = warn.mock.calls.map(call => String(call[0])).join('\n')
  expect(recorded).toContain('first measurement failed')
  expect(recorded).toContain(BENCH_PHASE_RETRY_ENV)
})

test('a second failure is the one the caller sees', () => {
  const warn = vi.fn()
  const runOnce = vi.fn(() => { throw new Error('still over budget') })

  expect(() => { runPhaseWithRetries('last', runOnce, { attempts: 2, warn }) }).toThrow('still over budget')
  expect(runOnce).toHaveBeenCalledTimes(2)
})

describe('benchmark phases', () => {
  it('check every transcript restyle layout exactly once, in phases that run its file', () => {
    const checked = BENCH_PHASES.flatMap(phase => BENCH_PHASE_SELECTIONS[phase].restylePlatforms)
    expect([...checked].sort()).toEqual([...PLATFORMS].sort())
    for (const phase of BENCH_PHASES) {
      const { args, restylePlatforms } = BENCH_PHASE_SELECTIONS[phase]
      // Without a layout, the file would read an empty selection as all of them.
      expect(args.includes(RESTYLE_BENCH_FILE), phase).toBe(restylePlatforms.length > 0)
    }
  })

  it('keep the serial files out of the parallel phase and run them one at a time', () => {
    const { first, desktop, last } = BENCH_PHASE_SELECTIONS
    for (const file of SERIAL_BENCH_FILES) {
      expect(first.args).toContain(`--exclude=${file}`)
      expect(last.args).toContain(file)
    }
    for (const { args } of [desktop, last]) expect(args).toEqual(expect.arrayContaining(['--no-file-parallelism', '--maxWorkers=1']))
  })
})
