/** Cold first-history opening reads only the recent tail and leaves projections pending. */

import { appendFile } from 'node:fs/promises'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { buildSessionHeader, type SessionEvent, type SessionId } from '@deepseek-ai/dsh-session'
import { createDetachedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { HistoryController } from '../src/history/controller.ts'
import { WebController } from '../src/web/controller.ts'
import type { SessionFollowFrame } from '../src/types.ts'
import {
  attachStoredSession, installSessionReadTestServices, mountTestPersistence, storeSession,
} from './test-remote.ts'

function turnLog(turns: number): SessionEvent[] {
  const session = createDetachedSession(brandString<SessionId>('cold-tail-fixture'))
  for (let turn = 1; turn <= turns; turn += 1) {
    session.append('turn/start', { turn })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: `prompt ${String(turn)}` }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    for (let step = 1; step <= 10; step += 1) {
      session.append('step/start', { turn, step })
      session.append('assistant/message', {
        stream: [], turn, step,
        message: createMessage({
          role: 'assistant',
          content: [{ type: 'text', text: `reply ${String(turn)}.${String(step)}` }],
          source: { kind: 'model', provider: 'test', model: 'test' },
        }),
      }, { surfaceOp: 'append' })
      session.append('step/end', { turn, step })
    }
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  return [...session.snapshotEvents()]
}

async function fixture(turns = 7) {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await mountTestPersistence(ctx)
  await ctx.use(SessionStore)
  await installSessionReadTestServices(ctx)
  const id = brandString<SessionId>('cold-tail-target')
  const events = turnLog(turns)
  await storeSession(ctx, buildSessionHeader(id, { cwd: '/workspace' }), events)
  const history = new HistoryController(ctx)
  const promote = vi.fn()
  const web = new WebController(ctx, history, promote)
  return { ctx, id, events, history, web, promote }
}

describe('cold first-history opening', () => {
  it('delivers the recent five turns before any complete observation or projection fold', async () => {
    const f = await fixture()
    const observe = vi.spyOn(f.ctx.sessionQuery, 'observeSession')
    const getProjections = vi.spyOn(f.ctx.sessionProjections, 'getProjections')
    const abort = new AbortController()
    onTestFinished(() => { abort.abort() })
    const iterator = f.web.follow({
      address: { kind: 'session', sessionId: f.id },
      maxMessages: 500,
      turnWindow: { minMessages: 50, minTurns: 2 },
    }, abort.signal)[Symbol.asyncIterator]()
    const first = await iterator.next()
    expect(first.done).toBe(false)
    const frame = first.value as Extract<SessionFollowFrame, { type: 'snapshot' }>
    expect(frame.projections).toEqual({ asOfSeq: frame.cursor, values: {} })
    expect(frame.projectionsPending).toBe(true)
    expect(frame.hasMore).toBe(true)
    expect(frame.cursor).toBe(f.events.at(-1)?.seq)
    expect(frame.records.filter(record => record.event.type === 'turn/start')).toHaveLength(5)
    expect(frame.records[0]?.event.seq).toBeGreaterThan(0)
    expect(frame.records.at(-1)?.event.seq).toBe(f.events.at(-1)?.seq)
    expect(observe).not.toHaveBeenCalled()
    expect(getProjections).not.toHaveBeenCalled()
    expect(f.promote).not.toHaveBeenCalled()
    abort.abort()
    await iterator.next()
  })

  it('uses the exact complete opening when no older history remains', async () => {
    const f = await fixture(3)
    const observe = vi.spyOn(f.ctx.sessionQuery, 'observeSession')
    const abort = new AbortController()
    onTestFinished(() => { abort.abort() })
    const iterator = f.web.follow({ address: { kind: 'session', sessionId: f.id } }, abort.signal)[Symbol.asyncIterator]()
    const first = await iterator.next()
    expect(first.done).toBe(false)
    const frame = first.value as Extract<SessionFollowFrame, { type: 'snapshot' }>
    expect(frame.hasMore).toBe(false)
    expect(frame.projectionsPending).toBeUndefined()
    expect(frame.projections.asOfSeq).toBe(f.events.at(-1)?.seq)
    expect(frame.records[0]?.event.seq).toBe(0)
    expect(observe).toHaveBeenCalledOnce()
    abort.abort()
    await iterator.next()
  })

  it('loads an older page only on an explicit history request', async () => {
    const f = await fixture()
    const abort = new AbortController()
    onTestFinished(() => { abort.abort() })
    const first = await f.history.events({ address: { kind: 'session', sessionId: f.id }, maxMessages: 50 }, abort.signal)
    const beforeSeq = first.records[0]?.event.seq
    if (beforeSeq === undefined) throw new Error('opening page has no records')
    const older = await f.history.events({
      address: { kind: 'session', sessionId: f.id },
      beforeSeq,
      maxMessages: 50,
    }, abort.signal)
    expect(older.records.length).toBeGreaterThan(0)
    expect(older.records.at(-1)?.event.seq).toBeLessThan(first.records[0]?.event.seq ?? 0)
  })

  it('continues live delivery after a cold tail opening', async () => {
    const f = await fixture()
    const abort = new AbortController()
    onTestFinished(() => { abort.abort() })
    const iterator = f.web.follow({ address: { kind: 'session', sessionId: f.id } }, abort.signal)[Symbol.asyncIterator]()
    const first = await iterator.next()
    expect(first).toMatchObject({ done: false, value: { type: 'snapshot', projectionsPending: true } })
    const live = await attachStoredSession(f.ctx, f.id)
    await expect(iterator.next()).resolves.toMatchObject({
      done: false,
      value: { type: 'event', event: { seq: f.events.length, type: 'session/end-seed' } },
    })
    const nextSeq = live.seq
    live.append('turn/start', { turn: 8 })
    await expect(iterator.next()).resolves.toMatchObject({
      done: false,
      value: { type: 'event', event: { type: 'turn/start', seq: nextSeq } },
    })
    abort.abort()
    await iterator.next()
  })

  it('reports a corrupt stored tail instead of serving a silent partial snapshot', async () => {
    const f = await fixture()
    const snapshot = await f.ctx.sessionPersistence.stat(f.id)
    const path = snapshot?.location?.path
    expect(path).toBeDefined()
    if (path === undefined) return
    await appendFile(path, '{broken-json}\n')
    const abort = new AbortController()
    onTestFinished(() => { abort.abort() })
    const iterator = f.web.follow({ address: { kind: 'session', sessionId: f.id } }, abort.signal)[Symbol.asyncIterator]()
    await expect(iterator.next()).rejects.toBeDefined()
  })
})
