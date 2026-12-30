/**
 * Real-composition tests for the single FWK `refresh` tool: isolated temporary
 * workspaces, the local filesystem, the workspace registry, and the agent loop.
 */
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { AgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { WorkspaceId, type EnvironmentId } from '@deepseek-ai/dsh-workspace'
import * as Refresh from '../src/index.ts'
import type { RefreshOwner, RefreshResultValue } from '../src/types.ts'
import { REFRESH_CORE_INSTRUCTION } from '../src/api.ts'
import { GUIDE_BEGIN } from '../src/guide.ts'
import { DOCS_DIRECTORY, INDEX_PATH } from '../src/index-owner.ts'

class TestWorkspace {
  readonly createdAt = new Date().toISOString()
  readonly defaultEnvironmentId: EnvironmentId
  constructor(readonly id: ReturnType<typeof WorkspaceId>, readonly path: string, readonly sessionIds: string[] = []) {
    this.defaultEnvironmentId = path as EnvironmentId
  }
  readonly title = 'fixture'
  readonly role = 'agent' as const
  readonly updatedAt = this.createdAt
  async setTitle() {}
  async setRole() {}
  async attachSession(sessionId: string) { this.sessionIds.push(sessionId) }
  async insertSessionBefore() {}
  getSessionHeaders() { return [] }
  async detachSession() {}
  async status() { return 'ok' as const }
}

class TestRegistry {
  readonly archivedSessionIds: string[] = []
  readonly environments = { mainDirectory: (environmentId: unknown) => String(environmentId) }
  constructor(readonly workspaces: TestWorkspace[]) {}
  list() { return this.workspaces }
  async archiveSession() {}
}

const signal = new AbortController().signal
const DOCS = ['.dsh', 'workspace', 'docs'].join('/')
const LINK_DOCS = ['do', 'cs'].join('')
let project: string
let ctx: Context | undefined
let harness: AgentLoopTestHarness
let root: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-fwk-refresh-'))
  await mkdir(join(project, '.git'), { recursive: true })
})

afterEach(async () => {
  if (ctx !== undefined) await ctx.fiber.dispose()
  ctx = undefined
  await rm(project, { recursive: true, force: true })
})

let callCounter = 0
async function callRefresh(): Promise<RefreshResultValue> {
  const batch = await ctx!.tools.execute({
    signal,
    calls: [{
      type: 'tool-call',
      id: ToolCallId(`refresh-call-${String(++callCounter)}`),
      name: 'refresh',
      arguments: '{}',
    }],
    agent: root,
  })
  const result: ToolExecutionResult | undefined = batch.results[0]?.result
  if (result === undefined) throw new Error('refresh returned no result')
  if (result.isError) throw new Error(text(result))
  const value = result.value
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('refresh value is not an object')
  return JSON.parse(JSON.stringify(value)) as RefreshResultValue
}

function text(result: ToolExecutionResult): string {
  return result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

async function write(relativePath: string, content: string): Promise<void> {
  const path = join(project, relativePath)
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, content)
}

async function read(relativePath: string): Promise<string> {
  return await readFile(join(project, relativePath), 'utf8')
}

async function mount(): Promise<void> {
  ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: project })
  const workspace = new TestWorkspace(WorkspaceId('ws-refresh'), project)
  ctx.provide('workspaceRegistry', new TestRegistry([workspace]) as never)
  await ctx.plugin(Refresh)
  harness = await mountAgentLoopTestHarness(ctx)
  root = await harness.create(SessionId('refresh-root'), {}, { cwd: project })
  workspace.sessionIds.push(String(root.id))
}

function ownerOf(id: string, ownedFiles: readonly string[], reconcile: RefreshOwner['reconcile']): RefreshOwner {
  return { id, ownedFiles, prompt: `Write ${id} files from workspace facts.`, reconcile }
}

describe('refresh first creation and idempotence', () => {
  test('creates the guide, index, and document area from an empty workspace', async () => {
    await mount()
    const first = await callRefresh()
    expect(first.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: 'guide', path: 'AGENTS.md', outcome: 'created' }),
      expect.objectContaining({ owner: 'index', path: INDEX_PATH, outcome: 'created' }),
    ]))
    const agents = await read('AGENTS.md')
    expect(agents).toContain(GUIDE_BEGIN)
    expect(agents).toContain('.dsh/workspace/index.md')
    expect(agents).toContain('## Conventions')
    expect(agents).toContain('Call `refresh`')
    expect(agents.length).toBeLessThan(2000)
    const index = await read(INDEX_PATH)
    expect(index).toContain('# Workspace index')
    expect(index).toContain('No workspace documents exist')
    expect((await stat(join(project, DOCS_DIRECTORY))).isDirectory()).toBe(true)

    const second = await callRefresh()
    expect(second.items.every(item => item.outcome === 'unchanged')).toBe(true)
    expect(await read('AGENTS.md')).toBe(agents)
    expect(await read(INDEX_PATH)).toBe(index)
  })

  test('recovers missing pieces after partial setup while leaving matching pieces alone', async () => {
    await mount()
    await callRefresh()
    const index = await read(INDEX_PATH)
    await rm(join(project, 'AGENTS.md'))
    const partial = await callRefresh()
    expect(partial.items.find(item => item.owner === 'guide')).toMatchObject({ path: 'AGENTS.md', outcome: 'created' })
    expect(partial.items.find(item => item.owner === 'index')).toMatchObject({ path: INDEX_PATH, outcome: 'unchanged' })
    expect(await read(INDEX_PATH)).toBe(index)
    expect(await read('AGENTS.md')).toContain(GUIDE_BEGIN)
  })
})

describe('refresh workspace documents', () => {
  test('indexes actual documents, preserves author text, and regenerates after changes', async () => {
    await mount()
    const rule = '# Writing standards\n\nRead this before editing a published document; it lists the required checks.\n'
    await write(`${DOCS}/writing-style.md`, rule)
    const first = await callRefresh()
    expect(first.items.find(item => item.owner === 'index')).toMatchObject({ outcome: 'created' })
    expect(await read(INDEX_PATH)).toContain(`- [Writing standards](${LINK_DOCS}/writing-style.md): Read this before editing a published document`)
    expect(await read(`${DOCS}/writing-style.md`)).toBe(rule)

    await write(`${DOCS}/guides/setup.md`, '# Setup guide\n\nRun the workspace checks before changing a script.\n')
    const second = await callRefresh()
    expect(second.items.find(item => item.owner === 'index')).toMatchObject({ outcome: 'updated' })
    expect(second.items.find(item => item.owner === 'guide')).toMatchObject({ outcome: 'unchanged' })
    const index = await read(INDEX_PATH)
    expect(index).toContain('## Guides')
    expect(index).toContain(`- [Setup guide](${LINK_DOCS}/guides/setup.md): Run the workspace checks before changing a script.`)
    expect(await read(`${DOCS}/guides/setup.md`)).toContain('Run the workspace checks')

    await mkdir(join(project, 'tools'))
    const third = await callRefresh()
    expect(third.items.find(item => item.owner === 'guide')).toMatchObject({ outcome: 'updated' })
    expect(await read('AGENTS.md')).toContain('`tools/`')
  })

  test('blocks incompatible legacy AGENTS.md content without overwriting it', async () => {
    await mount()
    const legacy = '# AGENTS\n\n<!-- fwk:agents-managed:begin version="1" -->\nold guide\n<!-- fwk:agents-managed:end -->\n'
    await write('AGENTS.md', legacy)
    const result = await callRefresh()
    expect(result.items.find(item => item.owner === 'guide')).toMatchObject({ path: 'AGENTS.md', outcome: 'blocked' })
    expect(result.items.find(item => item.owner === 'guide')?.reason).toContain('legacy')
    expect(await read('AGENTS.md')).toBe(legacy)
    expect(result.items.find(item => item.owner === 'index')).toMatchObject({ outcome: 'created' })
  })
})

describe('refresh owner contributions', () => {
  test('composes owner prompts and rejects overlapping ownership', async () => {
    await mount()
    const tool = ctx!.tools.get('refresh', root)
    expect(tool).toBeDefined()
    expect(tool?.description).toContain(REFRESH_CORE_INSTRUCTION)
    expect(tool?.description).toContain('guide (AGENTS.md)')
    expect(tool?.description).toContain('index (.dsh/workspace/index.md)')
    expect(tool?.parameters).toMatchObject({ type: 'object', properties: {} })
    const dispose = ctx!.fwkRefresh.registerOwner(ownerOf('extra', ['.dsh/workspace/generated/extra.md'], () => ({ files: [] })))
    expect(ctx!.tools.get('refresh', root)?.description).toContain('extra (.dsh/workspace/generated/extra.md)')
    expect(() => ctx!.fwkRefresh.registerOwner(ownerOf('dup', ['.dsh/workspace/generated/extra.md'], () => ({ files: [] }))))
      .toThrow(/overlaps/)
    dispose()
    expect(ctx!.tools.get('refresh', root)?.description).not.toContain('extra (')
  })

  test('archives and removes obsolete generated content while leaving author documents untouched', async () => {
    await mount()
    let remove = false
    const dispose = ctx!.fwkRefresh.registerOwner(ownerOf('generated', ['.dsh/workspace/generated/note.md'], async () => ({
      files: [{
        path: '.dsh/workspace/generated/note.md',
        summary: 'generated from test facts',
        ...(remove ? { remove: true } : { content: '# Generated note\n\nKeep this generated summary.\n' }),
      }],
    })))
    const author = '# Author rule\n\nKeep author text untouched.\n'
    await write(`${DOCS}/author.md`, author)
    const first = await callRefresh()
    expect(first.items.find(item => item.owner === 'generated')).toMatchObject({ outcome: 'created' })
    expect(await read('.dsh/workspace/generated/note.md')).toContain('Keep this generated summary.')

    remove = true
    const second = await callRefresh()
    const removed = second.items.find(item => item.owner === 'generated')
    expect(removed).toMatchObject({ path: '.dsh/workspace/generated/note.md', outcome: 'removed' })
    expect(removed?.archivePath).toBeDefined()
    expect(await read(removed!.archivePath!)).toContain('Keep this generated summary.')
    await expect(stat(join(project, '.dsh/workspace/generated/note.md'))).rejects.toThrow()
    expect(await read(`${DOCS}/author.md`)).toBe(author)
    dispose()

    await write('.dsh/workspace/generated/orphan.md', 'orphan\n')
    const third = await callRefresh()
    expect(third.items.some(item => item.owner === 'generated')).toBe(false)
    expect(await read('.dsh/workspace/generated/orphan.md')).toBe('orphan\n')
  })

  test('isolates a failing owner and rejects disowned targets', async () => {
    await mount()
    await write('.dsh/workspace/generated/existing.md', 'existing bytes\n')
    ctx!.fwkRefresh.registerOwner(ownerOf('broken', ['.dsh/workspace/generated/existing.md'], () => {
      throw new Error('source read failed')
    }))
    const result = await callRefresh()
    expect(result.items.find(item => item.owner === 'broken')).toMatchObject({
      path: '.dsh/workspace/generated/existing.md',
      outcome: 'blocked',
      reason: 'source read failed',
    })
    expect(await read('.dsh/workspace/generated/existing.md')).toBe('existing bytes\n')
    expect(result.items.find(item => item.owner === 'index')).toMatchObject({ outcome: 'created' })

    ctx!.fwkRefresh.registerOwner(ownerOf('disowned', ['.dsh/workspace/generated/allowed.md'], () => ({
      files: [{ path: '.dsh/workspace/generated/other.md', summary: 'wrong target', content: 'no' }],
    })))
    const disowned = await callRefresh()
    expect(disowned.items.find(item => item.owner === 'disowned')).toMatchObject({
      path: '.dsh/workspace/generated/other.md',
      outcome: 'blocked',
    })
    await expect(stat(join(project, '.dsh/workspace/generated/other.md'))).rejects.toThrow()
  })

  test('rejects symlinked and parent-escaping targets without touching external files', async () => {
    await mount()
    const outside = await mkdtemp(join(tmpdir(), 'dsh-fwk-outside-'))
    try {
      await write('.dsh/workspace/generated/escape.md', 'safe\n')
      await mkdir(join(project, '.dsh/workspace'), { recursive: true })
      await symlink(join(outside, 'index.md'), join(project, INDEX_PATH))
      await writeFile(join(outside, 'index.md'), 'outside index\n')
      const symlinked = await callRefresh()
      expect(symlinked.items.find(item => item.owner === 'index')).toMatchObject({ path: INDEX_PATH, outcome: 'blocked' })
      expect(await readFile(join(outside, 'index.md'), 'utf8')).toBe('outside index\n')

      ctx!.fwkRefresh.registerOwner(ownerOf('outside', ['.dsh/workspace/generated/escape.md'], () => ({
        files: [{ path: '../escape.md', summary: 'parent escape target', content: 'no' }],
      })))
      const escaped = await callRefresh()
      expect(escaped.items.find(item => item.owner === 'outside')).toMatchObject({ path: '../escape.md', outcome: 'blocked' })
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  test('serializes concurrent refresh calls on one workspace', async () => {
    await mount()
    const [first, second] = await Promise.all([callRefresh(), callRefresh()])
    const outcomes = [...first.items, ...second.items].map(item => item.outcome)
    expect(outcomes.filter(outcome => outcome === 'created')).toHaveLength(2)
    expect(outcomes.filter(outcome => outcome === 'unchanged')).toHaveLength(2)
    expect(await read('AGENTS.md')).toContain(GUIDE_BEGIN)
    expect(await read(INDEX_PATH)).toContain('# Workspace index')
  })
})

test('rules in workspace documents stay out of the native instruction baseline', async () => {
  await mount()
  provideWorkingDirectoryFixture(ctx!, project)
  const legacyRulePath = ['.dsh', 'rules', 'legacy.md'].join('/')
  await write('AGENTS.md', '# Project instructions\n\nUse the workspace index for detailed rules.\n')
  await write(`${DOCS}/rule.md`, '# Secret rule\n\nAlways use the arcane style.\n')
  await write(legacyRulePath, 'Legacy rule text must not load.\n')
  const FeatureService = (await import('@deepseek-ai/dsh-feature')).default
  await ctx!.plugin(FeatureService, { agentInstructions: true })
  const AgentInstructions = await import('@deepseek-ai/dsh-agent-instructions')
  await ctx!.plugin(AgentInstructions, { maxBytes: 64 * 1024 })
  const agent = await harness.create(SessionId('refresh-no-injection'), {}, { cwd: project })
  const { agentEvents } = await import('@deepseek-ai/dsh-agent')
  await agentEvents(ctx!, agent).waterfall(
    'agent/pre-step',
    { messages: [], turn: 1, step: 1, signal, modelSelection: { provider: 'test', model: 'test' } },
    async () => ({ kind: 'enter' as const, messages: [] }),
  )
  const messages = agent.inbox.nextStep.filter(message => message.source.kind === 'agent-instructions')
  const baseline = messages.map(message => message.content.map(block => block.type === 'text' ? block.text : '').join('\n')).join('\n')
  expect(baseline).toContain('Use the workspace index for detailed rules.')
  expect(baseline).not.toContain('Always use the arcane style.')
  expect(baseline).not.toContain('Legacy rule text must not load.')
  expect(baseline).not.toContain(legacyRulePath)
})
