/** Bounded tail reads of current-generation JSONL logs. */

import { mkdtemp, appendFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { SessionPersistenceCorruptionError } from '@deepseek-ai/dsh-session-persistence'
import { createDetachedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { meta } from '../../session-persistence/tests/contract.ts'

function turnLog(turns: number, id = 'tail-target'): SessionEvent[] {
  const session = createDetachedSession(brandString<SessionId>(id))
  for (let turn = 1; turn <= turns; turn += 1) {
    session.append('turn/start', { turn })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: `prompt ${String(turn)}` }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('step/start', { turn, step: 1 })
    session.append('assistant/message', {
      stream: [], turn, step: 1,
      message: createMessage({
        role: 'assistant',
        content: [{ type: 'text', text: `reply ${String(turn)}` }],
        source: { kind: 'model', provider: 'test', model: 'test' },
      }),
    }, { surfaceOp: 'append' })
    session.append('step/end', { turn, step: 1 })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  return [...session.snapshotEvents()]
}

async function stored(compression: 'zstd' | 'none', turns: number) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-jsonl-tail-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.use(JsonlSessionPersistence, { root, compression })
  const id = brandString<SessionId>('tail-target')
  const header = meta('tail-target', '/workspace')
  const events = turnLog(turns)
  const handle = await ctx.sessionPersistence.create(header)
  if (events.length > 0) await handle.append(events)
  await handle.flush()
  await handle.close()
  return { ctx, root, id, events }
}

describe.each(['zstd', 'none'] as const)('JSONL tail read (%s)', (compression) => {
  it('returns the last five complete turns and reports older events', async () => {
    const { ctx, id, events } = await stored(compression, 7)
    const tail = await ctx.sessionPersistence.readTail(id, { minTurns: 5 })
    expect(tail).toBeDefined()
    if (tail === undefined) return
    expect(tail.header.id).toBe(id)
    expect(tail.events.filter(event => event.type === 'turn/start')).toHaveLength(5)
    expect(tail.events[0]?.type).toBe('turn/start')
    expect(tail.events.at(-1)?.seq).toBe(events.at(-1)?.seq)
    expect(tail.cursor).toBe(events.at(-1)?.seq)
    expect(tail.hasMore).toBe(true)
    expect(tail.events[0]?.seq).toBeGreaterThan(0)
    for (let index = 1; index < tail.events.length; index += 1) {
      expect(tail.events[index]?.seq).toBe((tail.events[index - 1]?.seq ?? -1) + 1)
    }
  })

  it('returns the whole short log and an empty log truthfully', async () => {
    const short = await stored(compression, 3)
    const tail = await short.ctx.sessionPersistence.readTail(short.id, { minTurns: 5 })
    expect(tail?.hasMore).toBe(false)
    expect(tail?.events).toHaveLength(short.events.length)
    expect(tail?.events[0]?.seq).toBe(0)
    const empty = await stored(compression, 0)
    const emptyTail = await empty.ctx.sessionPersistence.readTail(empty.id, { minTurns: 5 })
    expect(emptyTail).toMatchObject({ events: [], cursor: -1, hasMore: false })
  })

  it('returns undefined for a missing session and rejects a corrupt tail frame', async () => {
    const { ctx, id, root } = await stored(compression, 2)
    const missing = brandString<SessionId>('missing-tail-session')
    await expect(ctx.sessionPersistence.readTail(missing, { minTurns: 5 })).resolves.toBeUndefined()
    const snapshot = await ctx.sessionPersistence.stat(id)
    const path = snapshot?.location?.path
    expect(path).toBeDefined()
    if (path === undefined) return
    await appendFile(path, compression === 'zstd' ? Buffer.from('not-a-zstd-frame') : Buffer.from('{broken-json}\n'))
    await expect(ctx.sessionPersistence.readTail(id, { minTurns: 5 })).rejects.toBeInstanceOf(SessionPersistenceCorruptionError)
    void root
  })
})
