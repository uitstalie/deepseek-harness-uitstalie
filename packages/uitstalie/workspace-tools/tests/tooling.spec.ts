/**
 * The toolset's shared tool helpers: the calling session every tool scopes to,
 * one-line summaries, and the turn a call belongs to, which is read from the
 * Session log rather than from process state.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import { describe, expect, it } from 'vitest'
import { currentTurnOf, oneLine, requireCallerSession } from '../src/tooling.ts'

interface ObservedCall {
  projectionMode: string
  signal?: AbortSignal
}

function sessionOf(id = 'session-1'): Session {
  return { id } as Session
}

function contextWithLog(events: readonly { type: string; data: { turn: number } }[], seen: ObservedCall[]): Context {
  const sessionQuery = {
    observeSession: async (_sessionId: string, options: ObservedCall) => {
      seen.push(options)
      return {
        data: { readEvents: async () => events },
        [Symbol.dispose]: () => {},
      }
    },
  }
  return { sessionQuery } as never
}

describe('the calling session', () => {
  it('returns the attached session', () => {
    const session = sessionOf()
    expect(requireCallerSession(session, 'workspace_tasks')).toBe(session)
  })

  it('refuses a call with no owning agent session', () => {
    expect(() => requireCallerSession(undefined, 'workspace_tasks')).toThrow(ToolContextUnavailableError)
    expect(() => requireCallerSession(undefined, 'workspace_tasks')).toThrow('workspace_tasks requires an owning agent session')
  })
})

describe('one-line summaries', () => {
  it('collapses whitespace and trims the ends', () => {
    expect(oneLine('  a\n\t b   c  ', 40)).toBe('a b c')
  })

  it('keeps text that already fits', () => {
    expect(oneLine('short', 5)).toBe('short')
  })

  it('keeps the ellipsis inside the bound', () => {
    const summary = oneLine('aaa bbb ccc ddd', 10)
    expect(summary).toBe('aaa bbb c…')
    expect(summary).toHaveLength(10)
  })

  it('bounds a non-positive bound to the ellipsis alone', () => {
    expect(oneLine('text', 0)).toBe('…')
  })
})

describe('the turn of a call', () => {
  it('reports the latest turn the log recorded', async () => {
    const seen: ObservedCall[] = []
    const ctx = contextWithLog([
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'message/append', data: { turn: 1 } },
      { type: 'turn/start', data: { turn: 3 } },
    ], seen)

    await expect(currentTurnOf(ctx, sessionOf())).resolves.toBe(3)
    expect(seen).toEqual([{ projectionMode: 'none' }])
  })

  it('reports no turn for a log without one', async () => {
    const ctx = contextWithLog([{ type: 'message/append', data: { turn: 1 } }], [])
    await expect(currentTurnOf(ctx, sessionOf())).resolves.toBeUndefined()
  })

  it('forwards cancellation when the caller passes it', async () => {
    const seen: ObservedCall[] = []
    const controller = new AbortController()
    const ctx = contextWithLog([], seen)

    await currentTurnOf(ctx, sessionOf(), controller.signal)

    expect(seen).toEqual([{ projectionMode: 'none', signal: controller.signal }])
  })
})
