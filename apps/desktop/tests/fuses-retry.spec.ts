import { describe, expect, it } from 'vitest'
import {
  FUSES_ATTEMPTS_ENV,
  FUSES_RETRY_ATTEMPTS,
  FUSES_RETRY_DELAY_ENV,
  FUSES_RETRY_DELAY_MS,
  fusesRetryPolicy,
} from '../scripts/fuses-retry.mjs'

describe('Electron fuse retry policy', () => {
  it('keeps the reviewed retry policy by default', () => {
    expect(fusesRetryPolicy({})).toEqual({ attempts: FUSES_RETRY_ATTEMPTS, delayMs: FUSES_RETRY_DELAY_MS })
  })

  it('accepts a release runner override', () => {
    expect(fusesRetryPolicy({ [FUSES_ATTEMPTS_ENV]: '20', [FUSES_RETRY_DELAY_ENV]: '250' }))
      .toEqual({ attempts: 20, delayMs: 250 })
  })

  it('rejects a malformed override instead of using the reviewed default', () => {
    expect(() => fusesRetryPolicy({ [FUSES_ATTEMPTS_ENV]: '0' })).toThrow(/must be an integer >= 1/)
    expect(() => fusesRetryPolicy({ [FUSES_ATTEMPTS_ENV]: '12.5' })).toThrow(/must be an integer >= 1/)
    expect(() => fusesRetryPolicy({ [FUSES_RETRY_DELAY_ENV]: '-1' })).toThrow(/must be an integer >= 0/)
  })
})
