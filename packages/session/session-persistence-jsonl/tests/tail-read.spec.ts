/** Bounded tail reads of current-generation JSONL logs. */

import { mkdir, mkdtemp, appendFile, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { buildForkSeed, buildSessionHeader, SessionLogOffset, type SessionEvent, type SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { SessionPersistenceCorruptionError, sliceSessionTail } from '@deepseek-ai/dsh-session-persistence'
import { createDetachedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { meta } from '../../session-persistence/tests/contract.ts'
import { eventLines, logPath, toHeaderLine } from '../src/format.ts'
import { compressZstdFrame } from '../src/zstd.ts'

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

function turnLogWithSteps(stepsPerTurn: readonly number[], id = 'tail-target', prefixEndSeed = false): SessionEvent[] {
  const session = createDetachedSession(brandString<SessionId>(id))
  if (prefixEndSeed) session.append('session/end-seed', {})
  for (const [index, steps] of stepsPerTurn.entries()) {
    const turn = index + 1
    session.append('turn/start', { turn })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: `prompt ${String(turn)}` }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    for (let step = 1; step <= steps; step += 1) {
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

async function storedFromEvents(compression: 'zstd' | 'none', events: SessionEvent[]) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-jsonl-tail-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.use(JsonlSessionPersistence, { root, compression })
  const id = brandString<SessionId>('tail-target')
  const handle = await ctx.sessionPersistence.create(meta('tail-target', '/workspace'))
  if (events.length > 0) await handle.append(events)
  await handle.flush()
  await handle.close()
  return { ctx, id, events }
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

  it('keeps the default message-bound cut on a turn boundary', async () => {
    const { ctx, id, events } = await stored(compression, 30)
    const tail = await ctx.sessionPersistence.readTail(id, { minTurns: 5, minMessages: 50 })
    expect(tail).toBeDefined()
    if (tail === undefined) return
    const expected = sliceSessionTail(events, 5, 50)
    expect(tail.events).toEqual(expected.events)
    expect(tail.hasMore).toBe(expected.hasMore)
    expect(tail.hasMore).toBe(true)
    expect(tail.cursor).toBe(events.at(-1)?.seq)
    expect(tail.events[0]?.type).toBe('turn/start')
    expect(tail.events[0]?.seq).toBe(30)
    expect(tail.events.filter(event => event.type === 'turn/start')).toHaveLength(25)
    expect(tail.events.filter(event => event.type === 'turn/start').length).toBeGreaterThanOrEqual(5)
  })

  it.each([
    { minTurns: 5, minMessages: 10, turns: 5, hasMore: true },
    { minTurns: 5, minMessages: 11, turns: 6, hasMore: true },
    { minTurns: 5, minMessages: 22, turns: 11, hasMore: true },
    { minTurns: 5, minMessages: 23, turns: 12, hasMore: false },
    { minTurns: 5, minMessages: 24, turns: 12, hasMore: false },
    { minTurns: 5, minMessages: 25, turns: 12, hasMore: false },
    { minTurns: 13, minMessages: 0, turns: 12, hasMore: false },
  ])('matches the shared tail slice at the minTurns/minMessages boundary %j', async (options) => {
    const { ctx, id, events } = await stored(compression, 12)
    const tail = await ctx.sessionPersistence.readTail(id, options)
    expect(tail).toBeDefined()
    if (tail === undefined) return
    const expected = sliceSessionTail(events, options.minTurns, options.minMessages)
    expect(tail.events).toEqual(expected.events)
    expect(tail.hasMore).toBe(options.hasMore)
    expect(tail.hasMore).toBe(expected.hasMore)
    expect(tail.cursor).toBe(events.at(-1)?.seq)
    expect(tail.events.filter(event => event.type === 'turn/start')).toHaveLength(options.turns)
    expect(tail.events[0]?.type).toBe('turn/start')
    if (!tail.hasMore) expect(tail.events[0]?.seq).toBe(0)
  })

  it('reaches the enclosing turn start across a long turn when minMessages binds', async () => {
    const events = turnLogWithSteps([59, 1, 1, 1, 1, 1], 'tail-target', true)
    const { ctx, id } = await storedFromEvents(compression, events)
    const tail = await ctx.sessionPersistence.readTail(id, { minTurns: 5, minMessages: 50 })
    expect(tail).toBeDefined()
    if (tail === undefined) return
    const expected = sliceSessionTail(events, 5, 50)
    expect(tail.events).toEqual(expected.events)
    expect(tail.hasMore).toBe(true)
    expect(tail.events[0]?.type).toBe('turn/start')
    expect(tail.events[0]?.seq).toBe(1)
    expect(tail.events.filter(event => event.type === 'turn/start')).toHaveLength(6)
  })

  it('allows a non-turn-start prefix when the whole log is returned', async () => {
    const events = turnLogWithSteps([1, 1, 1, 1, 1, 1], 'tail-target', true)
    expect(events[0]?.type).toBe('session/end-seed')
    const { ctx, id } = await storedFromEvents(compression, events)
    const tail = await ctx.sessionPersistence.readTail(id, { minTurns: 10 })
    expect(tail).toBeDefined()
    if (tail === undefined) return
    expect(tail.events).toEqual(events)
    expect(tail.hasMore).toBe(false)
    expect(tail.events[0]?.type).toBe('session/end-seed')
    expect(tail.cursor).toBe(events.at(-1)?.seq)
  })

  it('returns a log without any turn/start whole', async () => {
    const session = createDetachedSession(brandString<SessionId>('tail-target'))
    session.append('session/end-seed', {})
    const events = [...session.snapshotEvents()]
    const { ctx, id } = await storedFromEvents(compression, events)
    const tail = await ctx.sessionPersistence.readTail(id, { minTurns: 5, minMessages: 50 })
    expect(tail).toMatchObject({ hasMore: false, cursor: 0 })
    expect(tail?.events).toEqual(events)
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

  it('observes cancellation promptly while scanning many zstd frames', async () => {
    if (compression !== 'zstd') return
    const root = await mkdtemp(join(tmpdir(), 'dsh-jsonl-tail-cancel-'))
    const ctx = new Context()
    onTestFinished(async () => {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    })
    await ctx.use(JsonlSessionPersistence, { root, compression })
    const id = brandString<SessionId>('cancel-target')
    const session = createDetachedSession(id)
    for (let turn = 1; turn <= 2; turn += 1) {
      session.append('turn/start', { turn })
      for (let index = 0; index < 1200; index += 1) {
        session.append('command/run', { commandId: brandString<SessionEvent<'command/run'>['data']['commandId']>(`cancel-${String(turn)}-${String(index)}`), name: 'noop', source: { kind: 'user' } })
      }
      session.append('turn/end', { turn, reason: { kind: 'completed' } })
    }
    const header = meta('cancel-target', '/workspace')
    const texts = [`${JSON.stringify(toHeaderLine(header))}\n`, ...eventLines(session.snapshotEvents()).split('\n').map(line => `${line}\n`)]
    const frames: Buffer[] = []
    for (let index = 0; index < texts.length; index += 32) {
      frames.push(...await Promise.all(texts.slice(index, index + 32).map(text => compressZstdFrame(text))))
    }
    const path = logPath(root, '/workspace', id, 'zstd')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, Buffer.concat(frames))
    await ctx.sessionPersistence.list()
    const abort = new AbortController()
    const timer = setTimeout(() => { abort.abort(new Error('cancel tail scan')) }, 2)
    try {
      const operation = ctx.sessionPersistence.readTail(id, { minTurns: 5, signal: abort.signal })
      await expect(operation).rejects.toThrow(/cancel tail scan|aborted/i)
    } finally {
      clearTimeout(timer)
    }
  })
})

async function storedSeeded(
  compression: 'zstd' | 'none',
  origin: 'side' | 'rewind' | undefined,
  turns = 7,
) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-jsonl-tail-seeded-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.use(JsonlSessionPersistence, { root, compression })
  const source = turnLog(turns, 'seed-source')
  const last = source.at(-1)
  if (last === undefined) throw new Error('seeded source log has no events')
  const boundary = last.seq
  const id = brandString<SessionId>(`seeded-${origin ?? 'fork'}-${compression}`)
  const header = buildSessionHeader(id, {
    cwd: '/workspace', isSeeded: true, ...(origin === undefined ? {} : { origin }),
  })
  const events = buildForkSeed(source, boundary)
  const inheritedEventCount = SessionLogOffset(boundary + 1)
  const handle = await ctx.sessionPersistence.create(header, { inheritedEventCount })
  await handle.append(events)
  await handle.flush()
  await handle.close()
  return { ctx, id, events, inheritedEventCount }
}

describe.each(['zstd', 'none'] as const)('seeded JSONL tail read (%s)', (compression) => {
  it.each([undefined, 'side', 'rewind'] as const)('falls back to the exact validated full read for %s seeded history', async (origin) => {
    const { ctx, id, events, inheritedEventCount } = await storedSeeded(compression, origin)
    const tail = await ctx.sessionPersistence.readTail(id, { minTurns: 5 })
    expect(tail).toBeDefined()
    if (tail === undefined) return
    expect(tail.header.isSeeded).toBe(true)
    expect(tail.header.origin).toBe(origin)
    expect(tail.inheritedEventCount).toBe(inheritedEventCount)
    expect(tail.events.at(-1)?.seq).toBe(events.at(-1)?.seq)
    expect(tail.events[0]?.type).toBe('turn/start')
    expect(tail.hasMore).toBe(true)
    expect(tail.cursor).toBe(events.at(-1)?.seq)
  })

  it('returns a short seeded log whole without a false corruption error', async () => {
    const { ctx, id, events, inheritedEventCount } = await storedSeeded(compression, 'side', 2)
    const tail = await ctx.sessionPersistence.readTail(id, { minTurns: 5 })
    expect(tail).toMatchObject({ inheritedEventCount, hasMore: false, cursor: events.at(-1)?.seq })
    expect(tail?.events).toHaveLength(events.length)
  })
})

describe('plain tail row validation', () => {
  async function rewriteLastEvent(mutate: (event: Record<string, unknown>) => void) {
    const { ctx, id } = await stored('none', 7)
    const snapshot = await ctx.sessionPersistence.stat(id)
    const path = snapshot?.location?.path
    expect(path).toBeDefined()
    if (path === undefined) return { ctx, id, path }
    const lines = (await readFile(path, 'utf8')).split('\n').filter(Boolean)
    const last = JSON.parse(lines.at(-1) as string) as Record<string, unknown>
    mutate(last)
    lines[lines.length - 1] = JSON.stringify(last)
    await writeFile(path, lines.join('\n') + '\n')
    return { ctx, id, path }
  }

  it('rejects an unknown envelope field in a committed tail row', async () => {
    const { ctx, id } = await rewriteLastEvent((last) => { last['unexpectedEnvelopeField'] = 1 })
    await expect(ctx.sessionPersistence.readTail(id, { minTurns: 5 })).rejects.toBeInstanceOf(SessionPersistenceCorruptionError)
  })

  it('rejects a non-dense tail sequence', async () => {
    const { ctx, id } = await rewriteLastEvent((last) => { last['seq'] = Number(last['seq']) - 1 })
    await expect(ctx.sessionPersistence.readTail(id, { minTurns: 5 })).rejects.toBeInstanceOf(SessionPersistenceCorruptionError)
  })

  it.each([5, null, [], 'text'])('rejects a session/end-seed tail row whose data is not an object: %j', async (data) => {
    const { ctx, id } = await rewriteLastEvent((last) => {
      last['type'] = 'session/end-seed'
      last['data'] = data
    })
    await expect(ctx.sessionPersistence.readTail(id, { minTurns: 5 }))
      .rejects.toThrow(/session\/end-seed \d+ data must be an object/)
    await expect(ctx.sessionPersistence.open(id, 'read')).rejects.toBeInstanceOf(SessionPersistenceCorruptionError)
  })

  it('keeps full-log relationship validation outside the bounded tail contract', async () => {
    // A command/done row is locally valid; whether its command/run exists depends on the
    // earlier prefix, which a bounded tail deliberately does not read. The full read rejects it.
    const { ctx, id } = await rewriteLastEvent((last) => {
      last['type'] = 'command/done'
      last['data'] = { commandId: 'not-in-tail', kind: 'success' }
    })
    const tail = await ctx.sessionPersistence.readTail(id, { minTurns: 5 })
    expect(tail?.events.at(-1)?.type).toBe('command/done')
    await expect(ctx.sessionPersistence.open(id, 'read')).rejects.toBeInstanceOf(SessionPersistenceCorruptionError)
  })
})
