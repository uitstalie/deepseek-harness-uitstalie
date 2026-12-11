import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Session, type SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { classifyAttentionEvent, installDesktopAttention } from '../src/attention.ts'

function session(depth = 0): Session {
  return {
    id: brandString<SessionId>('session-attention'),
    header: { delegationDepth: depth },
  } as Partial<Session> as Session
}

function event(value: unknown): SessionEvent {
  return value as SessionEvent
}

describe('desktop attention classification', () => {
  it('maps turn end by reason and keeps subagent sessions silent', () => {
    const done = event({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
    expect(classifyAttentionEvent(session(), done)).toEqual({ category: 'turnComplete', sessionId: 'session-attention' })
    const failed = event({ type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'X' } } } })
    expect(classifyAttentionEvent(session(), failed)).toEqual({ category: 'failure', sessionId: 'session-attention' })
    expect(classifyAttentionEvent(session(1), done)).toBeUndefined()
  })

  it('maps approvals and interactive questions to needs input', () => {
    expect(classifyAttentionEvent(session(), event({ type: 'approval/asked', data: {} })))
      .toEqual({ category: 'needsInput', sessionId: 'session-attention' })
    expect(classifyAttentionEvent(session(), event({ type: 'tool/call', data: { name: 'ask_user_question' } })))
      .toEqual({ category: 'needsInput', sessionId: 'session-attention' })
    expect(classifyAttentionEvent(session(), event({ type: 'tool/call', data: { name: 'bash' } }))).toBeUndefined()
  })

  it('maps workspace deliveries to cross-session signals', () => {
    const delivery = event({ type: 'user/message', data: { content: [{ type: 'text', text: '[workspace_message] from super' }] } })
    expect(classifyAttentionEvent(session(), delivery)).toEqual({ category: 'crossSession', sessionId: 'session-attention' })
    const report = event({ type: 'user/message', data: { content: [{ type: 'text', text: '[task-report] task-1' }] } })
    expect(classifyAttentionEvent(session(), report)).toEqual({ category: 'crossSession', sessionId: 'session-attention' })
    const plain = event({ type: 'user/message', data: { content: [{ type: 'text', text: 'hello' }] } })
    expect(classifyAttentionEvent(session(), plain)).toBeUndefined()
  })

  it('delivers only classified events and disposes its listener', () => {
    const ctx = new Context()
    const publish = vi.fn()
    const dispose = installDesktopAttention(ctx, publish)
    const owner = session()
    ctx.emit('session/event' as never, owner as never, event({ type: 'turn/end', data: { reason: { kind: 'completed' } } }) as never)
    expect(publish).toHaveBeenCalledTimes(1)
    dispose()
    ctx.emit('session/event' as never, owner as never, event({ type: 'turn/end', data: { reason: { kind: 'completed' } } }) as never)
    expect(publish).toHaveBeenCalledTimes(1)
  })
})
