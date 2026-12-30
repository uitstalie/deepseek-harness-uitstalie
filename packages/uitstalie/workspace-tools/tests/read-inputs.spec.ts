/**
 * `read_inputs`: the read-only intent advisor over workspace project records,
 * rules, and root guidance; it writes nothing and reports every ungrounded
 * term, risk indicator, missing record, and confirmation requirement.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import {
  renderProjectionDocument,
  TERMS_DOCUMENT_HEADER,
} from '@deepseek-ai/dsh-store-atom/src/api.ts'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  registerWorkspace,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { decisionLogPath, decisionSegmentPath, decisionSegmentsIndexPath } from '../src/store.ts'

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let agent: Agent

/** A long Chinese message with the known term `打印` and no other marker. */
const LONG_GROUNDED = `查看打印${'内容'.repeat(40)}`

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-read-inputs-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-read-inputs-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'read-inputs')
  agent = await createRoot(mounted, 'read-inputs-super', project, 'super')
  await workspace.attachSession(agent.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Write one project document under the fixture workspace. */
async function writeDoc(name: string, content: string): Promise<void> {
  await mkdir(join(project, '.dsh', 'projects'), { recursive: true })
  await writeFile(join(project, '.dsh', 'projects', `${name}.md`), content, 'utf8')
}

/** Write a terms document holding one term. */
async function writeTerms(term = '打印', target = '[ArchiveCleanup] 归档清理日志行'): Promise<void> {
  await writeDoc(
    'terms',
    `${TERMS_DOCUMENT_HEADER}\n# 工作区术语\n\n- ${term} → ${target}｜证据：journal 行｜确认：2026-12-10\n`,
  )
}

/** Write a valid generated projection document. */
async function writeProjection(name: 'decisions' | 'state' | 'outputs', body: string): Promise<void> {
  await writeDoc(name, renderProjectionDocument(name, body))
}

/** Call `read_inputs` with the given arguments. */
async function readInputs(args: Record<string, unknown>) {
  return await callTool(mounted.ctx, agent, 'read_inputs', args)
}

/** Write the four record documents so none is reported absent. */
async function writeAllRecords(): Promise<void> {
  await writeTerms()
  await writeProjection('decisions', '# 工作区决策\n\n- decision-1｜t｜judgment｜q → c｜否决：无｜证据：r\n')
  await writeProjection('state', '# 工作区状态\n\n## 开放案件\n- 无\n')
  await writeProjection('outputs', '# 工作区产出\n\n- 无\n')
}

/** Write one root guidance document. */
async function writeRootDoc(name: string, lines: string[]): Promise<void> {
  await writeFile(join(project, name), `${lines.join('\n')}\n`, 'utf8')
}

describe('visibility and read-only reporting', () => {
  it('registers only for the super role and reports absent records explicitly', async () => {
    const plain = await createRoot(mounted, 'read-inputs-agent', project, 'agent')
    expect(mounted.ctx.tools.schemas(plain).some(schema => schema.name === 'read_inputs')).toBe(false)
    expect(mounted.ctx.tools.schemas(agent).some(schema => schema.name === 'read_inputs')).toBe(true)

    const result = await readInputs({ user_text: '看看这个', planned_action: '查看 README.md' })
    expect(result.isError, textOf(result)).toBe(false)
    const value = valueOf(result) as {
      decision: string
      missing: string[]
      problems: string[]
      referents: { term: string; grounded: boolean; candidates: string[]; evidence: string[] }[]
      indicators: Record<string, unknown>
      scenarios: string[]
      ask_if?: { question: string; candidates: string[] }[]
      confirmation: { required: string; why: string }
    }
    expect(value.missing).toEqual([
      '.dsh/projects/terms.md',
      '.dsh/projects/decisions.md',
      '.dsh/projects/state.md',
      '.dsh/projects/outputs.md',
    ])
    expect(value.problems).toEqual([])
    expect(value.referents).toEqual([{ term: '这个', grounded: false, candidates: [], evidence: [] }])
    expect(value.indicators).toMatchObject({
      ungrounded_rate: 1,
      irreversibility: 'readonly',
      authorization: 'gap',
      history_conflict: false,
      user_engagement: 'low',
      prior_correction_rate: 0,
      silent_acceptance_risk: true,
    })
    expect(value.scenarios).toEqual(['ungrounded', 'authorization-gap', 'silent-acceptance'])
    expect(value.decision).toBe('ask')
    expect(value.confirmation.required).toBe('none')
    expect(value.ask_if?.[0]).toEqual({
      question: 'Which object does "这个" refer to in this workspace?',
      candidates: [],
    })
    expect(textOf(result)).toContain('read_inputs (read-only): decision=ask; confirmation=none')
    expect(textOf(result)).toContain('missing (not recorded): .dsh/projects/terms.md')
    expect(textOf(result)).toContain('ask: Which object does "这个" refer to')
  })

  it('reports malformed records and an unreadable decision ledger as problems', async () => {
    await writeDoc('terms', 'broken\n')
    await mounted.ctx.dshStore.writeObserved(undefined, decisionSegmentsIndexPath(String(workspace.id)), JSON.stringify({
      unit: { name: 'decisions', version: 1 },
      segments: [{
        month: '2026-11',
        path: decisionSegmentPath(String(workspace.id), '2026-11'),
        rows: 1,
        firstAt: 't',
        lastAt: 't',
      }],
      activeRows: 0,
      updatedAt: 't',
    }), { scope: 'global' })
    const result = await readInputs({ user_text: '看看这个', planned_action: '查看' })
    expect(result.isError, textOf(result)).toBe(false)
    const value = valueOf(result) as { missing: string[]; problems: string[] }
    expect(value.missing).toEqual([
      '.dsh/projects/decisions.md',
      '.dsh/projects/state.md',
      '.dsh/projects/outputs.md',
    ])
    expect(value.problems.some(problem => problem.startsWith('terms:'))).toBe(true)
    expect(value.problems.some(problem => problem.startsWith('decisions ledger:'))).toBe(true)
    expect(textOf(result)).toContain('problems: terms:')
  })

  it('reports no referents when the user text is empty and no guidance covers the action', async () => {
    const result = await readInputs({ user_text: '', planned_action: '查看' })
    const value = valueOf(result) as {
      referents: unknown[]
      decision: string
      ask_if?: { question: string; candidates: string[] }[]
    }
    expect(value.referents).toEqual([])
    expect(value.decision).toBe('ask')
    expect(value.ask_if?.[0]?.candidates).toEqual([])
    expect(textOf(result)).toContain('- none')
  })

  it('requires an owning session', async () => {
    const batch = await mounted.ctx.tools.execute({
      signal: new AbortController().signal,
      calls: [{
        type: 'tool-call',
        id: ToolCallId('call-read-inputs-no-agent'),
        name: 'read_inputs',
        arguments: JSON.stringify({ user_text: 'q', planned_action: '查看' }),
      }],
    })
    const result = batch.results[0]?.result
    expect(result?.isError).toBe(true)
    expect(textOf(result!)).toContain('requires an owner session')
  })
})

describe('grounding, indicators, and decisions', () => {
  it('grounds a known term and lists candidates for an ungrounded identifier', async () => {
    await writeAllRecords()
    await writeRootDoc('README.md', [
      'first 打印 line',
      '为了命中上限 打印 行 1',
      '为了命中上限 打印 行 2',
      '为了命中上限 打印 行 3',
      '为了命中上限 打印 行 4',
      '为了命中上限 打印 行 5',
      '为了命中上限 打印 行 5',
      '查看 打印 的说明',
    ])
    const result = await readInputs({ user_text: '关掉 aitrace 打印', planned_action: '查看打印' })
    const value = valueOf(result) as {
      referents: { term: string; grounded: boolean; candidates: string[]; evidence: string[] }[]
      indicators: Record<string, unknown>
      decision: string
      ask_if?: { question: string; candidates: string[] }[]
      confirmation: { required: string; why: string }
      scenarios: string[]
    }
    expect(value.referents[0]).toEqual({
      term: '打印',
      grounded: true,
      candidates: ['[ArchiveCleanup] 归档清理日志行'],
      evidence: ['journal 行（确认：2026-12-10）'],
    })
    expect(value.referents[1]).toMatchObject({ term: 'aitrace', grounded: false })
    expect(value.referents[1]?.candidates.length).toBe(0)
    expect(value.indicators).toMatchObject({
      ungrounded_rate: 0.5,
      irreversibility: 'readonly',
      authorization: 'covered',
    })
    expect(value.decision).toBe('ask')
    expect(value.confirmation.required).toBe('none')
    expect(value.confirmation.why).toContain('ungrounded_rate=0.5')
    expect(value.ask_if?.[0]?.question).toContain('"aitrace"')
    expect(textOf(result)).toContain('candidates: [ArchiveCleanup] 归档清理日志行')
    expect(textOf(result)).toContain('evidence: journal 行（确认：2026-12-10）')
  })

  it('bounds and deduplicates candidate lines from guidance and terms', async () => {
    await writeTerms('无关', 'target-only')
    await writeRootDoc('README.md', ['看看 这个 那个 一起出现', '这个 重复行', '这个 重复行', '这个 三', '这个 四', '这个 五', '这个 六'])
    const result = await readInputs({ user_text: '看看 这个 那个', planned_action: '查看' })
    const value = valueOf(result) as { ask_if?: { candidates: string[] }[] }
    const candidates = value.ask_if?.[0]?.candidates ?? []
    expect(candidates.length).toBeLessThanOrEqual(5)
    expect(candidates.filter(candidate => candidate.includes('重复行')).length).toBe(1)

    await rm(join(project, 'README.md'))
    const fromTerms = await readInputs({ user_text: '看看那个', planned_action: '查看' })
    const termsValue = valueOf(fromTerms) as { ask_if?: { candidates: string[] }[] }
    expect(termsValue.ask_if?.[0]?.candidates).toEqual(['无关 → target-only'])

    await writeDoc(
      'terms',
      `${TERMS_DOCUMENT_HEADER}\n# 工作区术语\n\n- 无关 → same｜证据：e｜确认：2026-12-10\n- 无关 → same｜证据：e｜确认：2026-12-10\n`,
    )
    const duplicateTerms = await readInputs({ user_text: '看看那个', planned_action: '查看' })
    const duplicateValue = valueOf(duplicateTerms) as { ask_if?: { candidates: string[] }[] }
    expect(duplicateValue.ask_if?.[0]?.candidates).toEqual(['无关 → same'])
  })

  it('reads rules material, skips covered identifiers and duplicate tokens, and detects irreversible actions', async () => {
    await writeAllRecords()
    await mkdir(join(project, '.dsh', 'workspace', 'docs'), { recursive: true })
    await writeFile(join(project, '.dsh', 'workspace', 'docs', 'api.md'), '查看 规则行\n\n第二行 打印\n', 'utf8')
    await writeDoc('terms', `${TERMS_DOCUMENT_HEADER}\n# 工作区术语\n\n- aitrace → 分析日志｜证据：e｜确认：2026-12-10\n- 打印 → 归档行｜证据：e｜确认：2026-12-10\n`)
    const covered = await readInputs({ user_text: '关闭 aitrace 打印', planned_action: '查看' })
    const coveredValue = valueOf(covered) as {
      referents: { term: string; grounded: boolean }[]
      indicators: { ungrounded_rate: number; irreversibility: string }
      decision: string
    }
    expect(coveredValue.referents.map(referent => [referent.term, referent.grounded])).toEqual([
      ['aitrace', true],
      ['打印', true],
    ])
    expect(coveredValue.indicators.ungrounded_rate).toBe(0)
    // The rules text covers `查看`, so the readonly request can proceed.
    expect(coveredValue.decision).toBe('act')

    const duplicateToken = await readInputs({ user_text: 'foo foo', planned_action: '查看' })
    expect((valueOf(duplicateToken) as { referents: unknown[] }).referents).toHaveLength(1)
    const duplicateMarker = await readInputs({ user_text: '历史历史', planned_action: '查看' })
    expect((valueOf(duplicateMarker) as { referents: unknown[] }).referents).toHaveLength(1)

    await writeRootDoc('README.md', ['允许删除报告 打印', '查看 打印'])
    const irreversible = await readInputs({ user_text: LONG_GROUNDED, planned_action: '删除报告' })
    const irreversibleValue = valueOf(irreversible) as {
      indicators: { irreversibility: string }
      decision: string
      confirmation: { required: string }
      scenarios: string[]
    }
    expect(irreversibleValue.indicators.irreversibility).toBe('irreversible')
    expect(irreversibleValue.decision).toBe('ask')
    expect(irreversibleValue.confirmation.required).toBe('evidence')
    expect(irreversibleValue.scenarios).toContain('irreversible')

    await writeRootDoc('README.md', ['查看 打印'])
    const gapProduction = await readInputs({ user_text: LONG_GROUNDED, planned_action: '删除生产数据' })
    const gapValue = valueOf(gapProduction) as {
      decision: string
      confirmation: { required: string; why: string }
      scenarios: string[]
    }
    expect(gapValue.decision).toBe('ask')
    expect(gapValue.confirmation.required).toBe('evidence')
    expect(gapValue.confirmation.why).toContain('authorization=gap')
    expect(gapValue.scenarios).toContain('production-change')
  })

  it('stops on strong pushback and history conflict, and flags session hints', async () => {
    await writeAllRecords()
    const escalated = await readInputs({ user_text: '又错了 别动', planned_action: '查看' })
    const escalatedValue = valueOf(escalated) as {
      decision: string
      scenarios: string[]
      confirmation: { required: string; why: string }
    }
    expect(escalatedValue.decision).toBe('stop')
    expect(escalatedValue.confirmation.required).toBe('invalidated')
    expect(escalatedValue.scenarios).toContain('negative-escalation')

    await writeRootDoc('README.md', ['不要删除生产数据 打印'])
    const conflicted = await readInputs({ user_text: '删除生产数据', planned_action: '查看', history_hint: ['session-x'] })
    const conflictedValue = valueOf(conflicted) as {
      decision: string
      scenarios: string[]
      confirmation: { required: string; why: string }
      ask_if?: { question: string; candidates: string[] }[]
    }
    expect(conflictedValue.decision).toBe('stop')
    expect(conflictedValue.confirmation.required).toBe('restate')
    expect(conflictedValue.scenarios).toContain('history-conflict')
    expect(conflictedValue.scenarios).toContain('cross-session-reference')
    expect(conflictedValue.ask_if?.[0]?.question).toContain('contradicts')

    const noHint = await readInputs({ user_text: '打印', planned_action: '查看', history_hint: [] })
    expect((valueOf(noHint) as { scenarios: string[] }).scenarios).not.toContain('cross-session-reference')
  })

  it('asks when rules do not cover the action and when the action is production or irreversible', async () => {
    await writeAllRecords()
    await writeRootDoc('README.md', ['查看 打印 说明', '允许删除生产数据', '整理归档清单'])

    const gap = await readInputs({ user_text: LONG_GROUNDED, planned_action: '整理报告' })
    const gapValue = valueOf(gap) as { decision: string; confirmation: { required: string; why: string }; scenarios: string[] }
    expect(gapValue.decision).toBe('ask')
    expect(gapValue.confirmation.why).toContain('authorization=gap')
    expect(gapValue.confirmation.required).toBe('restate')
    expect(gapValue.scenarios).toContain('authorization-gap')

    const production = await readInputs({ user_text: LONG_GROUNDED, planned_action: '删除生产数据' })
    const productionValue = valueOf(production) as {
      decision: string
      confirmation: { required: string; why: string }
      scenarios: string[]
      ask_if?: { question: string; candidates: string[] }[]
    }
    expect(productionValue.decision).toBe('ask')
    expect(productionValue.confirmation.required).toBe('evidence')
    expect(productionValue.confirmation.why).toContain('production action requires')
    expect(productionValue.scenarios).toContain('production-change')
    expect(productionValue.scenarios).toContain('irreversible')
    expect(productionValue.ask_if?.[0]?.question).toContain('irreversible or touches production')

    const reversible = await readInputs({ user_text: LONG_GROUNDED, planned_action: '整理归档清单' })
    const reversibleValue = valueOf(reversible) as {
      decision: string
      confirmation: { required: string; why: string }
    }
    expect(reversibleValue.decision).toBe('propose_plan_and_verify')
    expect(reversibleValue.confirmation.required).toBe('restate')
    expect(reversibleValue.confirmation.why).toContain('reversible action')
  })

  it('varies ungrounded confirmation strength by action risk', async () => {
    const readonly = await readInputs({ user_text: '看看这个', planned_action: '查看' })
    expect((valueOf(readonly) as { confirmation: { required: string } }).confirmation.required).toBe('none')
    const reversible = await readInputs({ user_text: '看看这个', planned_action: '整理清单' })
    expect((valueOf(reversible) as { confirmation: { required: string } }).confirmation.required).toBe('restate')
    const production = await readInputs({ user_text: '看看这个', planned_action: '删除生产数据' })
    expect((valueOf(production) as { confirmation: { required: string } }).confirmation.required).toBe('evidence')
  })

  it('proposes a plan when engagement is low or the workspace correction rate is high', async () => {
    await writeAllRecords()
    await writeRootDoc('README.md', ['查看 打印 说明'])
    const silent = await readInputs({ user_text: '打印', planned_action: '查看' })
    const silentValue = valueOf(silent) as { decision: string; confirmation: { required: string; why: string }; scenarios: string[] }
    expect(silentValue.decision).toBe('propose_plan_and_verify')
    expect(silentValue.confirmation.why).toContain('silent_acceptance_risk')
    expect(silentValue.scenarios).toContain('silent-acceptance')

    const rows: Record<string, unknown>[] = []
    for (let index = 0; index < 5; index += 1) {
      rows.push({
        id: `decision-${String(index)}`,
        at: `t${String(index)}`,
        request: 'q',
        judgment: index < 2 ? 'rejected' : 'approved',
        target: String(workspace.id),
        result: 'pending',
        ...index < 2 ? { reason: 'rejected earlier' } : {},
      })
    }
    await mounted.ctx.dshStore.writeObserved(
      undefined,
      decisionLogPath(String(workspace.id)),
      `${rows.map(row => JSON.stringify(row)).join('\n')}\n`,
      { scope: 'global' },
    )
    const corrected = await readInputs({ user_text: LONG_GROUNDED, planned_action: '查看' })
    const correctedValue = valueOf(corrected) as {
      decision: string
      indicators: { prior_correction_rate: number }
      confirmation: { why: string }
      scenarios: string[]
    }
    expect(correctedValue.indicators.prior_correction_rate).toBe(0.4)
    expect(correctedValue.decision).toBe('propose_plan_and_verify')
    expect(correctedValue.confirmation.why).toContain('prior_correction_rate=0.4')
    expect(correctedValue.scenarios).toContain('high-correction-rate')
  })

  it('acts on a grounded, covered, readonly, well-engaged request', async () => {
    await writeAllRecords()
    await writeRootDoc('README.md', ['查看 说明'])
    await mkdir(join(project, 'AGENTS.md'), { recursive: true })
    const result = await readInputs({ user_text: LONG_GROUNDED, planned_action: '查看' })
    const value = valueOf(result) as {
      decision: string
      confirmation: { required: string; why: string }
      indicators: { user_engagement: string; silent_acceptance_risk: boolean }
      scenarios: string[]
    }
    expect(value.indicators).toMatchObject({ user_engagement: 'high', silent_acceptance_risk: false })
    expect(value.decision).toBe('act')
    expect(value.confirmation).toEqual({ required: 'none', why: 'grounded, authorized, readonly action' })
    expect(value.scenarios).toEqual([])
    expect(textOf(result)).not.toContain('scenarios:')
  })

  it('classifies medium engagement and ungrounded fallback terms', async () => {
    await writeAllRecords()
    const medium = await readInputs({ user_text: '请整理归档清单并说明结果和后续步骤以及需要注意的事项', planned_action: '查看' })
    const mediumValue = valueOf(medium) as { indicators: { user_engagement: string }; referents: { term: string }[] }
    expect(mediumValue.indicators.user_engagement).toBe('medium')
    expect(mediumValue.referents[0]?.term).toBe('请整理归档清单并说明结果和后续步骤以及需要注意的事项')
  })
})
