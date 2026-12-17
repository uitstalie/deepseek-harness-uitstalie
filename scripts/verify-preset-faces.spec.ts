/**
 * The preset-face gate fails on any name a preset allows that no kept package
 * provides. A numeric tolerance would let the first N drift points pass
 * unnamed, so the gate admits none and names every offending tool.
 */
import { expect, test, vi } from 'vitest'
import { type FaceReport, promptSectionToolNames, reconcile, report } from './verify-preset-faces.ts'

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
    hiddenPromptTools: [],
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

test('a tool a mounted prompt section names but the face hides fails the gate', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    expect(report([faceReport({ hiddenPromptTools: ['intent_check'] })])).toBe(1)
    expect(error.mock.calls.map(call => call.join(' ')).join('\n')).toContain('actor: intent_check')
    expect(log).not.toHaveBeenCalled()
  } finally {
    error.mockRestore()
    log.mockRestore()
  }
})

test('promptSectionToolNames keeps only catalog tool names', () => {
  expect(promptSectionToolNames('Call `intent_check`, then `intent_heuristic`; `answer` is a verdict.', new Set(['intent_check', 'intent_heuristic'])))
    .toEqual(['intent_check', 'intent_heuristic'])
})

test('commander mounts the intent contract with both named tools on its face', () => {
  const commander = reconcile().find(item => item.id === 'commander')
  expect(commander?.hiddenPromptTools).toEqual([])
})
