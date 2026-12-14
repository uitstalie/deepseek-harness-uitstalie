/**
 * The reply gate's event bookkeeping: which open turn a delivery belongs to,
 * and when a later turn end or a stale turn number leaves the gate with nothing
 * to decide.
 */
import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  update: vi.fn<(...args: unknown[]) => Promise<void>>(),
  list: vi.fn<(ctx: unknown, workspace: string) => Promise<unknown[]>>(),
}))

vi.mock('../src/store.ts', () => ({ listMessages: mocks.list, updateDispatchReplyState: mocks.update }))
vi.mock('../src/scope.ts', () => ({
  resolveWorkspace: async () => ({ workspace: { id: 'w1' } }),
  workspaceOwningSession: () => undefined,
}))

const { mountReplyGate } = await import('../src/reply-gate.ts')

const SENDER = 'session-11111111-1111-1111-1111-111111111111'
const RECEIVER = 'session-22222222-2222-2222-2222-222222222222'
const HEADER = `[workspace_message] from agent ${SENDER} in W (w1)`

type Handlers = Map<string, unknown>

/** Mount the gate over a hand-written context and expose its events. */
function harness(): {
  readonly event: (event: { type: string; time: number; data: unknown }) => void
  readonly stopTurn: (turn: number) => Promise<{ blocked?: string } | undefined>
} {
  const handlers: Handlers = new Map()
  const ctx = {
    on: (name: string, handler: unknown) => { handlers.set(name, handler); return () => {} },
    logger: { warn: () => {} },
  }
  mountReplyGate(ctx as never, { mode: 'enforce' })
  const session = { id: RECEIVER }
  const agent = { session, inbox: { append: () => {} } }
  return {
    event: (event) => { (handlers.get('session/event') as (s: unknown, e: unknown) => void)(session, event) },
    stopTurn: async (turn: number) =>
      await (handlers.get('agent/turn-stopping') as (p: unknown) => Promise<{ blocked?: string } | undefined>)({ agent, turn }),
  }
}

beforeEach(() => {
  mocks.list.mockReset()
  mocks.list.mockResolvedValue([])
  mocks.update.mockClear()
})

it('forgets an open turn when it ends', async () => {
  const h = harness()
  h.event({ type: 'turn/start', time: 1_000, data: { turn: 2 } })
  h.event({ type: 'user/message', time: 1_001, data: { content: [{ type: 'text', text: HEADER }] } })
  h.event({ type: 'turn/end', time: 1_002, data: { turn: 2, reason: { kind: 'completed' } } })

  expect(await h.stopTurn(2)).toBeUndefined()
  expect(mocks.list).not.toHaveBeenCalled()
  expect(mocks.update).not.toHaveBeenCalled()
})

it('ignores a delivery that arrives with no open turn', async () => {
  const h = harness()
  h.event({ type: 'user/message', time: 1_000, data: { content: [{ type: 'text', text: HEADER }] } })
  h.event({ type: 'turn/start', time: 1_001, data: { turn: 3 } })

  expect(await h.stopTurn(3)).toBeUndefined()
  expect(mocks.list).not.toHaveBeenCalled()
})

it('decides nothing for a turn number that does not match the open turn', async () => {
  const h = harness()
  h.event({ type: 'turn/start', time: 1_000, data: { turn: 5 } })
  h.event({ type: 'user/message', time: 1_001, data: { content: [{ type: 'text', text: HEADER }] } })

  expect(await h.stopTurn(4)).toBeUndefined()
  expect(mocks.list).not.toHaveBeenCalled()
})

it('decides nothing when the open turn carried no delivery', async () => {
  const h = harness()
  h.event({ type: 'turn/start', time: 1_000, data: { turn: 6 } })
  h.event({ type: 'user/message', time: 1_001, data: { content: [{ type: 'text', text: 'a person wrote this' }] } })

  expect(await h.stopTurn(6)).toBeUndefined()
  expect(mocks.list).not.toHaveBeenCalled()
})

it('ignores a session event that is not a turn boundary or a user message', async () => {
  const h = harness()
  h.event({ type: 'turn/start', time: 1_000, data: { turn: 8 } })
  h.event({ type: 'assistant/message', time: 1_001, data: { content: [] } })

  expect(await h.stopTurn(8)).toBeUndefined()
  expect(mocks.list).not.toHaveBeenCalled()
})

it('decides nothing for a delivery that asks for no reply', async () => {
  const h = harness()
  h.event({ type: 'turn/start', time: 1_000, data: { turn: 9 } })
  h.event({
    type: 'user/message',
    time: 1_001,
    data: { content: [{ type: 'text', text: `${HEADER}\nreply-required: no` }] },
  })

  expect(await h.stopTurn(9)).toBeUndefined()
  expect(mocks.list).not.toHaveBeenCalled()
})

it('forgets the reminder when a new delivery arrives', async () => {
  const h = harness()
  h.event({ type: 'turn/start', time: 1_000, data: { turn: 7 } })
  h.event({ type: 'user/message', time: 1_001, data: { content: [{ type: 'text', text: HEADER }] } })
  // First miss steers the turn.
  expect(await h.stopTurn(7)).toBeUndefined()
  expect(mocks.update).toHaveBeenCalledTimes(1)

  // A new delivery in the same turn lets the gate remind again instead of blocking.
  h.event({ type: 'user/message', time: 1_002, data: { content: [{ type: 'text', text: HEADER }] } })
  expect(await h.stopTurn(7)).toBeUndefined()
  expect(mocks.update).toHaveBeenCalledTimes(2)
  expect(mocks.update).toHaveBeenLastCalledWith(expect.anything(), 'w1', SENDER, RECEIVER, {
    replyRemindedAt: expect.any(String) as string,
  })
})
