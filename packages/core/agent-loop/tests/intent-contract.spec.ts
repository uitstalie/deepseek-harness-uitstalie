/**
 * Intent-contract replay: the two ambiguous messages recorded in
 * `session-f6005018` plus the ordering the contract must enforce — a side
 * effect is refused before the human answer, a malformed question is refused,
 * and the confirmed request then proceeds.
 */
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import * as toolAskUser from '@deepseek-ai/dsh-tool-ask-user'
import * as intentContractPlugin from '../src/intent-contract-plugin.ts'
import {
  confirmFromAnswer,
  confirmFromCorrection,
  compileDraft,
  currentIntentSpec,
  intentReminderText,
  isIntentCorrection,
  requiresIntentCompile,
  validateIntentQuestion,
  SIDE_EFFECT_TOOL_NAMES,
} from '../src/intent-contract.ts'
import { MockAdapter, textResponse, toolCallResponse } from './mock-adapter.ts'

/** One mounted loop with the contract enabled and a stub `write` tool. */
async function mount(script: readonly StreamChunk[][]): Promise<{ ctx: Context; agent: Agent }> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(UserQuestionService)
  await ctx.plugin(toolAskUser)
  await ctx.plugin(AgentLoop, { agents: [], conflictReminder: false })
  await ctx.plugin(intentContractPlugin, { intentContract: true })
  ctx.tools.register(defineTool({
    lease: 'write',
    name: 'write',
    environment: 'independent',
    description: 'Write a file.',
    parameters: {
      path: { type: 'string', required: true },
      content: { type: 'string', required: true },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { ok: { type: 'boolean', required: true } } },
      render: () => [{ type: 'text', text: 'written' }],
    },
    execute: async () => ({ ok: true }),
  }))
  // Answer the recommended (first) option of every question.
  ctx.on('user-questions/request', async request => ({
    answers: request.questions.map(question => ({
      id: question.id,
      selected: [question.options?.[0]?.label ?? 'ok'],
    })),
  }))
  ctx.llm.registerAdapter(['mock'], new MockAdapter([...script]))
  const agent = await ctx.agentLoop.create(brandString<SessionId>('intent-replay'), { provider: 'mock', model: 'mock' })
  return { ctx, agent }
}

/** Queue one human message. */
function send(agent: Agent, text: string): void {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
}

/** Wait until the agent settles after a waking send. */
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

/** Committed events of one agent. */
function events(agent: Agent): readonly SessionEvent[] {
  return agent.session.snapshotEvents()
}

/** Committed spec snapshots in commit order. */
function specStatuses(agent: Agent): string[] {
  return events(agent).flatMap(event => event.type === 'intent/spec' ? [event.data.status] : [])
}

/** Rendered text of one tool result, selected by call id. */
function resultText(agent: Agent, callId: string): string | undefined {
  for (const event of events(agent)) {
    if (event.type !== 'tool/result' || event.data.message.toolCallId !== callId) continue
    return event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
  }
  return undefined
}

/** Whether the committed runtime-context snapshots carry the open-intent reminder. */
function reminderCommitted(agent: Agent): boolean {
  return events(agent).some(event => event.type === 'user/message'
    && event.data.source.kind === 'runtime-context'
    && event.data.content.some(block => block.type === 'text' && block.text.includes('Intent not confirmed')))
}

describe('intent contract rules', () => {
  it('compiles a short bare topic and leaves an explicit target alone', () => {
    expect(requiresIntentCompile('打包知识库与mcp脚本')).toBe(true)
    expect(requiresIntentCompile('打包 jira 脚本 + README')).toBe(true)
    expect(requiresIntentCompile('把 packages/core/agent/src/types.ts 第 3 行改成 X')).toBe(false)
    expect(requiresIntentCompile('把 prompts 文件第 3 行改成 Y')).toBe(false)
    expect(requiresIntentCompile('hi')).toBe(false)
    expect(requiresIntentCompile('键盘深睡眠后为什么收不到推送？')).toBe(false)
    // The recorded session-f6005018 request is 39 characters; the deliverable
    // noun (readme) with no target or format keeps it a topic.
    expect(requiresIntentCompile('打包你的jira访问脚本和知识库mcp访问脚本，附上一个readme和使用建议')).toBe(true)
    expect(requiresIntentCompile('整理一份这个仓库的发布说明文档，包含最近两次版本的变化')).toBe(true)
    expect(requiresIntentCompile('把 packages/core/agent/src/types.ts 第 3 行改成 X')).toBe(false)
    expect(requiresIntentCompile('帮我梳理一下整个仓库里所有插件的加载顺序、依赖关系和启动路径，并给出改造建议')).toBe(false)
  })

  it('compiles a draft with the human-only dimensions still open', () => {
    const spec = compileDraft('打包知识库与mcp脚本', 1)
    expect(spec.status).toBe('draft')
    expect(spec.deliverable.kind).toBe('package')
    expect(spec.missing).toEqual(['deliverable target', 'output format'])
    expect(intentReminderText(spec)).toContain('Intent not confirmed')
    expect(intentReminderText(undefined)).toBe('')
    expect(intentReminderText({ ...spec, status: 'confirmed' })).toBe('')
  })

  it('validates one question with two concrete options', () => {
    expect(validateIntentQuestion({
      questions: [{
        id: 'q', question: 'README 的边界？',
        options: [{ label: '只写现状（推荐）' }, { label: '含变更历史' }],
      }],
    })).toEqual({ text: 'README 的边界？', options: ['只写现状（推荐）', '含变更历史'] })
    expect(validateIntentQuestion({ questions: [] })).toBeUndefined()
    expect(validateIntentQuestion({
      questions: [{ id: 'q', question: 'Q', options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }] }],
    })).toBeUndefined()
    expect(validateIntentQuestion({
      questions: [{ id: 'q', question: 'Q', options: [{ label: 'A' }], multi_select: true }],
    })).toBeUndefined()
  })

  it('turns the recommended answer into a constraint and reads corrections', () => {
    const draft = compileDraft('打包 jira 脚本 + README', 1)
    const questioning = {
      ...draft,
      status: 'questioning' as const,
      question: { text: 'README 的边界？', options: ['只写现状（推荐）', '含变更历史'] as const, recommended: 0 as const },
    }
    const confirmed = confirmFromAnswer(questioning, { selected: ['只写现状（推荐）'] })
    expect(confirmed.status).toBe('confirmed')
    expect(confirmed.constraints).toContain('只写现状（推荐）')
    expect(confirmed.resolution).toBe('只写现状（推荐）')
    expect(confirmFromCorrection(draft, '就写现状').constraints).toContain('就写现状')
    expect(isIntentCorrection('就写现状')).toBe(true)
    expect(isIntentCorrection('把提示词段落再精简一下')).toBe(false)
    expect(SIDE_EFFECT_TOOL_NAMES.has('write')).toBe(true)
    expect(SIDE_EFFECT_TOOL_NAMES.has('read')).toBe(false)
  })
})

describe('intent contract replay', () => {
  it('refuses a write before the answer to "打包知识库与mcp脚本", then proceeds', async () => {
    const { ctx, agent } = await mount([
      toolCallResponse('w1', 'write', { path: 'a.txt', content: 'x' }),
      toolCallResponse('bad-ask', 'ask_user_question', {
        questions: [{ id: 'q1', question: '交付物？', options: [{ label: '只要这一个' }] }],
      }),
      toolCallResponse('good-ask', 'ask_user_question', {
        questions: [{
          id: 'q1',
          question: '这两件事的交付物与目标是什么？',
          options: [{ label: '按消息字面产物（推荐）' }, { label: '先给方案再执行' }],
        }],
      }),
      toolCallResponse('w2', 'write', { path: 'a.txt', content: 'x' }),
      textResponse('完成'),
    ])
    try {
      send(agent, '打包知识库与mcp脚本')
      await waitForIdle(ctx, agent)

      expect(specStatuses(agent)).toEqual(['draft', 'questioning', 'confirmed'])
      expect(resultText(agent, 'w1')).toContain('Intent not confirmed')
      expect(resultText(agent, 'bad-ask')).toContain('Intent question refused')
      expect(resultText(agent, 'good-ask')).toContain('按消息字面产物')
      expect(resultText(agent, 'w2')).toBe('written')
      expect(reminderCommitted(agent)).toBe(true)
      expect(currentIntentSpec(agent.session)?.constraints).toContain('按消息字面产物（推荐）')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('asks the README boundary for "打包 jira 脚本 + README" and defaults to the status quo', async () => {
    const { ctx, agent } = await mount([
      toolCallResponse('ask', 'ask_user_question', {
        questions: [{
          id: 'readme',
          question: 'README 的边界？',
          options: [{ label: '只写现状（推荐）' }, { label: '含变更历史' }],
        }],
      }),
      toolCallResponse('w1', 'write', { path: 'README.md', content: 'x' }),
      textResponse('完成'),
    ])
    try {
      send(agent, '打包 jira 脚本 + README')
      await waitForIdle(ctx, agent)

      expect(specStatuses(agent)).toEqual(['draft', 'questioning', 'confirmed'])
      const confirmed = currentIntentSpec(agent.session)
      expect(confirmed?.status).toBe('confirmed')
      expect(confirmed?.resolution).toBe('只写现状（推荐）')
      expect(resultText(agent, 'w1')).toBe('written')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('does not compile an explicit request', async () => {
    const { ctx, agent } = await mount([
      toolCallResponse('w1', 'write', { path: 'types.ts', content: 'x' }),
      textResponse('完成'),
    ])
    try {
      send(agent, '把 packages/core/agent/src/types.ts 第 3 行改成 X')
      await waitForIdle(ctx, agent)

      expect(specStatuses(agent)).toEqual([])
      expect(resultText(agent, 'w1')).toBe('written')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('compiles the 39-character session-f6005018 request and asks before writing', async () => {
    const { ctx, agent } = await mount([
      toolCallResponse('ask', 'ask_user_question', {
        questions: [{
          id: 'readme',
          question: 'README 的边界？',
          options: [{ label: '只写现状（推荐）' }, { label: '含变更历史' }],
        }],
      }),
      toolCallResponse('w1', 'write', { path: 'README.md', content: 'x' }),
      textResponse('完成'),
    ])
    try {
      send(agent, '打包你的jira访问脚本和知识库mcp访问脚本，附上一个readme和使用建议')
      await waitForIdle(ctx, agent)

      expect(specStatuses(agent)).toEqual(['draft', 'questioning', 'confirmed'])
      expect(currentIntentSpec(agent.session)?.resolution).toBe('只写现状（推荐）')
      expect(resultText(agent, 'w1')).toBe('written')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('confirms a pending topic from a short correction with no further question', async () => {
    const { ctx, agent } = await mount([
      textResponse('请确认要产出什么。'),
      toolCallResponse('w1', 'write', { path: 'a.txt', content: 'x' }),
      textResponse('完成'),
    ])
    try {
      send(agent, '打包知识库与mcp脚本')
      await waitForIdle(ctx, agent)
      send(agent, '就写现状')
      await waitForIdle(ctx, agent)

      expect(specStatuses(agent)).toEqual(['draft', 'confirmed'])
      expect(currentIntentSpec(agent.session)?.constraints).toContain('就写现状')
      expect(resultText(agent, 'w1')).toBe('written')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
