/**
 * Explicit cancellation scope: cancelling an Agent stops the subagent work it
 * owns (nested descendants, pending starts, background jobs through their own
 * seam), while an ordinary turn end leaves that work running.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage, type LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import * as SubagentSpawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import type { SubagentRun } from '../src/types.ts'
import { liveConfig } from '../../../settings/settings/tests/live-config.ts'
import SubagentRuntime from '../src/index.ts'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { mountWorkingDirectoryFixture } from './working-directory-fixture.ts'

const subagentConfigs = new WeakMap<Context, Awaited<ReturnType<typeof liveConfig>>>()
const roots: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  const errors: unknown[] = []
  for (const ctx of contexts.splice(0)) {
    try { await ctx.fiber.dispose() } catch (error) { errors.push(error) }
  }
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch (error) { errors.push(error) }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, 'cancellation fixture cleanup failed')
})

/** Boot the loop, persistence, and one local subagent provider. */
async function setup(adapter: LlmAdapter) {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  const root = mkdtempSync(join(tmpdir(), 'dsh-subagent-cancellation-'))
  roots.push(root)
  await ctx.plugin(JsonlSessionPersistence, { root })
  await ctx.plugin(AgentLoop, { agents: [] })
  await mountWorkingDirectoryFixture(ctx)
  if (ctx.get('sessionProjections') === undefined) await ctx.plugin(SessionProjectionRegistry)
  subagentConfigs.set(ctx, await liveConfig(ctx, SubagentRuntime, {}))
  await ctx.plugin(SubagentSpawn, { providerName: 'spawn' })
  ctx.llm.registerAdapter(['mock'], adapter)
  const parent = (await ctx.agents.create({ sessionId: brandString<SessionId>('parent'), agentOptions: { provider: 'mock', model: 'mock' } })).agent
  return { ctx, parent }
}

const testSignal = new AbortController().signal

function startSpec(parent: Agent) {
  return {
    provider: 'spawn',
    label: 'child task',
    prompt: [{ type: 'text' as const, text: 'child task' }],
    parent,
    signal: testSignal,
  }
}

function prompt(text: string) {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

/** The last durable turn ending of one Agent's Session. */
function lastTurnReason(agent: Agent): string | undefined {
  const ends = agent.session.snapshotEvents().filter(event => event.type === 'turn/end')
  return ends.at(-1)?.data.reason.kind
}

describe('explicit cancellation scope', () => {
  it('settles direct and nested subagents as aborted when the parent turn is cancelled', async () => {
    const adapter = new MockAdapter(['hang', 'hang', 'hang'])
    const { ctx, parent } = await setup(adapter)
    parent.followup(prompt('parent work'))
    await vi.waitFor(() => { expect(adapter.requests).toHaveLength(1) })

    const child = await ctx.subagents.startActivation({ ...startSpec(parent), delivery: 'caller' })
    await vi.waitFor(() => { expect(adapter.requests).toHaveLength(2) })
    const childAgent = ctx.agents.get(child.childId)!
    const grandchild = await ctx.subagents.startActivation({ ...startSpec(childAgent), delivery: 'caller' })
    await vi.waitFor(() => { expect(adapter.requests).toHaveLength(3) })

    parent.cancel({ kind: 'user' })

    await expect(child.result).resolves.toMatchObject({ stopReason: 'aborted' })
    await expect(grandchild.result).resolves.toMatchObject({ stopReason: 'aborted' })
    await vi.waitFor(() => {
      expect(ctx.agents.get(child.childId)).toBeUndefined()
      expect(ctx.agents.get(grandchild.childId)).toBeUndefined()
    })
    await parent.whenIdle()
    expect(lastTurnReason(parent)).toBe('aborted')
  })

  it('refuses a subagent start that was admitted when its parent is cancelled', async () => {
    const { ctx, parent } = await setup(new MockAdapter([]))
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const unregister = ctx.subagents.registerProvider({
      name: 'slow',
      inheritsParentContext: false,
      capabilities: { agentOptions: false, agentPreset: false, depthLimit: false },
      start: ({ signal }) => new Promise<SubagentRun>((resolve, reject) => {
        entered.resolve(undefined)
        signal.addEventListener('abort', () => {
          const reason: unknown = signal.reason
          reject(reason instanceof Error ? reason : new Error('start cancelled with its parent'))
        }, { once: true })
        void release.promise.then(() => {
          resolve({
            id: brandString<SessionId>('slow-child'),
            result: Promise.resolve({ output: [], stopReason: 'aborted' }),
            dispose: async () => {},
          })
        })
      }),
    })
    try {
      const starting = ctx.subagents.startActivation({ ...startSpec(parent), provider: 'slow', delivery: 'parent' })
      await entered.promise
      parent.cancel({ kind: 'user' })
      await expect(starting).rejects.toMatchObject({ code: 'CANCELLED' })
      expect(ctx.agents.list().map(agent => agent.id)).toEqual([parent.id])
    } finally {
      release.resolve(undefined)
      unregister()
    }
  })

  it('leaves an already completed child completed when the parent is cancelled later', async () => {
    const { ctx, parent } = await setup(new MockAdapter([textResponse('child done')]))
    const child = await ctx.subagents.startActivation({ ...startSpec(parent), delivery: 'parent' })
    await expect(child.result).resolves.toMatchObject({ stopReason: 'completed' })
    await vi.waitFor(() => { expect(ctx.agents.get(child.childId)).toBeUndefined() })

    parent.cancel({ kind: 'user' })

    await expect(child.result).resolves.toMatchObject({ stopReason: 'completed' })
    expect(ctx.agents.list().map(agent => agent.id)).toEqual([parent.id])
  })

  it('keeps a running child alive after an ordinary parent turn ends', async () => {
    const adapter = new MockAdapter(['hang', textResponse('parent done')])
    const { ctx, parent } = await setup(adapter)
    const ends: string[] = []
    ctx.on('subagent/end', (info) => { ends.push(String(info.id)) })
    const child = await ctx.subagents.startActivation({ ...startSpec(parent), delivery: 'parent' })
    await vi.waitFor(() => { expect(adapter.requests).toHaveLength(1) })

    parent.followup(prompt('parent follow-up'))
    await parent.whenIdle()

    expect(lastTurnReason(parent)).toBe('completed')
    expect(ctx.agents.get(child.childId)?.status).toBe('running')
    expect(ends).toEqual([])

    await child.dispose()
    await expect(child.result).resolves.toMatchObject({ stopReason: 'aborted' })
  })

  it('awaits nested descendant teardown when one activation is disposed', async () => {
    const { ctx, parent } = await setup(new MockAdapter(['hang', 'hang']))
    const child = await ctx.subagents.startActivation({ ...startSpec(parent), delivery: 'parent' })
    await vi.waitFor(() => { expect(ctx.agents.get(child.childId)).toBeDefined() })
    const childAgent = ctx.agents.get(child.childId)!
    const grandchild = await ctx.subagents.startActivation({ ...startSpec(childAgent), delivery: 'parent' })
    await vi.waitFor(() => { expect(ctx.agents.get(grandchild.childId)).toBeDefined() })

    await child.dispose()

    expect(ctx.agents.get(child.childId)).toBeUndefined()
    expect(ctx.agents.get(grandchild.childId)).toBeUndefined()
    await expect(grandchild.result).resolves.toMatchObject({ stopReason: 'aborted' })
  })
})
