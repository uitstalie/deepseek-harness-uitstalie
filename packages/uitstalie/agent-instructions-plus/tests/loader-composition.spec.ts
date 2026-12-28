/**
 * Real Loader composition: a test-only `cordis.yml` boots the plus row exactly
 * as the branch layer mounts it, and the production Agent created by that
 * composition receives one instruction message carrying the native chain plus
 * the rules.
 */
import { afterEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import * as AgentPlugin from '@deepseek-ai/dsh-agent'
import { SessionId, type UserMessage } from '@deepseek-ai/dsh-session'
import * as SessionPlugin from '@deepseek-ai/dsh-session'
import * as SessionProjectionPlugin from '@deepseek-ai/dsh-session-projection'
import * as SessionStorePlugin from '@deepseek-ai/dsh-session-store'
import * as SessionDataPlugin from '@deepseek-ai/dsh-session-data-persisted'
import * as LlmPlugin from '@deepseek-ai/dsh-llm'
import * as SystemPromptPlugin from '@deepseek-ai/dsh-system-prompt'
import * as ToolsPlugin from '@deepseek-ai/dsh-tools'
import * as AgentLoopPlugin from '@deepseek-ai/dsh-agent-loop'
import * as FsLocalPlugin from '@deepseek-ai/dsh-fs-local'
import * as StoreAtomPlugin from '@deepseek-ai/dsh-store-atom'
import * as WorkingDirectoryPlugin from '@deepseek-ai/dsh-working-directory'
import * as AgentInstructionsPlugin from '@deepseek-ai/dsh-agent-instructions'
import * as FeaturePlugin from '@deepseek-ai/dsh-feature'
import * as PlusPlugin from '../src/api.ts'

let context: Context | undefined
let root: string | undefined

interface NativeConfig {
  maxBytes: number
  projectRootMarkers?: string[]
  maxSourceBytes?: number
  instructionFileCandidates?: string[]
  localInstructionFileCandidates?: string[]
}

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

/** Boot the fixture composition through the real Loader. */
async function boot(project: string, native: NativeConfig = { maxBytes: 65536 }): Promise<Context> {
  const fixture = await readFile(new URL('./fixtures/loader-composition/cordis.yml', import.meta.url), 'utf8')
  const configPath = join(project, 'cordis.yml')
  const nativeConfig = Object.entries(native)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `    ${key}: ${JSON.stringify(value)}`)
    .join('\n')
  const config = fixture
    .replace('{{project}}', project.replaceAll('\\', '/'))
    .replace('{{nativeConfig}}', nativeConfig)
  await writeFile(configPath, config)
  const ctx = new Context()
  context = ctx
  ctx.baseUrl = pathToFileURL(project).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-llm', LlmPlugin],
    ['@deepseek-ai/dsh-session', SessionPlugin],
    ['@deepseek-ai/dsh-session-store', SessionStorePlugin],
    ['@deepseek-ai/dsh-session-data-persisted', SessionDataPlugin],
    ['@deepseek-ai/dsh-session-projection', SessionProjectionPlugin],
    ['@deepseek-ai/dsh-system-prompt', SystemPromptPlugin],
    ['@deepseek-ai/dsh-tools', ToolsPlugin],
    ['@deepseek-ai/dsh-fs-local', FsLocalPlugin],
    ['@deepseek-ai/dsh-store-atom', StoreAtomPlugin],
    ['@deepseek-ai/dsh-working-directory', WorkingDirectoryPlugin],
    ['@deepseek-ai/dsh-agent', AgentPlugin],
    ['@deepseek-ai/dsh-agent-loop', AgentLoopPlugin],
    ['@deepseek-ai/dsh-agent-instructions', AgentInstructionsPlugin],
    ['@deepseek-ai/dsh-agent-instructions-plus', PlusPlugin],
    ['@deepseek-ai/dsh-feature', FeaturePlugin],
  ])
  ctx.loader.internal = {
    version: 'v2',
    loadCache: new Map(),
    import: (specifier: string) => {
      if (!modules.has(specifier)) throw new Error('Unexpected Loader import: ' + specifier)
      return Promise.resolve(modules.get(specifier))
    },
    register(): never { throw new Error('unexpected module hook registration') },
    getOrCreateModuleJob(): never { throw new Error('unexpected module job creation') },
    resolveSync(): never { throw new Error('unexpected synchronous module resolution') },
    load(): never { throw new Error('unexpected module load') },
  }
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  return ctx
}

/** Drive one pre-step and return the pending instruction messages. */
async function preStep(ctx: Context, agent: Agent): Promise<UserMessage[]> {
  await agentEvents(ctx, agent).waterfall(
    'agent/pre-step',
    { messages: [], turn: 1, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'test', model: 'test' } },
    async () => ({ kind: 'enter' as const, messages: [] }),
  )
  return agent.inbox.nextStep.filter(message => message.source.kind === 'agent-instructions')
}

/** Admit the pending instruction messages into the session surface, as a turn would. */
function admitPending(ctx: Context, agent: Agent): void {
  for (const message of agent.inbox.nextStep.slice()) {
    const event = agent.session.append('user/message', message, { surfaceOp: 'append' })
    ctx.emit('session/event', agent.session, event)
    agent.inbox.remove(message.id)
  }
}

/** Text of every text block in one message. */
function messageText(message: UserMessage): string {
  return message.content.map(block => block.type === 'text' ? block.text : '').join('\n')
}

test('the composed row delivers the native chain and the rules in one message', async () => {
  root = await mkdtemp(join(tmpdir(), 'plus-loader-'))
  const project = root
  await mkdir(join(project, '.dsh', 'rules'), { recursive: true })
  await writeFile(join(project, 'AGENTS.md'), '# Repo rules\n\nBe careful.')
  await writeFile(join(project, '.dsh', 'rules', 'api.md'), 'Always document public APIs.')
  const ctx = await boot(project)

  const agent: Agent = (await ctx.agents.create({ sessionId: SessionId('plus-loader-1'), agentOptions: {}, meta: { cwd: project } })).agent
  const pending = await preStep(ctx, agent)
  expect(pending).toHaveLength(1)
  const text = messageText(pending[0]!)
  expect(text).toContain('Instructions from: AGENTS.md')
  expect(text).toContain('Instructions from: .dsh/rules/api.md')
  expect(text).toContain('Always document public APIs.')
})

test('the FWK core bundle mounts the plus row and the presets mount no instruction row', async () => {
  for (const preset of ['standard', 'ptc', 'cordis']) {
    const text = await readFile(new URL(`../../../bundle/web-app/presets/${preset}.patch.yml`, import.meta.url), 'utf8')
    // The presets carry `uitstalie-` marker comments (the per-change labels every
    // native edit needs); the contract is that they mount no branch plugin row.
    const rows = text.split('\n').filter(line => !line.trimStart().startsWith('#'))
    expect(rows.join('\n'), preset).not.toContain('uitstalie')
    expect(rows.join('\n'), preset).not.toContain('agent-instructions-plus')
  }
  const layer = await readFile(new URL('../../fwk-core/cordis.patch.yml', import.meta.url), 'utf8')
  expect(layer).toContain("name: '@deepseek-ai/dsh-agent-instructions-plus'")
  expect(layer).toContain("name: '@deepseek-ai/dsh-tool-dsh-store'")
})

/** Top-level ids one bundle patch disables. */
function disabledIds(patch: string): string[] {
  const disabled: string[] = []
  const lines = patch.split('\n')
  for (const [index, line] of lines.entries()) {
    const id = /^- id:\s*(\S+)\s*$/.exec(line)
    if (id === null) continue
    if (/^\s+disabled:\s*true\s*$/.test(lines[index + 1] ?? '')) disabled.push(id[1]!)
  }
  return disabled
}

/** A patch file without its comment lines, so only executable rows remain. */
function executableRows(patch: string): string {
  return patch.split('\n').filter(line => !line.trimStart().startsWith('#')).join('\n')
}

test('the shipped web composition keeps the native loader enabled under the plus decoration', async () => {
  // The web bundle used to disable the only `agentInstructionsApi` provider,
  // which left the host-plane plus row pending forever: no Session received
  // AGENTS.md or `.dsh/rules`. The shipped composition must keep that row
  // enabled, and no preset may mount a second baseline.
  const webPatch = await readFile(new URL('../../../bundle/web-app/cordis.patch.yml', import.meta.url), 'utf8')
  expect(disabledIds(webPatch)).not.toContain('agent-instructions')
  const fwkCoreLayer = await readFile(new URL('../../fwk-core/cordis.patch.yml', import.meta.url), 'utf8')
  expect(fwkCoreLayer).toContain("name: '@deepseek-ai/dsh-agent-instructions-plus'")
  for (const preset of ['standard', 'ptc', 'minimal', 'cordis']) {
    const rows = executableRows(await readFile(new URL(`../../../bundle/web-app/presets/${preset}.patch.yml`, import.meta.url), 'utf8'))
    expect(rows, preset).not.toContain('@deepseek-ai/dsh-agent-instructions')
  }

  // Boot the same two host rows the shipped composition declares and assert
  // the first Agent step carries both instruction sections in one message.
  root = await mkdtemp(join(tmpdir(), 'plus-bundle-'))
  const project = root
  await mkdir(join(project, '.dsh', 'rules'), { recursive: true })
  await writeFile(join(project, 'AGENTS.md'), '# Repo rules\n\nBe careful.')
  await writeFile(join(project, '.dsh', 'rules', 'api.md'), 'Always document public APIs.')
  const ctx = await boot(project)

  const agent: Agent = (await ctx.agents.create({ sessionId: SessionId('plus-bundle-1'), agentOptions: {}, meta: { cwd: project } })).agent
  const pending = await preStep(ctx, agent)
  expect(pending).toHaveLength(1)
  const text = messageText(pending[0]!)
  expect(text).toContain('Instructions from: AGENTS.md')
  expect(text).toContain('Instructions from: .dsh/rules/api.md')
  expect(text).toContain('Always document public APIs.')
})

const RULES_PATH = ['.dsh', 'rules'].join('/')

test('native markers, candidates, and budgets govern both the baseline and the rules root', async () => {
  root = await mkdtemp(join(tmpdir(), 'plus-native-config-'))
  const project = root
  const packageDir = join(project, 'package')
  await mkdir(join(packageDir, '.git'), { recursive: true })
  await mkdir(join(project, '.dsh', 'rules'), { recursive: true })
  await writeFile(join(project, 'pnpm-workspace.yaml'), 'packages:\n  - package\n')
  await writeFile(join(project, 'AGENTS.md'), '# Root rules\n\nUse the workspace root.')
  await writeFile(join(packageDir, 'AGENTS.md'), '# Package rules\n\nScope: package.')
  await writeFile(join(project, '.dsh', 'rules', 'api.md'), 'Always document public APIs.')
  const native: NativeConfig = {
    maxBytes: 1024,
    maxSourceBytes: 2048,
    projectRootMarkers: ['pnpm-workspace.yaml'],
    instructionFileCandidates: ['AGENTS.md'],
    localInstructionFileCandidates: [],
  }
  const ctx = await boot(project, native)
  const api = ctx.get('agentInstructionsApi')!
  expect(api.resolved).toMatchObject({
    maxBytes: 1024,
    maxSourceBytes: 2048,
    projectRootMarkers: ['pnpm-workspace.yaml'],
    instructionFileCandidates: ['AGENTS.md'],
    localInstructionFileCandidates: [],
  })

  const agent: Agent = (await ctx.agents.create({ sessionId: SessionId('plus-native-config-1'), agentOptions: {}, meta: { cwd: packageDir } })).agent
  const pending = await preStep(ctx, agent)
  expect(pending).toHaveLength(1)
  const text = messageText(pending[0]!)
  expect(text).toContain('Instructions from: AGENTS.md')
  expect(text).toContain('Use the workspace root.')
  expect(text).toContain(`Instructions from: ${RULES_PATH}/api.md`)
  expect(text).toContain('Always document public APIs.')
  const source = pending[0]!.source
  if (source.kind !== 'agent-instructions') throw new Error('expected an agent-instructions source')
  expect(source.baselineIdentity).toBe(api.workspaceBaselineIdentity(api.resolved, packageDir, project))

  admitPending(ctx, agent)
  await writeFile(join(project, '.dsh', 'rules', 'api.md'), 'Document every public API.')
  const replacement = await preStep(ctx, agent)
  expect(replacement).toHaveLength(1)
  const replacementSource = replacement[0]!.source
  if (replacementSource.kind !== 'agent-instructions') throw new Error('expected an agent-instructions source')
  expect(messageText(replacement[0]!)).toContain('Document every public API.')
  expect(replacementSource.baselineIdentity).toBe(api.workspaceBaselineIdentity(api.resolved, packageDir, project))
})

test('a native config reload changes the next pre-step without a stale cached snapshot', async () => {
  root = await mkdtemp(join(tmpdir(), 'plus-native-reload-'))
  const project = root
  const packageDir = join(project, 'package')
  await mkdir(join(packageDir, '.git'), { recursive: true })
  await mkdir(join(project, '.dsh', 'rules'), { recursive: true })
  await writeFile(join(project, 'pnpm-workspace.yaml'), 'packages:\n  - package\n')
  await writeFile(join(project, 'AGENTS.md'), '# Root rules\n\nUse the workspace root.')
  await writeFile(join(project, '.dsh', 'rules', 'api.md'), 'Always document public APIs.')
  const ctx = await boot(project)
  const entry = [...ctx.loader.entries()].find(candidate =>
    candidate.options.name === '@deepseek-ai/dsh-agent-instructions')
  if (entry === undefined) throw new Error('expected the native agent-instructions Loader entry')

  await entry.update({
    config: {
      maxBytes: 1024,
      maxSourceBytes: 2048,
      projectRootMarkers: ['pnpm-workspace.yaml'],
      instructionFileCandidates: ['AGENTS.md'],
      localInstructionFileCandidates: [],
    },
  })
  await ctx.loader.await()
  const api = ctx.get('agentInstructionsApi')!
  expect(api.resolved).toMatchObject({ maxBytes: 1024, projectRootMarkers: ['pnpm-workspace.yaml'] })

  const agent: Agent = (await ctx.agents.create({ sessionId: SessionId('plus-native-reload-1'), agentOptions: {}, meta: { cwd: packageDir } })).agent
  const pending = await preStep(ctx, agent)
  expect(pending).toHaveLength(1)
  const text = messageText(pending[0]!)
  expect(text).toContain('Use the workspace root.')
  expect(text).toContain(`Instructions from: ${RULES_PATH}/api.md`)
  const source = pending[0]!.source
  if (source.kind !== 'agent-instructions') throw new Error('expected an agent-instructions source')
  expect(source.baselineIdentity).toBe(api.workspaceBaselineIdentity(api.resolved, packageDir, project))
})
