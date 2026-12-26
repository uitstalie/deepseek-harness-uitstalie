/**
 * The loop's request builder never sends an assistant tool call without its
 * answer: an aborted turn's live-step recovery already pairs the durable log,
 * and a surface replace or projection that deletes a result is repaired
 * request-locally with a synthetic error result — plus a log-only
 * `agent/tool-pair-repair` event so the repair is auditable. Results the pass
 * withholds from the request are named by `agent/tool-pair-drop`, so the
 * request the model saw stays reconstructable from the log.
 * @module dsh-agent-loop/tests/tool-pairing-loop
 */
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import { createToolResultMessage, createUserMessage, type RequestMessage } from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import FeatureService from '@deepseek-ai/dsh-feature'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-registry-native'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { MockAdapter, textResponse, toolCallResponse } from './mock-adapter.ts'

async function harness(adapter: MockAdapter, feature: { toolPairRepair?: boolean } = {}) {
  const ctx = new Context()
  await ctx.plugin(FeatureService, { toolPairRepair: feature.toolPairRepair ?? true })
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.llm.registerAdapter(['mock'], adapter)
  return ctx
}

function send(agent: Agent, text: string) {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
}

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') { dispose(); resolve() }
    })
  })
}

/** Every tool-call id in one request's assistant history, with the tool-role ids that answer them. */
function pairings(messages: readonly { role: string; content?: readonly { type: string; id?: string }[]; toolCallId?: string }[]) {
  const calls: string[] = []
  const answers: string[] = []
  for (const message of messages) {
    if (message.role === 'assistant') {
      for (const block of message.content ?? []) if (block.type === 'tool-call') calls.push(String(block.id))
    } else if (message.role === 'tool') {
      answers.push(String(message.toolCallId))
    }
  }
  return { calls, answers }
}

/** Every drop the loop recorded durably, in log order, with the reason it logged. */
function loggedDrops(agent: Agent): { callId: string; reason: string }[] {
  return agent.session.snapshotEvents().flatMap(event => event.type === 'agent/tool-pair-drop'
    ? event.data.dropped.map(drop => ({ callId: String(drop.callId), reason: drop.reason }))
    : [])
}

/** How many tool results one message list carries per tool-call id. */
function resultCounts(messages: readonly RequestMessage[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const message of messages) {
    if (message.role !== 'tool') continue
    const callId = String(message.toolCallId)
    counts.set(callId, (counts.get(callId) ?? 0) + 1)
  }
  return counts
}

/**
 * Results the derived history holds that the request does not carry, one entry per withheld
 * result. A request with no unlogged difference withholds exactly what `agent/tool-pair-drop`
 * names.
 * @param agent - the agent whose derived history and durable log are read.
 * @param requestMessages - the messages the model request carries.
 * @returns the withheld results' call ids, with one entry per withheld result.
 */
function withheldResults(agent: Agent, requestMessages: readonly RequestMessage[]): string[] {
  const derived = resultCounts(agent.session.deriveMessages())
  const sent = resultCounts(requestMessages)
  const withheld: string[] = []
  for (const [callId, count] of derived) {
    const carried = sent.get(callId) ?? 0
    for (let at = carried; at < count; at++) withheld.push(callId)
  }
  return withheld
}

describe('request tool-call pairing at the loop boundary', () => {
  it('an aborted turn reaches the next request fully paired (log recovery, no request repair)', async () => {
    const adapter = new MockAdapter([
      toolCallResponse('hung', 'never-answers', {}),
      textResponse('second turn'),
    ])
    const ctx = await harness(adapter)
    try {
      ctx.tools.register(defineContentToolFixture({
        name: 'never-answers',
        description: 'must not run after cancellation',
        parameters: {},
        execute: () => new Promise(() => {}), // never settles: the cancel closes the turn
      }))
      const agent = (await ctx.agents.create({ sessionId: SessionId('pair-after-abort'), agentOptions: { provider: 'mock', model: 'mock' } })).agent
      // Cancel once the model's tool call is committed, before the tool settles.
      const dispose = ctx.on('session/event', (session, event) => {
        if (session === agent.session && event.type === 'assistant/message') {
          agent.cancel({ kind: 'user' })
        }
      })

      send(agent, 'run the tool')
      await waitForIdle(ctx, agent)
      dispose()

      // The log itself was balanced: the cancelled call received its interrupted-cause result.
      const events = agent.session.snapshotEvents()
      const result = events.find(e => e.type === 'tool/result')
      expect(result?.type === 'tool/result' ? result.data.message.toolCallId : undefined).toBe('hung')

      send(agent, 'continue')
      await waitForIdle(ctx, agent)
      const request = adapter.requests[1]!
      const { calls, answers } = pairings(request.messages)
      expect(calls).toEqual(answers)
      expect(agent.session.snapshotEvents().some(e => e.type === 'agent/tool-pair-repair')).toBe(false)
      expect(adapter.requests[1]!.messages.length).toBeGreaterThan(0)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('a notice appended inside a tool handler travels after the real result, which stays single', async () => {
    // A tool handler may append a notice, so it lands between the assistant call and the call's own
    // tool result. The request must
    // still carry exactly one answer for that call: a synthesized duplicate made the DeepSeek
    // serializer reject every later request with "tool result has no matching call".
    const adapter = new MockAdapter([
      toolCallResponse('noticed', 'notice-fixture', {}),
      textResponse('second request'),
    ])
    const ctx = await harness(adapter)
    try {
      ctx.tools.register(defineContentToolFixture({
        name: 'notice-fixture',
        description: 'appends a user notice before its own result is committed',
        parameters: {},
        execute: async (_args, exec) => {
          exec.agent?.session.append('user/message', createUserMessage({
            content: [{ type: 'text', text: 'Memory updated: - [decision] noticed' }],
            source: { kind: 'user' },
          }), { surfaceOp: 'append' })
          return [{ type: 'text', text: 'recorded' }]
        },
      }))
      const agent = (await ctx.agents.create({ sessionId: SessionId('pair-after-notice'), agentOptions: { provider: 'mock', model: 'mock' } })).agent

      send(agent, 'call the tool')
      await agent.whenIdle()
      send(agent, 'continue')
      await agent.whenIdle()

      const request = adapter.requests[1]!
      const answers = request.messages.filter(message => message.role === 'tool'
        && String((message as { toolCallId?: string }).toolCallId) === 'noticed')
      // The relocated real result, not a synthetic duplicate of it.
      expect(answers).toHaveLength(1)
      expect((answers[0] as { isError?: boolean }).isError).not.toBe(true)
      const { calls } = pairings(request.messages)
      expect(calls).toEqual(['noticed'])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('a surface replace that removes a result is repaired in the request, and the repair is logged', async () => {
    const adapter = new MockAdapter([
      toolCallResponse('victim', 'echo-fixture', { text: 'x' }),
      textResponse('second request'),
    ])
    const ctx = await harness(adapter)
    try {
      ctx.tools.register(defineContentToolFixture({
        name: 'echo-fixture',
        description: 'a tool that echoes its input',
        parameters: { text: { type: 'string', description: 'the text to echo' } },
        execute: async args => [{ type: 'text', text: args.text ?? '' }],
      }))
      const agent = (await ctx.agents.create({ sessionId: SessionId('pair-after-replace'), agentOptions: { provider: 'mock', model: 'mock' } })).agent

      send(agent, 'call the tool')
      await agent.whenIdle()

      // A compaction-style replace shadows the tool/result while the assistant call stays live —
      // exactly the c25e7107 shape (prune shadowed one result of a batch).
      const resultEvent = agent.session.snapshotEvents().find(e => e.type === 'tool/result')!
      agent.session.append('user/message',
        createUserMessage({ content: [{ type: 'text', text: '(result shadowed)' }], source: { kind: 'user' } }),
        { surfaceOp: { op: 'replace', startSeq: resultEvent.seq, endSeq: resultEvent.seq }, sourceEventSeqs: [resultEvent.seq] })
      const derived = agent.session.deriveMessages()
      expect(derived.some(m => m.role === 'tool'
        && String((m as { toolCallId?: string }).toolCallId) === 'victim')).toBe(false)

      send(agent, 'continue')
      await agent.whenIdle()

      // The turn the follow-up opens repairs its FIRST request — the one that still carries the
      // shadowed call unanswered (the first turn's later step already contained the real result).
      const request = adapter.requests[2]!
      const { calls, answers } = pairings(request.messages)
      expect(calls).toContain('victim')
      expect(answers).toContain('victim')
      // The synthetic error answer is the only result the request carries for the shadowed call.
      const results = request.messages.filter(m => m.role === 'tool'
        && String((m as { toolCallId?: string }).toolCallId) === 'victim')
      expect(results).toHaveLength(1)
      expect((results[0] as { isError?: boolean }).isError).toBe(true)
      expect(JSON.stringify(results[0])).toContain('no result was recorded')
      // The repair is a durable, log-only fact.
      const repair = agent.session.snapshotEvents().find(e => e.type === 'agent/tool-pair-repair')
      expect(repair?.type).toBe('agent/tool-pair-repair')
      // The derived history keeps the truthful gap — only the request was repaired.
      expect(agent.session.deriveMessages()
        .some(m => m.role === 'tool' && String((m as { toolCallId?: string }).toolCallId) === 'victim')).toBe(false)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('a replace that shadows only the assistant call drops the orphan result and logs its reason', async () => {
    const adapter = new MockAdapter([
      toolCallResponse('orphaned', 'echo-fixture', { text: 'x' }),
      textResponse('second request'),
    ])
    const ctx = await harness(adapter)
    try {
      ctx.tools.register(defineContentToolFixture({
        name: 'echo-fixture',
        description: 'a tool that echoes its input',
        parameters: { text: { type: 'string', description: 'the text to echo' } },
        execute: async args => [{ type: 'text', text: args.text ?? '' }],
      }))
      const agent = (await ctx.agents.create({ sessionId: SessionId('pair-after-assistant-replace'), agentOptions: { provider: 'mock', model: 'mock' } })).agent

      send(agent, 'call the tool')
      await agent.whenIdle()

      // A replace shadows only the assistant message: its result survives and becomes an orphan.
      const assistantEvent = agent.session.snapshotEvents().find(e => e.type === 'assistant/message')!
      agent.session.append('user/message',
        createUserMessage({ content: [{ type: 'text', text: '(call shadowed)' }], source: { kind: 'user' } }),
        { surfaceOp: { op: 'replace', startSeq: assistantEvent.seq, endSeq: assistantEvent.seq }, sourceEventSeqs: [assistantEvent.seq] })

      send(agent, 'continue')
      await agent.whenIdle()

      // The request omits the result that answers no call; the log still holds it.
      const request = adapter.requests.at(-1)!
      const { answers } = pairings(request.messages)
      expect(answers).not.toContain('orphaned')
      expect(agent.session.snapshotEvents().some(event => event.type === 'tool/result'
        && event.data.message.toolCallId === 'orphaned')).toBe(true)
      // No call was repaired: the only change was dropping the orphan result.
      expect(agent.session.snapshotEvents().some(event => event.type === 'agent/tool-pair-repair')).toBe(false)
      // The withheld result is a durable fact, so the request is reconstructable from the log.
      const drop = agent.session.snapshotEvents().find(event => event.type === 'agent/tool-pair-drop')
      expect(drop?.type).toBe('agent/tool-pair-drop')
      expect(loggedDrops(agent)).toEqual([{ callId: 'orphaned', reason: 'orphan' }])
      expect(withheldResults(agent, request.messages)).toEqual(['orphaned'])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('withholds a duplicate tool result and names it in a durable drop event', async () => {
    const adapter = new MockAdapter([
      toolCallResponse('twice', 'echo-fixture', { text: 'x' }),
      textResponse('second request'),
    ])
    const ctx = await harness(adapter)
    try {
      ctx.tools.register(defineContentToolFixture({
        name: 'echo-fixture',
        description: 'a tool that echoes its input',
        parameters: { text: { type: 'string', description: 'the text to echo' } },
        execute: async args => [{ type: 'text', text: args.text ?? '' }],
      }))
      const agent = (await ctx.agents.create({ sessionId: SessionId('pair-after-duplicate-result'), agentOptions: { provider: 'mock', model: 'mock' } })).agent

      send(agent, 'call the tool')
      await agent.whenIdle()

      // A second result for an already-answered call: a recovery or re-append cannot be sent,
      // because a strict provider rejects the duplicate as a result with no pending call.
      const original = agent.session.snapshotEvents().find(e => e.type === 'tool/result')!
      const call = agent.session.snapshotEvents().find(e => e.type === 'tool/call')!
      agent.session.append('tool/result', {
        turn: original.data.turn,
        step: original.data.step,
        message: createToolResultMessage({
          callId: original.data.message.toolCallId,
          content: [{ type: 'text', text: 'second answer' }],
          isError: false,
        }),
      }, { surfaceOp: 'append', sourceEventSeqs: [call.seq] })

      send(agent, 'continue')
      await agent.whenIdle()

      // The call is answered once on the wire; the second answer is named by the durable event.
      const request = adapter.requests.at(-1)!
      const answers = request.messages.filter(message => message.role === 'tool'
        && String((message as { toolCallId?: string }).toolCallId) === 'twice')
      expect(answers).toHaveLength(1)
      const drop = agent.session.snapshotEvents().find(event => event.type === 'agent/tool-pair-drop')
      expect(drop?.type).toBe('agent/tool-pair-drop')
      expect(loggedDrops(agent)).toEqual([{ callId: 'twice', reason: 'duplicate' }])
      // The only model-invisible result is the one the log names: no unlogged difference.
      expect(withheldResults(agent, request.messages)).toEqual(['twice'])
      // The withheld result stays in the durable log; only the request omits it.
      expect(agent.session.snapshotEvents().filter(event => event.type === 'tool/result'
        && event.data.message.toolCallId === 'twice')).toHaveLength(2)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('a compaction-style range replace that drops a result is repaired the same way', async () => {
    const adapter = new MockAdapter([
      toolCallResponse('summarized-call', 'echo-fixture', { text: 'x' }),
      textResponse('second request'),
    ])
    const ctx = await harness(adapter)
    try {
      ctx.tools.register(defineContentToolFixture({
        name: 'echo-fixture',
        description: 'a tool that echoes its input',
        parameters: { text: { type: 'string', description: 'the text to echo' } },
        execute: async args => [{ type: 'text', text: args.text ?? '' }],
      }))
      const agent = (await ctx.agents.create({ sessionId: SessionId('pair-after-compaction'), agentOptions: { provider: 'mock', model: 'mock' } })).agent

      send(agent, 'call the tool')
      await agent.whenIdle()

      // A compaction summary shadows the call AND its result together, so a real compaction
      // boundary never orphans a call; the request simply stops carrying the pair.
      const events = agent.session.snapshotEvents()
      const assistant = events.find(e => e.type === 'assistant/message')!
      const result = events.find(e => e.type === 'tool/result')!
      agent.session.append('user/message',
        createUserMessage({ content: [{ type: 'text', text: '(summary of earlier work)' }], source: { kind: 'compact-checkpoint', compactionId: 'test' as never } }),
        { surfaceOp: { op: 'replace', startSeq: assistant.seq, endSeq: result.seq }, sourceEventSeqs: [assistant.seq, result.seq] })
      send(agent, 'continue')
      await agent.whenIdle()
      const request = adapter.requests.at(-1)!
      const { calls, answers } = pairings(request.messages)
      expect(calls).not.toContain('summarized-call')
      expect(answers).not.toContain('summarized-call')
      expect(agent.session.snapshotEvents().some(e => e.type === 'agent/tool-pair-repair')).toBe(false)
    } finally {
      await ctx.fiber.dispose()
    }
  })
  it('skips the request repair and its durable events when the feature switch is off', async () => {
    const adapter = new MockAdapter([
      toolCallResponse('victim', 'notice-feature-fixture', {}),
      textResponse('second request'),
    ])
    const ctx = await harness(adapter, { toolPairRepair: false })
    try {
      ctx.tools.register(defineContentToolFixture({
        name: 'notice-feature-fixture',
        description: 'returns one result',
        parameters: {},
        execute: async () => [{ type: 'text', text: 'recorded' }],
      }))
      const agent = (await ctx.agents.create({ sessionId: SessionId('pair-feature-off'), agentOptions: { provider: 'mock', model: 'mock' } })).agent
      send(agent, 'call the tool')
      await agent.whenIdle()
      const resultEvent = agent.session.snapshotEvents().find(e => e.type === 'tool/result')!
      agent.session.append('user/message',
        createUserMessage({ content: [{ type: 'text', text: '(result shadowed)' }], source: { kind: 'user' } }),
        { surfaceOp: { op: 'replace', startSeq: resultEvent.seq, endSeq: resultEvent.seq }, sourceEventSeqs: [resultEvent.seq] })
      send(agent, 'continue')
      await agent.whenIdle()
      const request = adapter.requests[2]!
      const { calls, answers } = pairings(request.messages)
      expect(calls).toContain('victim')
      expect(answers).not.toContain('victim')
      const events = agent.session.snapshotEvents()
      expect(events.some(e => e.type === 'agent/tool-pair-repair')).toBe(false)
      expect(events.some(e => e.type === 'agent/tool-pair-drop')).toBe(false)
    } finally {
      await ctx.fiber.dispose()
    }
  })

})
