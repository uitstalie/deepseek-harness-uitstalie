/**
 * Delivery outcome normalization: the host controller either accepts a prompt,
 * declines it, or throws, and every case becomes one readable outcome instead of
 * a thrown stack.
 */
import { expect, test } from 'vitest'
import {
  DELIVERY_ERROR_MAX_CHARS,
  messageDeliveryController,
  requestDelivery,
  sessionArchiveState,
} from '../src/delivery.ts'
import type { MessagePrompt } from '../src/delivery.ts'

const signal = new AbortController().signal
const request: MessagePrompt = {
  requestId: 'message-1',
  sessionId: 'session-target',
  mode: 'queue',
  content: [{ type: 'text', text: 'hello' }],
}

/** A controller that answers with the given result. */
function accepting(result: { readonly accepted: boolean; readonly error?: string }) {
  return { prompt: async () => result }
}

/** A controller that throws the given value. */
function throwing(value: unknown) {
  return { prompt: async () => { throw value } }
}

test('an accepted prompt reports acceptance without an error', async () => {
  expect(await requestDelivery(accepting({ accepted: true }), request, signal)).toEqual({ accepted: true })
})

test('a declined prompt without a reason names the declined session', async () => {
  expect(await requestDelivery(accepting({ accepted: false }), request, signal)).toEqual({
    accepted: false,
    error: 'the host session controller declined the message for session session-target',
  })
})

test('a declined prompt keeps the host reason, trimmed', async () => {
  expect(await requestDelivery(accepting({ accepted: false, error: '  inbox is full  ' }), request, signal)).toEqual({
    accepted: false,
    error: 'inbox is full',
  })
})

test('a thrown Error becomes its bounded message', async () => {
  expect(await requestDelivery(throwing(new Error('the target turn is still running')), request, signal)).toEqual({
    accepted: false,
    error: 'the target turn is still running',
  })
})

test('an Error with no message falls back to its name', async () => {
  const named = new Error('')
  named.name = 'TimeoutError'

  expect(await requestDelivery(throwing(named), request, signal)).toEqual({
    accepted: false,
    error: 'TimeoutError',
  })
})

test('an unnamed Error with no message falls back to the boundary description', async () => {
  const anonymous = new Error('')
  anonymous.name = ''

  expect(await requestDelivery(throwing(anonymous), request, signal)).toEqual({
    accepted: false,
    error: 'the host session controller threw an unnamed error',
  })
})

test('a non-Error rejection becomes its text', async () => {
  expect(await requestDelivery(throwing('connection reset'), request, signal)).toEqual({
    accepted: false,
    error: 'connection reset',
  })
})

test('an empty non-Error rejection falls back to the boundary description', async () => {
  expect(await requestDelivery(throwing(''), request, signal)).toEqual({
    accepted: false,
    error: 'the host session controller threw a non-Error value',
  })
})

test('a long refusal is bounded to the recorded length', async () => {
  const outcome = await requestDelivery(throwing(new Error('x'.repeat(DELIVERY_ERROR_MAX_CHARS * 2))), request, signal)

  expect(outcome.accepted).toBe(false)
  expect(outcome.error?.length).toBeLessThanOrEqual(DELIVERY_ERROR_MAX_CHARS)
  expect(outcome.error?.endsWith('…')).toBe(true)
})

test('a context that cannot be read has no delivery controller', () => {
  expect(messageDeliveryController({} as never)).toBeUndefined()
})

test('a controller service without the prompt verb is not a delivery controller', () => {
  const ctx = { get: (key: string) => (key === 'sessionController' ? { create: async () => ({}) } : undefined) }

  expect(messageDeliveryController(ctx as never)).toBeUndefined()
})

test('an absent workspace registry leaves the archive state unknown', () => {
  expect(sessionArchiveState({ get: () => undefined } as never, 'session-target')).toBe('unknown')
})

test('a registry that archived the Session reports it', () => {
  const ctx = { get: (key: string) => (key === 'workspaceRegistry' ? { archivedSessionIds: ['session-target'] } : undefined) }

  expect(sessionArchiveState(ctx as never, 'session-target')).toBe('archived')
  expect(sessionArchiveState(ctx as never, 'another-session')).toBe('active')
})
