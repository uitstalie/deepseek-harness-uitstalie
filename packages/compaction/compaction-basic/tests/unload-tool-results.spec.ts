import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import FeatureService from '@deepseek-ai/dsh-feature'
import BasicCompactionEngine from '@deepseek-ai/dsh-compaction-basic'
import { resolveConfig } from '@deepseek-ai/dsh-compaction-basic/src/config.ts'
import { UNLOAD_POINTER_PREFIX, UNLOAD_SUMMARY_CHARS } from '@deepseek-ai/dsh-compaction-basic/src/unload.ts'
import type { BasicCompactionConfig } from '@deepseek-ai/dsh-compaction-basic'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, {
  createMessage,
  createToolResultMessage,
  createUserMessage,
} from '@deepseek-ai/dsh-llm'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { Session, type SessionEvent, type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { createDetachedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'

const SIGNAL = new AbortController().signal

async function harness(config: BasicCompactionConfig = {}, feature = true): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(FeatureService, { compactionUnload: feature, compactionWholeTurnUnload: feature })
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(TokenMeter)
  await ctx.plugin(BasicCompactionEngine, { auto: false, ...config })
  onTestFinished(() => ctx.fiber.dispose())
  return ctx
}

function agent(session: Session): Agent {
  return { session, options: {} } as Agent
}

function appendToolTurn(
  session: Session,
  turn: number,
  toolName = 'read',
  withTurnStart = true,
): void {
  if (withTurnStart) session.append('turn/start', { turn })
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: `request ${turn}` }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  session.append('step/start', { turn, step: 1 })
  const callId = brandString<ToolCallId>(`call-${turn}`)
  session.append('assistant/message', {
    stream: [],
    turn,
    step: 1,
    message: createMessage({
      role: 'assistant',
      content: [
        { type: 'text', text: `calling ${toolName}` },
        { type: 'tool-call', id: callId, name: toolName, arguments: '{}' },
      ],
      source: { kind: 'model', provider: 'test', model: 'test' },
    }),
  }, { surfaceOp: 'append' })
  session.append('tool/call', { turn, step: 1, callId, name: toolName, arguments: '{}' })
  session.append('tool/result', {
    turn,
    step: 1,
    message: createToolResultMessage({
      callId,
      content: [{ type: 'text', text: 'result '.repeat(400) }],
      isError: false,
    }),
  }, { surfaceOp: 'append' })
  session.append('step/end', { turn, step: 1 })
}

/**
 * `closedTurns` complete turns with one probe result each, then one open turn.
 * With `openResult` the open turn also carries a probe result that must stay.
 */
function toolSession(closedTurns = 2, openResult = false, openTool = 'read'): Session {
  const session = createDetachedSession(brandString<SessionId>(`unload-${closedTurns}-${openResult}`))
  for (let turn = 1; turn <= closedTurns; turn += 1) {
    appendToolTurn(session, turn)
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  session.append('turn/start', { turn: closedTurns + 1 })
  if (openResult) appendToolTurn(session, closedTurns + 1, openTool, false)
  return session
}

function turnStopping(ctx: Context, owner: Agent, turn: number): Promise<unknown> {
  return agentEvents(ctx, owner).serial('agent/turn-stopping', { turn, signal: SIGNAL })
}

function preStep(ctx: Context, owner: Agent, turn: number): Promise<unknown> {
  return agentEvents(ctx, owner).waterfall(
    'agent/pre-step',
    { modelSelection: { provider: 'test', model: 'test' }, messages: [], turn, step: 1, signal: SIGNAL },
    () => Promise.resolve({ kind: 'enter' as const, messages: [] }),
  )
}

/** One closed turn whose single tool result carries `content`, then an open turn. */
function resultSession(content: string, name = 'read'): Session {
  const session = createDetachedSession(brandString<SessionId>(`result-${content.length}`))
  session.append('turn/start', { turn: 1 })
  const callId = brandString<ToolCallId>('result-call')
  session.append('assistant/message', {
    stream: [],
    turn: 1,
    step: 1,
    message: createMessage({
      role: 'assistant',
      content: [{ type: 'tool-call', id: callId, name, arguments: '{}' }],
      source: { kind: 'model', provider: 'test', model: 'test' },
    }),
  }, { surfaceOp: 'append' })
  session.append('tool/call', { turn: 1, step: 1, callId, name, arguments: '{}' })
  session.append('tool/result', {
    turn: 1,
    step: 1,
    message: createToolResultMessage({ callId, content: [{ type: 'text', text: content }], isError: false }),
  }, { surfaceOp: 'append' })
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  session.append('turn/start', { turn: 2 })
  return session
}

function pruneEvents(session: Session): number {
  return session.snapshotEvents().filter(event => event.type === 'compaction/prune').length
}

function pointerTexts(session: Session): string[] {
  const texts: string[] = []
  for (const seq of session.surface.nodes) {
    const event = session.eventAt(seq)
    if (event?.type !== 'tool/result') continue
    const content = event.data.message.content
    if (content.length === 1 && content[0]?.type === 'text'
      && content[0].text.startsWith(UNLOAD_POINTER_PREFIX)) texts.push(content[0].text)
  }
  return texts
}

describe('closed-turn tool-result unloading', () => {
  it('unloads by default once the pending total reaches the threshold', async () => {
    const ctx = await harness()
    const session = resultSession('x'.repeat(60_000))
    await turnStopping(ctx, agent(session), 2)
    expect(pruneEvents(session)).toBe(1)
    expect(pointerTexts(session)).toHaveLength(1)
  })

  it('appends nothing when the master switch is explicitly false', async () => {
    const ctx = await harness({ unload: { toolResults: false } })
    const session = resultSession('x'.repeat(60_000))
    const messages = JSON.stringify(session.deriveMessages())
    const seq = session.seq
    await turnStopping(ctx, agent(session), 2)
    await preStep(ctx, agent(session), 2)
    expect(session.seq).toBe(seq)
    expect(pruneEvents(session)).toBe(0)
    expect(pointerTexts(session)).toHaveLength(0)
    expect(JSON.stringify(session.deriveMessages())).toBe(messages)
  })

  it('leaves closed-turn results untouched when the feature switch is off', async () => {
    const ctx = await harness({}, false)
    const session = resultSession('x'.repeat(60_000))
    const messages = JSON.stringify(session.deriveMessages())
    const seq = session.seq
    await turnStopping(ctx, agent(session), 2)
    await preStep(ctx, agent(session), 2)
    expect(session.seq).toBe(seq)
    expect(pruneEvents(session)).toBe(0)
    expect(pointerTexts(session)).toHaveLength(0)
    expect(JSON.stringify(session.deriveMessages())).toBe(messages)
  })

  it('replaces closed-turn probe results with the exact pointer', async () => {
    const ctx = await harness({ unload: { toolResults: true, minPendingTokens: 0 } })
    const session = toolSession(2)
    const callSeqs = session.snapshotEvents()
      .filter(event => event.type === 'tool/call')
      .map(event => event.seq)
    const resultSeqs = session.snapshotEvents()
      .filter(event => event.type === 'tool/result')
      .map(event => event.seq)
    await turnStopping(ctx, agent(session), 3)
    const pointers = pointerTexts(session)
    expect(pointers).toHaveLength(2)
    const content = 'result '.repeat(400)
    const summary = `${content.slice(0, UNLOAD_SUMMARY_CHARS)}…`
    const bytes = new TextEncoder().encode(JSON.stringify([{ type: 'text', text: content }])).length
    expect(pointers[0]).toBe(
      `${UNLOAD_POINTER_PREFIX} read "${summary}" session=${session.id} seq=${callSeqs[0]}-${resultSeqs[0]}; original length=${bytes} bytes]`,
    )
    expect(pointers[1]).toBe(
      `${UNLOAD_POINTER_PREFIX} read "${summary}" session=${session.id} seq=${callSeqs[1]}-${resultSeqs[1]}; original length=${bytes} bytes]`,
    )
    const prunes = session.snapshotEvents().filter(event => event.type === 'compaction/prune')
    expect(prunes).toHaveLength(2)
    expect(prunes[0]?.data).toMatchObject({
      shadowedRange: { start: resultSeqs[0], end: resultSeqs[0] },
      shadowedSeqs: [resultSeqs[0]],
    })
    expect(prunes[0]?.data.shadowedTokenCount).toBeGreaterThan(0)
  })

  it('unloads the turn that just ended when that turn stops', async () => {
    const ctx = await harness({ unload: { toolResults: true, minPendingTokens: 0 } })
    const session = toolSession(2, true)
    const callSeq = session.snapshotEvents().findLast(event => (
      event.type === 'tool/call' && event.data.turn === 3
    ))!.seq
    const resultSeq = session.snapshotEvents().findLast(
      (event): event is SessionEvent<'tool/result'> => event.type === 'tool/result' && event.data.turn === 3,
    )!.seq
    await turnStopping(ctx, agent(session), 3)
    const pointers = pointerTexts(session)
    expect(pointers).toHaveLength(3)
    expect(pointers.some(pointer => pointer.includes(`seq=${callSeq}-${resultSeq};`))).toBe(true)
  })

  it('keeps the open turn\'s results at a mid-turn dispatch boundary', async () => {
    const ctx = await harness({ unload: { toolResults: true, minPendingTokens: 0 } })
    const session = toolSession(2, true, 'workspace_sessions')
    await preStep(ctx, agent(session), 3)
    const pointers = pointerTexts(session)
    expect(pointers).toHaveLength(2)
    const openResult = session.snapshotEvents().findLast(
      (event): event is SessionEvent<'tool/result'> => event.type === 'tool/result' && event.data.turn === 3,
    )
    expect(openResult?.data.message.content).toEqual([{ type: 'text', text: 'result '.repeat(400) }])
  })

  it('summarizes the first line and clips it in the pointer', async () => {
    const ctx = await harness({ unload: { toolResults: true, minPendingTokens: 0 } })
    const session = createDetachedSession(brandString<SessionId>('summary'))
    session.append('turn/start', { turn: 1 })
    const callId = brandString<ToolCallId>('summary-call')
    const long = `${'x'.repeat(UNLOAD_SUMMARY_CHARS + 50)} tail\nsecond line`
    session.append('assistant/message', {
      stream: [],
      turn: 1,
      step: 1,
      message: createMessage({
        role: 'assistant',
        content: [{ type: 'tool-call', id: callId, name: 'bash', arguments: '{}' }],
        source: { kind: 'model', provider: 'test', model: 'test' },
      }),
    }, { surfaceOp: 'append' })
    session.append('tool/call', { turn: 1, step: 1, callId, name: 'bash', arguments: '{}' })
    session.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({
        callId,
        content: [{ type: 'text', text: long }],
        isError: false,
      }),
    }, { surfaceOp: 'append' })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    session.append('turn/start', { turn: 2 })
    await turnStopping(ctx, agent(session), 2)
    const pointers = pointerTexts(session)
    expect(pointers).toHaveLength(1)
    expect(pointers[0]).toContain(`bash "${'x'.repeat(UNLOAD_SUMMARY_CHARS)}…"`)
    expect(pointers[0]).not.toContain('second line')
  })

  it('skips wrapper lines, falls back for empty bodies, and clips the excerpt', async () => {
    const ctx = await harness({ unload: { toolResults: true, minPendingTokens: 0 } })
    const build = (content: string): Session => {
      const session = createDetachedSession(brandString<SessionId>(`wrapped-${content.length}`))
      session.append('turn/start', { turn: 1 })
      const callId = brandString<ToolCallId>('wrapped-call')
      session.append('assistant/message', {
        stream: [],
        turn: 1,
        step: 1,
        message: createMessage({
          role: 'assistant',
          content: [{ type: 'tool-call', id: callId, name: 'bash', arguments: '{}' }],
          source: { kind: 'model', provider: 'test', model: 'test' },
        }),
      }, { surfaceOp: 'append' })
      session.append('tool/call', { turn: 1, step: 1, callId, name: 'bash', arguments: '{}' })
      session.append('tool/result', {
        turn: 1,
        step: 1,
        message: createToolResultMessage({ callId, content: [{ type: 'text', text: content }], isError: false }),
      }, { surfaceOp: 'append' })
      session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      session.append('turn/start', { turn: 2 })
      return session
    }
    const wrapped = build('<path>/tmp/x</path>\n<type>file</type>\n<content>\nlorem ipsum dolor\nsecond line\n</content>')
    await turnStopping(ctx, agent(wrapped), 2)
    expect(pointerTexts(wrapped)[0]).toContain('bash "lorem ipsum dolor"')
    const empty = build('<path>/tmp/x</path>\n<content>\n</content>')
    await turnStopping(ctx, agent(empty), 2)
    expect(pointerTexts(empty)[0]).toMatch(/^\[unloaded tool result: bash "bash result \(\d+ bytes\)"/u)
    const long = build('y'.repeat(400))
    await turnStopping(ctx, agent(long), 2)
    expect(pointerTexts(long)[0]).toContain(`"${'y'.repeat(UNLOAD_SUMMARY_CHARS)}…"`)
  })

  it('admits one candidate larger than the batch budget and defers the rest', async () => {
    const ctx = await harness({ unload: { toolResults: true, minPendingTokens: 0, maxBatchTokens: 1 } })
    const session = toolSession(2)
    await turnStopping(ctx, agent(session), 3)
    expect(pointerTexts(session)).toHaveLength(1)
    await turnStopping(ctx, agent(session), 3)
    expect(pointerTexts(session)).toHaveLength(2)
  })

  it('splits batches at the token budget and finishes them on the next trigger', async () => {
    const ctx = await harness()
    const budgetSession = toolSession(2)
    const resultEvent = budgetSession.snapshotEvents().find(event => event.type === 'tool/result')!
    const message = budgetSession.deriveEventMessage(resultEvent)!
    const firstTokens = ctx.tokenMeter.estimateMessage(message)

    const session = toolSession(2)
    const sized = await harness({ unload: { toolResults: true, minPendingTokens: 0, maxBatchTokens: firstTokens + 1 } })
    await turnStopping(sized, agent(session), 3)
    expect(pointerTexts(session)).toHaveLength(1)
    await turnStopping(sized, agent(session), 3)
    expect(pointerTexts(session)).toHaveLength(2)
  })

  it('unloads at the dispatch boundary that follows a dispatch tool call', async () => {
    const ctx = await harness({ unload: { toolResults: true, minPendingTokens: 0 } })
    const session = toolSession(2, true, 'workspace_sessions')
    await preStep(ctx, agent(session), 3)
    // Closed turns unload; the open turn's dispatch result stays.
    expect(pointerTexts(session)).toHaveLength(2)
  })

  it('leaves the surface alone at a step that did not dispatch', async () => {
    const ctx = await harness({ unload: { toolResults: true, minPendingTokens: 0 } })
    const session = toolSession(2, true)
    await preStep(ctx, agent(session), 3)
    expect(pruneEvents(session)).toBe(0)
    expect(pointerTexts(session)).toHaveLength(0)
  })

  it('runs no pass below the pending threshold and runs at or above it', async () => {
    const probe = await harness()
    const sample = toolSession(2)
    const total = sample.snapshotEvents()
      .filter(event => event.type === 'tool/result')
      .reduce((sum, event) => sum + probe.tokenMeter.estimateMessage(sample.deriveEventMessage(event)!), 0)
    expect(total).toBeGreaterThan(0)

    const run = async (minPendingTokens: number): Promise<number> => {
      const ctx = await harness({ unload: { toolResults: true, minPendingTokens } })
      const session = toolSession(2)
      await turnStopping(ctx, agent(session), 3)
      return pointerTexts(session).length
    }
    expect(await run(total + 1)).toBe(0)
    expect(await run(total)).toBe(2)
    expect(await run(total - 1)).toBe(2)
    expect(await run(0)).toBe(2)
  })

  it('rejects unknown and invalid unload configuration', () => {
    expect(() => resolveConfig({ unload: { toolResults: true, minPendingTokens: -1 } }))
      .toThrow('minPendingTokens (-1) must be a non-negative integer')
    expect(() => resolveConfig({ unload: { toolResults: true, stale: true } as never }))
      .toThrow('unknown key "stale"')
    expect(() => resolveConfig({ unload: { maxBatchTokens: 0 } }))
      .toThrow('maxBatchTokens (0) must be a positive integer')
    expect(() => resolveConfig({ unload: { toolResults: true, probeTools: [''] } }))
      .toThrow('probeTools[0] must be a non-empty string')
    expect(() => resolveConfig({ unload: { wholeTurns: true } as never }))
      .toThrow('BasicCompactionConfig.unload: unknown key "wholeTurns"')
    expect(resolveConfig().unload).toMatchObject({ toolResults: true, maxBatchTokens: 20_000, minPendingTokens: 10_000 })
  })

  it('rejects the removed unload.wholeTurns key at plugin load', async () => {
    const ctx = new Context()
    await ctx.plugin(FeatureService, {})
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SessionStore)
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(TokenMeter)
    onTestFinished(() => ctx.fiber.dispose())
    await expect(ctx.plugin(BasicCompactionEngine, { auto: false, unload: { wholeTurns: true } } as never))
      .rejects.toThrow('BasicCompactionConfig.unload: unknown key "wholeTurns"')
  })
})
