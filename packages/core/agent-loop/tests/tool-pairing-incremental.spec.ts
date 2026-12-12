/**
 * The incremental pairing cache must return exactly what the full pass returns for the same
 * history. Each case grows one message list in place, which is what the loop does between requests,
 * and compares every prefix against `pairToolCalls`.
 * @module dsh-agent-loop/tests/tool-pairing-incremental
 */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Message, MessageId, ToolCallId } from '@deepseek-ai/dsh-llm'
import { pairToolCalls, ToolPairing } from '../src/tool-pairing.ts'

const id = (text: string) => brandString<MessageId>(text)

const assistant = (calls: readonly { id: string; name: string }[], text = ''): Message => ({
  id: id(`assistant-${calls.map(call => call.id).join('-')}${text}`),
  role: 'assistant',
  source: { kind: 'model', provider: 'mock', model: 'mock' },
  content: [
    ...text === '' ? [] : [{ type: 'text' as const, text }],
    ...calls.map(call => ({
      type: 'tool-call' as const,
      id: brandString<ToolCallId>(call.id),
      name: call.name,
      arguments: '{}',
    })),
  ],
})

const tool = (callId: string): Message => ({
  id: id(`tool-${callId}`),
  role: 'tool',
  toolCallId: brandString<ToolCallId>(callId),
  isError: false,
  source: { kind: 'tool', callId: brandString<ToolCallId>(callId) },
  content: [{ type: 'text', text: 'ok' }],
})

const user = (text: string): Message => ({
  id: id(`user-${text}`),
  role: 'user',
  source: { kind: 'user' } as never,
  content: [{ type: 'text', text }],
})

/** Compare one incremental result against the authoritative full pass over the same history. */
function expectMatchesFullPass(pairing: ToolPairing, messages: readonly Message[], generation: number): void {
  const incremental = pairing.pair(messages, generation)
  const full = pairToolCalls(messages)
  expect(incremental.messages.map(message => message.id)).toEqual(full.messages.map(message => message.id))
  expect(incremental.repairs).toEqual(full.repairs)
  expect(incremental.dropped).toEqual(full.dropped)
}

/** Deterministic generator so a failing case is reproducible from its seed. */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
}

/**
 * Build a transcript that mixes the shapes the pass repairs: calls with their own results,
 * results for calls of another message, duplicates, orphans, and a notice between a call and it.
 */
function transcript(seed: number): Message[] {
  const next = random(seed)
  const messages: Message[] = []
  const known: string[] = []
  let serial = 0
  for (let step = 0; step < 40; step += 1) {
    const roll = next()
    if (roll < 0.3) {
      messages.push(user(`notice-${String(step)}`))
      continue
    }
    if (roll < 0.65 || known.length === 0) {
      serial += 1
      const count = next() < 0.35 ? 2 : 1
      const ids = Array.from({ length: count }, (_, index) => `c${String(serial)}-${String(index)}`)
      known.push(...ids)
      messages.push(assistant(ids.map(callId => ({ id: callId, name: 'read' }))))
      continue
    }
    const callId = next() < 0.15
      ? `orphan-${String(step)}`
      : known[Math.floor(next() * known.length)] as string
    messages.push(tool(callId))
  }
  return messages
}

describe('ToolPairing matches the full pass while the history grows', () => {
  it('matches for every prefix of a transcript built in place', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const history = transcript(seed)
      const pairing = new ToolPairing()
      for (let length = 1; length <= history.length; length += 1) {
        expectMatchesFullPass(pairing, history.slice(0, length), 7)
      }
    }
  })

  it('matches after a surface replace drops a message and the generation advances', () => {
    for (let seed = 41; seed <= 60; seed += 1) {
      const history = transcript(seed)
      const pairing = new ToolPairing()
      for (let length = 1; length <= history.length; length += 1) {
        expectMatchesFullPass(pairing, history.slice(0, length), 1)
      }
      // A replace removes messages and can re-pair earlier calls; the cache must not survive it.
      const replaced = history.filter((_, index) => index % 7 !== 3)
      for (let length = 1; length <= replaced.length; length += 1) {
        expectMatchesFullPass(pairing, replaced.slice(0, length), 2)
      }
      const replacedAgain = replaced.filter((_, index) => index % 5 !== 1)
      for (let length = 1; length <= replacedAgain.length; length += 1) {
        expectMatchesFullPass(pairing, replacedAgain.slice(0, length), 3)
      }
      expectMatchesFullPass(pairing, [...replacedAgain, user('after-replace')], 3)
    }
  })

  it('falls back to the full pass when the history shrinks under one generation', () => {
    const history = transcript(11)
    const pairing = new ToolPairing()
    expectMatchesFullPass(pairing, history, 3)
    expectMatchesFullPass(pairing, history.slice(0, 5), 3)
    expectMatchesFullPass(pairing, history.slice(0, 12), 3)
  })
})

describe('ToolPairing on the shapes the pass repairs', () => {
  it('keeps a history without any tool call final and unchanged', () => {
    const pairing = new ToolPairing()
    const history = [user('go'), assistant([], 'done')]
    expect(pairing.pair(history, 1).messages).toEqual(history)
    const grown = [...history, user('again'), assistant([], 'still done')]
    expectMatchesFullPass(pairing, grown, 1)
    expect(pairing.pair(grown, 1).messages).toEqual(grown)
  })

  it('relocates a real answer that sits after an interrupting notice', () => {
    const pairing = new ToolPairing()
    const history = [
      user('go'),
      assistant([{ id: 'c1', name: 'read' }]),
      user('interrupting notice'),
    ]
    expectMatchesFullPass(pairing, history, 1)
    const grown = [...history, tool('c1')]
    expectMatchesFullPass(pairing, grown, 1)
    const result = pairing.pair(grown, 1)
    expect(result.messages.map(message => message.id)).toEqual([
      'user-go', 'assistant-c1', 'tool-c1', 'user-interrupting notice',
    ])
    expect(result.repairs).toEqual([{ messageIndex: 1, callId: 'c1', name: 'read' }])
  })

  it('keeps an orphan result dropped once a later assistant message opens that call id', () => {
    const pairing = new ToolPairing()
    const history = [user('go'), tool('c1')]
    expectMatchesFullPass(pairing, history, 1)
    const grown = [...history, assistant([{ id: 'c1', name: 'read' }])]
    expectMatchesFullPass(pairing, grown, 1)
    expect(pairing.pair(grown, 1).dropped).toEqual([{ callId: 'c1', reason: 'orphan' }])
  })

  it('re-opens a call id whose only answer was consumed by an earlier group', () => {
    const pairing = new ToolPairing()
    const history = [
      assistant([{ id: 'c1', name: 'read' }]),
      tool('c1'),
      assistant([{ id: 'c1', name: 'read' }]),
      user('notice'),
    ]
    expectMatchesFullPass(pairing, history, 1)
    expectMatchesFullPass(pairing, [...history, tool('c1')], 1)
  })

  it('drops a duplicate answer for a call answered before the re-folded tail', () => {
    const pairing = new ToolPairing()
    const history = [
      user('go'),
      assistant([{ id: 'c1', name: 'read' }]),
      tool('c1'),
      user('next'),
      assistant([{ id: 'c2', name: 'read' }]),
    ]
    expectMatchesFullPass(pairing, history, 1)
    const grown = [...history, tool('c2'), tool('c1')]
    expectMatchesFullPass(pairing, grown, 1)
    expect(pairing.pair(grown, 1).dropped).toEqual([{ callId: 'c1', reason: 'duplicate' }])
  })
})
