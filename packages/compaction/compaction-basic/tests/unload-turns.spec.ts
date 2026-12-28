import { describe, expect, it, onTestFinished } from 'vitest'
import { WORKSPACE_DECISIONS_SERVICE } from '@deepseek-ai/dsh-feature/constant'
import { Context } from '@deepseek-ai/cordis'
import type { Fiber } from '@deepseek-ai/cordis'
import FeatureService from '@deepseek-ai/dsh-feature'
import BasicCompactionEngine from '@deepseek-ai/dsh-compaction-basic'
import type { BasicCompactionConfig } from '@deepseek-ai/dsh-compaction-basic'
import { UNLOAD_POINTER_PREFIX, UNLOAD_TURN_PREFIX } from '@deepseek-ai/dsh-compaction-basic/src/unload.ts'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, {
  createMessage,
  createToolResultMessage,
  createUserMessage,
} from '@deepseek-ai/dsh-llm'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { Session, type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { createDetachedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'

const SIGNAL = new AbortController().signal

/** The decision answer a mounted seam returns. */
type DecisionAnswer = { registered: boolean; turns: number[]; unknownTurnRows: number }

/** The query a seam call carries. */
interface DecisionQuery {
  readonly sessionId: string
  readonly createdAt?: number
}

/** Mount the engine with an optional decision seam answering `answer`. */
async function harness(
  config: BasicCompactionConfig = {},
  answer?: DecisionAnswer | ((query: DecisionQuery) => DecisionAnswer) | 'throws',
  features: Record<string, boolean> = { compactionUnload: true },
  onFeature?: (fiber: Fiber) => void,
): Promise<Context> {
  const ctx = new Context()
  const featureFiber = await ctx.plugin(FeatureService, features)
  onFeature?.(featureFiber)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(TokenMeter)
  if (answer !== undefined) {
    // The engine reads the seam when it registers its boundaries, so the seam is
    // published before the plugin loads.
    ctx.provide(WORKSPACE_DECISIONS_SERVICE as never, {
      decidedTurns: async (query: DecisionQuery) => {
        if (answer === 'throws') throw new Error('ledger unavailable')
        return typeof answer === 'function' ? answer(query) : answer
      },
    } as never)
  }
  await ctx.plugin(BasicCompactionEngine, { auto: false, ...config })
  onTestFinished(() => ctx.fiber.dispose())
  return ctx
}

function agent(session: Session): Agent {
  return { session, options: {} } as Agent
}

function turnStopping(ctx: Context, owner: Agent, turn: number): Promise<unknown> {
  return agentEvents(ctx, owner).serial('agent/turn-stopping', { turn, signal: SIGNAL })
}

/** Append one turn holding a request, a model message, and one tool result. */
function appendWorkTurn(session: Session, turn: number, options: { error?: boolean; text?: string } = {}): void {
  const text = options.text ?? 'result '.repeat(400)
  session.append('turn/start', { turn })
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: `request ${turn}` }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  const callId = brandString<ToolCallId>(`call-${turn}`)
  session.append('assistant/message', {
    stream: [],
    turn,
    step: 1,
    message: createMessage({
      role: 'assistant',
      content: [
        { type: 'text', text: `calling read for ${turn}` },
        { type: 'tool-call', id: callId, name: 'read', arguments: '{}' },
      ],
      source: { kind: 'model', provider: 'test', model: 'test' },
    }),
  }, { surfaceOp: 'append' })
  session.append('tool/call', { turn, step: 1, callId, name: 'read', arguments: '{}' })
  session.append('tool/result', {
    turn,
    step: 1,
    message: createToolResultMessage({
      callId,
      content: [{ type: 'text', text }],
      isError: options.error === true,
    }),
  }, { surfaceOp: 'append' })
  session.append('turn/end', { turn, reason: { kind: 'completed' } })
}

/**
 * `closed` turns of work, then one open turn. The open turn is never a
 * whole-turn candidate, so the fixture always ends with a `turn/start`.
 */
function workSession(closed = 2, options: { errorTurn?: number } = {}): Session {
  const session = createDetachedSession(brandString<SessionId>(`turn-unload-${closed}`))
  for (let turn = 1; turn <= closed; turn += 1) {
    appendWorkTurn(session, turn, options.errorTurn === turn ? { error: true } : {})
  }
  session.append('turn/start', { turn: closed + 1 })
  return session
}

/** Surface nodes replaced by a whole-turn pointer, with their text. */
function turnPointers(session: Session): string[] {
  const texts: string[] = []
  for (const seq of session.surface.nodes) {
    const event = session.eventAt(seq)
    if (event?.type !== 'user/message') continue
    if (event.data.source.kind !== 'unload-turn') continue
    texts.push(event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join(''))
  }
  return texts
}

/** Surface nodes holding a tool-result pointer. */
function resultPointers(session: Session): string[] {
  const texts: string[] = []
  for (const seq of session.surface.nodes) {
    const event = session.eventAt(seq)
    if (event?.type !== 'tool/result') continue
    const content = event.data.message.content
    if (content.length === 1 && content[0]?.type === 'text' && content[0].text.startsWith(UNLOAD_POINTER_PREFIX)) {
      texts.push(content[0].text)
    }
  }
  return texts
}

/** Every `compaction/prune` event in the log. */
function prunes(session: Session) {
  return session.snapshotEvents().filter(event => event.type === 'compaction/prune')
}

/** Seqs of the surface nodes of one closed turn, read before any replacement. */
function turnSeqs(session: Session, turn: number): number[] {
  const seqs: number[] = []
  let current: number | undefined
  for (const event of session.snapshotEvents()) {
    if (event.type === 'turn/start') current = event.data.turn
    if (current !== turn) continue
    if (event.type === 'user/message' || event.type === 'assistant/message' || event.type === 'tool/result') {
      seqs.push(event.seq)
    }
  }
  return seqs
}

describe('whole-turn unloading', () => {
  it('replaces a closed turn that decided nothing with one pointer and keeps the log', async () => {
    const ctx = await harness({ unload: { minPendingTokens: 0 } }, { registered: true, turns: [], unknownTurnRows: 0 })
    const session = workSession(2)
    const turn1 = turnSeqs(session, 1)
    const before = session.deriveMessages()

    await turnStopping(ctx, agent(session), 3)

    const pointers = turnPointers(session)
    expect(pointers).toHaveLength(2)
    expect(pointers[0]?.startsWith(`${UNLOAD_TURN_PREFIX} turn 1, 3 node(s), `)).toBe(true)
    expect(pointers[0]).toContain(`seq=${String(turn1[0])}-${String(turn1[2])}`)
    // One pointer replaces three nodes: the surface shrinks by two per turn.
    expect(session.deriveMessages().length).toBe(before.length - 4)
    // The replaced content is still in the log, recoverable by seq.
    for (const seq of turn1) {
      const event = session.eventAt(seq as never)
      expect(event).toBeDefined()
      expect(['user/message', 'assistant/message', 'tool/result']).toContain(event?.type)
    }
    const written = prunes(session)
    expect(written).toHaveLength(2)
    expect(written[0]?.data.shadowedRange).toEqual({ start: turn1[0], end: turn1[2] })
    expect(written[0]?.data.shadowedSeqs).toEqual(turn1)
    // No tool-result pointer is written for content the turn pointer covers.
    expect(resultPointers(session)).toEqual([])
  })

  it('leaves a turn that recorded a decision alone and unloads its results instead', async () => {
    const ctx = await harness({ unload: { minPendingTokens: 0 } }, { registered: true, turns: [1], unknownTurnRows: 0 })
    const session = workSession(2)
    const turn1 = turnSeqs(session, 1)

    await turnStopping(ctx, agent(session), 3)

    // Turn 1 decided something: its nodes survive, its probe result does not.
    for (const seq of turn1) {
      const event = session.eventAt(seq as never)
      expect(event?.type).not.toBe('compaction/prune')
    }
    expect(turnPointers(session)).toHaveLength(1)
    expect(turnPointers(session)[0]).toContain('turn 2,')
    expect(resultPointers(session)).toHaveLength(1)
  })

  it('never unloads a turn while a row could belong to it without naming it', async () => {
    const ctx = await harness({ unload: { minPendingTokens: 0 } }, { registered: true, turns: [], unknownTurnRows: 1 })
    const session = workSession(2)
    const before = session.deriveMessages()

    await turnStopping(ctx, agent(session), 3)

    expect(turnPointers(session)).toEqual([])
    // The conservative answer costs the feature, not the existing behavior: the
    // two results are still replaced one for one.
    expect(resultPointers(session)).toHaveLength(2)
    expect(session.deriveMessages().length).toBe(before.length)
  })

  it('asks the ledger with the Session creation instant, so an older row does not doubt a newer Session', async () => {
    const legacyAt = '2026-11-01T00:00:00.000Z'
    const queries: DecisionQuery[] = []
    const ctx = await harness({ unload: { minPendingTokens: 0 } }, (query) => {
      queries.push(query)
      const created = query.createdAt ?? 0
      // The real seam's rule: a row written before the Session existed cannot
      // belong to it, so only a Session created before that row is in doubt.
      return { registered: true, turns: [], unknownTurnRows: created >= Date.parse(legacyAt) ? 0 : 1 }
    })
    const session = workSession(1)

    await turnStopping(ctx, agent(session), 2)

    expect(queries).toHaveLength(1)
    expect(queries[0]?.sessionId).toBe(String(session.id))
    expect(queries[0]?.createdAt).toBe(session.header.createdAt)
    // The detached session is created now, after the legacy row, so the tier runs.
    expect(turnPointers(session)).toHaveLength(1)
  })

  it('never unloads a turn of a Session outside every workspace', async () => {
    const ctx = await harness({ unload: { minPendingTokens: 0 } }, { registered: false, turns: [], unknownTurnRows: 0 })
    const session = workSession(2)
    await turnStopping(ctx, agent(session), 3)
    expect(turnPointers(session)).toEqual([])
    expect(resultPointers(session)).toHaveLength(2)
  })

  it('never unloads a turn when the ledger cannot be read', async () => {
    const ctx = await harness({ unload: { minPendingTokens: 0 } }, 'throws')
    const session = workSession(2)
    await turnStopping(ctx, agent(session), 3)
    expect(turnPointers(session)).toEqual([])
    expect(resultPointers(session)).toHaveLength(2)
  })

  it('keeps the current turn and every turn from it on', async () => {
    const ctx = await harness({ unload: { minPendingTokens: 0 } }, { registered: true, turns: [], unknownTurnRows: 0 })
    const session = workSession(2)
    const openTurnSeq = session.seq
    // Turn 1 is the turn stopping; turn 2 is still open and must stay whole.
    await turnStopping(ctx, agent(session), 1)

    expect(turnPointers(session)).toHaveLength(1)
    expect(turnPointers(session)[0]).toContain('turn 1,')
    expect(session.surface.nodes.length).toBeLessThan(openTurnSeq)
  })

  it('writes nothing below the pending threshold', async () => {
    const ctx = await harness({ unload: { minPendingTokens: 1_000_000 } }, { registered: true, turns: [], unknownTurnRows: 0 })
    const session = workSession(2)
    const seq = session.seq
    const messages = JSON.stringify(session.deriveMessages())

    await turnStopping(ctx, agent(session), 3)

    expect(session.seq).toBe(seq)
    expect(prunes(session)).toEqual([])
    expect(turnPointers(session)).toEqual([])
    expect(JSON.stringify(session.deriveMessages())).toBe(messages)
  })

  it('keeps a turn that holds a failure', async () => {
    const ctx = await harness({ unload: { minPendingTokens: 0 } }, { registered: true, turns: [], unknownTurnRows: 0 })
    const session = workSession(2, { errorTurn: 1 })
    await turnStopping(ctx, agent(session), 3)
    expect(turnPointers(session).map(text => text.slice(0, 24))).toEqual([expect.stringContaining('turn 2,')])
  })

  it('does not replace an unloaded turn twice', async () => {
    const ctx = await harness({ unload: { minPendingTokens: 0 } }, { registered: true, turns: [], unknownTurnRows: 0 })
    const session = workSession(2)
    await turnStopping(ctx, agent(session), 3)
    const afterFirst = session.seq
    const pointers = turnPointers(session)

    await turnStopping(ctx, agent(session), 3)

    expect(turnPointers(session)).toEqual(pointers)
    // Nothing was written: both turns are now single pointer nodes and the
    // results they held are gone, so the pass has no candidate at all.
    expect(session.seq).toBe(afterFirst)
    expect(prunes(session)).toHaveLength(2)
  })

  it('leaves a turn with a single node alone', async () => {
    const ctx = await harness({ unload: { minPendingTokens: 0 } }, { registered: true, turns: [], unknownTurnRows: 0 })
    const session = createDetachedSession(brandString<SessionId>('turn-single'))
    session.append('turn/start', { turn: 1 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'a request with no work' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    session.append('turn/start', { turn: 2 })

    await turnStopping(ctx, agent(session), 3)

    expect(turnPointers(session)).toEqual([])
    expect(prunes(session)).toEqual([])
  })

  it('keeps whole-turn unloading off when feature.compactionWholeTurnUnload is disabled, while tool results still unload', async () => {
    const queries: DecisionQuery[] = []
    const ctx = await harness(
      { unload: { minPendingTokens: 0 } },
      (query) => {
        queries.push(query)
        return { registered: true, turns: [], unknownTurnRows: 0 }
      },
      { compactionUnload: true, compactionWholeTurnUnload: false },
    )
    const session = workSession(2)

    await turnStopping(ctx, agent(session), 3)

    expect(queries).toEqual([])
    expect(turnPointers(session)).toEqual([])
    expect(resultPointers(session)).toHaveLength(2)
  })

  it('keeps whole-turn unloading off when feature.workspaceDecisionSeam is disabled, while tool results still unload', async () => {
    const queries: DecisionQuery[] = []
    const ctx = await harness(
      { unload: { minPendingTokens: 0 } },
      (query) => {
        queries.push(query)
        return { registered: true, turns: [], unknownTurnRows: 0 }
      },
      { compactionUnload: true, compactionWholeTurnUnload: false, workspaceDecisionSeam: false },
    )
    const session = workSession(2)

    await turnStopping(ctx, agent(session), 3)

    expect(queries).toEqual([])
    expect(turnPointers(session)).toEqual([])
    expect(resultPointers(session)).toHaveLength(2)
  })

  it('keeps whole-turn unloading off when the workspaceDecisions service is absent', async () => {
    const ctx = await harness({ unload: { minPendingTokens: 0 } })
    const session = workSession(2)

    await turnStopping(ctx, agent(session), 3)

    expect(turnPointers(session)).toEqual([])
    expect(resultPointers(session)).toHaveLength(2)
  })

  it('reads the feature switches on every pass so a settings replay changes the next unload', async () => {
    let featureFiber: Fiber | undefined
    const ctx = await harness(
      { unload: { minPendingTokens: 0 } },
      { registered: true, turns: [], unknownTurnRows: 0 },
      { compactionUnload: true },
      (fiber) => { featureFiber = fiber },
    )
    const offSession = workSession(1)

    await featureFiber!.dispose()
    const offFiber = await ctx.plugin(FeatureService, {
      compactionUnload: true,
      compactionWholeTurnUnload: false,
      workspaceDecisionSeam: true,
    })
    await turnStopping(ctx, agent(offSession), 2)
    expect(turnPointers(offSession)).toEqual([])
    expect(resultPointers(offSession)).toHaveLength(1)

    const onSession = workSession(1)
    await offFiber.dispose()
    await ctx.plugin(FeatureService, { compactionUnload: true, workspaceDecisionSeam: true })
    await turnStopping(ctx, agent(onSession), 2)
    expect(turnPointers(onSession)).toHaveLength(1)
  })
})
