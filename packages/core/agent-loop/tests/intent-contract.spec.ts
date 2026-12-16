/**
 * Intent contract: the read-only classifier, the learned heuristic store, and
 * the guarantee that no other tool changes behavior.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as intentContractPlugin from '../src/intent-contract-plugin.ts'
import { INTENT_CONTRACT_SECTION_NAME } from '../src/intent-contract-plugin.ts'
import {
  checkIntent,
  intentHeuristicsPath,
  loadIntentHeuristics,
  runIntentHeuristicAction,
} from '../src/intent-heuristics.ts'

const signal = new AbortController().signal

let project: string

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-intent-heuristics-'))
  vi.stubEnv('DSH_HOME', join(project, 'home'))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(project, { recursive: true, force: true })
})

/** Read one source file of this package. */
function source(name: string): Promise<string> {
  return readFile(new URL(`../src/${name}`, import.meta.url), 'utf8')
}

/** One learned entry, as the agent would add it. */
function learnedAnswer() {
  return {
    action: 'add' as const,
    match: '你读过',
    verdict: 'answer' as const,
    ask: '要我先读一遍再回答吗？',
    reason: 'The session asked whether prior reading happened; the materials answered it, so no question was warranted.',
  }
}

describe('intent_check', () => {
  test('classifies an empty store', () => {
    expect(checkIntent('打包知识库与mcp脚本', [])).toEqual({
      verdict: 'clarify',
      missing: ['deliverable', 'target'],
      matched: [],
    })
    expect(checkIntent('把 README 格式改一下', [])).toEqual({ verdict: 'act', missing: [], matched: [] })
    expect(checkIntent('你好', [])).toEqual({ verdict: 'answer', missing: [], matched: [] })
  })

  test('uses the newest matching verdict and returns to the fallback when disabled', async () => {
    const added = await runIntentHeuristicAction(learnedAnswer(), intentHeuristicsPath(), signal)
    const id = added.heuristics[0]?.id
    expect(id).toBeDefined()
    if (id === undefined) throw new Error('add returned no entry')
    expect(checkIntent('你读过skills嘛', await loadIntentHeuristics())).toEqual({
      verdict: 'answer',
      missing: [],
      matched: [id],
    })

    await runIntentHeuristicAction({ action: 'disable', id }, intentHeuristicsPath(), signal)
    expect(checkIntent('你读过skills嘛', await loadIntentHeuristics()).verdict).toBe('clarify')
    await runIntentHeuristicAction({ action: 'enable', id }, intentHeuristicsPath(), signal)
    expect(checkIntent('你读过skills嘛', await loadIntentHeuristics()).verdict).toBe('answer')
  })

  test('matches the most recently added entry first', async () => {
    await runIntentHeuristicAction({ ...learnedAnswer(), id: 'first' }, intentHeuristicsPath(), signal)
    await runIntentHeuristicAction({
      action: 'add',
      id: 'second',
      match: 'skills',
      verdict: 'act',
      ask: 'Which skills?',
      reason: 'Later observation.',
    }, intentHeuristicsPath(), signal)
    const result = checkIntent('你读过skills嘛', await loadIntentHeuristics())
    expect(result.verdict).toBe('act')
    expect(result.matched).toEqual(['second', 'first'])
  })

  test('reports the pre-ask work and question of a clarifying entry', async () => {
    const added = await runIntentHeuristicAction({
      action: 'add',
      match: '打包',
      verdict: 'clarify',
      before: ['read the workspace listing'],
      ask: 'What should be packed?',
      reason: 'A bare packing topic names no deliverable.',
    }, intentHeuristicsPath(), signal)
    const id = added.heuristics[0]?.id
    expect(id).toBeDefined()
    expect(checkIntent('打包知识库与mcp脚本', await loadIntentHeuristics())).toEqual({
      verdict: 'clarify',
      missing: ['read the workspace listing', 'What should be packed?'],
      matched: [id],
    })
  })
})

describe('intent_heuristic', () => {
  test('adds, lists, and reloads one entry from the user-level document', async () => {
    const added = await runIntentHeuristicAction(learnedAnswer(), intentHeuristicsPath(), signal)
    const entry = added.heuristics[0]
    expect(added.action).toBe('add')
    expect(added.path).toBe(intentHeuristicsPath())
    expect(entry?.id).toMatch(/^h-/u)
    expect(entry).toMatchObject({
      match: { kind: 'contains', pattern: '你读过' },
      verdict: 'answer',
      before: [],
      ask: '要我先读一遍再回答吗？',
      avoid: '',
      examples: [],
      source: 'agent',
      hits: 0,
      disabled: false,
    })

    const listed = await runIntentHeuristicAction({ action: 'list' }, intentHeuristicsPath(), signal)
    expect(listed.heuristics).toHaveLength(1)
    expect(listed.heuristics[0]?.id).toBe(added.heuristics[0]?.id)

    // No in-memory state survives between calls, so this load is what another
    // process reads from the same user-level document.
    const reloaded = await loadIntentHeuristics(intentHeuristicsPath())
    expect(reloaded).toHaveLength(1)
    expect(reloaded[0]?.match.pattern).toBe('你读过')
    await expect(readFile(intentHeuristicsPath(), 'utf8')).resolves.toContain('"version": 1')
  })

  test('rejects a duplicate id and an unknown id without rewriting the document', async () => {
    await runIntentHeuristicAction({ ...learnedAnswer(), id: 'dup' }, intentHeuristicsPath(), signal)
    await expect(runIntentHeuristicAction({ ...learnedAnswer(), id: 'dup' }, intentHeuristicsPath(), signal))
      .rejects.toThrow('already exists')
    await expect(runIntentHeuristicAction({ action: 'disable', id: 'missing' }, intentHeuristicsPath(), signal))
      .rejects.toThrow('no heuristic has id')
    expect(await loadIntentHeuristics()).toHaveLength(1)
  })
})

describe('intent contract row', () => {
  test('registers the two tools and the static pre-ask section', async () => {
    const ctx = new Context()
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: '' })
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    // A tool the row must leave untouched, registered before the row mounts.
    const write = defineTool({
      lease: 'write',
      name: 'write',
      description: 'Write a file.',
      parameters: { path: { type: 'string', required: true } },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { ok: { type: 'boolean', required: true } },
        },
        render: () => [{ type: 'text', text: 'written' }],
      },
      async execute() {
        return { ok: true }
      },
    })
    try {
      ctx.tools.register(write)
      await ctx.plugin(intentContractPlugin, { intentContract: true })

      expect(ctx.tools.get('intent_check')?.lease).toBe('read')
      expect(ctx.tools.get('intent_heuristic')?.lease).toBe('exempt')
      expect(ctx.tools.get('write')).toBe(write)

      const assembly = await ctx.systemPrompt.assemble({})
      const section = assembly.sections.find(entry => entry.name === INTENT_CONTRACT_SECTION_NAME)
      expect(section?.text).toContain('intent_check')
      expect(section?.text).toContain('intent_heuristic')
      expect(section?.text).toContain('Apply the harness signal discipline')
      expect(section?.text).toContain('60 seconds')
      expect(section?.text).toContain('two to four checkable standards')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  test('intercepts no other tool and writes no Session event', async () => {
    for (const file of ['intent-contract-plugin.ts', 'intent-tools.ts', 'intent-heuristics.ts']) {
      const text = await source(file)
      expect(text).not.toContain("'tools/pre-execute'")
      expect(text).not.toContain("'tools/result'")
      expect(text).not.toContain("'agent/pre-step'")
      expect(text).not.toContain("'ask_user_question'")
      expect(text).not.toContain("'intent/spec'")
    }
  })
})
