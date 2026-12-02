/**
 * The preset-face gate fails on any name a preset allows that no kept package
 * provides. A numeric tolerance would let the first N drift points pass
 * unnamed, so the gate admits none and names every offending tool.
 */
import { expect, test, vi } from 'vitest'
import { type FaceReport, report } from './verify-preset-faces.ts'

/** One clean face report; overrides set the fields under test. */
function faceReport(overrides: Partial<FaceReport> = {}): FaceReport {
  return {
    id: 'actor',
    extends: 'cordis',
    allow: 1,
    always: [],
    effective: 1,
    intersection: 1,
    missing: [],
    orphaned: [],
    unused: 0,
    platformAlternative: false,
    tokens: 0,
    ...overrides,
  }
}

test('a name provided only by a removed row fails the gate and is named', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    expect(report([faceReport({ orphaned: ['bash'] })])).toBe(1)
    expect(error.mock.calls.map(call => call.join(' ')).join('\n')).toContain('actor: bash')
    expect(log).not.toHaveBeenCalled()
  } finally {
    error.mockRestore()
    log.mockRestore()
  }
})

test('an unknown allowed name still fails and clean faces still pass', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    expect(report([faceReport({ missing: ['no_such_tool'] })])).toBe(1)
    expect(error.mock.calls.map(call => call.join(' ')).join('\n')).toContain('actor: no_such_tool')
    expect(report([faceReport()])).toBe(0)
  } finally {
    error.mockRestore()
    log.mockRestore()
  }
})
