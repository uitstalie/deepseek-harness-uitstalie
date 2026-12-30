/**
 * Doctor tests: the shared read-only diagnostic core behind the `doctor` tool
 * and `/doctor`, covering healthy bundles, failed contributions, disabled or
 * missing bundles, dependency blocks, stale legacy configuration, strict
 * read-only behavior, and plugin-row lifecycle.
 */
import { afterEach, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import Dafeiyu from '@deepseek-ai/dsh-dafeiyu'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { AgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as Doctor from '../src/index.ts'
import {
  SELF_DEVELOPED_BUNDLES,
  formatDoctorReport,
  type DoctorReport,
} from '../src/core.ts'

interface FixtureBundle {
  name: string
  enabled: boolean
  installed?: boolean
  availability?: 'installation' | 'profile' | 'missing'
  error?: { code: string; diagnostic?: string }
  rows?: { rowId: string; moduleName: string; entryId?: string }[]
}

interface FixturePlugin {
  entryId: string
  moduleName: string
  enabled: boolean
  fiberPhase: 'pending' | 'loading' | 'active' | 'failed' | 'unloading' | null
  diagnostic?: string
}

interface FixtureManager {
  listBundles: ReturnType<typeof vi.fn>
  listPlugins: ReturnType<typeof vi.fn>
  setBundleEnabled: ReturnType<typeof vi.fn>
}

const contexts: Context[] = []
let callCounter = 0

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

function bundleRowId(name: string): string {
  return `${name.split('/').at(-1) ?? name}-row`
}

function defaultBundles(): FixtureBundle[] {
  return SELF_DEVELOPED_BUNDLES.map(name => ({
    name,
    enabled: true,
    installed: true,
    availability: 'profile' as const,
    rows: [{ rowId: bundleRowId(name), moduleName: `mod:${name}`, entryId: `entry:${name}` }],
  }))
}

function defaultPlugins(bundles: readonly FixtureBundle[]): FixturePlugin[] {
  return bundles.flatMap(bundle => (bundle.rows ?? []).flatMap(row => row.entryId === undefined
    ? []
    : [{
      entryId: row.entryId,
      moduleName: row.moduleName,
      enabled: true,
      fiberPhase: 'active' as const,
    }]))
}

/** Mount the organizer, commands, doctor, and a scripted plugin manager. */
async function mount(options: {
  bundles?: FixtureBundle[]
  plugins?: FixturePlugin[]
  legacy?: Record<string, unknown>
} = {}): Promise<{
  ctx: Context
  agent: Agent
  harness: AgentLoopTestHarness
  fiber: Awaited<ReturnType<Context['plugin']>>
  manager: FixtureManager
}> {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(CommandRuntime)
  const bundles = options.bundles ?? defaultBundles()
  const plugins = options.plugins ?? defaultPlugins(bundles)
  const manager: FixtureManager = {
    listBundles: vi.fn(async () => bundles),
    listPlugins: vi.fn(async () => plugins),
    setBundleEnabled: vi.fn(),
  }
  ctx.provide('pluginManager', manager as never)
  await ctx.plugin(Dafeiyu, options.legacy === undefined ? {} : { capabilities: options.legacy })
  const fiber = await ctx.plugin(Doctor as never, {} as never)
  const harness = await mountAgentLoopTestHarness(ctx)
  await vi.waitFor(() => { expect(ctx.tools.get('doctor')).toBeDefined() })
  const agent = await harness.create(SessionId(`doctor-${String(++callCounter)}`))
  return { ctx, agent, harness, fiber, manager }
}

async function callTool(
  ctx: Context,
  agent: Agent,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolExecutionResult> {
  const batch = await ctx.tools.execute({
    signal: new AbortController().signal,
    calls: [{
      type: 'tool-call',
      id: ToolCallId(`doctor-call-${String(++callCounter)}`),
      name,
      arguments: JSON.stringify(args),
    }],
    agent,
  })
  const result = batch.results[0]?.result
  if (result === undefined) throw new Error('the doctor tool settled no result')
  return result
}

function textOf(result: ToolExecutionResult): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

function valueOf(result: ToolExecutionResult): DoctorReport {
  if (result.isError) throw new Error(`doctor tool failed: ${textOf(result)}`)
  return JSON.parse(JSON.stringify(result.value)) as DoctorReport
}

async function runDoctorCommand(ctx: Context, agent: Agent): Promise<{ kind: string; text?: string }> {
  const execution = await ctx.commands.execute(agent, '/doctor', [], new AbortController().signal)
  if (execution === undefined) throw new Error('/doctor did not resolve')
  return execution.result
}

test('healthy bundles and active contributions report healthy from both entries with the same text', async () => {
  const { ctx, agent } = await mount()
  const toolResult = await callTool(ctx, agent, 'doctor')
  expect(toolResult.isError).toBe(false)
  const report = valueOf(toolResult)
  expect(report.healthy).toBe(true)
  expect(report.issues).toEqual([])
  expect(report.bundles).toHaveLength(SELF_DEVELOPED_BUNDLES.length)
  expect(report.bundles.every(bundle => bundle.healthy && bundle.installed === 'yes' && bundle.enabled === 'yes')).toBe(true)
  expect(report.contributions).toEqual([{ id: 'doctor', state: 'active' }])

  const command = await runDoctorCommand(ctx, agent)
  expect(command.kind).toBe('success')
  expect(command.text).toContain('Doctor: healthy')
  expect(command.text).toBe(formatDoctorReport(report))
  expect(textOf(toolResult)).toBe(command.text)
})

test('a failed contribution is isolated and reported with its failure summary', async () => {
  const { ctx, agent } = await mount()
  ctx.dafeiyu.register({
    id: 'broken',
    create: () => { throw new Error('activation exploded') },
  })
  await new Promise<void>((resolve) => { setTimeout(resolve, 0) })

  const report = valueOf(await callTool(ctx, agent, 'doctor'))
  expect(report.healthy).toBe(false)
  expect(report.contributions).toContainEqual({ id: 'broken', state: 'failed', failure: 'activation exploded' })
  expect(report.contributions).toContainEqual({ id: 'doctor', state: 'active' })
  expect(report.issues).toContainEqual(expect.objectContaining({
    severity: 'error',
    code: 'contribution-failed',
    subject: 'broken',
  }))

  const command = await runDoctorCommand(ctx, agent)
  expect(command.kind).toBe('error')
  expect(command.text).toContain('activation exploded')
  expect(command.text).toBe(formatDoctorReport(report))
})

test('a disabled bundle and a missing bundle produce distinct diagnostics', async () => {
  const bundles = defaultBundles()
  const memory = bundles.find(bundle => bundle.name === '@deepseek-ai/dsh-uitstalie-memory')
  if (memory !== undefined) {
    memory.enabled = false
    memory.rows = []
  }
  const missingName = '@deepseek-ai/dsh-uitstalie-writing-lint'
  const present = bundles.filter(bundle => bundle.name !== missingName)
  const { ctx, agent } = await mount({ bundles: present })
  const report = valueOf(await callTool(ctx, agent, 'doctor'))

  expect(report.healthy).toBe(false)
  expect(report.bundles.find(bundle => bundle.name === '@deepseek-ai/dsh-uitstalie-memory')?.selected).toBe('no')
  expect(report.bundles.find(bundle => bundle.name === missingName)).toMatchObject({
    installed: 'no',
    selected: 'unknown',
    enabled: 'no',
    availability: 'missing',
  })
  expect(report.issues).toContainEqual(expect.objectContaining({ code: 'bundle-disabled', subject: '@deepseek-ai/dsh-uitstalie-memory' }))
  expect(report.issues).toContainEqual(expect.objectContaining({ code: 'bundle-missing', subject: missingName }))

  const command = await runDoctorCommand(ctx, agent)
  expect(command.kind).toBe('error')
  expect(command.text).toContain('bundle-disabled')
  expect(command.text).toContain('bundle-missing')
  expect(command.text).toBe(formatDoctorReport(report))
})

test('a dependency block reported by the plugin manager is surfaced as an error', async () => {
  const bundles = defaultBundles()
  const memory = bundles.find(bundle => bundle.name === '@deepseek-ai/dsh-uitstalie-memory')
  if (memory !== undefined) {
    memory.error = { code: 'bundle-requires', diagnostic: 'Bundle memory requires fwk-core, which is missing' }
  }
  const { ctx, agent } = await mount({ bundles })
  const report = valueOf(await callTool(ctx, agent, 'doctor'))
  expect(report.healthy).toBe(false)
  expect(report.issues).toContainEqual(expect.objectContaining({
    severity: 'error',
    code: 'bundle-dependency-blocked',
    subject: '@deepseek-ai/dsh-uitstalie-memory',
  }))
  expect(report.bundles.find(bundle => bundle.name === '@deepseek-ai/dsh-uitstalie-memory')?.error)
    .toEqual({ code: 'bundle-requires', diagnostic: 'Bundle memory requires fwk-core, which is missing' })
})

test('stale dafeiyu capability switches are reported by key name without leaking their values', async () => {
  const { ctx, agent } = await mount({
    legacy: {
      memory: { enabled: false, secret: 'TOP_SECRET_VALUE' },
      tokens: { enabled: false },
    },
  })
  const report = valueOf(await callTool(ctx, agent, 'doctor'))
  expect(report.healthy).toBe(false)
  expect(report.issues.filter(issue => issue.code === 'legacy-capability-config').map(issue => issue.subject))
    .toEqual(['dafeiyu.capabilities.memory', 'dafeiyu.capabilities.tokens'])
  const serialized = JSON.stringify(report)
  expect(serialized).not.toContain('TOP_SECRET_VALUE')
  expect(textOf(await callTool(ctx, agent, 'doctor'))).not.toContain('TOP_SECRET_VALUE')

  const command = await runDoctorCommand(ctx, agent)
  expect(command.kind).toBe('error')
  expect(command.text).toContain('dafeiyu.capabilities.memory')
  expect(command.text).toBe(formatDoctorReport(report))
})

test('the diagnostic is strictly read-only and never rebuilds contributions', async () => {
  const { ctx, agent, manager } = await mount()
  const create = vi.fn(() => ({}))
  ctx.dafeiyu.register({ id: 'probe', create })
  await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
  expect(create).toHaveBeenCalledTimes(1)
  const beforeStatus = ctx.dafeiyu.status()

  expect((await callTool(ctx, agent, 'doctor')).isError).toBe(false)
  expect((await runDoctorCommand(ctx, agent)).kind).toBe('success')
  expect((await callTool(ctx, agent, 'doctor')).isError).toBe(false)

  expect(create).toHaveBeenCalledTimes(1)
  expect(ctx.dafeiyu.status()).toEqual(beforeStatus)
  expect(manager.listBundles).toHaveBeenCalledTimes(3)
  expect(manager.listPlugins).toHaveBeenCalledTimes(3)
  expect(manager.setBundleEnabled).not.toHaveBeenCalled()
})

test('disabling and re-enabling the doctor plugin row withdraws and restores both entries', async () => {
  const { ctx, agent, fiber, harness } = await mount()
  expect(ctx.tools.get('doctor', agent)).toBeDefined()
  expect((await runDoctorCommand(ctx, agent)).kind).toBe('success')

  await fiber.dispose()
  await vi.waitFor(() => { expect(ctx.tools.get('doctor', agent)).toBeUndefined() })
  expect(await ctx.commands.execute(agent, '/doctor', [], new AbortController().signal)).toBeUndefined()
  expect(ctx.dafeiyu.status().some(entry => entry.id === 'doctor')).toBe(false)

  await ctx.plugin(Doctor as never, {} as never)
  await vi.waitFor(() => { expect(ctx.tools.get('doctor')).toBeDefined() })
  const fresh = await harness.create(SessionId(`doctor-reloaded-${String(++callCounter)}`))
  expect(ctx.tools.get('doctor', fresh)).toBeDefined()
  expect((await runDoctorCommand(ctx, fresh)).kind).toBe('success')
  expect(ctx.dafeiyu.status()).toContainEqual({ id: 'doctor', state: 'active' })
})

test('the monitored bundle list matches the self-developed bundles and their fwk-core requirement', () => {
  const workspaceRoot = resolve(import.meta.dirname, '../../../..')
  const directories: Readonly<Record<string, string>> = {
    '@deepseek-ai/dsh-uitstalie-models': 'models',
    '@deepseek-ai/dsh-uitstalie-token-calculator': 'token-calculator-bundle',
    '@deepseek-ai/dsh-uitstalie-home-backup': 'home-backup-bundle',
    '@deepseek-ai/dsh-uitstalie-memory': 'memory-bundle',
    '@deepseek-ai/dsh-uitstalie-personality': 'personality-bundle',
    '@deepseek-ai/dsh-uitstalie-writing-lint': 'writing-lint-bundle',
    '@deepseek-ai/dsh-uitstalie-workspace': 'workspace-bundle',
  }
  expect([...SELF_DEVELOPED_BUNDLES].sort()).toEqual([
    '@deepseek-ai/dsh-uitstalie-fwk-core',
    ...Object.keys(directories),
  ].sort())
  for (const [name, directory] of Object.entries(directories)) {
    const manifest = JSON.parse(readFileSync(join(workspaceRoot, 'packages', 'uitstalie', directory, 'package.json'), 'utf8')) as {
      dsh?: { bundle?: { requires?: readonly string[] } }
    }
    expect(manifest.dsh?.bundle?.requires, name).toEqual(['@deepseek-ai/dsh-uitstalie-fwk-core'])
  }
})
