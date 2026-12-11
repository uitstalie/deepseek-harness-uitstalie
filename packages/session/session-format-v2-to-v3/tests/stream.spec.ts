/**
 * The released-V2 stream repair: an unclosed tool call gains the block-end the
 * current assembler requires, from the settled content that owns its identity.
 */

import { describe, expect, it } from 'vitest'
import type { SessionFormatJsonObject, SessionFormatJsonValue } from '@deepseek-ai/dsh-session-format'
import { repairV2AssistantStream } from '../src/stream.ts'

const toolCall = { type: 'tool-call', id: 'call-1', name: 'read', arguments: '{"path":"a"}' }

function message(
  stream: readonly SessionFormatJsonValue[],
  overrides: { interrupted?: true; content?: readonly SessionFormatJsonValue[] } = {},
): SessionFormatJsonObject {
  return {
    turn: 1,
    step: 1,
    message: { id: 'assistant', role: 'assistant', content: overrides.content ?? [toolCall] },
    stream,
    ...overrides.interrupted === true ? { interrupted: true } : {},
  }
}

const finish = { type: 'chunk', time: 1005, chunk: { type: 'finish', reason: { kind: 'tool-calls' } } }
const packed = { type: 'tool-call-chunks', time0: 1004, index: 0, id: 'call-1', name: 'read', dt: [], args: ['{"path":"a"}'] }

describe('released V2 assistant stream repair', () => {
  it('closes an unclosed tool call with the settled content block', () => {
    const repaired = repairV2AssistantStream(message([packed, finish]), 'subject')

    expect((repaired['stream'] as readonly SessionFormatJsonValue[])).toEqual([
      packed,
      { type: 'chunk', time: 1004, chunk: { type: 'block-end', index: 0, block: toolCall } },
      finish,
    ])
  })

  it('closes a multi-run call after its last run so every delta survives', () => {
    const second = { ...packed, time0: 1006, dt: [1], args: ['tail'] }
    const repaired = repairV2AssistantStream(message([packed, finish, second]), 'subject')

    expect((repaired['stream'] as readonly SessionFormatJsonValue[])).toEqual([
      packed,
      finish,
      second,
      { type: 'chunk', time: 1007, chunk: { type: 'block-end', index: 0, block: toolCall } },
    ])
  })

  it('leaves a closed stream and an interrupted message untouched', () => {
    const closed = message([
      packed,
      { type: 'chunk', time: 1004, chunk: { type: 'block-end', index: 0, block: toolCall } },
      finish,
    ])
    expect(repairV2AssistantStream(closed, 'subject')).toBe(closed)
    const interrupted = message([packed, finish], { interrupted: true })
    expect(repairV2AssistantStream(interrupted, 'subject')).toBe(interrupted)
  })

  it('refuses to invent the identity of a call the settled content omits', () => {
    expect(() => repairV2AssistantStream(message([packed, finish], { content: [] }), 'subject'))
      .toThrow(/cannot repair an unclosed tool call "call-1"/)
  })

  it('refuses a packed run that carries no id', () => {
    const idless = { ...packed, id: '' }
    expect(() => repairV2AssistantStream(message([idless, finish]), 'subject'))
      .toThrow(/packs a tool call without an id/)
  })
})
