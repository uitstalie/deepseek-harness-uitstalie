/**
 * Real-composition tests for the read-only FWK refresh validation shell and its
 * built-in project_overview item over isolated workspaces.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import type { Fiber } from '@deepseek-ai/cordis'
import { FsError } from '@deepseek-ai/dsh-fs'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { AgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import Dafeiyu from '@deepseek-ai/dsh-dafeiyu'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { WorkspaceId, type EnvironmentId } from '@deepseek-ai/dsh-workspace'
import * as Refresh from '../src/index.ts'
import { PROJECT_OVERVIEW_PASSED_MESSAGE } from '../src/project-overview.ts'
import type { RefreshItemRegistration } from '../src/index.ts'

const AGENTS_VALID = [
  '# AGENTS',
  '',
  '## Conventions',
  'Read [.dsh/workspace/index.md](.dsh/workspace/index.md) before changing conventions, because it maps workspace rules.',
  '',
  '## Layout',
  'Keep detailed rules in dedicated workspace documents under `.dsh/workspace/docs/`.',
  '',
].join('\n')

const DOC_VALID = '# Documentation style\n\nFollow the documented checks.\n'

const DOCS_DIR = '.dsh/workspace/docs'
const DOCS_LINK = 'docs'

const INDEX_VALID = [
  '# Workspace index',
  '',
  '## Documentation',
  '### Writing standards',
  `- [Documentation style](${DOCS_LINK}/writing-style.md): read before editing a published document.`,
  '',
].join('\n')

const ALL_RULES_TEXT = [
  '审查所有的面向agent的非结构化文本，包括项目设计文档，AGENTS.md或者CLAUDE.md，.dsh/下面的所有文档，找到那些可以被替换为固定测试项，代码，规范脚本，lint等的内容，然后通过评估证明那些文本是真的必要且符合当前现状的文本，应该被留在相关文档中。',
  '首先列出当前的所有文档的清单。记录其文字数量（而非token数量），并将按照以下方面进行分类',
  '1需要被删除的信息，包括错误引导，过期信息，重复信息，不符合现状的描述文档等',
  '2.可以被转换为测试和脚本的信息，比如代码规范，写作规范，校验规则，固定化动作，等等',
  '3.不可简化的信息，比如文笔规则，这种就无法转化为具体的脚本或者lint,但是是非常重要的信息，等等',
  '4.矛盾信息，比如拧巴的记忆文档，历史和现状冲突的信息，等等',
  '',
  '对于这些信息，列出你认为的判断和做法，然后以表格的形式交付给用户让用户判断是否进行操作。',
].join('\n')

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
let project: string
let projectB: string
let ctx: Context | undefined
let harness: AgentLoopTestHarness
let registry: TestRegistry
let root: Agent
let refreshFiber: Fiber

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-refresh-'))
  projectB = await mkdtemp(join(tmpdir(), 'dsh-refresh-b-'))
  await mkdir(join(project, '.git'), { recursive: true })
  await mkdir(join(projectB, '.git'), { recursive: true })
  vi.stubEnv('DSH_HOME', join(project, 'home'))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  if (ctx !== undefined) await ctx.fiber.dispose()
  ctx = undefined
  await rm(project, { recursive: true, force: true })
  await rm(projectB, { recursive: true, force: true })
})

let callCounter = 0
async function call(args: Record<string, unknown>, agent: Agent = root): Promise<ToolExecutionResult> {
  const batch = await ctx!.tools.execute({
    signal,
    calls: [{ type: 'tool-call', id: ToolCallId(`refresh-call-${String(++callCounter)}`), name: 'refresh', arguments: JSON.stringify(args) }],
    agent,
  })
  const result = batch.results[0]?.result
  if (result === undefined) throw new Error('tool refresh returned no result')
  return result
}

function text(result: ToolExecutionResult): string {
  return result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- callers name the result view type.
function valueOf<T extends object>(result: ToolExecutionResult): T {
  if (result.isError) throw new Error(text(result))
  const value = result.value
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('tool value is not an object')
  return value as T
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('value is not an object')
  return value as Record<string, unknown>
}

function asArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('value is not an array')
  return value
}

async function mount(): Promise<void> {
  ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  // oxlint-disable-next-line typescript/no-deprecated -- test composition mounts plugins directly.
  await ctx.plugin(LocalFileSystem, { cwd: project })
  const workspace = new TestWorkspace(WorkspaceId('ws-a'), project)
  const workspaceB = new TestWorkspace(WorkspaceId('ws-b'), projectB)
  registry = new TestRegistry([workspace, workspaceB])
  ctx.provide('workspaceRegistry', registry as never)
  // oxlint-disable-next-line typescript/no-deprecated -- test composition mounts plugins directly.
  await ctx.plugin(Dafeiyu)
  // oxlint-disable-next-line typescript/no-deprecated -- test composition mounts plugins directly.
  refreshFiber = await ctx.plugin(Refresh)
  harness = await mountAgentLoopTestHarness(ctx)
  root = await harness.create(SessionId('refresh-root'), {}, { cwd: project })
  workspace.sessionIds.push(String(root.id))
  await settle()
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
}

async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return
    await new Promise<void>((resolve) => { setTimeout(resolve, 1) })
  }
  throw new Error('condition was not met')
}

async function installReloadProbe(): Promise<() => Promise<void>> {
  let creates = 0
  ctx!.dafeiyu.register({
    id: 'reload-probe',
    create: () => {
      creates += 1
      return {}
    },
  })
  await settle()
  return async () => {
    const next = creates + 1
    ctx!.emit('app-boot/config-reload')
    await until(() => creates >= next)
    await until(() => ctx!.dafeiyu.status().find(entry => entry.id === 'refresh')?.state === 'active')
    await settle()
  }
}

async function write(relative: string, content: string | Uint8Array): Promise<void> {
  const full = join(project, relative)
  await mkdir(dirname(full), { recursive: true })
  await writeFile(full, content)
}

async function writeValidDocs(): Promise<void> {
  await write('AGENTS.md', AGENTS_VALID)
  await write('.dsh/workspace/index.md', INDEX_VALID)
  await write(`${DOCS_DIR}/writing-style.md`, DOC_VALID)
}

async function snapshot(rootDir: string): Promise<string[]> {
  const out: string[] = []
  async function walk(current: string, prefix: string): Promise<void> {
    let entries
    try { entries = await readdir(current, { withFileTypes: true }) } catch { return }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.name === '.git') continue
      if (entry.isDirectory()) {
        out.push(`dir:${rel}`)
        await walk(join(current, entry.name), rel)
        continue
      }
      const content = await readFile(join(current, entry.name))
      out.push(`file:${rel}:${content.toString('base64')}`)
    }
  }
  await walk(rootDir, '')
  return out
}

describe('refresh shell', () => {
  test('subagents can inspect and validate only their own workspace without writes', async () => {
    await writeValidDocs()
    await mount()
    const child = await ctx!.agents.create({
      sessionId: SessionId('refresh-child'),
      meta: { parentSession: root.id, origin: 'subagent', delegationDepth: 1, cwd: projectB },
    })
    try {
      expect(root.role).toBe('agent')
      expect(child.agent.role).toBe('subagent')
      expect(ctx!.tools.schemas(child.agent).map(tool => tool.name)).toContain('refresh')
      const before = await Promise.all([snapshot(project), snapshot(projectB)])
      expect(text(await call({ all: true }, child.agent))).toBe(ALL_RULES_TEXT)
      const item = 'project_overview'
      expect(valueOf(await call({ list: true }, child.agent))).toMatchObject({ kind: 'list' })
      expect(valueOf(await call({ help: true, item }, child.agent))).toMatchObject({ kind: 'help', item: { name: item } })
      expect(valueOf(await call({ item }, child.agent))).toMatchObject({ status: 'needs_changes' })
      expect(valueOf(await call({ item }))).toMatchObject({ status: 'ok' })
      expect(await Promise.all([snapshot(project), snapshot(projectB)])).toEqual(before)
    } finally {
      await child.dispose()
    }
  })

  test('list and help report validation items without reading or writing state', async () => {
    await mount()
    const before = await snapshot(project)
    const list = valueOf<Record<string, unknown>>(await call({ list: true }))
    expect(list['kind']).toBe('list')
    expect(valueOf<Record<string, unknown>>(await call({ all: false, list: true }))['kind']).toBe('list')
    expect(list['total']).toBe(1)
    const items = asArray(list['items']).map(asRecord)
    expect(items).toEqual([expect.objectContaining({ name: 'project_overview', owner: 'FWK' })])
    expect(typeof items[0]?.['description']).toBe('string')
    expect(items[0]).not.toHaveProperty('writingRules')

    const help = valueOf<Record<string, unknown>>(await call({ help: true, item: 'project_overview' }))
    expect(help['kind']).toBe('help')
    const item = asRecord(help['item'])
    expect(item['name']).toBe('project_overview')
    expect(item['owner']).toBe('FWK')
    expect(typeof item['description']).toBe('string')
    expect(asArray(item['parameters'])).toEqual([])
    expect(asArray(item['writingRules']).length).toBeGreaterThan(0)
    expect(await snapshot(project)).toEqual(before)

    expect((await call({ help: true })).isError).toBe(true)
    expect((await call({ help: true, item: 'missing_item' })).isError).toBe(true)
    expect((await call({ list: true, item: 'project_overview' })).isError).toBe(true)
    expect((await call({})).isError).toBe(true)
  })

  test('all returns the fixed rules verbatim without reading or writing workspace files', async () => {
    const stateText = '{ not json\n'
    await write('.dsh/state.json', stateText)
    await mount()
    const before = await snapshot(project)
    const readBytes = vi.spyOn(ctx!.fs, 'readBytes')
    const readText = vi.spyOn(ctx!.fs, 'readText')
    const writeText = vi.spyOn(ctx!.fs, 'writeText')

    const result = await call({ all: true })
    expect(result.isError).toBe(false)
    expect(text(result)).toBe(ALL_RULES_TEXT)
    expect(valueOf<Record<string, unknown>>(result)).toEqual({ kind: 'all', message: ALL_RULES_TEXT })
    expect(readBytes).not.toHaveBeenCalled()
    expect(readText).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
    expect(await snapshot(project)).toEqual(before)
    expect(await readFile(join(project, '.dsh/state.json'), 'utf8')).toBe(stateText)
  })

  test('all rejects every other refresh parameter', async () => {
    await mount()
    const conflicts: Record<string, unknown>[] = [
      { list: false },
      { list: true },
      { help: true },
      { item: 'project_overview' },
      { params: { files: [] } },
    ]
    for (const conflict of conflicts) {
      const result = await call({ all: true, ...conflict })
      expect(result.isError).toBe(true)
      expect(result.isError && result.error.info).toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
      expect(text(result)).toContain('all cannot be combined')
    }
  })

  test('missing documents report needs_changes with each missing target named', async () => {
    await mount()
    const before = await snapshot(project)
    const result = await call({ item: 'project_overview' })
    const value = valueOf<Record<string, unknown>>(result)
    expect(Object.keys(value).sort()).toEqual(['message', 'status'])
    expect(value['status']).toBe('needs_changes')
    const message = String(value['message'])
    expect(message).toContain('AGENTS.md: missing')
    expect(message).toContain('.dsh/workspace/index.md: missing')
    expect(message).toContain('Create AGENTS.md')
    expect(message).toContain('Create .dsh/workspace/index.md')
    expect(text(result)).toBe(message)
    expect(await snapshot(project)).toEqual(before)
    await expect(stat(join(project, '.dsh'))).rejects.toThrow()
  })

  test('valid documents pass with only status/message and linked document bodies are not read', async () => {
    await write('AGENTS.md', AGENTS_VALID)
    await write('.dsh/workspace/index.md', INDEX_VALID)
    await write(`${DOCS_DIR}/writing-style.md`, new Uint8Array([0, 0xff, 0xfe]))
    await mount()
    const agentsBefore = await readFile(join(project, 'AGENTS.md'))
    const indexBefore = await readFile(join(project, '.dsh/workspace/index.md'))
    const readSpy = vi.spyOn(ctx!.fs, 'readBytes')
    const result = await call({ item: 'project_overview' })
    const value = valueOf<Record<string, unknown>>(result)
    expect(value).toEqual({ status: 'ok', message: PROJECT_OVERVIEW_PASSED_MESSAGE })
    expect(readSpy).toHaveBeenCalledTimes(2)
    expect(await readFile(join(project, 'AGENTS.md'))).toEqual(agentsBefore)
    expect(await readFile(join(project, '.dsh/workspace/index.md'))).toEqual(indexBefore)
    await expect(stat(join(project, '.dsh/state.json'))).rejects.toThrow()
  })

  test('lint violations report file, line, rule, and fix; retry after correction passes', async () => {
    await write('AGENTS.md', '# AGENTS\n\n## Conventions\nKeep this guide brief.\n')
    await write('.dsh/workspace/index.md', INDEX_VALID)
    await write(`${DOCS_DIR}/writing-style.md`, DOC_VALID)
    await mount()
    const failed = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(failed['status']).toBe('needs_changes')
    const message = String(failed['message'])
    expect(message).toContain('AGENTS.md')
    expect(message).toContain('[P6]')
    expect(message).toContain('Add a Markdown link to .dsh/workspace/index.md')
    expect(message).toContain('Writing rules:')
    await expect(stat(join(project, '.dsh/state.json'))).rejects.toThrow()
    expect(await readFile(join(project, 'AGENTS.md'), 'utf8')).toContain('Keep this guide brief.')

    await write('AGENTS.md', AGENTS_VALID)
    const passed = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(passed).toEqual({ status: 'ok', message: PROJECT_OVERVIEW_PASSED_MESSAGE })
    expect(await readFile(join(project, 'AGENTS.md'), 'utf8')).toBe(AGENTS_VALID)
  })

  test('P8 link targets are probed for existence without reading their bodies or leaving the workspace', async () => {
    await write('AGENTS.md', AGENTS_VALID)
    await write('.dsh/workspace/index.md', `# Workspace index\n\n- [Missing](${DOCS_LINK}/missing.md): read it.\n`)
    await mount()
    const readSpy = vi.spyOn(ctx!.fs, 'readBytes')
    const missing = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(missing['status']).toBe('needs_changes')
    const missingMessage = String(missing['message'])
    expect(missingMessage).toContain('.dsh/workspace/index.md line 3 [P8]')
    expect(missingMessage).toContain(`${DOCS_DIR}/missing.md`)
    expect(readSpy).toHaveBeenCalledTimes(2)

    await write('.dsh/workspace/index.md', '# Workspace index\n\n- [Escape](../../../../etc/passwd): read it.\n')
    readSpy.mockClear()
    const escaping = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(escaping['status']).toBe('needs_changes')
    expect(String(escaping['message'])).toContain('escapes the workspace')
    expect(readSpy).toHaveBeenCalledTimes(2)

    await write('.dsh/workspace/index.md', '# Workspace index\n\n- [Agents](../../AGENTS.md): read it.\n')
    readSpy.mockClear()
    const outside = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(outside['status']).toBe('needs_changes')
    expect(String(outside['message'])).toContain('does not resolve under .dsh/workspace/docs/')
    expect(readSpy).toHaveBeenCalledTimes(2)

    await write('.dsh/workspace/index.md', `# Workspace index\n\n- [Style](${DOCS_LINK}/style.md): read it.\n`)
    await write(`${DOCS_DIR}/style.md`, new Uint8Array([0, 0xff]))
    readSpy.mockClear()
    const existing = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(existing).toEqual({ status: 'ok', message: PROJECT_OVERVIEW_PASSED_MESSAGE })
    expect(readSpy).toHaveBeenCalledTimes(2)
  })

  test('an existing .dsh/state.json is neither read, written, nor deleted', async () => {
    await writeValidDocs()
    const stateText = '{ not json\n'
    await write('.dsh/state.json', stateText)
    await mount()
    const readTextSpy = vi.spyOn(ctx!.fs, 'readText')
    const writeTextSpy = vi.spyOn(ctx!.fs, 'writeText')
    const result = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(result).toEqual({ status: 'ok', message: PROJECT_OVERVIEW_PASSED_MESSAGE })
    expect(readTextSpy).not.toHaveBeenCalled()
    expect(writeTextSpy).not.toHaveBeenCalled()
    expect(await readFile(join(project, '.dsh/state.json'), 'utf8')).toBe(stateText)
  })

  test('read failures and internal errors are tool errors, not needs_changes', async () => {
    await writeValidDocs()
    await mount()
    const source = ctx!.fs.readBytes.bind(ctx!.fs)
    ctx!.fs.readBytes = async () => { throw new FsError('read failed', 'FS_IO_ERROR') }
    try {
      const failed = await call({ item: 'project_overview' })
      expect(failed.isError).toBe(true)
      expect(failed.isError && failed.error.info).toMatchObject({ name: 'FsError', code: 'FS_IO_ERROR' })
      expect(text(failed)).not.toContain('project_overview needs changes')
    } finally {
      ctx!.fs.readBytes = source
    }

    await rm(join(project, 'AGENTS.md'))
    await mkdir(join(project, 'AGENTS.md'))
    const directory = await call({ item: 'project_overview' })
    expect(directory.isError).toBe(true)
    expect(directory.isError && directory.error.info).toMatchObject({ name: 'RefreshToolError', code: 'REFRESH_TARGET_INVALID' })
  })

  test('project_overview rejects item parameters and the shell handles unknown items', async () => {
    await writeValidDocs()
    await mount()
    const withParams = await call({ item: 'project_overview', params: { files: [] } })
    expect(withParams.isError).toBe(true)
    expect(withParams.isError && withParams.error.info).toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
    expect(text(withParams)).toContain('takes no parameters')
    const unknown = await call({ item: 'other_item' })
    expect(unknown.isError).toBe(true)
    expect(unknown.isError && unknown.error.info).toMatchObject({ name: 'RefreshToolError', code: 'REFRESH_ITEM_UNKNOWN' })
    expect(text(unknown)).toContain('unknown refresh item')
  })
})

describe('refresh item registration and routing', () => {
  test('registered items appear in list/help, receive raw params, return status/message, and dispose cleanly', async () => {
    await mount()
    const service = ctx!.get('refresh')
    expect(service).toBeDefined()
    const seen: Record<string, unknown>[] = []
    const item: RefreshItemRegistration = {
      name: 'sample_item',
      owner: 'TEST',
      description: 'Sample owner item for routing tests.',
      parameters: [{ name: 'payload', type: 'json', required: true, description: 'Opaque item payload.' }],
      writingRules: ['Sample rule.'],
      async execute(invocation) {
        seen.push({
          params: invocation.params,
          workspace: invocation.workspace,
          sessionId: String(invocation.session.id),
        })
        const payload = invocation.params
        if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
          throw new Error('sample_item requires an object payload')
        }
        return { status: 'needs_changes', message: 'sample message' }
      },
    }
    const dispose = service!.register(item)
    const list = valueOf<Record<string, unknown>>(await call({ list: true }))
    expect(list['total']).toBe(2)
    const names = asArray(list['items']).map(entry => asRecord(entry)['name'])
    expect(names).toEqual(['project_overview', 'sample_item'])

    const help = valueOf<Record<string, unknown>>(await call({ help: true, item: 'sample_item' }))
    const helpItem = asRecord(help['item'])
    expect(helpItem['owner']).toBe('TEST')
    expect(asArray(helpItem['parameters'])).toEqual([expect.objectContaining({ name: 'payload', required: true })])
    expect(asArray(helpItem['writingRules'])).toEqual(['Sample rule.'])

    const payload = { nested: [1, true, 'x'], keep: 'exact' }
    const routedResult = await call({ item: 'sample_item', params: payload })
    const routed = valueOf<Record<string, unknown>>(routedResult)
    expect(routed).toEqual({ status: 'needs_changes', message: 'sample message' })
    expect(text(routedResult)).toBe('sample message')
    expect(seen[0]?.['params']).toEqual(payload)
    expect(asRecord(seen[0]?.['workspace'])['path']).toBe(project)
    expect(seen[0]?.['sessionId']).toBe(String(root.id))

    const bad = await call({ item: 'sample_item', params: 'not-an-object' })
    expect(bad.isError).toBe(true)
    expect(text(bad)).toContain('sample_item requires an object payload')

    expect(() => service!.register({ ...item })).toThrow(/already registered/)

    dispose()
    const afterDispose = valueOf<Record<string, unknown>>(await call({ list: true }))
    expect(afterDispose['total']).toBe(1)
    expect((await call({ item: 'sample_item' })).isError).toBe(true)
    expect((await call({ help: true, item: 'sample_item' })).isError).toBe(true)
  })

  test('item calls are not serialized by a workspace queue', async () => {
    await mount()
    const service = ctx!.get('refresh')
    let active = 0
    let peak = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    service!.register({
      name: 'parallel_item',
      owner: 'TEST',
      description: 'Concurrency probe.',
      async execute() {
        active += 1
        peak = Math.max(peak, active)
        await gate
        active -= 1
        return { status: 'ok', message: 'done' }
      },
    })
    const firstCall = call({ item: 'parallel_item' })
    const secondCall = call({ item: 'parallel_item' })
    await vi.waitFor(() => { expect(active).toBe(2) })
    expect(peak).toBe(2)
    release()
    const [first, second] = await Promise.all([firstCall, secondCall])
    expect(valueOf<Record<string, unknown>>(first)).toEqual({ status: 'ok', message: 'done' })
    expect(valueOf<Record<string, unknown>>(second)).toEqual({ status: 'ok', message: 'done' })
  })
})

describe('refresh reload and unload lifecycle', () => {
  test('config reload keeps the built-in item registered and callable across repeated reloads', async () => {
    await writeValidDocs()
    await mount()
    const reload = await installReloadProbe()
    expect(valueOf<Record<string, unknown>>(await call({ list: true }))['total']).toBe(1)

    for (let cycle = 1; cycle <= 3; cycle += 1) {
      await reload()
      const list = valueOf<Record<string, unknown>>(await call({ list: true }))
      expect(list['total']).toBe(1)
      const names = asArray(list['items']).map(entry => asRecord(entry)['name'])
      expect(names).toEqual(['project_overview'])

      const help = valueOf<Record<string, unknown>>(await call({ help: true, item: 'project_overview' }))
      const item = asRecord(help['item'])
      expect(item['name']).toBe('project_overview')
      expect(item['owner']).toBe('FWK')
      expect(asArray(item['parameters'])).toEqual([])

      const result = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
      expect(result).toEqual({ status: 'ok', message: PROJECT_OVERVIEW_PASSED_MESSAGE })
      void cycle
    }
    expect(ctx!.dafeiyu.status().filter(entry => entry.id === 'refresh')).toEqual([
      expect.objectContaining({ state: 'active' }),
    ])
  })

  test('external item registrations survive reload without duplicating built-ins', async () => {
    await mount()
    const reload = await installReloadProbe()
    const service = ctx!.get('refresh')
    const dispose = service!.register({
      name: 'sample_item',
      owner: 'TEST',
      description: 'Reload probe item.',
      async execute() { return { status: 'ok', message: 'ok' } },
    })
    await reload()
    const list = valueOf<Record<string, unknown>>(await call({ list: true }))
    expect(list['total']).toBe(2)
    expect(asArray(list['items']).map(entry => asRecord(entry)['name'])).toEqual(['project_overview', 'sample_item'])
    expect((await call({ item: 'sample_item' })).isError).toBe(false)
    expect(() => service!.register({
      name: 'project_overview',
      owner: 'TEST',
      description: 'Duplicate built-in item.',
      async execute() { return { status: 'ok', message: 'ok' } },
    })).toThrow(/already registered/)

    dispose()
    await reload()
    const after = valueOf<Record<string, unknown>>(await call({ list: true }))
    expect(after['total']).toBe(1)
    expect(asArray(after['items']).map(entry => asRecord(entry)['name'])).toEqual(['project_overview'])
    expect((await call({ item: 'sample_item' })).isError).toBe(true)
  })

  test('unloading the plugin withdraws the tool and disposes the registry', async () => {
    await mount()
    const service = ctx!.get('refresh')!
    expect(ctx!.tools.get('refresh', root)).toBeDefined()
    await refreshFiber.dispose()
    await until(() => ctx!.tools.get('refresh', root) === undefined)
    expect(ctx!.dafeiyu.status().some(entry => entry.id === 'refresh')).toBe(false)
    expect(() => service.register({
      name: 'after_unload',
      owner: 'TEST',
      description: 'Registration after unload must fail.',
      async execute() { return { status: 'ok', message: 'ok' } },
    })).toThrow(/disposed/)
    await refreshFiber.dispose()

    // oxlint-disable-next-line typescript/no-deprecated -- test composition mounts plugins directly.
    await ctx!.plugin(Refresh)
    await until(() => ctx!.tools.get('refresh', root) !== undefined)
    const list = valueOf<Record<string, unknown>>(await call({ list: true }))
    expect(list['total']).toBe(1)
    expect(() => service.register({
      name: 'stale_service',
      owner: 'TEST',
      description: 'The previous plugin instance registry stays disposed.',
      async execute() { return { status: 'ok', message: 'ok' } },
    })).toThrow(/disposed/)
  })
})
