/**
 * The delegation records its dispatch decision through the workspace seam.
 *
 * The row itself belongs to the workspace ledger, so this spec asserts the
 * hand-off: the seam receives the parent Session as the dispatcher, the started
 * child as the target, and the label as the request. An assembly without the
 * seam still starts the child, which is what keeps this package independent of
 * the workspace toolset.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { WORKSPACE_DECISIONS_SERVICE } from '@deepseek-ai/dsh-feature/constant'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import FeatureService from '@deepseek-ai/dsh-feature'
import { describe, expect, it, onTestFinished } from 'vitest'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import SubagentRuntime from '../src/index.ts'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { TestSessionQuery } from './test-session-query.ts'
import { startTestActivation } from './local-activation.ts'
import { mountWorkingDirectoryFixture } from './working-directory-fixture.ts'

/** One recorded seam call. */
interface RecordedDispatch {
  readonly request: string
  readonly targetSessionId: string
  readonly dispatcherSessionId: string
}

/**
 * Mount the runtime with a recording decision seam.
 * @param withSeam - whether the workspace decision seam is published.
 * @returns the context, the parent session, and the recorded calls.
 */
async function fixture(withSeam: boolean, featureEnabled = true) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-subagent-decision-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(FeatureService, {
    workspaceDecisionSeam: featureEnabled,
    compactionWholeTurnUnload: featureEnabled,
  })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions') })
  await ctx.plugin(TestSessionQuery)
  await mountWorkingDirectoryFixture(ctx)
  await ctx.plugin(SubagentRuntime)
  await ctx.plugin(Spawn, { providerName: 'spawn' })
  ctx.llm.registerAdapter(['mock'], new MockAdapter([
    textResponse('parent turn'),
    textResponse('child turn'),
    textResponse('second child turn'),
  ]))
  const recorded: RecordedDispatch[] = []
  if (withSeam) {
    ctx.provide(WORKSPACE_DECISIONS_SERVICE as never, {
      recordDispatch: async (input: { request: string; targetSessionId: string; dispatcher: Session }) => {
        recorded.push({
          request: input.request,
          targetSessionId: input.targetSessionId,
          dispatcherSessionId: String(input.dispatcher.id),
        })
        return { decisionId: `decision-${input.targetSessionId}`, workspaceId: 'ws-test' }
      },
    } as never)
  }
  const { agent: parent } = await ctx.agents.create({
    sessionId: brandString<SessionId>('decision-parent'),
    meta: { cwd: root },
    agentOptions: { provider: 'mock', model: 'mock' },
  })
  return { ctx, parent, recorded }
}

describe('subagent dispatch decisions', () => {
  it('records the started child as the target of the parent turn', async () => {
    const { ctx, parent, recorded } = await fixture(true)
    const run = await startTestActivation(ctx, 'spawn', {
      parent,
      label: 'summarize the migration',
      prompt: [{ type: 'text', text: 'read the document and summarize it' }],
    })
    await run.dispose()

    expect(recorded).toEqual([{
      request: 'summarize the migration',
      targetSessionId: String(run.childId),
      dispatcherSessionId: String(parent.session.id),
    }])
  })

  it('starts the child when feature.workspaceDecisionSeam is disabled', async () => {
    const { ctx, parent, recorded } = await fixture(true, false)
    const run = await startTestActivation(ctx, 'spawn', {
      parent,
      label: 'no ledger without the feature',
      prompt: [{ type: 'text', text: 'work without a ledger' }],
    })
    expect(recorded).toEqual([])
    expect(ctx.get('agents')?.get(run.childId)).toBeDefined()
    await run.dispose()
  })

  it('starts the child when no workspace seam is mounted', async () => {
    const { ctx, parent, recorded } = await fixture(false)
    const run = await startTestActivation(ctx, 'spawn', {
      parent,
      label: 'no ledger here',
      prompt: [{ type: 'text', text: 'work without a ledger' }],
    })
    expect(recorded).toEqual([])
    expect(ctx.get('agents')?.get(run.childId)).toBeDefined()
    await run.dispose()
  })
})
