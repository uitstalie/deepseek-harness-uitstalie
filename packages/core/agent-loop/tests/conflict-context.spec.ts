/**
 * Conflict-escalation tests: the similarity measure, the fixed text, and the
 * runtime-context snapshot the loop commits after a repeated correction.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, { createAssistantMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import { type Session, type SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { MemorySessionDataService, createLiveSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ConflictEscalation, jaccard, escalationText } from '../src/conflict-context.ts'
import { MockAdapter, textResponse } from './mock-adapter.ts'

/** One agent-loop context with a scripted adapter and optional conflict switch. */
async function harness(adapter: MockAdapter, options: { conflictReminder?: boolean } = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [], ...options })
  ctx.llm.registerAdapter(['mock'], adapter)
  return ctx
}

/** Wait for the agent's next transition to idle after a waking send. */
function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') {
        dispose()
        resolve()
      }
    })
  })
}

/** Queue one user message. */
function send(agent: Agent, text: string): void {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
}

/** Every committed runtime-context snapshot that carries the escalation text. */
function escalationSnapshots(agent: Agent): string[] {
  return agent.session.snapshotEvents().flatMap((event) => {
    if (event.type !== 'user/message' || event.data.source.kind !== 'runtime-context') return []
    return event.data.content.flatMap(block => block.type === 'text' ? [block.text] : [])
  }).filter(text => text.includes('Repeated correction'))
}

/** One committed snapshot's complete text, escalation or not. */
function snapshotTexts(agent: Agent): string[] {
  return agent.session.snapshotEvents().flatMap((event) => {
    if (event.type !== 'user/message' || event.data.source.kind !== 'runtime-context') return []
    return event.data.content.flatMap(block => block.type === 'text' ? [block.text] : [])
  })
}

const REQUEST = '把自动分析的模型退避顺序改成 GLM 主 qwen 备'
const CORRECTION = '不对，把自动分析的模型退避顺序改成 GLM 主 qwen 备'

describe('jaccard', () => {
  it('returns 1 for identical messages and 0 for disjoint ones', () => {
    expect(jaccard('模型顺序', '模型顺序')).toBe(1)
    expect(jaccard('模型顺序', '完全不同的话')).toBe(0)
  })

  it('treats two empty messages as identical and one empty as disjoint', () => {
    expect(jaccard('', '')).toBe(1)
    expect(jaccard('', '顺序')).toBe(0)
    expect(jaccard('a', 'b')).toBe(0)
    expect(jaccard('ab', 'ab')).toBe(1)
  })

  it('keeps a near-restatement above a differently worded request', () => {
    expect(jaccard(REQUEST, CORRECTION)).toBeGreaterThan(jaccard(REQUEST, '把界面主题换成深色，字体也大一点'))
  })
})

describe('escalationText', () => {
  it('names the correction count and appends the image note only for an attached image', () => {
    expect(escalationText(2, false)).toBe('Repeated correction: the user has rejected the same request 2 times and your last completion claim was not accepted. Do not restate it. State the exact object you verified, name the two objects your evidence could describe, and ask one bounded question so the user picks the object. Do not change files until the object is confirmed.')
    expect(escalationText(3, true)).toContain('An attached image is the user\'s observation of their screen')
  })
})

describe('conflict escalation in the loop', () => {
  it('commits the escalation snapshot after the second correction and then stays silent', async () => {
    const ctx = await harness(new MockAdapter([
      textResponse('已改好'), textResponse('已改好'), textResponse('已改好'), textResponse('已改好'),
    ]))
    const agent = (await ctx.agents.create({ sessionId: brandString<SessionId>('conflict-fires'), agentOptions: { provider: 'mock', model: 'mock' } })).agent

    send(agent, REQUEST)
    await waitForIdle(ctx, agent)
    send(agent, CORRECTION)
    await waitForIdle(ctx, agent)
    // One committed correction is not yet a repeated rejection.
    expect(escalationSnapshots(agent)).toHaveLength(0)

    send(agent, CORRECTION)
    await waitForIdle(ctx, agent)
    // The second correction is committed after this turn's assembly, so the
    // next round is the first snapshot that can see both corrections.
    expect(escalationSnapshots(agent)).toHaveLength(0)

    send(agent, CORRECTION)
    await waitForIdle(ctx, agent)
    expect(escalationSnapshots(agent)).toHaveLength(1)
    expect(escalationSnapshots(agent)[0]).toContain('rejected the same request 2 times')

    // The follow-up correction lands inside the three-turn silence window.
    send(agent, CORRECTION)
    await waitForIdle(ctx, agent)
    expect(escalationSnapshots(agent)).toHaveLength(1)
    await ctx.fiber.dispose()
  })

  it('does not escalate an ordinary turn', async () => {
    const ctx = await harness(new MockAdapter([textResponse('已改好'), textResponse('已改好')]))
    const agent = (await ctx.agents.create({ sessionId: brandString<SessionId>('conflict-normal'), agentOptions: { provider: 'mock', model: 'mock' } })).agent
    send(agent, '帮我看看模型顺序配置')
    await waitForIdle(ctx, agent)
    send(agent, '再看看模型顺序配置的读取位置')
    await waitForIdle(ctx, agent)
    expect(snapshotTexts(agent).join('\n')).not.toContain('Repeated correction')
    await ctx.fiber.dispose()
  })

  it('does not escalate without a completion claim', async () => {
    const ctx = await harness(new MockAdapter([
      textResponse('我先查一下'), textResponse('我继续查'), textResponse('我还在查'),
    ]))
    const agent = (await ctx.agents.create({ sessionId: brandString<SessionId>('conflict-no-claim'), agentOptions: { provider: 'mock', model: 'mock' } })).agent
    send(agent, REQUEST)
    await waitForIdle(ctx, agent)
    send(agent, CORRECTION)
    await waitForIdle(ctx, agent)
    send(agent, CORRECTION)
    await waitForIdle(ctx, agent)
    expect(escalationSnapshots(agent)).toHaveLength(0)
    await ctx.fiber.dispose()
  })

  it('disappears when conflictReminder is disabled', async () => {
    const ctx = await harness(new MockAdapter([
      textResponse('已改好'), textResponse('已改好'), textResponse('已改好'),
    ]), { conflictReminder: false })
    const agent = (await ctx.agents.create({ sessionId: brandString<SessionId>('conflict-off'), agentOptions: { provider: 'mock', model: 'mock' } })).agent
    send(agent, REQUEST)
    await waitForIdle(ctx, agent)
    send(agent, CORRECTION)
    await waitForIdle(ctx, agent)
    send(agent, CORRECTION)
    await waitForIdle(ctx, agent)
    expect(snapshotTexts(agent).join('\n')).not.toContain('Repeated correction')
    await ctx.fiber.dispose()
  })
})

/** One committed turn: the user request, the assistant reply, and the turn boundary. */
function appendTurn(session: Session, turn: number, request: string, reply: string): void {
  session.append('turn/start', { turn })
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: request }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  session.append('assistant/message', {
    turn,
    step: 1,
    message: createAssistantMessage({
      content: [{ type: 'text', text: reply }],
      source: { provider: 'mock', model: 'mock' },
    }),
    stream: [],
  }, { surfaceOp: 'append' })
  session.append('turn/end', { turn, reason: { kind: 'completed' } })
}

describe('ConflictEscalation reads the trailing window of committed events', () => {
  /** One live Session whose events the detector reads directly. */
  async function escalationSession(): Promise<Session> {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionStore)
    return createLiveSession(ctx, { id: brandString<SessionId>('conflict-window') })
  }

  it('fires on two corrections after a completion claim', async () => {
    const session = await escalationSession()
    appendTurn(session, 1, REQUEST, '已改好')
    appendTurn(session, 2, CORRECTION, '已改好')
    appendTurn(session, 3, CORRECTION, '已改好')
    expect(new ConflictEscalation().section(session.snapshotEvents()))
      .toContain('rejected the same request 2 times')
  })

  it('reaches the same verdict with unrelated and runtime-context events in front', async () => {
    const session = await escalationSession()
    for (let turn = 1; turn <= 20; turn += 1) {
      session.append('turn/start', { turn })
      session.append('user/message', createUserMessage({
        content: [{ type: 'text', text: 'Current runtime context: none.' }],
        source: { kind: 'runtime-context' },
      }), { surfaceOp: 'append' })
      session.append('assistant/message', {
        turn,
        step: 1,
        message: createAssistantMessage({
          content: [{ type: 'text', text: '已改好' }],
          source: { provider: 'mock', model: 'mock' },
        }),
        stream: [],
      }, { surfaceOp: 'append' })
      session.append('turn/end', { turn, reason: { kind: 'completed' } })
    }
    appendTurn(session, 21, REQUEST, '已改好')
    appendTurn(session, 22, CORRECTION, '已改好')
    appendTurn(session, 23, CORRECTION, '已改好')
    expect(new ConflictEscalation().section(session.snapshotEvents()))
      .toContain('rejected the same request 2 times')
  })

  it('stays silent below the window and without a repeated correction', async () => {
    const short = await escalationSession()
    appendTurn(short, 1, REQUEST, '已改好')
    appendTurn(short, 2, CORRECTION, '已改好')
    expect(new ConflictEscalation().section(short.snapshotEvents())).toBe('')

    const unrepeated = await escalationSession()
    appendTurn(unrepeated, 1, REQUEST, '已改好')
    appendTurn(unrepeated, 2, CORRECTION, '已改好')
    appendTurn(unrepeated, 3, '把界面主题换成深色，字体也大一点', '已改好')
    expect(new ConflictEscalation().section(unrepeated.snapshotEvents())).toBe('')
  })

  it('stays silent when no assistant message claims completion', async () => {
    const session = await escalationSession()
    appendTurn(session, 1, REQUEST, '我先查一下')
    appendTurn(session, 2, CORRECTION, '我继续查')
    appendTurn(session, 3, CORRECTION, '我还在查')
    expect(new ConflictEscalation().section(session.snapshotEvents())).toBe('')
  })

  it('stays silent when a new request follows the corrections', async () => {
    const session = await escalationSession()
    appendTurn(session, 1, REQUEST, '已改好')
    appendTurn(session, 2, CORRECTION, '已改好')
    appendTurn(session, 3, CORRECTION, '已改好')
    appendTurn(session, 4, '把界面主题换成深色，字体也大一点', '已改好')
    expect(new ConflictEscalation().section(session.snapshotEvents())).toBe('')
  })

  it('counts every correction the full window holds', async () => {
    const session = await escalationSession()
    appendTurn(session, 1, REQUEST, '已改好')
    appendTurn(session, 2, CORRECTION, '已改好')
    appendTurn(session, 3, CORRECTION, '已改好')
    appendTurn(session, 4, CORRECTION, '已改好')
    expect(new ConflictEscalation().section(session.snapshotEvents()))
      .toContain('rejected the same request 3 times')
  })
})
