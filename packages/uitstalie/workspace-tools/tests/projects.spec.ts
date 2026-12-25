/**
 * Workspace project records: the `workspace_records` tool over `.dsh/projects/`,
 * terms as the truth source, the three generated projections, explicit sync,
 * drift handling, bounded lists, and the default `.dsh/.gitignore` entry.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import {
  TERMS_DOCUMENT_HEADER,
} from '@deepseek-ai/dsh-store-atom/src/api.ts'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  registerWorkspace,
  seedRecord,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { caseStatePath, decisionLogPath, taskPath } from '../src/store.ts'
import { caseCardText } from '../src/state.ts'
import { errorMessage, parseTermEntries, renderRecordsValue } from '../src/projects.ts'

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let agent: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-projects-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-projects-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'projects')
  agent = await createRoot(mounted, 'projects-super', project, 'super')
  await workspace.attachSession(agent.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Call `workspace_records` with the caller workspace unless one is named. */
async function records(args: Record<string, unknown>) {
  return await callTool(mounted.ctx, agent, 'workspace_records', args)
}

/** Path of one project document under the fixture workspace. */
function docPath(name: string): string {
  return join(project, '.dsh', 'projects', `${name}.md`)
}

/** Write one project document directly, creating `.dsh/projects`. */
async function writeDoc(name: string, content: string): Promise<void> {
  await mkdir(join(project, '.dsh', 'projects'), { recursive: true })
  await writeFile(docPath(name), content, 'utf8')
}

/** Render one valid term line. */
function termLine(term: string, target: string, confirmed = '2026-12-10'): string {
  return `- ${term} → ${target}｜证据：journal 行｜确认：${confirmed}`
}

describe('terms truth source', () => {
  it('reports an absent terms document without substituting an empty one', async () => {
    const result = await records({ action: 'read' })
    expect(result.isError, textOf(result)).toBe(false)
    expect(textOf(result)).toBe('Not recorded: .dsh/projects/terms.md (absent; nothing is substituted for it).')
    const value = valueOf(result) as { exists: boolean; path: string; text: string }
    expect(value).toMatchObject({ exists: false, path: 'projects/terms.md', text: '' })
  })

  it('appends a term, creates the ignore entry, and reads the document back', async () => {
    const appended = await records({
      action: 'append', access: 'read',
      term: '打印',
      target: '[ArchiveCleanup] 归档清理日志行',
      evidence: 'journal 行',
      confirmed: '2026-12-10 session-1/seq-2',
    })
    expect(appended.isError, textOf(appended)).toBe(false)
    expect(textOf(appended)).toBe('Updated .dsh/projects/terms.md (1 terms).')
    expect(await readFile(docPath('terms'), 'utf8')).toBe(
      `${TERMS_DOCUMENT_HEADER}\n# 工作区术语\n\n${termLine('打印', '[ArchiveCleanup] 归档清理日志行', '2026-12-10 session-1/seq-2')}\n`,
    )
    expect(await readFile(join(project, '.dsh', '.gitignore'), 'utf8')).toBe('projects/\n')
    const read = await records({ action: 'read', file: 'terms' })
    expect(textOf(read)).toContain(`.dsh/projects/terms.md:\n${TERMS_DOCUMENT_HEADER}`)
    expect(valueOf(read)).toMatchObject({ exists: true, file: 'terms' })
  })

  it('parses term entries with and without a confirmation suffix and keeps an existing newline-terminated ignore file', async () => {
    expect(parseTermEntries(`${TERMS_DOCUMENT_HEADER}\n\n${termLine('a', 'b')}\n`)).toEqual([
      { term: 'a', target: 'b', evidence: 'journal 行', confirmed: '2026-12-10' },
    ])
    expect(parseTermEntries(`${TERMS_DOCUMENT_HEADER}\n\n${termLine('a', 'b', '2026-12-10 s/1')}\n`)).toEqual([
      { term: 'a', target: 'b', evidence: 'journal 行', confirmed: '2026-12-10 s/1' },
    ])
    await mkdir(join(project, '.dsh'), { recursive: true })
    await writeFile(join(project, '.dsh', '.gitignore'), 'other\n', 'utf8')
    await records({ action: 'append', access: 'read', term: '打印', target: 'target', evidence: 'ev', confirmed: '2026-12-10' })
    expect(await readFile(join(project, '.dsh', '.gitignore'), 'utf8')).toBe('other\nprojects/\n')
  })

  it('appends to a terms file whose last line has no trailing newline', async () => {
    await writeDoc('terms', `${TERMS_DOCUMENT_HEADER}\n# 工作区术语\n\n${termLine('a', 'b')}`)
    const appended = await records({
      action: 'append', access: 'read', term: 'c', target: 'd', evidence: 'e', confirmed: '2026-12-10',
    })
    expect(appended.isError, textOf(appended)).toBe(false)
    expect(await readFile(docPath('terms'), 'utf8')).toBe(
      `${TERMS_DOCUMENT_HEADER}\n# 工作区术语\n\n${termLine('a', 'b')}\n- c → d｜证据：e｜确认：2026-12-10\n`,
    )
  })

  it('refuses a duplicate append, keeps order on upsert, and preserves existing ignore entries', async () => {
    await mkdir(join(project, '.dsh'), { recursive: true })
    await writeFile(join(project, '.dsh', '.gitignore'), 'other', 'utf8')
    await records({ action: 'append', access: 'read', term: '打印', target: 'target-a', evidence: 'ev', confirmed: '2026-12-10' })
    await records({ action: 'append', access: 'read', term: '保留', target: 'target-b', evidence: 'ev', confirmed: '2026-12-10' })
    expect(await readFile(join(project, '.dsh', '.gitignore'), 'utf8')).toBe('other\nprojects/\n')
    const duplicate = await records({
      action: 'append', access: 'read', term: '打印', target: 'target-c', evidence: 'ev', confirmed: '2026-12-11',
    })
    expect(duplicate.isError).toBe(true)
    expect(textOf(duplicate)).toContain('already exists in .dsh/projects/terms.md')
    const upserted = await records({
      action: 'upsert', term: '打印', target: 'target-c', evidence: 'ev2', confirmed: '2026-12-11',
    })
    expect(upserted.isError, textOf(upserted)).toBe(false)
    expect(await readFile(docPath('terms'), 'utf8')).toBe(
      `${TERMS_DOCUMENT_HEADER}\n# 工作区术语\n\n- 打印 → target-c｜证据：ev2｜确认：2026-12-11\n- 保留 → target-b｜证据：ev｜确认：2026-12-10\n`,
    )
    // An existing ignore entry in any accepted spelling stays untouched.
    await writeFile(join(project, '.dsh', '.gitignore'), '/projects/\n', 'utf8')
    await records({ action: 'upsert', term: '打印', target: 'target-d', evidence: 'ev3', confirmed: '2026-12-12' })
    expect(await readFile(join(project, '.dsh', '.gitignore'), 'utf8')).toBe('/projects/\n')
    const variants = ['projects', '/projects/', 'projects/']
    for (const variant of variants) {
      await writeFile(join(project, '.dsh', '.gitignore'), `${variant}\n`, 'utf8')
      const ignored = await records({ action: 'upsert', term: '打印', target: 'target-e', evidence: 'ev4', confirmed: '2026-12-13' })
      expect(ignored.isError, textOf(ignored)).toBe(false)
      expect(await readFile(join(project, '.dsh', '.gitignore'), 'utf8')).toBe(`${variant}\n`)
    }
  })

  it('validates every term field and its date', async () => {
    const base = { action: 'append', access: 'read', term: 'a', target: 'b', evidence: 'c', confirmed: '2026-12-10' }
    const cases: [Record<string, unknown>, string][] = [
      [{ ...base, term: undefined }, '`term` is required'],
      [{ ...base, target: undefined }, '`target` is required'],
      [{ ...base, evidence: undefined }, '`evidence` is required'],
      [{ ...base, confirmed: undefined }, '`confirmed` is required'],
      [{ ...base, term: '   ' }, '`term` must not be empty'],
      [{ ...base, term: 'a → b' }, '`term` must not contain'],
      [{ ...base, target: 'x｜y' }, '`target` must not contain'],
      [{ ...base, evidence: 'x｜y' }, '`evidence` must not contain'],
      [{ ...base, confirmed: 'yesterday' }, 'must start with a YYYY-MM-DD date'],
    ]
    for (const [args, expected] of cases) {
      const refused = await records(args)
      expect(refused.isError, expected).toBe(true)
      expect(textOf(refused), expected).toContain(expected)
    }
    // Whitespace inside fields collapses to a single clean line.
    const collapsed = await records({ ...base, term: ' a\n b ', target: ' c  d ', evidence: ' e ', confirmed: '2026-12-10  s/1' })
    expect(collapsed.isError, textOf(collapsed)).toBe(false)
    expect(await readFile(docPath('terms'), 'utf8')).toContain('- a b → c d｜证据：e｜确认：2026-12-10 s/1')
  })

  it('refuses a new term past the 200-entry limit but still updates an existing one', async () => {
    const lines = [TERMS_DOCUMENT_HEADER, '# 工作区术语', '']
    for (let index = 0; index < 200; index += 1) lines.push(termLine(`term${String(index)}`, `target${String(index)}`))
    await writeDoc('terms', `${lines.join('\n')}\n`)
    const refused = await records({
      action: 'append', access: 'read', term: 'overflow', target: 't', evidence: 'e', confirmed: '2026-12-10',
    })
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toContain('holds at most 200 terms')
    const updated = await records({
      action: 'upsert', term: 'term0', target: 'changed', evidence: 'e', confirmed: '2026-12-11',
    })
    expect(updated.isError, textOf(updated)).toBe(false)
    expect(await readFile(docPath('terms'), 'utf8')).toContain('- term0 → changed｜证据：e｜确认：2026-12-11')
  })

  it('reports malformed and non-file terms documents explicitly', async () => {
    await writeDoc('terms', 'no header\n')
    const invalid = await records({ action: 'read', file: 'terms' })
    expect(invalid.isError).toBe(true)
    expect(textOf(invalid)).toContain('invalid workspace record')
    await rm(docPath('terms'))
    await mkdir(docPath('terms'), { recursive: true })
    const directory = await records({ action: 'read', file: 'terms' })
    expect(directory.isError).toBe(true)
    expect(textOf(directory)).toContain('is not a regular file')
  })

  it('surfaces an ignore-file failure as a warning after the term was written', async () => {
    await mkdir(join(project, '.dsh', '.gitignore'), { recursive: true })
    const appended = await records({
      action: 'append', access: 'read', term: '打印', target: 'target', evidence: 'ev', confirmed: '2026-12-10',
    })
    expect(appended.isError, textOf(appended)).toBe(false)
    expect(textOf(appended)).not.toContain('warning')
    const value = valueOf(appended) as { warnings?: string[] }
    expect(value.warnings?.[0]).toContain('could not ensure .dsh/.gitignore')
    // A sync reports the same ignore failure without failing the projections.
    const synced = await records({ action: 'sync' })
    expect(synced.isError, textOf(synced)).toBe(false)
    const syncValue = valueOf(synced) as { ignore: string; ignoreError?: string }
    expect(syncValue.ignore).toBe('failed')
    expect(syncValue.ignoreError).toContain('not a regular file')
  })

  it('requires an owning session', async () => {
    const batch = await mounted.ctx.tools.execute({
      signal: new AbortController().signal,
      calls: [{
        type: 'tool-call',
        id: ToolCallId('call-no-agent'),
        name: 'workspace_records',
        arguments: JSON.stringify({ action: 'read' }),
      }],
    })
    const result = batch.results[0]?.result
    expect(result?.isError).toBe(true)
    expect(textOf(result!)).toContain('requires a caller Session')
  })

  it('confines record reads and writes to .dsh/projects', async () => {
    for (const file of ['../rules/api.md', 'rules/api.md', 'skills/review.md', 'memory/MEMORY.md']) {
      const refused = await records({ action: 'read', file })
      expect(refused.isError, file).toBe(true)
    }
    const appended = await records({
      action: 'append', access: 'read', term: '打印', target: 'target', evidence: 'ev', confirmed: '2026-12-10',
    })
    expect(appended.isError, textOf(appended)).toBe(false)
    expect(await readFile(docPath('terms'), 'utf8')).toContain('- 打印 → target')
    await expect(stat(join(project, '.dsh', 'rules'))).rejects.toThrow()
    await expect(stat(join(project, '.dsh', 'skills'))).rejects.toThrow()
    await expect(stat(join(project, '.dsh', 'memory'))).rejects.toThrow()
  })
})

describe('explicit projection sync', () => {
  /** Seed one task record with two receipts. */
  async function seedTask(taskId: string, updatedAt: string): Promise<void> {
    await seedRecord(mounted, taskPath(String(workspace.id), taskId), {
      taskId,
      workspaceId: String(workspace.id),
      title: taskId,
      goal: `goal of ${taskId}`,
      acceptance: [],
      boundaries: [],
      status: 'in_progress',
      createdAt: updatedAt,
      updatedAt,
      requestId: `req-${taskId}`,
      receipts: [
        { receiptId: `${taskId}-r1`, at: updatedAt, status: 'in_progress', note: 'first' },
        { receiptId: `${taskId}-r2`, at: updatedAt, status: 'in_progress' },
      ],
      artifactIds: [],
    })
  }

  /** Seed one valid case card. */
  async function seedCase(taskId: string, overrides: Partial<Parameters<typeof caseCardText>[0]> = {}): Promise<void> {
    const card = {
      taskId,
      request: `request ${taskId}`,
      judgment: 'approved',
      target: 'new',
      status: 'in_progress',
      next: `next ${taskId}`,
      decisions: [] as string[],
      updatedAt: '2026-12-16T10:00:00.000Z',
      ...overrides,
    }
    const cardPath = caseStatePath(String(workspace.id), taskId)
    const read = await mounted.ctx.dshStore.readFile(undefined, cardPath, { scope: 'global' })
    await mounted.ctx.dshStore.writeObserved(
      undefined,
      cardPath,
      caseCardText(card, 1),
      {
        scope: 'global',
        ...read.version === undefined ? {} : { expected: read.version },
      },
    )
  }

  /** Seed one decision ledger row. */
  async function seedDecisions(rows: Record<string, unknown>[]): Promise<void> {
    const path = decisionLogPath(String(workspace.id))
    const read = await mounted.ctx.dshStore.readFile(undefined, path, { scope: 'global' })
    await mounted.ctx.dshStore.writeObserved(
      undefined,
      path,
      `${rows.map(row => JSON.stringify(row)).join('\n')}\n`,
      {
        scope: 'global',
        ...read.version === undefined ? {} : { expected: read.version },
      },
    )
  }

  it('creates all three projections from true sources, then leaves an unchanged sync alone', async () => {
    const created = await callTool(mounted.ctx, agent, 'workspace_tasks', {
      action: 'create', workspace: String(workspace.id), goal: 'Ship the records',
    })
    expect(created.isError, textOf(created)).toBe(false)
    const taskId = (valueOf(created) as { taskId: string }).taskId
    await callTool(mounted.ctx, agent, 'workspace_tasks', {
      action: 'update', workspace: String(workspace.id), taskId, status: 'in_progress',
    })
    await callTool(mounted.ctx, agent, 'workspace_judgment', {
      workspace: String(workspace.id), question: 'ship now?', conclusion: 'ship', reason: 'tests pass',
    })
    await callTool(mounted.ctx, agent, 'workspace_tasks', {
      action: 'receipt', workspace: String(workspace.id), taskId, status: 'waiting_review', note: 'ready',
    })
    await callTool(mounted.ctx, agent, 'workspace_context', {
      action: 'write', workspace: String(workspace.id), taskId,
      open: ['open question'], failed: ['failed path'], files: ['src/a.ts'], next: 'close it',
    })
    await writeFile(join(project, 'report.txt'), 'report body', 'utf8')
    const published = await callTool(mounted.ctx, agent, 'workspace_artifacts', {
      action: 'publish', workspace: String(workspace.id), path: 'report.txt', kind: 'report',
    })
    expect(published.isError, textOf(published)).toBe(false)
    const artifactId = (valueOf(published) as { artifact: { artifactId: string } }).artifact.artifactId

    const first = await records({ action: 'sync' })
    expect(first.isError, textOf(first)).toBe(false)
    const firstValue = valueOf(first) as {
      changed: boolean
      ignore: string
      files: { file: string; path: string; outcome: string; drift: boolean }[]
    }
    expect(firstValue.changed).toBe(true)
    expect(firstValue.ignore).toBe('written')
    expect(firstValue.files.map(file => [file.file, file.outcome, file.drift])).toEqual([
      ['decisions', 'created', false],
      ['state', 'created', false],
      ['outputs', 'created', false],
    ])
    expect(textOf(first)).toContain('Synced workspace project records.')
    expect(textOf(first)).toContain('- .dsh/projects/decisions.md: created')

    const decisions = await readFile(docPath('decisions'), 'utf8')
    expect(decisions).toContain('<!-- generated from decisions/; edits overwritten -->')
    expect(decisions).toContain('｜judgment｜ship now? → ship｜否决：无｜证据：tests pass')
    const state = await readFile(docPath('state'), 'utf8')
    expect(state).toContain(`## 当前案件：${taskId}`)
    expect(state).toContain('- 当前任务：Ship the records')
    expect(state).toContain('- 未决问题：open question')
    expect(state).toContain('- 失败路径：failed path')
    expect(state).toContain('- 关键文件：src/a.ts')
    expect(state).toContain('- 下一步：close it')
    expect(state).toContain('- 状态版本：v3 (')
    const outputs = await readFile(docPath('outputs'), 'utf8')
    expect(outputs).toContain('｜waiting_review｜ready｜源：receipt ')
    expect(outputs).toContain(`｜${artifactId} v1｜report.txt｜sha256：`)
    expect(outputs).toContain(`源：artifact ${artifactId}`)

    const bytesBefore = await Promise.all(['decisions', 'state', 'outputs'].map(name => readFile(docPath(name), 'utf8')))
    const second = await records({ action: 'sync' })
    const secondValue = valueOf(second) as { changed: boolean; ignore: string; files: { outcome: string }[] }
    expect(secondValue.changed).toBe(false)
    expect(secondValue.ignore).toBe('unchanged')
    expect(secondValue.files.map(file => file.outcome)).toEqual(['unchanged', 'unchanged', 'unchanged'])
    expect(textOf(second)).toContain('- .dsh/.gitignore: unchanged')
    const bytesAfter = await Promise.all(['decisions', 'state', 'outputs'].map(name => readFile(docPath(name), 'utf8')))
    expect(bytesAfter).toEqual(bytesBefore)
  })

  it('overwrites hand edits, reports drift, and rewrites a valid expired projection without drift', async () => {
    await seedDecisions([{
      id: 'decision-1', kind: 'judgment', at: '2026-12-16T10:00:00.000Z', request: 'q', judgment: 'noted',
      target: String(workspace.id), result: 'recorded', conclusion: 'c', reason: 'r',
    }])
    await records({ action: 'sync' })

    const before = await readFile(docPath('decisions'), 'utf8')
    await writeDoc('decisions', before.replace('- decision-1', '- hand edit decision-1'))
    const edited = await records({ action: 'sync' })
    const editedValue = valueOf(edited) as { changed: boolean; files: { file: string; outcome: string; drift: boolean }[] }
    expect(editedValue.changed).toBe(true)
    expect(editedValue.files[0]).toMatchObject({ file: 'decisions', outcome: 'written', drift: true })
    expect(textOf(edited)).toContain('written (drift: hand edits overwritten)')
    expect(await readFile(docPath('decisions'), 'utf8')).toBe(before)

    // The true source changed while the projection stayed valid: rewrite without drift.
    await seedDecisions([
      {
        id: 'decision-1', kind: 'judgment', at: '2026-12-16T10:00:00.000Z', request: 'q', judgment: 'noted',
        target: String(workspace.id), result: 'recorded', conclusion: 'c', reason: 'r',
      },
      {
        id: 'decision-2', at: '2026-12-16T11:00:00.000Z', request: 'dispatch q', judgment: 'approved',
        target: String(workspace.id), result: 'pending',
        pointer: { sessionId: 'session-x', seqFrom: 1, seqTo: 5, taskId: 'task-x' },
      },
    ])
    const changed = await records({ action: 'sync' })
    const changedValue = valueOf(changed) as { files: { file: string; outcome: string; drift: boolean }[] }
    expect(changedValue.files[0]).toMatchObject({ file: 'decisions', outcome: 'written', drift: false })
    const after = await readFile(docPath('decisions'), 'utf8')
    expect(after).toContain('pointer session-x#1-5 task=task-x')
    expect(after).toContain('｜dispatch｜dispatch q → pending｜否决：无｜证据：pointer')
  })

  it('reports rejected decisions and a missing pointer as explicit evidence', async () => {
    await seedDecisions([
      {
        id: 'decision-rejected', at: 't1', request: 'do it', judgment: 'rejected', target: String(workspace.id),
        result: 'failed', reason: 'too risky',
      },
      {
        id: 'decision-plain', at: 't2', request: 'other', judgment: 'approved', target: String(workspace.id),
        result: 'pending',
      },
      {
        id: 'decision-pointer', at: 't3', request: 'ptr', judgment: 'approved', target: String(workspace.id),
        result: 'pending', pointer: { sessionId: 'sess-2' },
      },
      {
        id: 'decision-rejected-conclusion', at: 't4', request: 'q4', judgment: 'rejected', target: String(workspace.id),
        result: 'failed', conclusion: 'rejected by rule',
      },
      {
        id: 'decision-rejected-plain', at: 't5', request: 'q5', judgment: 'rejected', target: String(workspace.id),
        result: 'failed',
      },
      {
        id: 'decision-judgment-no-conclusion', kind: 'judgment', at: 't6', request: 'q6', judgment: 'noted',
        target: String(workspace.id), result: 'recorded',
      },
      {
        id: 'decision-seq-from', at: 't7', request: 'q7', judgment: 'approved', target: String(workspace.id),
        result: 'pending', pointer: { sessionId: 'sess-3', seqFrom: 2 },
      },
      {
        id: 'decision-seq-to', at: 't8', request: 'q8', judgment: 'approved', target: String(workspace.id),
        result: 'pending', pointer: { sessionId: 'sess-4', seqTo: 3 },
      },
    ])
    await records({ action: 'sync' })
    const body = await readFile(docPath('decisions'), 'utf8')
    expect(body).toContain('｜dispatch｜do it → failed｜否决：too risky｜证据：too risky')
    expect(body).toContain('｜dispatch｜other → pending｜否决：无｜证据：-')
    expect(body).toContain('pointer sess-2')
    expect(body).toContain('｜dispatch｜q4 → failed｜否决：rejected by rule｜证据：-')
    expect(body).toContain('｜dispatch｜q5 → failed｜否决：q5｜证据：-')
    expect(body).toContain('｜judgment｜q6 → recorded｜否决：无｜证据：-')
    expect(body).toContain('pointer sess-3#2-?')
    expect(body).toContain('pointer sess-4#?-3')
  })

  it('bounds decisions to the open set plus the latest 50 rows', async () => {
    const rows = Array.from({ length: 55 }, (_, index) => ({
      id: `decision-${String(index)}`,
      kind: 'judgment',
      at: `2026-12-16T10:${String(index).padStart(2, '0')}:00.000Z`,
      request: `q${String(index)}`,
      judgment: 'noted',
      target: String(workspace.id),
      result: 'recorded',
      conclusion: `c${String(index)}`,
      reason: `r${String(index)}`,
    }))
    await seedDecisions(rows)
    await records({ action: 'sync' })
    const body = await readFile(docPath('decisions'), 'utf8')
    expect(body).toContain('- 其余 5 条见决策账')
    expect(body).not.toContain('decision-0｜')
    expect(body).toContain('decision-54｜')
  })

  it('surfaces unreadable ledger lines as projection warnings and body notes', async () => {
    await mounted.ctx.dshStore.writeObserved(
      undefined,
      decisionLogPath(String(workspace.id)),
      `not json\n${JSON.stringify({
        id: 'decision-1', kind: 'judgment', at: 't', request: 'q', judgment: 'noted',
        target: String(workspace.id), result: 'recorded', conclusion: 'c', reason: 'r',
      })}\n`,
      { scope: 'global' },
    )
    const synced = await records({ action: 'sync' })
    const value = valueOf(synced) as { warnings?: string[] }
    expect(value.warnings?.some(warning => warning.includes('unreadable ledger lines'))).toBe(true)
    expect(textOf(synced)).toContain('- warning: decisions: 1 unreadable ledger lines')
    const body = await readFile(docPath('decisions'), 'utf8')
    expect(body).toContain('- 未解析行：1')
  })

  it('projects state bounds, warnings, settled reasons, and closed-only cases', async () => {
    const cases = Array.from({ length: 21 }, (_, index) => `case-${String(index).padStart(2, '0')}`)
    for (const taskId of cases) await seedCase(taskId)
    await seedCase('case-bad')
    const badCardPath = caseStatePath(String(workspace.id), 'case-bad')
    const badCardRead = await mounted.ctx.dshStore.readFile(undefined, badCardPath, { scope: 'global' })
    await mounted.ctx.dshStore.writeObserved(
      undefined,
      badCardPath,
      'no state header\n',
      {
        scope: 'global',
        ...badCardRead.version === undefined ? {} : { expected: badCardRead.version },
      },
    )
    await seedDecisions([
      {
        id: 'decision-open', at: 't1', request: 'q', judgment: 'noted', kind: 'judgment',
        target: String(workspace.id), result: 'recorded', conclusion: 'c', reason: 'why',
      },
      {
        id: 'decision-noreason', at: 't2', request: 'q2', judgment: 'approved',
        target: String(workspace.id), result: 'done',
      },
      {
        id: 'decision-conclusion', kind: 'judgment', at: 't3', request: 'q3', judgment: 'noted',
        target: String(workspace.id), result: 'recorded', conclusion: 'only conclusion',
      },
      {
        id: 'decision-reason-only', kind: 'judgment', at: 't4', request: 'q4', judgment: 'noted',
        target: String(workspace.id), result: 'recorded', reason: 'only reason',
      },
    ])
    // Give the newest open case the two decision ids plus one missing id.
    await seedCase('case-20', {
      decisions: ['decision-open', 'decision-noreason', 'decision-conclusion', 'decision-reason-only', 'decision-missing'],
      updatedAt: '2026-12-16T23:00:00.000Z',
    })
    const synced = await records({ action: 'sync' })
    const value = valueOf(synced) as { warnings?: string[] }
    expect(value.warnings?.some(warning => warning.includes('case-bad'))).toBe(true)
    expect(textOf(synced)).toContain('- warning: state: case card')
    const body = await readFile(docPath('state'), 'utf8')
    expect(body).toContain('## 当前案件：case-20')
    expect(body).toContain('决定：decision-open c：why')
    expect(body).toContain('decision-noreason done')
    expect(body).toContain('decision-conclusion only conclusion')
    expect(body).toContain('decision-reason-only')
    expect(body).toContain('decision-missing')
    expect(body).toContain('- 未决问题：无')
    expect(body).toContain('- 其余 1 个开放案件见案件卡')
    expect(body).not.toContain('## 当前案件：case-bad')
  })

  it('projects a closed-only workspace and an empty state without a current case', async () => {
    const empty = await records({ action: 'sync' })
    expect(empty.isError, textOf(empty)).toBe(false)
    const emptyState = await readFile(docPath('state'), 'utf8')
    expect(emptyState).toContain('## 开放案件\n- 无')
    expect(emptyState).not.toContain('## 当前案件')
    const emptyOutputs = await readFile(docPath('outputs'), 'utf8')
    expect(emptyOutputs).toContain('# 工作区产出\n\n- 无')
    const emptyDecisions = await readFile(docPath('decisions'), 'utf8')
    expect(emptyDecisions).toContain('# 工作区决策\n\n- 无')

    await seedCase('closed-case', { status: 'done', updatedAt: '2026-12-15T10:00:00.000Z' })
    await seedCase('closed-case-b', { status: 'cancelled', updatedAt: '2026-12-15T10:00:00.000Z' })
    await records({ action: 'sync' })
    const closedBody = await readFile(docPath('state'), 'utf8')
    expect(closedBody).toContain('- 无')
    expect(closedBody).toContain('## 当前案件：closed-case\n')
  })

  it('bounds outputs to the latest 50 receipts and artifacts and reports overflow', async () => {
    for (let index = 0; index < 26; index += 1) {
      await seedTask(`task-${String(index).padStart(2, '0')}`, `2026-12-16T10:${String(index).padStart(2, '0')}:00.000Z`)
    }
    await records({ action: 'sync' })
    const body = await readFile(docPath('outputs'), 'utf8')
    expect(body).toContain('- 其余 2 条见任务回执与制品')
    expect(body).toContain('task-25/task-25-r2')
    expect(body).not.toContain('task-00/task-00-r1')
  })

  it('reports one failed projection without hiding the others', async () => {
    await mkdir(join(project, '.dsh', 'projects', 'state.md'), { recursive: true })
    const synced = await records({ action: 'sync' })
    expect(synced.isError, textOf(synced)).toBe(false)
    const value = valueOf(synced) as { files: { file: string; outcome: string; error?: string }[] }
    expect(value.files.find(file => file.file === 'state')).toMatchObject({ outcome: 'failed' })
    expect(value.files.find(file => file.file === 'state')?.error).toContain('is not a regular file')
    expect(value.files.find(file => file.file === 'decisions')?.outcome).toBe('created')
    expect(textOf(synced)).toContain('failed:')
  })

  it('renders every result shape and formats non-Error failures', () => {
    expect(errorMessage(new Error('plain'))).toBe('plain')
    expect(errorMessage('raw')).toBe('raw')
    expect(renderRecordsValue({ action: 'read', path: 'projects/terms.md', exists: true })).toBe('.dsh/projects/terms.md:\n')
    expect(renderRecordsValue({ action: 'append', path: 'projects/terms.md' })).toBe('Updated .dsh/projects/terms.md (0 terms).')
    expect(renderRecordsValue({ action: 'sync', path: 'projects', files: [{
      file: 'decisions', path: 'projects/decisions.md', outcome: 'written', drift: true,
    }] })).toContain('- .dsh/projects/decisions.md: written (drift: hand edits overwritten)')
    expect(renderRecordsValue({ action: 'sync', path: 'projects', files: [], ignore: 'failed', ignoreError: 'disk full' }))
      .toContain('- .dsh/.gitignore: failed: disk full')
    expect(renderRecordsValue({ action: 'sync', path: 'projects' })).toContain('Synced workspace project records.')
    expect(renderRecordsValue({ action: 'other', path: 'projects/terms.md' })).toBe('other .dsh/projects/terms.md.')
  })
})
