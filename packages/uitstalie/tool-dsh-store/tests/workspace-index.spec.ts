/**
 * `workspace_index`: capability defaults, generated index/structure files,
 * marker maintenance, scope dispatch, check problems, freshness, and writes.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { SandboxPolicyService } from '@deepseek-ai/dsh-sandbox-policy'
import { SessionId } from '@deepseek-ai/dsh-session'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import Dafeiyu from '@deepseek-ai/dsh-dafeiyu'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
  type AgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import * as Store from '../src/index.ts'
import * as StoreAtom from '@deepseek-ai/dsh-store-atom'
import {
  assertWorkspaceStructureScope,
  runWorkspaceIndex,
  type WorkspaceIndexRuntime,
} from '../src/workspace-index.ts'
import type {
  WorkspaceIndexCheckValue,
  WorkspaceIndexRefreshValue,
  WorkspaceIndexStatusValue,
} from '../src/workspace-index-types.ts'

const signal = new AbortController().signal
const NOW = new Date('2026-12-18T21:05:00+08:00')
const LATER = new Date('2026-12-18T22:05:00+08:00')

let parent: string
let home: string
let contexts: Context[]
let callCounter = 0

beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), 'dsh-wi-parent-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-wi-home-'))
  contexts = []
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(parent, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

interface WorkspaceOptions {
  readonly id?: string
  readonly commit?: string
  readonly agents?: string
  readonly packageJson?: string
  readonly extraDirs?: readonly string[]
}

interface FixtureWorkspace {
  readonly id: string
  readonly path: string
}

/** Create one project-like workspace directory with a readable fake git HEAD. */
async function createWorkspace(name: string, options: WorkspaceOptions = {}): Promise<FixtureWorkspace> {
  const root = join(parent, name)
  const base = basename(root)
  const commit = options.commit ?? `${'a'.repeat(39)}1`
  await mkdir(join(root, '.git', 'refs', 'heads'), { recursive: true })
  await writeFile(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  await writeFile(join(root, '.git', 'refs', 'heads', 'main'), `${commit}\n`)
  await writeFile(join(root, 'README.md'), `# ${base}\n\n${base} workspace summary paragraph.\n`)
  await writeFile(join(root, 'AGENTS.md'), options.agents ?? `# ${base}\n\n${base} workspace summary.\n`)
  await writeFile(join(root, 'package.json'), options.packageJson ?? JSON.stringify({
    scripts: { test: 'vitest', lint: 'eslint', typecheck: 'tsc' },
  }))
  await mkdir(join(root, 'docs'), { recursive: true })
  await writeFile(join(root, 'docs', 'architecture.md'), '# Architecture\n')
  await mkdir(join(root, 'src'), { recursive: true })
  await writeFile(join(root, 'src', 'index.ts'), 'export {}\n')
  for (const directory of options.extraDirs ?? []) await mkdir(join(root, directory), { recursive: true })
  return {
    id: options.id ?? `${base === 'alpha' ? '11111111' : base === 'beta' ? '22222222' : '33333333'}-0000-4000-8000-000000000000`,
    path: root,
  }
}

/** Mount the plugin stack with a workspace-registry stub and one Agent. */
async function mount(
  cwd: string,
  registry: readonly FixtureWorkspace[],
  options: {
    readonly capabilities?: Record<string, { readonly enabled: boolean }>
    readonly mode?: 'read-only' | 'workspace-write'
    readonly indexRoot?: string
    readonly withoutRegistry?: boolean
  } = {},
): Promise<{ ctx: Context; agent: Agent; harness: AgentLoopTestHarness }> {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(LocalFileSystem, { cwd })
  if (options.mode !== undefined) await ctx.plugin(SandboxPolicyService, { mode: options.mode, workspaceRoot: cwd })
  const harness = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(StoreAtom, {})
  if (options.withoutRegistry !== true) {
    ctx.provide('workspaceRegistry', {
      list: () => registry.map(item => ({
        id: item.id, path: item.path, title: item.path, defaultEnvironmentId: item.path,
      })),
      environments: { mainDirectory: (environmentId: unknown) => String(environmentId) },
      get: () => undefined,
    } as never)
  }
  await ctx.plugin(Dafeiyu, options.capabilities === undefined ? {} : { capabilities: options.capabilities })
  await ctx.plugin(Store, { indexRoot: options.indexRoot ?? home })
  const agent = await harness.create(SessionId(`wi-${++callCounter}`), {}, { cwd })
  return { ctx, agent, harness }
}

/** Runtime bound to one mounted context and the temporary index root. */
function runtime(ctx: Context, now: () => Date = () => NOW): WorkspaceIndexRuntime {
  return { ctx, store: ctx.dshStore, indexRoot: home, now }
}

/** Invoke the registered tool through the real runtime. */
async function toolCall(ctx: Context, agent: Agent, args: Record<string, unknown>): Promise<ToolExecutionResult> {
  const batch = await ctx.tools.execute({
    signal,
    calls: [{
      type: 'tool-call',
      id: ToolCallId(`wi-call-${++callCounter}`),
      name: 'workspace_index',
      arguments: JSON.stringify(args),
    }],
    agent,
  })
  const result = batch.results[0]?.result
  if (result === undefined) throw new Error('workspace_index settled no result')
  return result
}

async function refresh(
  rt: WorkspaceIndexRuntime,
  agent: Agent,
  args: { readonly scope?: 'global' | 'workspace' | 'all'; readonly dryRun?: boolean; readonly maxEntries?: number } = {},
): Promise<WorkspaceIndexRefreshValue> {
  const value = await runWorkspaceIndex(rt, agent.session, { action: 'refresh', ...args }, signal)
  if (value.action !== 'refresh') throw new Error('expected refresh value')
  return value
}

async function check(rt: WorkspaceIndexRuntime, agent: Agent, scope?: 'global' | 'workspace' | 'all'): Promise<WorkspaceIndexCheckValue> {
  const value = await runWorkspaceIndex(rt, agent.session, { action: 'check', ...(scope === undefined ? {} : { scope }) }, signal)
  if (value.action !== 'check') throw new Error('expected check value')
  return value
}

async function status(rt: WorkspaceIndexRuntime, agent: Agent, scope?: 'global' | 'workspace' | 'all'): Promise<WorkspaceIndexStatusValue> {
  const value = await runWorkspaceIndex(rt, agent.session, { action: 'status', ...(scope === undefined ? {} : { scope }) }, signal)
  if (value.action !== 'status') throw new Error('expected status value')
  return value
}

function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

const indexFile = (): string => join(home, 'projects', 'index.md')
const structureFile = (): string => join(home, 'projects', 'alpha', 'structure.md')

test('the plugin row registers three domain contributions and a legacy store.index switch cannot remove workspace_index', async () => {
  const alpha = await createWorkspace('alpha')
  const mounted = await mount(alpha.path, [alpha])
  const statuses = mounted.ctx.dafeiyu.status()
  expect(statuses.map(entry => [entry.id, entry.state]).sort()).toEqual([
    ['store.index', 'active'],
    ['store.rules', 'active'],
    ['store.skills', 'active'],
  ])
  expect(mounted.ctx.tools.schemas(mounted.agent).map(schema => schema.name).sort())
    .toEqual(['manage_rules', 'manage_skills', 'workspace_index'])
  expect(mounted.ctx.tools.get('workspace_index')?.presentCall?.({ action: 'refresh' }))
    .toEqual({ card: 'generic', title: 'workspace index: refresh', kind: 'other', rawInput: { action: 'refresh' } })

  const disabled = await mount(alpha.path, [alpha], { capabilities: { 'store.index': { enabled: false } } })
  expect(disabled.ctx.tools.schemas(disabled.agent).map(schema => schema.name).sort())
    .toEqual(['manage_rules', 'manage_skills', 'workspace_index'])
  expect(disabled.ctx.dafeiyu.legacyConfig()).toEqual(['capabilities.store.index'])
})

test('refresh renders index, structure, and marker; second refresh is byte-idempotent and writes nothing', async () => {
  const alpha = await createWorkspace('alpha', { agents: '# Alpha\n\nAlpha workspace summary.\n\nKEEP BEFORE\n' })
  await mkdir(join(alpha.path, 'node_modules'), { recursive: true })
  const { ctx, agent } = await mount(alpha.path, [alpha])
  const rt = runtime(ctx)
  const first = await refresh(rt, agent)
  expect(first.changed).toBe(true)
  expect(first.scope).toBe('all')
  expect(first.files.map(file => file.path)).toEqual([
    join(home, 'projects', 'alpha', 'structure.md'),
    join(home, 'projects', 'index.md'),
    join(alpha.path, 'AGENTS.md'),
  ])
  const index = await readFile(indexFile(), 'utf8')
  expect(index).toContain('<!-- generated by workspace_index; 手工修改会在下次 refresh 时被覆盖 -->')
  expect(index).toMatch(/^updated: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}[+-]\d{2}:\d{2}$/mu)
  expect(index).toContain('commit: aaaaaaaaaaaa')
  expect(index).toContain('generator: workspace_index/1')
  expect(index).toContain('| 项目 | 一句话 | 入口 | 状态 |')
  expect(index).toContain('| alpha | alpha workspace summary paragraph. | `AGENTS.md:1` | 活 |')

  const actualDirs = (await readdir(alpha.path, { withFileTypes: true })).filter(entry => entry.isDirectory()).length
  const structure = await readFile(structureFile(), 'utf8')
  expect(structure).toContain(`## 目录构成（${String(actualDirs)}）`)
  expect(structure).toContain('- docs/ (1)')
  expect(structure).toContain('- src/ (1)')
  expect(structure).toContain('## 关键文件与入口（4）')
  expect(structure).toContain('- AGENTS.md:1')
  expect(structure).toContain('- docs/architecture.md:1')
  expect(structure).toContain('- src/index.ts:1')
  expect(structure).toContain('## 常用命令（3）')
  expect(structure).toContain('- `test`：`npm run test`')
  expect(structure).toContain('## 最近验证读数\n- unknown')
  expect(structure).toContain('## 已知过期项\n- 无')
  expect(structure).toContain('## 不读目录\n- .git/**')
  expect(structure).toContain('- node_modules/**')
  expect(structure).not.toContain('package group')
  expect(structure).not.toContain('门禁清单')

  const agents = await readFile(join(alpha.path, 'AGENTS.md'), 'utf8')
  expect(agents.startsWith('# Alpha\n\nAlpha workspace summary.\n\nKEEP BEFORE\n')).toBe(true)
  expect(agents).toContain('<!-- workspace-index:begin -->')
  expect(agents).toContain('<!-- workspace-index:end -->')
  expect(agents).toContain('（1 个项目，1 个活跃）')
  expect(agents).toContain(join(home, 'projects', 'alpha', 'structure.md'))

  const checked = await check(rt, agent)
  expect(checked.ok, JSON.stringify(checked.problems)).toBe(true)
  expect(checked.state.map(item => item.freshness)).toEqual(['fresh', 'fresh'])
  expect(checked.state.find(item => item.kind === 'index')?.entries).toBe(1)

  const before = await stat(structureFile())
  const second = await refresh(runtime(ctx, () => LATER), agent)
  expect(second.changed).toBe(false)
  expect(second.files.every(file => !file.changed && file.added === 0 && file.removed === 0 && file.modified === 0)).toBe(true)
  expect(await readFile(structureFile(), 'utf8')).toBe(structure)
  expect((await stat(structureFile())).mtimeMs).toBe(before.mtimeMs)
  expect(await readFile(join(alpha.path, 'AGENTS.md'), 'utf8')).toBe(agents)

  const tool = await toolCall(ctx, agent, { action: 'check', scope: 'all' })
  expect(tool.isError, text(tool)).toBe(false)
  expect(text(tool)).toContain('workspace_index check (all): ok')
})

test('scope global writes only the global index', async () => {
  const alpha = await createWorkspace('alpha')
  const { ctx, agent } = await mount(alpha.path, [alpha])
  const result = await refresh(runtime(ctx), agent, { scope: 'global' })
  expect(result.files.map(file => file.path)).toEqual([indexFile()])
  expect(await readFile(indexFile(), 'utf8')).toContain('| alpha |')
  await expect(stat(structureFile())).rejects.toThrow()
  expect(await readFile(join(alpha.path, 'AGENTS.md'), 'utf8')).not.toContain('workspace-index:begin')
})

test('scope workspace writes only the current structure and marker', async () => {
  const alpha = await createWorkspace('alpha')
  const { ctx, agent } = await mount(alpha.path, [alpha])
  const result = await refresh(runtime(ctx), agent, { scope: 'workspace' })
  expect(result.files.map(file => file.path)).toEqual([
    structureFile(),
    join(alpha.path, 'AGENTS.md'),
  ])
  await expect(stat(indexFile())).rejects.toThrow()
  expect(await readFile(join(alpha.path, 'AGENTS.md'), 'utf8')).toContain('workspace-index:begin')
})

test('dryRun reports planned changes without writing generated files or the marker', async () => {
  const alpha = await createWorkspace('alpha')
  await writeFile(join(alpha.path, 'AGENTS.md'), '# Alpha\n')
  const { ctx, agent } = await mount(alpha.path, [alpha])
  const result = await refresh(runtime(ctx), agent, { dryRun: true })
  expect(result.dryRun).toBe(true)
  expect(result.changed).toBe(true)
  await expect(stat(indexFile())).rejects.toThrow()
  await expect(stat(structureFile())).rejects.toThrow()
  expect(await readFile(join(alpha.path, 'AGENTS.md'), 'utf8')).toBe('# Alpha\n')
})

test('maxEntries caps lists while preserving totals and unregistered sibling projects are indexed', async () => {
  const alpha = await createWorkspace('alpha')
  for (let index = 0; index < 24; index += 1) {
    await mkdir(join(alpha.path, `extra-${String(index).padStart(2, '0')}`), { recursive: true })
  }
  await mkdir(join(parent, 'variant-one'), { recursive: true })
  await mkdir(join(parent, 'variant-two'), { recursive: true })
  const { ctx, agent } = await mount(alpha.path, [alpha])
  const capped = await refresh(runtime(ctx), agent, { maxEntries: 2 })
  const structure = await readFile(structureFile(), 'utf8')
  const dirs = (await readdir(alpha.path, { withFileTypes: true })).filter(entry => entry.isDirectory()).length
  expect(structure).toContain(`## 目录构成（${String(dirs)}）`)
  expect(structure).toContain(`其余 ${String(dirs - 2)} 个略，完整清单见 \`${alpha.path}\``)
  expect(structure).toContain('## 常用命令（3）')
  expect(structure).toContain('其余 1 个略，完整清单见 `' + join(alpha.path, 'package.json') + '`')
  const index = await readFile(indexFile(), 'utf8')
  expect(index).toContain('其余 1 个项目略，完整清单见 `' + parent + '`')
  const dirTruncation = capped.truncated.find(item => item.section === '目录构成')
  expect(dirTruncation).toMatchObject({ shown: 2, total: dirs, omitted: dirs - 2, fullList: alpha.path })
  expect(capped.truncated.some(item => item.section === 'projects')).toBe(true)
})

test('marker corruption rejects refresh before any write and check reports it without throwing', async () => {
  const created = await createWorkspace('alpha', {
    agents: '# Alpha\n\n<!-- workspace-index:begin -->\n- stale\n<!-- workspace-index:end -->\n<!-- workspace-index:begin -->\n- duplicate\n<!-- workspace-index:end -->\n',
  })
  const { ctx, agent } = await mount(created.path, [created])
  const rt = runtime(ctx)
  await expect(refresh(rt, agent)).rejects.toMatchObject({ code: 'WORKSPACE_INDEX_MARKER_INVALID' })
  expect(await readFile(join(created.path, 'AGENTS.md'), 'utf8')).toContain('duplicate')
  await expect(stat(indexFile())).rejects.toThrow()
  await expect(stat(structureFile())).rejects.toThrow()

  const checked = await check(rt, agent)
  expect(checked.ok).toBe(false)
  expect(checked.problems.some(problem => problem.code === 'invalid-marker')).toBe(true)

  await expect(runWorkspaceIndex(runtime(ctx, () => NOW), agent.session, { action: 'refresh', dryRun: true }, signal))
    .rejects.toMatchObject({ code: 'WORKSPACE_INDEX_MARKER_INVALID' })
})

test('missing AGENTS.md gets a block at creation and existing text is preserved around the block', async () => {
  const alpha = await createWorkspace('alpha', { agents: '# Alpha\n\nkeep me\n' })
  const { ctx, agent } = await mount(alpha.path, [alpha])
  const rt = runtime(ctx)
  await refresh(rt, agent)
  const original = await readFile(join(alpha.path, 'AGENTS.md'), 'utf8')
  expect(original.startsWith('# Alpha\n\nkeep me\n')).toBe(true)
  expect(original).toContain('<!-- workspace-index:begin -->')
  const second = await refresh(runtime(ctx, () => LATER), agent)
  expect(second.changed).toBe(false)
  await rm(join(alpha.path, 'AGENTS.md'))
  const missing = await refresh(rt, agent)
  expect(missing.files.find(file => file.path.endsWith('AGENTS.md'))?.changed).toBe(true)
  expect(await readFile(join(alpha.path, 'AGENTS.md'), 'utf8')).toContain('<!-- workspace-index:begin -->')
  expect((await refresh(runtime(ctx, () => LATER), agent)).changed).toBe(false)
})

test('same-basename registered workspaces get the id8 folder suffix and index entry paths', async () => {
  const first = await createWorkspace(join('one', 'alpha'), { id: 'aaaaaaaa-0000-4000-8000-000000000000' })
  const second = await createWorkspace(join('two', 'alpha'), { id: 'bbbbbbbb-0000-4000-8000-000000000000' })
  const { ctx, agent } = await mount(first.path, [first, second])
  const rt = runtime(ctx)
  await refresh(rt, agent, { scope: 'all' })
  const index = await readFile(join(home, 'projects', 'index.md'), 'utf8')
  expect(index).toContain('alpha-aaaaaaaa/structure.md')
  expect(index).toContain('alpha-bbbbbbbb/structure.md')
  expect(await readFile(join(home, 'projects', 'alpha-aaaaaaaa', 'structure.md'), 'utf8'))
    .toContain('workspace: alpha-aaaaaaaa')
  await expect(stat(join(home, 'projects', 'alpha-bbbbbbbb', 'structure.md'))).rejects.toThrow()
  expect(await readFile(join(first.path, 'AGENTS.md'), 'utf8'))
    .toContain(join(home, 'projects', 'alpha-aaaaaaaa', 'structure.md'))
})
test('scope guard refuses writing another workspace structure', async () => {
  const alpha = await createWorkspace('alpha')
  const beta = await createWorkspace('beta')
  expect(() => { assertWorkspaceStructureScope('workspace', alpha.path, beta.path) })
    .toThrow(/WORKSPACE_INDEX_SCOPE_INVALID/)
  try {
    assertWorkspaceStructureScope('all', alpha.path, beta.path)
    throw new Error('expected scope refusal')
  } catch (error) {
    expect((error as { code?: string }).code).toBe('WORKSPACE_INDEX_SCOPE_INVALID')
  }
  expect(() => { assertWorkspaceStructureScope('workspace', alpha.path, alpha.path) }).not.toThrow()
})

test('check reports stale entry, count mismatch, stale commit, invalid marker, and missing target', async () => {
  const alpha = await createWorkspace('alpha')
  const { ctx, agent } = await mount(alpha.path, [alpha])
  const rt = runtime(ctx)
  await refresh(rt, agent)
  const structureOriginal = await readFile(structureFile(), 'utf8')
  const indexOriginal = await readFile(indexFile(), 'utf8')
  const agentsOriginal = await readFile(join(alpha.path, 'AGENTS.md'), 'utf8')
  expect((await check(rt, agent)).ok).toBe(true)

  await rm(join(alpha.path, 'docs', 'architecture.md'))
  const stale = await check(rt, agent)
  expect(stale.ok).toBe(false)
  expect(stale.problems.some(problem => problem.code === 'stale-entry' && problem.path === 'docs/architecture.md')).toBe(true)
  await writeFile(join(alpha.path, 'docs', 'architecture.md'), '# Architecture\n')
  expect((await check(rt, agent)).ok).toBe(true)

  await writeFile(structureFile(), structureOriginal.replace(/## 目录构成（\d+）/, '## 目录构成（999）'))
  const count = await check(rt, agent)
  expect(count.problems.some(problem => problem.code === 'count-mismatch')).toBe(true)
  await writeFile(structureFile(), structureOriginal)

  await writeFile(structureFile(), structureOriginal.replace(/^commit: .*$/mu, 'commit: 000000000000'))
  const commit = await check(rt, agent)
  expect(commit.problems.some(problem => problem.code === 'stale-commit')).toBe(true)
  await writeFile(structureFile(), structureOriginal)

  await writeFile(join(alpha.path, 'AGENTS.md'), `${agentsOriginal}\n<!-- workspace-index:begin -->\n`)
  const marker = await check(rt, agent)
  expect(marker.ok).toBe(false)
  expect(marker.problems.some(problem => problem.code === 'invalid-marker')).toBe(true)
  await writeFile(join(alpha.path, 'AGENTS.md'), agentsOriginal)

  await rm(structureFile())
  const missing = await check(rt, agent)
  expect(missing.ok).toBe(false)
  expect(missing.problems.some(problem => problem.code === 'target-missing')).toBe(true)
  await writeFile(structureFile(), structureOriginal)

  await writeFile(indexFile(), indexOriginal.replace('`AGENTS.md:1`', '`missing-entry.md:1`'))
  const indexStale = await check(rt, agent, 'global')
  expect(indexStale.problems.some(problem => problem.code === 'stale-entry' && problem.path === 'missing-entry.md')).toBe(true)
  await writeFile(indexFile(), indexOriginal)
  expect((await check(rt, agent)).ok).toBe(true)
})

test('freshness moves through absent, fresh, stale, and unknown; unknown fields survive refresh', async () => {
  const alpha = await createWorkspace('alpha')
  const { ctx, agent } = await mount(alpha.path, [alpha])
  const rt = runtime(ctx)
  const empty = await status(rt, agent)
  expect(empty.state.map(item => item.freshness)).toEqual(['absent', 'absent'])
  expect(empty.ok).toBe(false)

  await refresh(rt, agent)
  const fresh = await status(rt, agent)
  expect(fresh.state.map(item => item.freshness)).toEqual(['fresh', 'fresh'])

  await writeFile(structureFile(), (await readFile(structureFile(), 'utf8')).replace(/^commit: .*$/mu, 'commit: 000000000000'))
  const stale = await status(rt, agent)
  expect(stale.state.find(item => item.kind === 'structure')?.freshness).toBe('stale')

  await refresh(rt, agent)
  await writeFile(join(alpha.path, '.git', 'HEAD'), 'not a readable head\n')
  const unknown = await status(rt, agent)
  expect(unknown.state.find(item => item.kind === 'structure')?.freshness).toBe('unknown')
  expect(unknown.problems.some(problem => problem.code === 'unknown-value')).toBe(true)

  const bareDir = join(parent, 'bare')
  await mkdir(bareDir, { recursive: true })
  await writeFile(join(bareDir, 'AGENTS.md'), '# Bare\n')
  const bare = await mount(bareDir, [])
  const bareResult = await refresh(runtime(bare.ctx), bare.agent, { scope: 'all' })
  expect(bareResult.changed).toBe(true)
  const bareStructure = await readFile(join(home, 'projects', 'bare', 'structure.md'), 'utf8')
  expect(bareStructure).toContain('commit: unknown')
  expect(bareStructure).toContain('## 常用命令（unknown）')
  expect(bareStructure).toContain('- unknown')
  expect((await check(runtime(bare.ctx), bare.agent)).problems.some(problem => problem.code === 'unknown-value')).toBe(true)
})

test('an atomic write failure leaves the previous generated file intact', async () => {
  const alpha = await createWorkspace('alpha')
  const { ctx, agent } = await mount(alpha.path, [alpha])
  const rt = runtime(ctx)
  await refresh(rt, agent)
  const before = await readFile(structureFile(), 'utf8')
  await mkdir(join(alpha.path, 'new-dir'), { recursive: true })
  const spy = vi.spyOn(ctx.fs, 'writeText').mockRejectedValueOnce(new Error('disk full'))
  await expect(refresh(rt, agent)).rejects.toThrow('disk full')
  spy.mockRestore()
  expect(await readFile(structureFile(), 'utf8')).toBe(before)
  const after = await check(rt, agent)
  // The unchanged structure still reports its count mismatch; no truncated file was published.
  expect(after.problems.some(problem => problem.code === 'count-mismatch')).toBe(true)
})

test('read-only sessions refuse refresh through the shared sandbox marker', async () => {
  const alpha = await createWorkspace('alpha')
  const { ctx, agent } = await mount(alpha.path, [alpha], { mode: 'read-only' })
  const result = await toolCall(ctx, agent, { action: 'refresh', scope: 'workspace' })
  expect(result.isError).toBe(true)
  expect(text(result)).toContain('[sandbox:')
  await expect(stat(structureFile())).rejects.toThrow()
})

test('an unmounted workspaceRegistry is the only case that yields an empty registry', async () => {
  const alpha = await createWorkspace('alpha')
  const { ctx, agent } = await mount(alpha.path, [], { withoutRegistry: true })
  const rt = runtime(ctx)
  const result = await refresh(rt, agent)
  expect(result.changed).toBe(true)
  expect(await readFile(indexFile(), 'utf8')).toContain('alpha')
  expect((await status(rt, agent)).state.length).toBeGreaterThan(0)
})

test('a mounted registry whose list() throws fails status, check, refresh, and dryRun without writing', async () => {
  const alpha = await createWorkspace('alpha', { agents: '# Alpha\n\nAlpha summary.\n\nKEEP\n' })
  const { ctx, agent } = await mount(alpha.path, [alpha])
  const registry = ctx.get('workspaceRegistry') as { list: () => unknown }
  vi.spyOn(registry, 'list').mockImplementation(() => { throw new Error('registry offline') })
  const rt = runtime(ctx)
  const agentsPath = join(alpha.path, 'AGENTS.md')
  const agentsBefore = await readFile(agentsPath, 'utf8')
  const agentsMtime = (await stat(agentsPath)).mtimeMs

  for (const args of [
    { action: 'status' as const },
    { action: 'check' as const },
    { action: 'refresh' as const },
    { action: 'refresh' as const, dryRun: true },
  ]) {
    const failure = await runWorkspaceIndex(rt, agent.session, args, signal).catch((error: unknown) => error)
    expect(failure).toMatchObject({ code: 'WORKSPACE_INDEX_REGISTRY_FAILED' })
    expect(String(failure)).toContain('registry offline')
  }
  expect(await readFile(agentsPath, 'utf8')).toBe(agentsBefore)
  expect((await stat(agentsPath)).mtimeMs).toBe(agentsMtime)
  await expect(stat(indexFile())).rejects.toThrow()
  await expect(stat(structureFile())).rejects.toThrow()
})

test('an incomplete workspace scan aborts refresh and dryRun before any index, structure, or marker write', async () => {
  const alpha = await createWorkspace('alpha', { agents: '# Alpha\n\nAlpha summary.\n\nKEEP\n' })
  const { ctx, agent } = await mount(alpha.path, [alpha])
  const rt = runtime(ctx)
  await refresh(rt, agent)
  const agentsPath = join(alpha.path, 'AGENTS.md')
  const agentsBefore = await readFile(agentsPath, 'utf8')
  const agentsMtime = (await stat(agentsPath)).mtimeMs
  const indexBefore = await readFile(indexFile(), 'utf8')
  const indexMtime = (await stat(indexFile())).mtimeMs
  const structureBefore = await readFile(structureFile(), 'utf8')
  const structureMtime = (await stat(structureFile())).mtimeMs

  const spy = vi.spyOn(ctx.fs, 'listDir').mockRejectedValue(new Error('workspace scan failed'))
  for (const args of [
    { action: 'refresh' as const },
    { action: 'refresh' as const, dryRun: true },
  ]) {
    const failure = await runWorkspaceIndex(rt, agent.session, args, signal).catch((error: unknown) => error)
    expect(failure).toMatchObject({ code: 'WORKSPACE_INDEX_MODEL_INCOMPLETE' })
    expect(String(failure)).toContain('WORKSPACE_INDEX_MODEL_INCOMPLETE')
  }
  spy.mockRestore()

  expect(await readFile(agentsPath, 'utf8')).toBe(agentsBefore)
  expect((await stat(agentsPath)).mtimeMs).toBe(agentsMtime)
  expect(await readFile(indexFile(), 'utf8')).toBe(indexBefore)
  expect((await stat(indexFile())).mtimeMs).toBe(indexMtime)
  expect(await readFile(structureFile(), 'utf8')).toBe(structureBefore)
  expect((await stat(structureFile())).mtimeMs).toBe(structureMtime)
})
