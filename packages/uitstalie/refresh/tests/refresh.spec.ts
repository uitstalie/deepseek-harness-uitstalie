/**
 * Real-composition tests for the validate-only FWK refresh shell, the built-in
 * project_overview item, and `.dsh/state.json` entries over isolated workspaces.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import type { Fiber } from '@deepseek-ai/cordis'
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

const INDEX_VALID = [
  '# Workspace index',
  '',
  '## Documentation',
  '### Writing standards',
  '- [Documentation style](docs/writing-style.md): read before editing a published document.',
  '',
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
  await write('.dsh/workspace/docs/writing-style.md', DOC_VALID)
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

async function readState(): Promise<Record<string, unknown>> {
  const value: unknown = JSON.parse(await readFile(join(project, '.dsh', 'state.json'), 'utf8'))
  return asRecord(value)
}

function expectedDigest(files: Record<string, string>): string {
  const records: string[] = []
  for (const [path, content] of Object.entries(files)) records.push(`file:${path}:${createHash('sha256').update(content, 'utf8').digest('hex')}`)
  if (files['AGENTS.md'] !== undefined && files['.dsh/workspace/index.md'] !== undefined) {
    records.push('dir:.dsh/workspace')
    records.push('dir:.dsh/workspace/docs')
  }
  records.sort()
  return createHash('sha256').update(records.join('\n'), 'utf8').digest('hex')
}

describe('refresh shell', () => {
  test('list and help report the built-in item without writing files or state', async () => {
    await mount()
    const before = await snapshot(project)
    const list = valueOf<Record<string, unknown>>(await call({ list: true }))
    expect(list['kind']).toBe('list')
    expect(list['total']).toBe(1)
    const items = asArray(list['items']).map(asRecord)
    expect(items).toEqual([expect.objectContaining({ name: 'project_overview', owner: 'FWK' })])
    expect(typeof items[0]?.['description']).toBe('string')

    const help = valueOf<Record<string, unknown>>(await call({ help: true, item: 'project_overview' }))
    expect(help['kind']).toBe('help')
    const item = asRecord(help['item'])
    expect(item['name']).toBe('project_overview')
    expect(item['owner']).toBe('FWK')
    expect(asArray(item['parameters'])).toEqual([])
    expect(asArray(item['writingRules']).length).toBeGreaterThan(0)
    expect(await snapshot(project)).toEqual(before)

    expect((await call({ help: true })).isError).toBe(true)
    expect((await call({ help: true, item: 'missing_item' })).isError).toBe(true)
    expect((await call({ list: true, item: 'project_overview' })).isError).toBe(true)
    expect((await call({})).isError).toBe(true)
  })

  test('missing documents report missing and create nothing', async () => {
    await mount()
    const before = await snapshot(project)
    const result = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(result['valid']).toBe(false)
    const targets = asArray(result['targets']).map(asRecord)
    expect(targets.map(target => [target['path'], target['outcome']])).toEqual([
      ['AGENTS.md', 'missing'],
      ['.dsh/workspace/index.md', 'missing'],
    ])
    for (const target of targets) {
      const diagnostic = asRecord(asArray(target['diagnostics'])[0])
      expect(diagnostic['path']).toBe(target['path'])
      expect(typeof diagnostic['message']).toBe('string')
      expect(typeof diagnostic['guidance']).toBe('string')
    }
    const state = asRecord(result['state'])
    expect(state['comparison']).toBe('unrecorded')
    expect(state['updated']).toBe(false)
    expect(await snapshot(project)).toEqual(before)
    await expect(stat(join(project, '.dsh'))).rejects.toThrow()
  })

  test('valid documents pass, record the exact digest, and documents stay byte-identical', async () => {
    await writeValidDocs()
    await mount()
    const agentsBefore = await readFile(join(project, 'AGENTS.md'))
    const indexBefore = await readFile(join(project, '.dsh/workspace/index.md'))
    const result = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(result['valid']).toBe(true)
    const targets = asArray(result['targets']).map(asRecord)
    expect(targets.map(target => target['outcome'])).toEqual(['valid', 'valid'])
    const state = asRecord(result['state'])
    expect(state['comparison']).toBe('unrecorded')
    expect(state['updated']).toBe(true)
    expect(await readFile(join(project, 'AGENTS.md'))).toEqual(agentsBefore)
    expect(await readFile(join(project, '.dsh/workspace/index.md'))).toEqual(indexBefore)
    const stored = await readState()
    expect(stored['version']).toBe(1)
    const entry = asRecord(asRecord(stored['subcommands'])['project_overview'])
    const expected = expectedDigest({
      'AGENTS.md': AGENTS_VALID,
      '.dsh/workspace/index.md': INDEX_VALID,
      '.dsh/workspace/docs/writing-style.md': DOC_VALID,
    })
    expect(entry['sha256']).toBe(expected)
    expect(state['sha256']).toBe(expected)
    expect(typeof entry['updatedAt']).toBe('string')
  })

  test('lint violation returns diagnostics; ordinary file correction and retry turns valid', async () => {
    await write('AGENTS.md', '# AGENTS\n\n## Conventions\nKeep this guide brief.\n')
    await write('.dsh/workspace/index.md', INDEX_VALID)
    await write('.dsh/workspace/docs/writing-style.md', DOC_VALID)
    await mount()
    const failed = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(failed['valid']).toBe(false)
    const targets = asArray(failed['targets']).map(asRecord)
    expect(asRecord(targets[0])['outcome']).toBe('rule-violation')
    const diagnostics = asArray(asRecord(targets[0])['diagnostics']).map(asRecord)
    expect(diagnostics.some(diagnostic => diagnostic['ruleId'] === 'P6')).toBe(true)
    expect(diagnostics.every(diagnostic => typeof diagnostic['guidance'] === 'string')).toBe(true)
    expect(asRecord(failed['state'])['updated']).toBe(false)
    await expect(stat(join(project, '.dsh', 'state.json'))).rejects.toThrow()
    expect(await readFile(join(project, 'AGENTS.md'), 'utf8')).toContain('Keep this guide brief.')

    await write('AGENTS.md', AGENTS_VALID)
    const passed = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(passed['valid']).toBe(true)
    expect(asRecord(passed['state'])['updated']).toBe(true)
    expect((await readState())['version']).toBe(1)
    expect(await readFile(join(project, 'AGENTS.md'), 'utf8')).toBe(AGENTS_VALID)
  })

  test('unchanged validation writes nothing, including state.json; external edits are detected', async () => {
    await writeValidDocs()
    await mount()
    const first = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(asRecord(first['state'])['updated']).toBe(true)
    const stateBefore = await readFile(join(project, '.dsh', 'state.json'))
    const writeSpy = vi.spyOn(ctx!.fs, 'writeText')
    const second = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(second['valid']).toBe(true)
    expect(asRecord(second['state'])['comparison']).toBe('matched')
    expect(asRecord(second['state'])['updated']).toBe(false)
    expect(writeSpy).not.toHaveBeenCalled()
    expect(await readFile(join(project, '.dsh', 'state.json'))).toEqual(stateBefore)
    writeSpy.mockRestore()

    // External edit inside .dsh/workspace/docs changes coverage only.
    await write('.dsh/workspace/docs/writing-style.md', '# Documentation style\n\nUpdated guidance.\n')
    const external = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(external['valid']).toBe(true)
    expect(asRecord(external['state'])['comparison']).toBe('changed')
    expect(asRecord(external['state'])['updated']).toBe(true)
    const updatedState = await readState()
    const updatedEntry = asRecord(asRecord(updatedState['subcommands'])['project_overview'])
    expect(updatedEntry['sha256']).toBe(asRecord(external['state'])['sha256'])

    // A later violation detects changed coverage but leaves the state entry untouched.
    const indexBad = '# Workspace index\n\n- No link here\n'
    await write('.dsh/workspace/index.md', indexBad)
    const stateBeforeBad = await readFile(join(project, '.dsh', 'state.json'))
    const bad = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(bad['valid']).toBe(false)
    expect(asRecord(bad['state'])['comparison']).toBe('changed')
    expect(asRecord(bad['state'])['updated']).toBe(false)
    expect(await readFile(join(project, '.dsh', 'state.json'))).toEqual(stateBeforeBad)
    const failedTargets = asArray(bad['targets']).map(asRecord)
    expect(asRecord(failedTargets[1])['outcome']).toBe('rule-violation')
  })

  test('state format errors fail explicitly without touching documents or state', async () => {
    await writeValidDocs()
    await write('.dsh/state.json', '{ not json\n')
    await mount()
    const before = await snapshot(project)
    const badJson = await call({ item: 'project_overview' })
    expect(badJson.isError).toBe(true)
    expect(text(badJson)).toContain('.dsh/state.json')
    expect(await snapshot(project)).toEqual(before)

    for (const content of [
      JSON.stringify({ version: 2, subcommands: {} }),
      JSON.stringify({ version: 1, subcommands: [] }),
      JSON.stringify({ version: 1, subcommands: { project_overview: { updatedAt: '2026-01-01T00:00:00Z' } } }),
      JSON.stringify({ version: 1, subcommands: { project_overview: { sha256: 'abc', updatedAt: '2026-01-01T00:00:00Z' } } }),
      JSON.stringify({ version: 1, subcommands: { project_overview: { sha256: 'a'.repeat(64) } } }),
    ]) {
      await write('.dsh/state.json', content)
      const failed = await call({ item: 'project_overview' })
      expect(failed.isError).toBe(true)
      expect(text(failed)).toContain('.dsh/state.json')
      expect(await readFile(join(project, '.dsh', 'state.json'), 'utf8')).toBe(content)
    }
  })

  test('state write failure is explicit and leaves the entry and documents unchanged', async () => {
    await writeValidDocs()
    await mount()
    const docsBefore = await snapshot(project)
    const original = ctx!.fs.writeText.bind(ctx!.fs)
    ctx!.fs.writeText = async () => { throw new Error('disk full') }
    try {
      const failed = await call({ item: 'project_overview' })
      expect(failed.isError).toBe(true)
      expect(text(failed)).toContain('.dsh/state.json')
      expect(text(failed)).toContain('disk full')
    } finally {
      ctx!.fs.writeText = original
    }
    await expect(stat(join(project, '.dsh', 'state.json'))).rejects.toThrow()
    const after = await snapshot(project)
    expect(after).toEqual(docsBefore.filter(entry => !entry.includes('state.json')))
  })

  test('other subcommand entries and version are preserved when project_overview updates its own entry', async () => {
    await writeValidDocs()
    const otherEntry = { sha256: 'a'.repeat(64), updatedAt: '2026-01-01T00:00:00Z' }
    const ownOld = { sha256: 'b'.repeat(64), updatedAt: '2026-01-01T00:00:00Z' }
    await write('.dsh/state.json', JSON.stringify({
      version: 1,
      subcommands: { other_item: otherEntry, project_overview: ownOld },
      extra_top_level: 'keep me',
    }, null, 2))
    await mount()
    const result = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(result['valid']).toBe(true)
    expect(asRecord(result['state'])['comparison']).toBe('changed')
    expect(asRecord(result['state'])['updated']).toBe(true)
    const stored = await readState()
    expect(stored['version']).toBe(1)
    expect(stored['extra_top_level']).toBe('keep me')
    const subcommands = asRecord(stored['subcommands'])
    expect(subcommands['other_item']).toEqual(otherEntry)
    const own = asRecord(subcommands['project_overview'])
    expect(own['sha256']).toBe(asRecord(result['state'])['sha256'])
    expect(own['sha256']).not.toBe(ownOld.sha256)
  })

  test('a validation failure never updates the state entry even after coverage changed', async () => {
    await writeValidDocs()
    await mount()
    await call({ item: 'project_overview' })
    const stateBefore = await readFile(join(project, '.dsh', 'state.json'))
    await write('.dsh/workspace/docs/writing-style.md', '# Updated\n\nChanged content.\n')
    await write('AGENTS.md', '# AGENTS\n\n## Conventions\nNo link now.\n')
    const result = valueOf<Record<string, unknown>>(await call({ item: 'project_overview' }))
    expect(result['valid']).toBe(false)
    expect(asRecord(result['state'])['comparison']).toBe('changed')
    expect(asRecord(result['state'])['updated']).toBe(false)
    expect(await readFile(join(project, '.dsh', 'state.json'))).toEqual(stateBefore)
  })

  test('project_overview rejects item parameters and the item shell handles unknown items', async () => {
    await writeValidDocs()
    await mount()
    const withParams = await call({ item: 'project_overview', params: { files: [] } })
    expect(withParams.isError).toBe(true)
    expect(text(withParams)).toContain('takes no parameters')
    const unknown = await call({ item: 'other_item' })
    expect(unknown.isError).toBe(true)
    expect(text(unknown)).toContain('unknown refresh item')
  })
})

describe('refresh item registration and routing', () => {
  test('registered items appear in list/help, receive raw params, and dispose cleanly with isolation rules', async () => {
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
      ownedPaths: ['sample.md'],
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
        return { echoed: payload }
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

    const payload = { nested: [1, true, 'x'], keep: 'exact' }
    const routed = valueOf<Record<string, unknown>>(await call({ item: 'sample_item', params: payload }))
    expect(routed['echoed']).toEqual(payload)
    expect(seen[0]?.['params']).toEqual(payload)
    expect(asRecord(seen[0]?.['workspace'])['path']).toBe(project)
    expect(seen[0]?.['sessionId']).toBe(String(root.id))

    const bad = await call({ item: 'sample_item', params: 'not-an-object' })
    expect(bad.isError).toBe(true)
    expect(text(bad)).toContain('sample_item requires an object payload')

    expect(() => service!.register({ ...item })).toThrow(/already registered/)
    expect(() => service!.register({ ...item, name: 'overlap_item', ownedPaths: ['AGENTS.md'] })).toThrow(/overlap/)
    expect(() => service!.register({ ...item, name: 'overlap_dup', ownedPaths: ['sample.md'] })).toThrow(/overlap/)

    dispose()
    const afterDispose = valueOf<Record<string, unknown>>(await call({ list: true }))
    expect(afterDispose['total']).toBe(1)
    expect((await call({ item: 'sample_item' })).isError).toBe(true)
    expect((await call({ help: true, item: 'sample_item' })).isError).toBe(true)
  })

  test('two item calls in the same workspace are serialized', async () => {
    await mount()
    const service = ctx!.get('refresh')
    let active = 0
    let peak = 0
    const order: number[] = []
    service!.register({
      name: 'serial_item',
      owner: 'TEST',
      description: 'Serialization probe.',
      ownedPaths: ['serial.md'],
      async execute(invocation) {
        const params = asRecord(invocation.params)
        const id = typeof params['id'] === 'number' ? params['id'] : -1
        active += 1
        peak = Math.max(peak, active)
        order.push(id)
        await new Promise(resolve => setTimeout(resolve, 25))
        active -= 1
        return { id }
      },
    })
    const firstCall = call({ item: 'serial_item', params: { id: 1 } })
    await new Promise(resolve => setTimeout(resolve, 5))
    const secondCall = call({ item: 'serial_item', params: { id: 2 } })
    const [first, second] = await Promise.all([firstCall, secondCall])
    expect(valueOf<Record<string, unknown>>(first)['id']).toBe(1)
    expect(valueOf<Record<string, unknown>>(second)['id']).toBe(2)
    expect(peak).toBe(1)
    expect(order).toEqual([1, 2])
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
      expect(result['valid']).toBe(true)
      const state = asRecord(result['state'])
      expect(state['comparison']).toBe(cycle === 1 ? 'unrecorded' : 'matched')
      expect(state['updated']).toBe(cycle === 1)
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
      ownedPaths: ['sample.md'],
      async execute() { return { ok: true } },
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
      async execute() { return {} },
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
      async execute() { return {} },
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
      async execute() { return {} },
    })).toThrow(/disposed/)
  })
})
