/**
 * The reply gate's failure path: when scope resolution throws while deciding a
 * finishing turn, the gate logs and lets the turn close instead of throwing
 * into the Session append path.
 */
import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolve: vi.fn<(ctx: unknown, session: unknown, action: string) => Promise<unknown>>(),
}))

vi.mock('../src/scope.ts', () => ({
  resolveWorkspace: mocks.resolve,
  workspaceOwningSession: () => undefined,
}))
vi.mock('../src/store.ts', () => ({
  listMessages: async () => [],
  updateDispatchReplyState: async () => {},
}))

const { mountReplyGate } = await import('../src/reply-gate.ts')

const SENDER = 'session-11111111-1111-1111-1111-111111111111'
const RECEIVER = 'session-22222222-2222-2222-2222-222222222222'
const HEADER = `[workspace_message] from agent ${SENDER} in W (w1)`

type Handlers = Map<string, unknown>

/** Mount the gate over a hand-written context that records log warnings. */
function harness(): {
  readonly warn: ReturnType<typeof vi.fn>
  readonly stopTurn: (turn: number) => Promise<{ blocked?: string } | undefined>
} {
  const handlers: Handlers = new Map()
  const warn = vi.fn()
  const ctx = {
    on: (name: string, handler: unknown) => { handlers.set(name, handler); return () => {} },
    logger: { warn },
  }
  mountReplyGate(ctx as never, { mode: 'enforce' })
  const session = { id: RECEIVER }
  const agent = { session, inbox: { append: () => {} } }
  const sessionEvent = (event: { type: string; time: number; data: unknown }): void => {
    (handlers.get('session/event') as (s: unknown, e: unknown) => void)(session, event)
  }
  sessionEvent({ type: 'turn/start', time: 1_000, data: { turn: 4 } })
  sessionEvent({ type: 'user/message', time: 1_001, data: { content: [{ type: 'text', text: HEADER }] } })
  return {
    warn,
    stopTurn: async (turn: number) =>
      await (handlers.get('agent/turn-stopping') as (p: unknown) => Promise<{ blocked?: string } | undefined>)({ agent, turn }),
  }
}

it('logs a thrown scope failure and lets the turn close', async () => {
  mocks.resolve.mockRejectedValue(new Error('the workspace registry is not mounted'))
  const h = harness()

  expect(await h.stopTurn(4)).toBeUndefined()
  expect(h.warn).toHaveBeenCalledWith(
    'workspace-tools: reply gate failed for %s: %s',
    RECEIVER,
    'the workspace registry is not mounted',
  )
})

it('logs a non-Error rejection as its own text', async () => {
  mocks.resolve.mockRejectedValue('registry gone')
  const h = harness()

  expect(await h.stopTurn(4)).toBeUndefined()
  expect(h.warn).toHaveBeenCalledWith('workspace-tools: reply gate failed for %s: %s', RECEIVER, 'registry gone')
})
