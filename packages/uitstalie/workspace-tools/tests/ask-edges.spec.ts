/**
 * `ask_user_question_plus` routing edges: which turns count as person-started,
 * the refusal when the host mounts no question service, and the field mapping
 * into the host request and back out of its answers.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { callTool, createRoot, mountWorkspaceTools, registerWorkspace, textOf, valueOf } from './harness.ts'
import type { WorkspaceToolsHarness } from './harness.ts'

let project: string
let home: string
let mounted: WorkspaceToolsHarness

/** One request the fake host question service received. */
interface AskedRequest {
  readonly questions: readonly Record<string, unknown>[]
  readonly agent?: unknown
  readonly signal: unknown
}

let asked: AskedRequest[]

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-ask-edges-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-ask-edges-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  mounted = await mountWorkspaceTools(new Context(), home)
  await registerWorkspace(mounted.registry, project, 'ask-edges')
  asked = []
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Append one user message whose text the dispatcher lookup inspects. */
function appendUser(agent: Awaited<ReturnType<typeof createRoot>>, content: Parameters<typeof createUserMessage>[0]['content']): void {
  agent.session.append('user/message', createUserMessage({ content, source: { kind: 'user' } }), { surfaceOp: 'append' })
}

test('a turn with no user message is treated as person-started, and an absent service refuses', async () => {
  const agent = await createRoot(mounted, 'ask-no-message', project)

  const result = await callTool(mounted.ctx, agent, 'ask_user_question_plus', {
    questions: [{ id: 'q1', question: 'Proceed?' }],
  })

  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('mounts no user-questions service')
})

test('a user message that is not a workspace header is person-started', async () => {
  const agent = await createRoot(mounted, 'ask-plain-text', project)
  appendUser(agent, [{ type: 'text', text: 'just do it' }])

  const result = await callTool(mounted.ctx, agent, 'ask_user_question_plus', {
    questions: [{ id: 'q1', question: 'Proceed?' }],
  })

  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('mounts no user-questions service')
  expect(textOf(result)).not.toContain('do not ask the user directly')
})

test('a user message with no text block is person-started', async () => {
  const agent = await createRoot(mounted, 'ask-no-text', project)
  appendUser(agent, [])

  const result = await callTool(mounted.ctx, agent, 'ask_user_question_plus', {
    questions: [{ id: 'q1', question: 'Proceed?' }],
  })

  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('mounts no user-questions service')
})

test('the host request carries only the fields the caller named and the answers map back', async () => {
  mounted.ctx.provide('userQuestions' as never, {
    ask: async (request: AskedRequest) => {
      asked.push(request)
      return {
        answers: [
          { id: 'q1', selected: ['yes'], custom: 'because the tests pass' },
          { id: 'q2', selected: ['no'] },
        ],
      }
    },
  } as never)
  const agent = await createRoot(mounted, 'ask-mapping', project)

  const result = await callTool(mounted.ctx, agent, 'ask_user_question_plus', {
    questions: [
      { id: 'q1', question: 'Proceed?', header: 'Confirm', options: [{ label: 'yes' }], multi_select: true },
      { id: 'q2', question: 'Recheck?' },
    ],
  })

  expect(result.isError, textOf(result)).toBe(false)
  expect(asked).toHaveLength(1)
  expect(asked[0]?.questions).toEqual([
    { id: 'q1', question: 'Proceed?', header: 'Confirm', options: [{ label: 'yes' }], multiSelect: true },
    { id: 'q2', question: 'Recheck?' },
  ])
  expect(asked[0]?.agent).toBe(agent)
  expect(asked[0]?.signal).toBeInstanceOf(AbortSignal)
  expect(valueOf(result)).toEqual({
    answers: [
      { id: 'q1', selected: ['yes'], custom: 'because the tests pass' },
      { id: 'q2', selected: ['no'] },
    ],
  })
})
