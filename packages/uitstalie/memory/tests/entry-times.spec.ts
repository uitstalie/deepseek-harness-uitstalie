/**
 * Entry-age reads: a turn log that is absent keeps the documented session-time
 * fallback, and a log that exists but cannot be read is reported instead of being
 * substituted silently.
 */
import { expect, test, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionQueryError } from '@deepseek-ai/dsh-session-query'
import { collectMemoryEntryTimes } from '../src/entry-times.ts'
import { createMemoryDocument } from '../src/memory-file.ts'
import type { MemoryDocument } from '../src/memory-file.ts'

/** One document section whose entry has a turn, so the planner reads the log. */
function documentFor(sessionId: string): MemoryDocument {
  return {
    ...createMemoryDocument(),
    sections: [{
      sessionId,
      startTurn: 1,
      endTurn: 1,
      tier: 'detail',
      entries: [{ kind: 'open', text: 'first memo', turn: 1 }],
    }],
  }
}

/** A context whose session query rejects every observation with one failure. */
function contextFailingWith(error: Error): { ctx: Context; warn: MockInstance } {
  const ctx = new Context()
  ctx.provide('sessionQuery' as never, {
    observeSession: () => Promise.reject(error),
  } as never)
  const warn: MockInstance = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
  return { ctx, warn }
}

test('an unreadable turn log is reported instead of ageing every entry by the session time', async () => {
  const { ctx, warn } = contextFailingWith(
    new SessionQueryError('session "session-a" log is corrupt', 'SESSION_QUERY_CORRUPT_SESSION'),
  )

  const times = await collectMemoryEntryTimes(ctx, documentFor('session-a'))

  expect(times.size).toBe(0)
  expect(warn).toHaveBeenCalledTimes(1)
  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining('cannot read the turn log'),
    'session-a',
    'session "session-a" log is corrupt',
  )
  await ctx.fiber.dispose()
})

test('an absent turn log keeps the session-time fallback without a warning', async () => {
  const { ctx, warn } = contextFailingWith(
    new SessionQueryError('session "session-a" not found', 'SESSION_QUERY_SESSION_NOT_FOUND'),
  )

  const times = await collectMemoryEntryTimes(ctx, documentFor('session-a'))

  expect(times.size).toBe(0)
  expect(warn).not.toHaveBeenCalled()
  await ctx.fiber.dispose()
})
