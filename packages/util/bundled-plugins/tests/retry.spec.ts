import { describe, expect, it, vi } from 'vitest'
import { RENAME_RETRY_DELAYS_MS, isRetryableRenameError, renameWithRetry } from '../src/retry.ts'

function fsError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: simulated filesystem failure`), { code })
}

describe('bounded rename retries', () => {
  it('retries transient Windows busy and permission codes with bounded backoff', () => {
    const waits: number[] = []
    const rename = vi.fn((_from: string, _to: string) => undefined)
    for (const code of ['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY']) {
      rename.mockImplementationOnce(() => { throw fsError(code) })
    }
    renameWithRetry('from', 'to', { rename, wait: milliseconds => waits.push(milliseconds) })
    expect(rename).toHaveBeenCalledTimes(5)
    expect(rename).toHaveBeenLastCalledWith('from', 'to')
    expect(waits).toEqual(RENAME_RETRY_DELAYS_MS.slice(0, 4))
  })

  it('fails immediately without waiting for a non-retryable error', () => {
    const waits: number[] = []
    const rename = vi.fn(() => { throw fsError('ENOENT') })
    expect(() => renameWithRetry('missing', 'to', { rename, wait: milliseconds => waits.push(milliseconds) })).toThrow(/ENOENT/)
    expect(rename).toHaveBeenCalledTimes(1)
    expect(waits).toEqual([])
    expect(isRetryableRenameError(fsError('ENOENT'))).toBe(false)
    expect(isRetryableRenameError(new Error('plain error'))).toBe(false)
  })

  it('rethrows the original persistent failure after the retry budget is exhausted', () => {
    const waits: number[] = []
    const persistent = fsError('EPERM')
    const rename = vi.fn(() => { throw persistent })
    let caught: unknown
    try {
      renameWithRetry('from', 'to', { rename, wait: milliseconds => waits.push(milliseconds) })
    } catch (error) {
      caught = error
    }
    expect(caught).toBe(persistent)
    expect(rename).toHaveBeenCalledTimes(RENAME_RETRY_DELAYS_MS.length + 1)
    expect(waits).toEqual([...RENAME_RETRY_DELAYS_MS])
  })
})
