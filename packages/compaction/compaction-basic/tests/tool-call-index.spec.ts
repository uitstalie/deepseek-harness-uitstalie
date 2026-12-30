/** Tool-call index fold, lookup, and checkpoint compatibility tests. */

import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createMessage, createToolResultMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionLogOffset, SessionSeq, buildSessionHeader } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import { createDetachedSession, MemorySessionDataService, restoreCheckpoint } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { DecodedSessionLog } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { resolveConfig } from '@deepseek-ai/dsh-compaction-basic/src/config.ts'
import {
  selectUnloadBatch,
  toolCallIndexProjectionDefinition,
  toolCallLookup,
} from '@deepseek-ai/dsh-compaction-basic/src/unload.ts'
import type { IndexedToolCall, ToolCallIndex } from '@deepseek-ai/dsh-compaction-basic/src/unload.ts'

const definition = toolCallIndexProjectionDefinition

function toolCallEvent(seq: number, callId: string, name: string): SessionEvent<'tool/call'> {
  return {
    type: 'tool/call',
    seq: SessionSeq(seq),
    time: seq,
    data: { turn: 1, step: 1, callId: brandString<ToolCallId>(callId), name, arguments: '{}' },
  }
}

function fold(events: readonly SessionEvent[]): ToolCallIndex {
  let state = definition.init()
  for (const event of events) state = definition.apply(state, event)
  return state
}

/** Deterministic LCG for reproducible call-id and tool-name sequences. */
function random(seed: number): () => number {
  let value = seed >>> 0
  return () => {
    value = (Math.imul(value, 1_664_525) + 1_013_904_223) >>> 0
    return value / 0x1_0000_0000
  }
}

describe('compaction tool-call index', () => {
  it('starts empty, stays plain JSON, and rejects the legacy record state', () => {
    const empty = definition.init()
    expect(empty).toEqual({ root: null, height: 0, size: 0 })
    expect(empty).not.toBe(definition.init())
    expect(toolCallLookup(empty).size).toBe(0)
    expect(definition.stateVersion).toBe(2)
    expect(definition.stateSchema.parse(empty)).toEqual(empty)
    expect(definition.stateSchema.safeParse({ calls: {} }).success).toBe(false)
  })

  it('keeps the first seq and tool name for a duplicate call id', () => {
    const state = fold([
      toolCallEvent(0, 'call-duplicate', 'read'),
      toolCallEvent(1, 'call-other', 'bash'),
      toolCallEvent(2, 'call-duplicate', 'write'),
      { type: 'turn/start', seq: SessionSeq(3), time: 3, data: { turn: 1 } },
    ])
    const lookup = toolCallLookup(state)
    expect(lookup.get('call-duplicate')).toEqual({ seq: 0, name: 'read' })
    expect(lookup.get('call-other')).toEqual({ seq: 1, name: 'bash' })
    expect(lookup.size).toBe(2)
    expect(state.size).toBe(3)
  })

  it.each([1_000, 8_000])('matches the original first-wins fold across a random %i-call log', (count) => {
    const next = random(9_001 + count)
    const names = ['read', 'bash', 'grep', 'write'] as const
    const events: SessionEvent[] = []
    const expected = new Map<string, IndexedToolCall>()
    for (let index = 0; index < count; index += 1) {
      const callId = index % 5 === 4 ? `call-${String(Math.floor(next() * index))}` : `call-${String(index)}`
      const name = names[Math.floor(next() * names.length)] ?? 'read'
      events.push(toolCallEvent(index, callId, name))
      if (!expected.has(callId)) expected.set(callId, { seq: index, name })
    }
    const state = fold(events)
    const lookup = toolCallLookup(state)
    expect(lookup.size).toBe(expected.size)
    for (const [callId, call] of expected) expect(lookup.get(callId)).toEqual(call)
    expect(state.size).toBe(count)
    const restored = definition.stateSchema.parse(JSON.parse(JSON.stringify(state)))
    expect(restored).toEqual(state)
    expect(toolCallLookup(restored)).toEqual(lookup)
  })

  it('returns the same reference for other events and never mutates a prior state', () => {
    const events = Array.from({ length: 40 }, (_, index) => toolCallEvent(index, `call-${String(index)}`, 'read'))
    let state = fold(events)
    const before = JSON.stringify(state)
    const lookupBefore = toolCallLookup(state)
    const unchanged = definition.apply(state, { type: 'turn/start', seq: SessionSeq(40), time: 40, data: { turn: 1 } })
    expect(unchanged).toBe(state)
    state = definition.apply(state, toolCallEvent(40, 'call-40', 'bash'))
    expect(JSON.stringify(definition.init())).toBe('{"root":null,"height":0,"size":0}')
    const prior = fold(events)
    expect(JSON.stringify(prior)).toBe(before)
    expect(toolCallLookup(prior)).toEqual(lookupBefore)
    expect(toolCallLookup(state).get('call-40')).toEqual({ seq: 40, name: 'bash' })
  })

  it('refolds from init when a version-1 checkpoint row uses the legacy state', async () => {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await ctx.use(SessionStore)
    await ctx.use(MemorySessionDataService)
    await ctx.use(SessionProjectionRegistry)
    await ctx.sessionProjections.register(definition)
    const events: SessionEvent[] = [
      { type: 'turn/start', seq: SessionSeq(0), time: 0, data: { turn: 1 } },
      { type: 'step/start', seq: SessionSeq(1), time: 1, data: { turn: 1, step: 1 } },
      toolCallEvent(2, 'call-a', 'read'),
      toolCallEvent(3, 'call-b', 'bash'),
      { type: 'step/end', seq: SessionSeq(4), time: 4, data: { turn: 1, step: 1 } },
      { type: 'turn/end', seq: SessionSeq(5), time: 5, data: { turn: 1, reason: { kind: 'completed' } } },
    ]
    const log: DecodedSessionLog = {
      header: buildSessionHeader(brandString<SessionId>('tool-index-cache')),
      events,
      inheritedEventCount: SessionLogOffset(0),
      eventState: 'detached',
    }
    const { snapshot, checkpoint } = restoreCheckpoint(ctx, {
      compactionToolCalls: { ver: 1, seq: SessionSeq(5), val: { calls: { 'call-a': { seq: 99, name: 'write' } } } },
    }, log)
    expect(snapshot.meta['compactionToolCalls']?.stateVersion).toBe(2)
    const row = checkpoint['compactionToolCalls']
    expect(row?.ver).toBe(2)
    expect(row?.seq).toBe(5)
    const state = definition.stateSchema.parse(row?.val)
    const lookup = toolCallLookup(state)
    expect(lookup.get('call-a')).toEqual({ seq: 2, name: 'read' })
    expect(lookup.get('call-b')).toEqual({ seq: 3, name: 'bash' })
  })
})

function unloadSession(firstName: string, secondName: string) {
  const session = createDetachedSession(brandString<SessionId>('tool-index-unload'))
  const callId = brandString<ToolCallId>('duplicate-call')
  session.append('turn/start', { turn: 1 })
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: 'request' }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  session.append('assistant/message', {
    stream: [],
    turn: 1,
    step: 1,
    message: createMessage({
      role: 'assistant',
      content: [{ type: 'tool-call', id: callId, name: firstName, arguments: '{}' }],
      source: { kind: 'model', provider: 'test', model: 'test' },
    }),
  }, { surfaceOp: 'append' })
  const firstCallSeq = session.append('tool/call', {
    turn: 1, step: 1, callId, name: firstName, arguments: '{}',
  }).seq
  session.append('tool/result', {
    turn: 1,
    step: 1,
    message: createToolResultMessage({
      callId,
      content: [{ type: 'text', text: 'result '.repeat(5_000) }],
      isError: false,
    }),
  }, { surfaceOp: 'append' })
  session.append('step/end', { turn: 1, step: 1 })
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  session.append('turn/start', { turn: 2 })
  session.append('tool/call', { turn: 2, step: 1, callId, name: secondName, arguments: '{}' })
  return { session, firstCallSeq }
}

describe('selectUnloadBatch with the folded tool-call index', () => {
  it('uses the first call seq and probe name for a duplicate call id', async () => {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await ctx.use(SessionProjectionRegistry)
    const meter = new TokenMeter(ctx)
    const { session, firstCallSeq } = unloadSession('read', 'write')
    const state = fold(session.snapshotEvents())
    const policy = resolveConfig({ unload: { toolResults: true, minPendingTokens: 0, probeTools: ['read'] } }).unload
    const result = selectUnloadBatch(session, state, policy, meter, 2)
    expect(result.selections).toHaveLength(1)
    expect(result.selections[0]?.callSeq).toBe(firstCallSeq)
    expect(result.selections[0]?.toolName).toBe('read')
  })

  it('keeps the first non-probe name when a later duplicate names a probe', async () => {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await ctx.use(SessionProjectionRegistry)
    const meter = new TokenMeter(ctx)
    const { session } = unloadSession('write', 'read')
    const state = fold(session.snapshotEvents())
    const policy = resolveConfig({ unload: { toolResults: true, minPendingTokens: 0, probeTools: ['read'] } }).unload
    const result = selectUnloadBatch(session, state, policy, meter, 2)
    expect(result.selections).toEqual([])
  })
})
